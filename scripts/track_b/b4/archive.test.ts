import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkBody, datasetIdOf, readSidecar, readZip } from './archive.ts';
import type { AcquisitionManifest } from './archive.ts';
import { datasetState, run } from './cli.ts';
import type { CliHost } from './cli.ts';
import { Ledger, canonical } from './control.ts';
import { LIMITS, SPEC_SHA256, loadPlan, md5, sha256, sidecarTarget, zipTarget } from './plan.ts';
import type { PlanEntry } from './plan.ts';
import {
  CANDLE_HEADER,
  TOOL,
  csv,
  makeZip,
  ownerRecords,
  planFor,
  prepare,
  realPlanBytes,
  smallArchive,
  writeRecord,
} from './synthetic.ts';

const code = (value: string) => expect.objectContaining({ code: value });
const NAME = 'member.csv';
const content = Buffer.from('synthetic content, repeated, repeated, repeated');
const good = makeZip(NAME, content);
const edit = (change: (zip: Buffer) => void, zip = good) => {
  const copy = Buffer.from(zip);
  change(copy);
  return copy;
};
const CENTRAL = good.length - 22 - 46 - NAME.length;

describe('T01 plan', () => {
  const bytes = realPlanBytes();
  it('is the approved plan, byte for byte, with recomputed totals', () => {
    const { files } = loadPlan(bytes);
    expect(files).toHaveLength(399);
    expect(new Set(files.map((file) => file.key)).size).toBe(399);
    const sum = (of: (file: PlanEntry) => number) => files.reduce((total, f) => total + of(f), 0);
    expect(sum((file) => file.zip.bytes)).toBe(227_674_875);
    expect(sum((file) => file.checksum.bytes)).toBe(36_081);
    expect(sum((file) => file.expectedRows ?? 0)).toBe(7_722_702);
    expect(files.filter((file) => file.use === 'warm-up')).toHaveLength(21);
    expect(() => loadPlan(edit((copy) => (copy[100]! ^= 1), bytes))).toThrow(code('PLAN_CHANGED'));
  });

  const changed = (change: (files: PlanEntry[]) => void) => {
    const plan = JSON.parse(bytes.toString('utf8'));
    change(plan.files);
    const text = Buffer.from(JSON.stringify(plan));
    return () => loadPlan(text, sha256(text));
  };
  const swap = (from: string, to: string) => (files: PlanEntry[]) => {
    files[0] = JSON.parse(JSON.stringify(files[0]).replaceAll(from, to));
  };
  it.each<[string, (files: PlanEntry[]) => void]>([
    ['a missing file', (files) => void files.pop()],
    ['an extra file', (files) => void files.push(files[0]!)],
    ['a repeated file', (files) => void (files[1] = files[0]!)],
    ['another symbol', swap('BTCUSDT', 'XRPUSDT')],
    ['another month', swap('2025-05', '2025-04')],
    ['another dataset', swap('fundingRate', 'aggTrades')],
    ['another row count', (files) => void (files[60]!.expectedRows = 1)],
    ['a warm-up file relabelled', (files) => void (files[0]!.use = 'development')],
    ['a wrong sidecar size', (files) => void (files[0]!.checksum.bytes = 90)],
    ['a malformed ETag', (files) => void (files[0]!.zip.etag = 'x')],
  ])('refuses %s', (_, change) => {
    expect(changed(change)).toThrow(code('PLAN_INVALID'));
  });
});

describe('T06 T07 sidecar and body', () => {
  const file = loadPlan(realPlanBytes()).files[0]!;
  const digest = sha256('zip');
  const line = `${digest}  ${file.key.split('/').at(-1)}\n`;
  it('accepts one exact line only', () => {
    expect(readSidecar(Buffer.from(line), file)).toBe(digest);
    for (const bad of [
      line.replace('  ', ' '),
      line.replace('  ', ' *'),
      line.replace('\n', '\r\n'),
      line.trimEnd(),
      `${line}\n`,
      line + line,
      line.replace(digest, digest.toUpperCase()),
      line.replace('BTCUSDT', 'ETHUSDT'),
    ])
      expect(() => readSidecar(Buffer.from(bad), file), JSON.stringify(bad)).toThrow(
        code('SIDECAR_INVALID'),
      );
  });
  it('checks size and MD5 separately', () => {
    const target = { key: '', url: '', bytes: good.length, etag: md5(good), lastModified: '' };
    expect(() => checkBody(good, target)).not.toThrow();
    expect(() => checkBody(good, { ...target, bytes: good.length + 1 })).toThrow();
    expect(() => checkBody(good, { ...target, etag: md5(content) })).toThrow();
  });
});

