import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Ledger,
  acquireLock,
  canonical,
  checkLocation,
  parseJson,
  readAuthorization,
  readEnvironment,
  readOutages,
  readTerms,
  recoverLock,
  writeOnce,
} from './control.ts';
import type { Host } from './control.ts';
import { run } from './cli.ts';
import { LIMITS, sha256 } from './plan.ts';
import { UUID, prepare, smallArchive, writeRecord } from './synthetic.ts';

const archive = smallArchive();
let root: string;
let test: ReturnType<typeof prepare>;
let host: ReturnType<typeof prepare>['host'];
beforeEach(() => {
  // cli.test.ts observes the real flush; the order of calls is checked below.
  vi.spyOn(fs, 'fsyncSync').mockImplementation(() => undefined);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'b4-')));
  test = prepare(root, archive);
  host = test.host;
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const code = (value: string) => expect.objectContaining({ code: value });

describe('canonical JSON', () => {
  it('sorts keys by code point and refuses fractions, other values and repeated keys', () => {
    expect(canonical({ b: 1, B: [true, null], a: 'é' })).toBe('{"B":[true,null],"a":"é","b":1}');
    for (const bad of [1.5, NaN, 2 ** 60, undefined, { é: 1 }, 1n])
      expect(() => canonical(bad)).toThrow(code('NOT_CANONICAL'));
    expect(parseJson('{"a":"x\\":","b":{"a":1}}')).toEqual({ a: 'x":', b: { a: 1 } });
    for (const bad of ['{"a":1,"a":1}', '{"b":{"a":1,"a" :2}}', '{'])
      expect(() => parseJson(bad)).toThrow(code('RECORD_INVALID'));
  });
});

