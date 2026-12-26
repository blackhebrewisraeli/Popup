import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSandboxed, run, verifyTool, verifyVolume } from './cli.ts';
import type { CliHost } from './cli.ts';
import { Ledger } from './control.ts';
import { MANIFEST, toolFiles } from './manifest.ts';
import { LIMITS, SYMBOLS, TERMS, loadPlan, sha256 } from './plan.ts';
import type { SymbolName } from './plan.ts';
import {
  CANDLE_HEADER,
  FUNDING_HEADER,
  SYNTHETIC_TERMS,
  csv,
  makeZip,
  minuteCandles,
  ownerRecords,
  planFor,
  realPlanBytes,
  response,
  rowsFor,
  writeRecord,
} from './synthetic.ts';

// The full synthetic rehearsal, for macOS: 399 invented files of exactly the planned sizes, a real
// encrypted image, real flushes, the real sandbox, two SIGKILLs and a resume after each.
//
//   node scripts/track_b/b4/rehearsal.ts <empty folder>
//
// It contacts nothing: replies come from files in that folder. It uses its own image, never the
// owner's vault, and its records say that they are synthetic.

const self = import.meta.filename;
const repository = path.resolve(import.meta.dirname, '../../..');
const [mode, ...rest] = process.argv.slice(2);
const COMMIT = '0123456789'.repeat(4);
const paths = (root: string) => ({
  archive: path.join(root, 'archive'),
  plan: path.join(root, 'plan.json'),
  control: path.join(root, 'control'),
  mount: path.join(root, 'mount'),
  image: path.join(root, 'vault.sparseimage'),
  tool: path.join(root, 'b4-tool', COMMIT),
});
const bodyPath = (root: string, key: string) => path.join(paths(root).archive, sha256(key));

/** One missing minute, 2025-09-10 12:00Z, so that the report has a warning to carry. */
const GAP = { symbol: 'BTCUSDT', month: '2025-09', row: 9 * 1_440 + 720 };

function generate(root: string, symbol: SymbolName) {
  let month = '';
  let minutes: ReturnType<typeof minuteCandles> = [];
  const files = loadPlan(realPlanBytes()).files.filter((file) => file.symbol === symbol);
  for (const file of files.sort((a, b) => (a.month < b.month ? -1 : 1))) {
    if (file.month !== month) minutes = minuteCandles(symbol, (month = file.month));
    let rows = rowsFor(file, minutes);
    if (symbol === GAP.symbol && month === GAP.month && file.dataset === 'klines')
      rows = file.interval === '1m' ? rows.filter((_, index) => index !== GAP.row) : rows;
    const content = csv(file.interval ? CANDLE_HEADER : FUNDING_HEADER, rows);
    fs.writeFileSync(
      bodyPath(root, file.key),
      makeZip(file.member, content, { size: file.zip.bytes }),
    );
  }
}

function rehearsalHost(root: string): CliHost {
  const at = paths(root);
  const killAt = Number(process.env['B4_KILL_AT'] ?? 0);
  let sent = 0;
  return {
    now: Date.now,
    sleep: (ms) =>
      process.env['B4_NO_WAIT'] ? Promise.resolve() : new Promise((done) => setTimeout(done, ms)),
    pid: process.pid,
    pidAlive: (pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    },
    bootId: () => 'rehearsal',
    controlDir: at.control,
    vaultDir: at.mount,
    freeBytes: () => {
      const { bavail, bsize } = fs.statfsSync(root);
      return bavail * bsize;
    },
    volume: () => verifyVolume(at.image, at.mount),
    tool: () => ({
      ...verifyTool(at.tool),
      nodeSha256: sha256(fs.readFileSync(process.execPath)),
      nodeVersion: process.version,
    }),
    async fetch(input, init) {
      const url = String(input);
      const body =
        url === TERMS.url
          ? SYNTHETIC_TERMS
          : fs.readFileSync(bodyPath(root, url.split('.vision/')[1]!));
      const { headers } = response(body);
      if (init?.method === 'HEAD') return new Response(null, { headers });
      const kill = ++sent === killAt;
      let offset = 0;
      const stream = new ReadableStream({
        pull(controller) {
          if (kill && offset > 0) process.kill(process.pid, 'SIGKILL');
          if (offset >= body.length) return controller.close();
          controller.enqueue(new Uint8Array(body.subarray(offset, (offset += 65_536))));
        },
      });
      return new Response(stream, { headers });
    },
    plan: () => {
      const bytes = fs.readFileSync(at.plan);
      return loadPlan(bytes, sha256(bytes));
    },
    sandbox: (command, writable) => runSandboxed([self, 'child', command, root], writable),
    offline: async () => {
      const { requireOffline } = await import('./cli.ts');
      return requireOffline();
    },
  };
}