describe('T08 ZIP structure', () => {
  it('reads one deflated or stored member, with padding inside its records', () => {
    expect(readZip(good, NAME)).toEqual(content);
    expect(readZip(makeZip(NAME, content, { method: 0 }), NAME)).toEqual(content);
    for (let size = good.length + 8; size < good.length + 20; size++) {
      const padded = makeZip(NAME, content, { size });
      expect(padded).toHaveLength(size);
      expect(readZip(padded, NAME)).toEqual(content);
    }
  });

  const local = 30 + NAME.length;
  const zeros = Buffer.alloc(100_000);
  it.each<[string, () => Buffer]>([
    ['another name', () => makeZip('../member.csv', content)],
    ['a path outside', () => makeZip('../../etc/x', content)],
    ['a link', () => makeZip(NAME, content, { mode: 0o120777 })],
    ['a folder', () => makeZip(NAME, content, { mode: 0o040755 })],
    ['encryption', () => makeZip(NAME, content, { flags: 1 })],
    ['a data descriptor', () => makeZip(NAME, content, { flags: 8 })],
    [
      'another method',
      () => edit((z) => (z.writeUInt16LE(9, 8), z.writeUInt16LE(9, CENTRAL + 10))),
    ],
    ['an expansion bomb', () => makeZip(NAME, zeros)],
    [
      'an oversized member',
      () => makeZip(NAME, Buffer.alloc(LIMITS.memberBytes + 1), { method: 0 }),
    ],
    ['an empty member', () => makeZip(NAME, Buffer.alloc(0))],
    ['bytes before', () => Buffer.concat([Buffer.from('x'), good])],
    ['bytes after', () => Buffer.concat([good, Buffer.from('x')])],
    ['two archives joined', () => Buffer.concat([good, good])],
    [
      'an archive comment',
      () => Buffer.concat([edit((z) => z.writeUInt16LE(1, z.length - 2)), Buffer.from('c')]),
    ],
    [
      'two members declared',
      () => edit((z) => (z.writeUInt16LE(2, z.length - 14), z.writeUInt16LE(2, z.length - 12))),
    ],
    ['another disk', () => edit((z) => z.writeUInt16LE(1, z.length - 18))],
    ['a member comment', () => edit((z) => z.writeUInt16LE(1, CENTRAL + 32))],
    [
      'a wrong CRC in both headers',
      () => edit((z) => (z.writeUInt32LE(1, 14), z.writeUInt32LE(1, CENTRAL + 16))),
    ],
    [
      'a wrong size in both headers',
      () => edit((z) => (z.writeUInt32LE(46, 22), z.writeUInt32LE(46, CENTRAL + 24))),
    ],
    [
      'a larger size in both headers',
      () => edit((z) => (z.writeUInt32LE(48, 22), z.writeUInt32LE(48, CENTRAL + 24))),
    ],
    ['headers disagreeing on flags', () => edit((z) => z.writeUInt16LE(2, 6))],
    ['headers disagreeing on method', () => edit((z) => z.writeUInt16LE(0, 8))],
    ['headers disagreeing on CRC', () => edit((z) => z.writeUInt32LE(1, 14))],
    ['headers disagreeing on packed size', () => edit((z) => z.writeUInt32LE(1, 18))],
    ['headers disagreeing on size', () => edit((z) => z.writeUInt32LE(1, 22))],
    ['headers disagreeing on name', () => edit((z) => z.write('M', 30))],
    ['damaged data', () => edit((z) => (z[local + 5]! ^= 0xff))],
    ['a truncated file', () => good.subarray(0, -1)],
    ['a tiny file', () => Buffer.from('PK')],
    ['nothing', () => Buffer.alloc(0)],
  ])('refuses %s', (_, make) => {
    expect(() => readZip(make(), NAME)).toThrow(code('ZIP_UNSAFE'));
  });

  it('refuses unused bytes after the compressed stream, and ZIP64 fields', () => {
    const padded = makeZip(NAME, content, { size: good.length + 6 });
    expect(readZip(padded, NAME)).toEqual(content);
    // The padding is a private extra field at the end of the local header.
    expect(() =>
      readZip(
        edit((z) => z.writeUInt16LE(1, local), padded),
        NAME,
      ),
    ).toThrow();
    expect(() =>
      readZip(
        edit((z) => z.writeUInt16LE(9, local + 2), padded),
        NAME,
      ),
    ).toThrow();
    const packed = good.readUInt32LE(18);
    const at = local + packed;
    const longer = Buffer.concat([good.subarray(0, at), Buffer.alloc(3), good.subarray(at)]);
    longer.writeUInt32LE(packed + 3, 18);
    longer.writeUInt32LE(packed + 3, CENTRAL + 3 + 20);
    longer.writeUInt32LE(CENTRAL + 3, longer.length - 6);
    expect(() => readZip(longer, NAME)).toThrow(code('ZIP_UNSAFE'));
    // The same bytes, not counted as packed data: they belong to no record.
    const gap = Buffer.from(longer);
    gap.writeUInt32LE(packed, 18);
    gap.writeUInt32LE(packed, CENTRAL + 3 + 20);
    expect(() => readZip(gap, NAME)).toThrow(code('ZIP_UNSAFE'));
  });
});