describe('T02 T03 T39 owner records make no request unless every field is right', () => {
  const refused = async (expected: string) => {
    expect(await run('fetch', host)).toEqual({ result: 'refused', code: expected });
    expect(test.requests).toHaveLength(0);
    expect(fs.existsSync(path.join(host.controlDir, 'ledger'))).toBe(false);
  };
  type Edit = (record: Record<string, unknown>) => void;
  const drop =
    (name: string): Edit =>
    (record) =>
      delete record[name];
  const put =
    (name: string, value: unknown): Edit =>
    (record) =>
      (record[name] = value);

  it.each([
    ['missing', drop('nonce')],
    ['extra', put('extra', 1)],
    ['abbreviated digest', put('planSha256', '629fad1a')],
    ['placeholder', put('authorizedBy', '...')],
    ['repeated-character nonce', put('nonce', '0'.repeat(64))],
    ['another plan', put('planSha256', sha256('other'))],
    ['another specification', put('specSha256', sha256('other'))],
    ['other terms', put('termsAcceptanceSha256', sha256('other'))],
    ['another tool commit', put('toolCommit', 'd'.repeat(40))],
    ['another tool manifest', put('toolManifestSha256', sha256('other'))],
    ['another Node', put('nodeSha256', sha256('other'))],
    ['another vault', put('vaultUuid', UUID.replace('B4B4', 'B4B5'))],
    ['a higher request cap', put('maxRequests', 841)],
    ['a higher byte cap', put('maxBodyBytes', 250_000_001)],
    ['another purpose', put('purpose', 'head-only-upstream-check')],
    ['more than 72 hours', put('expiresAt', '2027-01-04T00:00:01Z')],
    ['an end before its start', put('expiresAt', '2026-12-31T00:00:00Z')],
    [
      'terms confirmed in the future',
      put('otherTermsConfirmedUnchangedAt', '2027-01-02T00:00:00Z'),
    ],
    ['a claimed signature', put('attestation', 'signed')],
  ])('authorization: %s', async (_, edit) => {
    const record = { ...test.records.download } as Record<string, unknown>;
    edit(record);
    writeRecord(host, 'download-authorization', record);
    await refused('RECORD_INVALID');
  });

  it.each([0, 1, 2])('terms: document %i missing', async (index) => {
    const { terms } = test.records;
    writeRecord(host, 'terms-acceptance', {
      ...terms,
      documents: terms.documents.filter((_, i) => i !== index),
    });
    await refused('TERMS_NOT_ACCEPTED');
  });
  it.each([
    ['another dataset-terms digest', 0, 'TERMS_NOT_ACCEPTED'],
    ['one digest used twice', 2, 'TERMS_NOT_ACCEPTED'],
  ])('terms: %s', async (_, index, expected) => {
    const { terms } = test.records;
    const documents = terms.documents.map((d) => ({ ...d }));
    documents[index]!.sha256 = index ? documents[1]!.sha256 : sha256('other');
    writeRecord(host, 'terms-acceptance', { ...terms, documents });
    await refused(expected);
  });
  it('terms: missing, commercial, signed or dated in the future', async () => {
    const { terms } = test.records;
    for (const [change, expected] of [
      [{ use: 'commercial' }, 'RECORD_INVALID'],
      [{ aiProcessing: 'full' }, 'RECORD_INVALID'],
      [{ attestation: 'signature' }, 'RECORD_INVALID'],
      [{ acceptedAt: '2027-01-02T00:00:00Z' }, 'TERMS_NOT_ACCEPTED'],
    ] as const) {
      writeRecord(host, 'terms-acceptance', { ...terms, ...change });
      await refused(expected);
    }
    fs.rmSync(path.join(host.controlDir, 'terms-acceptance.json'));
    await refused('RECORD_MISSING');
    expect(readTerms).toBeTypeOf('function');
  });

  it('environment: stale, from the future, another volume, incomplete or not verified', async () => {
    const { environment } = test.records;
    const { separateAccountWithoutAiTools: _, ...incomplete } = environment.checks;
    for (const [change, expected] of [
      [{ checkedAt: '2026-12-30T23:59:59Z' }, 'ENVIRONMENT_NOT_VERIFIED'],
      [{ checkedAt: '2027-01-01T00:00:01Z' }, 'ENVIRONMENT_NOT_VERIFIED'],
      [{ volumeUuid: UUID.replace('B4B4', 'B4B5') }, 'ENVIRONMENT_NOT_VERIFIED'],
      [{ checks: incomplete }, 'RECORD_INVALID'],
      [{ checks: { ...environment.checks, fileVault: 'not verified' } }, 'RECORD_INVALID'],
    ] as const) {
      writeRecord(host, 'environment-attestation', { ...environment, ...change });
      await refused(expected);
    }
    writeRecord(host, 'environment-attestation', {
      ...environment,
      checkedAt: '2026-12-31T00:00:00Z',
    });
    expect(readEnvironment(host, UUID).value).toBeNull();
  });

  it('needs 10 GB of free disk', async () => {
    host.freeBytes = () => 9_999_999_999;
    await refused('DISK_SPACE');
  });
});

describe('outage register', () => {
  const entry = {
    symbol: 'ALL',
    startUtc: '2026-01-01T00:00:00Z',
    endUtc: '2026-01-01T01:00:00Z',
    noticeUrl: 'https://www.binance.com/en/support/announcement/synthetic',
    noticeSha256: sha256('synthetic notice'),
    approvedBy: 'synthetic test',
  };
  const write = (item: object) =>
    writeRecord(host, 'outage-register', {
      schemaVersion: 'b4-outage-register-v1',
      entries: [item],
    });
  it('is empty by default and accepts only a dated official notice', () => {
    expect(readOutages(host).value).toEqual([]);
    write(entry);
    expect(readOutages(host).value).toEqual([
      { symbol: 'ALL', start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 0, 1, 1) },
    ]);
    for (const change of [
      { noticeUrl: 'https://binance.com.evil.test/x' },
      { noticeSha256: '' },
      { endUtc: entry.startUtc },
    ]) {
      write({ ...entry, ...change });
      expect(() => readOutages(host)).toThrow(code('RECORD_INVALID'));
    }
  });
});