const measures: Record<string, unknown>[] = [];
function step(root: string, name: string, command: string, env: Record<string, string> = {}) {
  const child = spawnSync('/usr/bin/time', ['-l', process.execPath, self, 'child', command, root], {
    env,
    encoding: 'utf8',
    maxBuffer: 1e8,
  });
  const number = (pattern: RegExp) => Number(pattern.exec(child.stderr)?.[1] ?? NaN);
  measures.push({
    step: name,
    elapsedSeconds: number(/([\d.]+) real/),
    cpuSeconds: number(/([\d.]+) user/) + number(/([\d.]+) sys/),
    peakRssMB: Math.round(number(/(\d+)\s+maximum resident set size/) / 1e6),
  });
  const output = child.stdout.trim() ? JSON.parse(child.stdout) : { killed: true };
  console.log(name, JSON.stringify(output));
  return output;
}
function expect(name: string, actual: Record<string, unknown>, wanted: Record<string, unknown>) {
  for (const [key, value] of Object.entries(wanted))
    if (JSON.stringify(actual[key]) !== JSON.stringify(value))
      throw new Error(`${name}: ${key} is ${JSON.stringify(actual[key])}`);
}

async function rehearse(root: string) {
  if (fs.readdirSync(root).length) throw new Error('use an empty folder');
  const at = paths(root);
  for (const dir of [at.archive, at.control, at.mount]) fs.mkdirSync(dir, { mode: 0o700 });
  const codes = await Promise.all(
    SYMBOLS.map(
      (symbol) =>
        new Promise((done) =>
          spawn(process.execPath, [self, 'generate', symbol, root], { stdio: 'inherit' }).on(
            'exit',
            done,
          ),
        ),
    ),
  );
  if (codes.some((code) => code !== 0)) throw new Error('generation failed');
  const { bytes, plan } = planFor(
    (file) => fs.readFileSync(bodyPath(root, file.key)),
    (key, body) => fs.writeFileSync(bodyPath(root, key), body),
  );
  fs.writeFileSync(at.plan, bytes);
  const planned = plan.files.reduce((sum, file) => sum + file.zip.bytes + file.checksum.bytes, 0);
  if (planned !== 227_674_875 + 36_081) throw new Error('sizes differ from the plan');

  for (const file of [...toolFiles(), MANIFEST]) {
    fs.mkdirSync(path.dirname(path.join(at.tool, file)), { recursive: true });
    fs.copyFileSync(path.join(repository, file), path.join(at.tool, file));
    fs.chmodSync(path.join(at.tool, file), 0o444);
  }
  const pass = { input: 'synthetic rehearsal' };
  const hdiutil = (args: string[], options = {}) => execFileSync('/usr/bin/hdiutil', args, options);
  const image = ['-size', '2g', '-type', 'SPARSE', '-fs', 'APFS', '-volname', 'B4REHEARSAL'];
  hdiutil(['create', ...image, '-encryption', 'AES-256', '-stdinpass', at.image], pass);
  hdiutil(['attach', '-stdinpass', '-nobrowse', '-mountpoint', at.mount, at.image], pass);
  try {
    const { uuid } = verifyVolume(at.image, at.mount);
    for (const wrong of [
      [`${at.image}x`, at.mount],
      [at.image, root],
    ]) {
      let refused = false;
      try {
        verifyVolume(wrong[0]!, wrong[1]!);
      } catch {
        refused = true;
      }
      if (!refused) throw new Error('a wrong volume was accepted');
    }
    const tool = rehearsalHost(root).tool();
    const records = ownerRecords(Date.now(), plan.sha256, { uuid, tool });
    const host = { controlDir: at.control };
    writeRecord(host, 'terms-acceptance', records.terms);
    writeRecord(host, 'environment-attestation', records.environment);
    writeRecord(host, 'download-authorization', records.download);

    expect('kill 1', step(root, 'fetch, killed at request 700', 'fetch', { B4_KILL_AT: '700' }), {
      killed: true,
    });
    expect('locked', step(root, 'fetch while locked', 'fetch'), { code: 'LOCKED' });
    expect('recover 1', step(root, 'recover', 'recover'), { result: 'ok' });
    expect(
      'kill 2',
      step(root, 'fetch resumed, killed at request 50', 'fetch', { B4_KILL_AT: '50' }),
      { killed: true },
    );
    expect('recover 2', step(root, 'recover again', 'recover'), { result: 'ok' });
    const fetched = step(root, 'fetch resumed to the end', 'fetch');
    const used = new Ledger(rehearsalHost(root), records.download.nonce);
    const largest = used.entries.filter(
      (entry) => entry.type === 'RESERVE' && !used.settlements().has(entry.seq),
    );
    const unsettled = largest.reduce(
      (sum, entry) => sum + (entry.type === 'RESERVE' ? entry.bytes : 0),
      0,
    );
    if (largest.length !== 2) throw new Error('two requests should be unsettled');
    expect('fetch', fetched, {
      state: 'DOWNLOADED',
      requests: 801,
      bytes: planned + TERMS.bytes + unsettled,
    });
    const sealed = step(root, 'seal', 'seal');
    expect('seal', sealed, { result: 'ok', state: 'SEALED' });
    const first = step(root, 'validate', 'validate');
    const second = step(root, 'validate again', 'validate');
    expect('validate', first, { validation: 'PASSED', state: 'VALIDATED_PASSED', warnings: 3 });
    expect('same', second, {
      validationId: first.validationId,
      summarySha256: first.summarySha256,
    });
    const accept = (acknowledgedWarnings: number) => {
      const { datasetId, acquisitionId } = sealed;
      const { validationId, summarySha256 } = first;
      const ids = { datasetId, acquisitionId, validationId, summarySha256, acknowledgedWarnings };
      writeRecord(host, 'dataset-acceptance', records.acceptance(ids));
    };
    accept(0);
    expect('unacknowledged', step(root, 'accept without the warnings', 'accept'), {
      code: 'WARNINGS_NOT_ACKNOWLEDGED',
    });
    accept(3);
    expect('accept', step(root, 'accept', 'accept'), { state: 'ACCEPTED' });
    writeRecord(host, 'upstream-check-authorization', records.upstream(sealed.acquisitionId));
    expect(
      'upstream',
      step(root, 'check-upstream, no pauses', 'check-upstream', { B4_NO_WAIT: '1' }),
      { overall: 'UNCHANGED' },
    );

    const summary = fs.readFileSync(
      path.join(at.mount, 'reports/summary', `${first.summarySha256}.json`),
      'utf8',
    );
    fs.writeFileSync(path.join(root, 'summary.json'), summary);
    const stat = fs.statfsSync(at.mount);
    const result = {
      machine: `${os.cpus()[0]!.model}, ${process.platform} ${os.release()}, Node ${process.version}`,
      vaultUsedMB: Math.round(((stat.blocks - stat.bfree) * stat.bsize) / 1e6),
      imageFileMB: Math.round((fs.statSync(at.image).blocks * 512) / 1e6),
      controlKB: Math.round(
        Number(execFileSync('du', ['-sk', at.control], { encoding: 'utf8' }).split('\t')[0]),
      ),
      caps: {
        requests: LIMITS.requests,
        bodyBytes: LIMITS.bodyBytes,
        vaultBytes: LIMITS.vaultBytes,
      },
      measures,
    };
    fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    hdiutil(['detach', at.mount]);
  }
}

if (mode === 'generate') generate(rest[1]!, rest[0] as SymbolName);
else if (mode === 'child') console.log(JSON.stringify(await run(rest[0], rehearsalHost(rest[1]!))));
else if (mode) await rehearse(fs.realpathSync(mode));