describe('T17 T18 T24 T25 sealing and acceptance', () => {
  const roots: string[] = [];
  const newRoot = () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-')));
    roots.push(root);
    return root;
  };
  afterAll(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
  beforeEach(() => {
    vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
  });
  const archive = smallArchive();
  type Archive = typeof archive;
  async function acquire(
    source: Archive,
    change: (test: ReturnType<typeof prepare>) => void = () => {},
  ) {
    const test = prepare(newRoot(), source);
    change(test);
    expect(await run('fetch', test.host)).toMatchObject({ result: 'ok' });
    return test;
  }
  const repackaged = (map: (file: PlanEntry) => Buffer): Archive => {
    const bodies = new Map<string, Buffer>();
    return { plan: planFor(map, (key, body) => bodies.set(key, body)).plan, bodies };
  };
  const member = (file: PlanEntry) => csv(CANDLE_HEADER, [file.key]);

  it('gives equal content one dataset ID, whatever the time, nonce, tool, Node or packaging', async () => {
    const first = await acquire(archive);
    const a = await run('seal', first.host);
    expect(a).toMatchObject({ result: 'ok', state: 'SEALED' });
    const tool = {
      commit: 'e'.repeat(39) + '2',
      manifestSha256: sha256('t'),
      nodeSha256: sha256('n'),
      nodeVersion: 'v22.0.0',
    };
    const source = repackaged((file) => makeZip(file.member, member(file), { method: 0 }));
    const second = await acquire(source, (test) => {
      test.clock.now += 5 * 86_400_000;
      test.host.tool = () => tool;
      const records = ownerRecords(test.clock.now, source.plan.sha256, {
        tool,
        nonce: sha256('other'),
      });
      writeRecord(test.host, 'terms-acceptance', records.terms);
      writeRecord(test.host, 'environment-attestation', records.environment);
      writeRecord(test.host, 'download-authorization', records.download);
    });
    const b = await run('seal', second.host);
    expect(b['datasetId']).toBe(a['datasetId']);
    expect(b['acquisitionId']).not.toBe(a['acquisitionId']);

    const other = repackaged((file) =>
      makeZip(
        file.member,
        file.key === source.plan.files[0]!.key
          ? Buffer.concat([member(file), Buffer.from('1')])
          : member(file),
      ),
    );
    const c = await run('seal', (await acquire(other)).host);
    expect(c['datasetId']).not.toBe(a['datasetId']);
    expect(a['datasetId']).toMatch(/^b4-binance-um-pilot-[0-9a-f]{64}$/);

    const id = a['acquisitionId'] as string;
    const text = fs.readFileSync(
      path.join(first.host.vaultDir, 'acquisitions', `${id}.json`),
      'utf8',
    );
    const manifest = JSON.parse(text) as AcquisitionManifest;
    expect(manifest.files).toHaveLength(399);
    expect(manifest).toMatchObject({ toolCommit: TOOL.commit, nodeVersion: TOOL.nodeVersion });
    // Sealing twice writes the same record; the nonce can fetch nothing more.
    expect(await run('seal', first.host)).toMatchObject({ acquisitionId: id });
    expect(await run('fetch', first.host)).toMatchObject({ code: 'NONCE_SPENT' });

    const stored = path.join(first.host.vaultDir, 'datasets');
    const contents = fs.readFileSync(path.join(stored, fs.readdirSync(stored)[0]!), 'utf8');
    expect(datasetIdOf(JSON.parse(contents))).toBe(a['datasetId']);
    expect(Object.keys(JSON.parse(contents))).toEqual(['datasetName', 'files', 'schemaVersion']);

    // T23 T24: these tiny files are no candles, so validation fails every gate.
    const v = await run('validate', first.host);
    expect(v).toMatchObject({ result: 'ok', validation: 'FAILED', state: 'VALIDATED_FAILED' });
    expect(await run('validate', first.host)).toMatchObject({ validationId: v['validationId'] });
    const bound = {
      datasetId: a['datasetId'],
      acquisitionId: id,
      validationId: v['validationId'],
      summarySha256: v['summarySha256'],
      acknowledgedWarnings: v['warnings'],
    };
    const accept = async (change: Record<string, unknown>) => {
      writeRecord(
        first.host,
        'dataset-acceptance',
        first.records.acceptance({ ...bound, ...change }),
      );
      return run('accept', first.host);
    };
    expect(await accept({})).toEqual({ result: 'refused', code: 'VALIDATION_FAILED' });
    expect(await accept({ decision: 'REJECTED', acknowledgedWarnings: 0 })).toMatchObject({
      code: 'WARNINGS_NOT_ACKNOWLEDGED',
    });
    expect(await accept({ decision: 'REJECTED', datasetId: c['datasetId'] })).toMatchObject({
      code: 'ACCEPTANCE_MISMATCH',
    });
    expect(await accept({ validationId: sha256('x') })).toMatchObject({ code: 'RECORD_MISSING' });
    expect(await accept({ attestation: 'signed' })).toMatchObject({ code: 'RECORD_INVALID' });
    // F4: neither child writes once its parent is gone.
    const orphaned = async (work: () => Promise<unknown>) => {
      const { ppid } = first.host;
      let asked = 0;
      first.host.ppid = () => (asked++ ? 1 : ppid());
      expect(await work()).toEqual({ result: 'refused', code: 'LOCK_REQUIRED' });
      expect(asked).toBe(2);
      first.host.ppid = ppid;
    };
    fs.rmSync(path.join(first.host.vaultDir, 'reports/full', `${v['validationId']}.json`));
    await orphaned(() => run('validate', first.host));
    expect(fs.readdirSync(path.join(first.host.vaultDir, 'reports/full'))).toEqual([]);
    await run('validate', first.host);
    await orphaned(() => accept({ decision: 'REJECTED' }));
    expect(fs.readdirSync(path.join(first.host.vaultDir, 'acceptances'))).toEqual([]);
    expect(await accept({ decision: 'REJECTED' })).toMatchObject({
      result: 'ok',
      state: 'REJECTED',
      failedValidations: 1,
    });
    // A damaged report is refused, not trusted by its name.
    const report = path.join(first.host.vaultDir, 'reports/full', `${v['validationId']}.json`);
    fs.appendFileSync(report, ' ');
    expect(await accept({ decision: 'REJECTED' })).toMatchObject({ code: 'DIGEST_MISMATCH' });
  });

  it('F6 an acceptance does not outlive a later failed validation', async () => {
    const { host, records } = await acquire(archive);
    const sealed = await run('seal', host);
    const { datasetId, acquisitionId } = sealed;
    const put = (folder: string, value: object) => {
      const text = canonical(value);
      const dir = path.join(host.vaultDir, folder);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(dir, `${sha256(text)}.json`), text, { mode: 0o600 });
      return sha256(text);
    };
    // Validation A, as another reviewed tool would have written it. These tiny files fail for real.
    const common = { datasetId, specSha256: SPEC_SHA256, result: 'PASSED' };
    const validationId = put('reports/full', { ...common, warnings: [] });
    const summarySha256 = put('reports/summary', { ...common, validationId });
    const bound = { datasetId, acquisitionId, validationId, summarySha256 };
    const accept = (change: object = {}) => {
      writeRecord(host, 'dataset-acceptance', records.acceptance({ ...bound, ...change }));
      return run('accept', host);
    };
    const accepted = await accept();
    expect(accepted).toMatchObject({ result: 'ok', state: 'ACCEPTED' });
    expect(await run('seal', host)).toMatchObject({ state: 'ACCEPTED' });

    const other = await accept({ specSha256: sha256('another specification') });
    expect(other).toEqual({ result: 'refused', code: 'RECORD_INVALID' });

    // Records that contradict each other stop a validation before it adds one.
    const full = path.join(host.vaultDir, 'reports/full');
    const stray = put('reports/full', { ...common, warnings: [], extra: 1 });
    expect(await run('validate', host)).toMatchObject({ code: 'INCONSISTENT_RECORDS' });
    expect(fs.readdirSync(full)).toHaveLength(2);
    fs.rmSync(path.join(full, `${stray}.json`));

    // Validation B, by this tool.
    const b = await run('validate', host);
    expect(b).toMatchObject({ validation: 'FAILED', state: 'VALIDATED_FAILED' });
    expect(b['failedValidations']).toBe(1);
    expect(b['validationId']).not.toBe(validationId);
    expect(await run('seal', host)).toMatchObject({ state: 'VALIDATED_FAILED' });
    const acceptances = path.join(host.vaultDir, 'acceptances');
    expect(await accept({ statement: 'again' })).toEqual({
      result: 'refused',
      code: 'VALIDATION_FAILED',
    });
    expect(fs.readdirSync(acceptances)).toEqual([`${accepted['acceptanceId'] as string}.json`]);

    // The owner can always withdraw, and cannot then accept again.
    expect(await accept({ decision: 'REJECTED' })).toMatchObject({ state: 'REJECTED' });
    expect(await accept({ statement: 'again' })).toMatchObject({ code: 'DECISION_CONFLICT' });
    expect(fs.readdirSync(acceptances)).toHaveLength(2);
    expect(fs.readdirSync(full)).toHaveLength(2);
  });

  it('seals nothing partial, damaged or crashed', async () => {
    const test = await acquire(archive);
    const digest = sha256(archive.bodies.get(archive.plan.files[7]!.key)!);
    const file = path.join(test.host.vaultDir, 'objects', digest);
    const bytes = fs.readFileSync(file);
    fs.rmSync(file);
    expect(await run('seal', test.host)).toEqual({ result: 'refused', code: 'DIGEST_MISMATCH' });
    fs.writeFileSync(file, Buffer.concat([bytes, bytes]), { mode: 0o600 });
    expect(await run('seal', test.host)).toEqual({ result: 'refused', code: 'DIGEST_MISMATCH' });
    expect(datasetState(test.host)).toBe('INCOMPLETE');
    fs.writeFileSync(file, bytes);
    const { linkSync } = fs;
    const ids = new Set<unknown>();
    // The first link is the lock itself.
    for (let point = 1; point <= 5; point++) {
      let calls = 0;
      const spy = vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
        if (++calls >= point) throw new Error('crash');
        linkSync(from, to);
      });
      const crashed = await run('seal', test.host);
      spy.mockRestore();
      if (crashed.result === 'ok') ids.add(crashed['acquisitionId']);
    }
    ids.add((await run('seal', test.host))['acquisitionId']);
    expect(ids.size).toBe(1);
    expect(fs.readdirSync(path.join(test.host.vaultDir, 'acquisitions'))).toHaveLength(1);

    // F4: a child whose parent was killed must not write after `recover` has cleared the lock.
    const orphan = await acquire(archive);
    let asked = 0;
    orphan.host.ppid = () => (asked++ ? 1 : orphan.host.pid);
    expect(await run('seal', orphan.host)).toEqual({ result: 'refused', code: 'LOCK_REQUIRED' });
    expect(fs.existsSync(path.join(orphan.host.vaultDir, 'acquisitions'))).toBe(false);
    const { nonce } = orphan.records.download;
    expect(new Ledger(orphan.host, nonce).entries.at(-1)!.type).toBe('SETTLE');

    const partial = prepare(newRoot(), archive);
    const last = archive.plan.files.at(-1)!;
    const original = partial.host.fetch;
    partial.host.fetch = (input, init) =>
      String(input) === zipTarget(last).url
        ? Promise.reject(new Error('dropped'))
        : original(input, init);
    expect(await run('fetch', partial.host)).toMatchObject({ code: 'RETRIES_EXHAUSTED' });
    expect(await run('seal', partial.host)).toEqual({
      result: 'refused',
      code: 'INCOMPLETE',
    });
    expect(sidecarTarget(last).key).toMatch(/\.CHECKSUM$/);
  });
});