describe('T21 location', () => {
  it('refuses repositories, sync folders, links, open permissions and other owners', () => {
    const make = (...parts: string[]) => {
      const dir = path.join(root, ...parts);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      return dir;
    };
    expect(() => checkLocation(host.controlDir)).not.toThrow();
    fs.symlinkSync(host.controlDir, path.join(root, 'link'));
    const repository = make('repo', 'inside');
    make('repo', '.git');
    const open = make('open');
    fs.chmodSync(open, 0o750);
    for (const dir of [
      path.join(root, 'link'),
      repository,
      open,
      make('Desktop', 'x'),
      make('Documents', 'x'),
      make('Downloads', 'x'),
      make('Library', 'CloudStorage', 'x'),
      make('Library', 'Mobile Documents', 'x'),
      make('.zerochart-reports', 'x'),
      path.join(root, 'absent'),
      `${root}/open/../control`,
      'relative',
    ])
      expect(() => checkLocation(dir), dir).toThrow(code('LOCATION_REFUSED'));
    expect(() => checkLocation(host.controlDir, 1)).toThrow(code('LOCATION_REFUSED'));
  });
});

describe('T33 lock', () => {
  it('has one holder, and only a dead one can be recovered', async () => {
    const { release } = acquireLock(host, 'seal');
    expect(await run('fetch', host)).toEqual({ result: 'refused', code: 'LOCKED' });
    host.pidAlive = () => true;
    expect(() => recoverLock(host)).toThrow(code('LOCK_HOLDER_ALIVE'));
    release();
    expect(() => recoverLock(host)).toThrow(code('NOT_LOCKED'));

    acquireLock(host, 'seal');
    const later: Host = { ...host, bootId: () => 'after a restart' };
    recoverLock(later); // The same process number is alive, but in another boot.
    expect(fs.readdirSync(path.join(host.controlDir, 'recovered'))).toHaveLength(1);
    acquireLock(host, 'seal').release();
  });

  it('refuses a second recovery of one lock, so it can never remove a newer lock', () => {
    acquireLock(host, 'seal');
    const lock = path.join(host.controlDir, 'acquire.lock');
    const bytes = fs.readFileSync(lock);
    recoverLock(host);
    fs.writeFileSync(lock, bytes);
    expect(() => recoverLock(host)).toThrow(code('RECOVERY_INCOMPLETE'));
    expect(fs.existsSync(lock)).toBe(true);
  });

  it('gives two simultaneous starts one winner', async () => {
    host.fetch = async () => new Response(null, { status: 403 });
    const results = await Promise.all([run('fetch', host), run('fetch', host)]);
    expect(results.map((result) => result['code']).sort()).toEqual(['BLOCKED', 'LOCKED']);
  });
});

describe('T25 T42 immutable files', () => {
  it('never overwrites, and leaves no temporary file', () => {
    expect(writeOnce(root, 'a', 'one')).toBe('new');
    expect(writeOnce(root, 'a', 'one')).toBe('same');
    expect(() => writeOnce(root, 'a', 'two')).toThrow(code('WOULD_OVERWRITE'));
    expect(fs.readFileSync(path.join(root, 'a'), 'utf8')).toBe('one');
    expect(fs.readdirSync(root).filter((name) => name.startsWith('.tmp-'))).toEqual([]);
    expect(fs.statSync(path.join(root, 'a')).mode & 0o777).toBe(0o600);
  });

  it('flushes the file before publishing it and the folder after', () => {
    const calls: string[] = [];
    const { linkSync } = fs;
    vi.spyOn(fs, 'fsyncSync').mockImplementation((fd) => {
      calls.push(fs.fstatSync(fd).isDirectory() ? 'sync folder' : 'sync file');
    });
    vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
      calls.push('publish');
      linkSync(from, to);
    });
    writeOnce(root, 'b', 'x');
    expect(calls).toEqual(['sync file', 'publish', 'sync folder']);
  });
});

describe('T32 T34 ledger tail, checkpoints and replay', () => {
  const NONCE = 'a1'.repeat(32);
  const reserve = { type: 'RESERVE', key: 'k', method: 'GET', bytes: 100 } as const;
  const settled = {
    ...({ type: 'SETTLE', reserve: 2, outcome: 'OK', code: '200', terminal: false } as const),
    ...{ delivered: 100, sha256: null, etag: null, lastModified: null },
  };
  const authorization = () =>
    readAuthorization(host, 'download-399-file-plan', {
      planSha256: archive.plan.sha256,
      termsSha256: readTerms(host).sha256,
      volumeUuid: UUID,
    });
  const open = () => new Ledger(host, NONCE);
  const files = () => {
    const dir = path.join(host.controlDir, 'ledger', NONCE);
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
  };
  const control = () => path.join(host.controlDir, 'ledger', `${NONCE}.checkpoint.json`);
  const vault = () => path.join(host.vaultDir, 'checkpoints', `${NONCE}.json`);
  const nonce = () => path.join(host.controlDir, 'nonces', `${NONCE}.json`);

  beforeEach(() => {
    writeRecord(host, 'download-authorization', { ...test.records.download, nonce: NONCE });
    const ledger = open();
    ledger.start(authorization(), sha256('environment'), UUID);
    ledger.append(reserve);
    ledger.append(settled);
  });

  it('reopens unchanged', () => {
    expect(open().used()).toEqual({ requests: 1, bytes: 100 });
    expect(open().stopped()).toBeNull();
  });

  const start = () => open().start(authorization(), sha256('environment'), UUID);

  it('F2 charges the whole allowance for a GET without a settlement, and stops for good', () => {
    open().append(reserve);
    expect(open().used()).toEqual({ requests: 2, bytes: 100 + LIMITS.bodyBytes });
    expect(open().stopped()).toBe('UNRECONCILED');
    expect(start).toThrow(code('UNRECONCILED'));
    expect(() => open().append(reserve)).toThrow(code('UNRECONCILED'));
  });

  it.each([true, null])('F1 stops at a settlement whose terminal flag is %s', (terminal) => {
    open().append(reserve);
    const last = { ...settled, reserve: 4, outcome: 'FAILED', code: 'BLOCKED' } as const;
    open().append({ ...last, terminal: terminal as boolean });
    expect(open().entries.some(({ type }) => type === 'SPENT')).toBe(false);
    expect(open().stopped()).toBe('NONCE_SPENT');
    expect(start).toThrow(code('NONCE_SPENT'));
    expect(() => open().append(reserve)).toThrow(code('NONCE_SPENT'));
  });

  it('accepts no reservation after sealing', () => {
    open().append({ type: 'SEAL' });
    expect(() => open().append(reserve)).toThrow(code('NONCE_SPENT'));
  });

  const damage: [string, () => void][] = [
    ['the last entry is missing', () => fs.rmSync(files().at(-1)!)],
    [
      'the last two entries are missing',
      () =>
        files()
          .slice(-2)
          .forEach((file) => fs.rmSync(file)),
    ],
    ['every entry is missing', () => files().forEach((file) => fs.rmSync(file))],
    ['the last entry is torn', () => fs.truncateSync(files().at(-1)!, 40)],
    ['the last entry is empty', () => fs.truncateSync(files().at(-1)!, 0)],
    ['a middle entry is missing', () => fs.rmSync(files()[1]!)],
    [
      'an entry was edited',
      () => {
        const file = files().at(-1)!;
        const text = fs.readFileSync(file, 'utf8');
        fs.writeFileSync(file, text.replace('"delivered":100', '"delivered":1'));
      },
    ],
    [
      'an entry before the last was edited',
      () => {
        const file = files().at(-2)!;
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"bytes":100', '"bytes":1'));
      },
    ],
    ['the control checkpoint is missing', () => fs.rmSync(control())],
    ['the vault checkpoint is missing', () => fs.rmSync(vault())],
    ['a checkpoint is torn', () => fs.truncateSync(control(), 10)],
    ['the nonce is missing', () => fs.rmSync(nonce())],
    [
      'a foreign file is present',
      () => fs.writeFileSync(path.join(path.dirname(files()[0]!), 'x'), ''),
    ],
  ];
  it.each(damage)('fails closed when %s', (_, act) => {
    act();
    expect(open).toThrow(code('LEDGER_DAMAGED'));
  });

  it('fails closed on an older copy of either folder', () => {
    for (const folder of ['controlDir', 'vaultDir'] as const) {
      const copy = path.join(root, `copy-${folder}`);
      fs.cpSync(host[folder], copy, { recursive: true });
      const ledger = open();
      const note = { type: 'RESUME', environmentSha256: sha256('environment') } as const;
      ledger.append(note);
      ledger.append(note);
      const current = path.join(root, `current-${folder}`);
      fs.renameSync(host[folder], current);
      fs.renameSync(copy, host[folder]);
      expect(open, folder).toThrow(code('LEDGER_DAMAGED'));
      fs.rmSync(host[folder], { recursive: true });
      fs.renameSync(current, host[folder]);
      expect(open, folder).not.toThrow();
    }
  });

  it('accepts exactly the states a crash can leave, and repairs the checkpoints', () => {
    const [oldControl, oldVault] = [control(), vault()].map((file) => fs.readFileSync(file));
    open().append(reserve);
    fs.writeFileSync(vault(), oldVault!);
    expect(open).not.toThrow();
    expect(fs.readFileSync(vault())).toEqual(fs.readFileSync(control()));
    fs.writeFileSync(control(), oldControl!);
    fs.writeFileSync(vault(), oldVault!);
    expect(open().used().requests).toBe(2);
    expect(fs.readFileSync(control())).not.toEqual(oldControl);
  });

  it('does not detect matching old copies of both folders: the stated limit', () => {
    const copy = path.join(root, 'both');
    for (const name of ['control', 'vault'])
      fs.cpSync(path.join(root, name), path.join(copy, name), { recursive: true });
    open().append(reserve);
    for (const name of ['control', 'vault']) {
      fs.rmSync(path.join(root, name), { recursive: true });
      fs.renameSync(path.join(copy, name), path.join(root, name));
    }
    expect(open().used().requests).toBe(1);
  });

  it('binds a nonce to one authorization and refuses it once spent', () => {
    writeRecord(host, 'download-authorization', {
      ...test.records.download,
      nonce: NONCE,
      authorizedBy: 'someone else',
    });
    expect(() => open().start(authorization(), sha256('environment'), UUID)).toThrow(
      code('AUTHORIZATION_REPLAYED'),
    );
    writeRecord(host, 'download-authorization', { ...test.records.download, nonce: NONCE });
    open().append({ type: 'SPENT', code: 'BLOCKED' });
    expect(() => open().start(authorization(), sha256('environment'), UUID)).toThrow(
      code('NONCE_SPENT'),
    );
  });

  it('binds the first entry too, when a crash came before the nonce marker', () => {
    const nonceB = 'b2'.repeat(32);
    const write = (authorizedBy: string) =>
      writeRecord(host, 'download-authorization', {
        ...test.records.download,
        nonce: nonceB,
        authorizedBy,
      });
    write('first');
    const ledger = new Ledger(host, nonceB);
    ledger.append({
      type: 'OPEN',
      authorizationSha256: authorization().sha256,
      environmentSha256: sha256('e'),
    });
    write('second');
    const again = () => new Ledger(host, nonceB).start(authorization(), sha256('e'), UUID);
    expect(again).toThrow(code('AUTHORIZATION_REPLAYED'));
    write('first');
    expect(again).not.toThrow();
  });

  it('refuses a clock that went backwards', () => {
    test.clock.now -= 1;
    expect(() => open().append(reserve)).toThrow(code('CLOCK_REGRESSED'));
  });
});
