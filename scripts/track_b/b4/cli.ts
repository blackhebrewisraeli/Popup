import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getRecord, listRecords, putRecord, putText, seal } from './archive.ts';
import type { AcquisitionManifest } from './archive.ts';
import {
  Ledger,
  acquireLock,
  checkLocation,
  readAcceptance,
  readAuthorization,
  readEnvironment,
  readOutages,
  readTerms,
  recoverLock,
} from './control.ts';
import type { Host } from './control.ts';
import { LIMITS, PLAN_FILE, Refusal, SPEC_SHA256, loadPlan, sha256 } from './plan.ts';
import type { Plan } from './plan.ts';
import { sealedReader, validate } from './validate.ts';
import type { Report } from './validate.ts';

// acquire.ts, the only module that sends requests, is loaded by `fetch` and `check-upstream` alone.

export type CliHost = Host & {
  plan: () => Plan;
  /** Runs an inner command in a process without network access and returns its output line. */
  sandbox: (command: InnerCommand, writable: string[]) => string;
  /** Refuses unless the network is blocked for this process. */
  offline: () => Promise<void>;
};
export type InnerCommand = 'seal-inner' | 'validate-inner';
export type Output = { result: 'ok' | 'refused' | 'failed'; [field: string]: unknown };

const readable = (host: Host, id: string) => getRecord(host, 'reports/full', id) as Report;

/** Derived from the records that exist, never stored. A rejection or a failure always shows. */
export function datasetState(host: Host) {
  const [acquisitionId] = listRecords(host, 'acquisitions');
  if (!acquisitionId) return 'INCOMPLETE';
  const { datasetId } = getRecord(host, 'acquisitions', acquisitionId) as AcquisitionManifest;
  const decisions = listRecords(host, 'acceptances')
    .map((id) => getRecord(host, 'acceptances', id) as { datasetId: string; decision: string })
    .filter((record) => record.datasetId === datasetId)
    .map((record) => record.decision);
  if (decisions.includes('REJECTED')) return 'REJECTED';
  if (decisions.includes('ACCEPTED')) return 'ACCEPTED';
  const results = listRecords(host, 'reports/full')
    .map((id) => readable(host, id))
    .filter((report) => report.datasetId === datasetId && report['specSha256'] === SPEC_SHA256)
    .map((report) => report.result);
  if (results.includes('FAILED')) return 'VALIDATED_FAILED';
  return results.length ? 'VALIDATED_PASSED' : 'SEALED';
}

/** A vault holds one acquisition; anything else needs the owner. */
function onlyAcquisition(host: Host) {
  const ids = listRecords(host, 'acquisitions');
  if (ids.length !== 1) throw new Refusal(ids.length ? 'AMBIGUOUS_VAULT' : 'INCOMPLETE');
  return ids[0]!;
}

/** The records a download, and sealing it, depend on. */
function downloadRecords(host: CliHost, plan: Plan) {
  const { uuid } = host.volume();
  const terms = readTerms(host);
  const authorization = readAuthorization(host, 'download-399-file-plan', {
    planSha256: plan.sha256,
    termsSha256: terms.sha256,
    volumeUuid: uuid,
  });
  return { uuid, terms, authorization };
}

const inner = (line: string): Output => {
  const output = JSON.parse(line) as Output;
  if (output.result === 'refused') throw new Refusal(String(output['code']));
  if (output.result !== 'ok') throw new Error('inner command failed');
  return output;
};

const commands: Record<string, (host: CliHost) => Promise<Output> | Output> = {
  async fetch(host) {
    host.tool();
    const plan = host.plan();
    const { uuid, authorization } = downloadRecords(host, plan);
    const environment = readEnvironment(host, uuid);
    if (host.freeBytes() < LIMITS.freeBytes) throw new Refusal('DISK_SPACE');
    const { context, download } = await import('./acquire.ts');
    const ledger = new Ledger(host, authorization.value.nonce);
    ledger.start(authorization, environment.sha256, uuid);
    const used = await download(context(host, ledger, authorization.value), plan);
    return { result: 'ok', state: 'DOWNLOADED', ...used };
  },

  seal(host) {
    host.tool();
    // Checked here, because the sandboxed process may start no program to inspect the volume.
    downloadRecords(host, host.plan());
    const output = inner(host.sandbox('seal-inner', [host.controlDir, host.vaultDir]));
    return { ...output, state: datasetState(host) };
  },

  validate(host) {
    host.tool();
    host.volume();
    readTerms(host);
    const acquisitionId = onlyAcquisition(host);
    const reports = path.join(host.vaultDir, 'reports');
    if (!fs.existsSync(reports)) fs.mkdirSync(reports, { mode: 0o700 });
    const earlier = listRecords(host, 'reports/full');
    const startedAt = host.now();
    const output = inner(host.sandbox('validate-inner', [reports]));
    putRecord(host, 'runs', {
      schemaVersion: 'b4-validation-run-v1',
      acquisitionId,
      validationId: output['validationId'],
      earlierValidationIds: earlier.filter((id) => id !== output['validationId']),
      startedAt,
      finishedAt: host.now(),
      nodeVersion: process.version,
    });
    return { ...output, state: datasetState(host) };
  },

  accept(host) {
    host.tool();
    host.volume();
    const { value, sha256: digest } = readAcceptance(host);
    const report = readable(host, value.validationId);
    const summary = getRecord(host, 'reports/summary', value.summarySha256) as {
      validationId: string;
    };
    const acquisition = getRecord(host, 'acquisitions', value.acquisitionId) as AcquisitionManifest;
    if (
      report.datasetId !== value.datasetId ||
      acquisition.datasetId !== value.datasetId ||
      report['specSha256'] !== SPEC_SHA256 ||
      summary.validationId !== value.validationId
    )
      throw new Refusal('ACCEPTANCE_MISMATCH');
    if (value.acknowledgedWarnings !== report.warnings.length)
      throw new Refusal('WARNINGS_NOT_ACKNOWLEDGED');
    if (value.decision === 'ACCEPTED' && report.result !== 'PASSED')
      throw new Refusal('VALIDATION_FAILED');
    const otherFailedValidations = listRecords(host, 'reports/full')
      .map((id) => readable(host, id))
      .filter((other) => other.datasetId === value.datasetId && other.result === 'FAILED');
    const text = fs.readFileSync(path.join(host.controlDir, 'dataset-acceptance.json'), 'utf8');
    if (sha256(text) !== digest) throw new Refusal('RECORD_INVALID');
    return {
      result: 'ok',
      acceptanceId: putText(host, 'acceptances', text),
      otherFailedValidations: otherFailedValidations.length,
      state: datasetState(host),
    };
  },

  async 'check-upstream'(host) {
    host.tool();
    const plan = host.plan();
    const { uuid } = host.volume();
    const authorization = readAuthorization(host, 'head-only-upstream-check', {
      planSha256: plan.sha256,
      termsSha256: readTerms(host).sha256,
      volumeUuid: uuid,
    });
    const acquisitionId = authorization.value.acquisitionId!;
    const acquisition = getRecord(host, 'acquisitions', acquisitionId) as AcquisitionManifest;
    if (acquisition.planSha256 !== plan.sha256) throw new Refusal('RECORD_INVALID');
    const { checkUpstream, context } = await import('./acquire.ts');
    const ledger = new Ledger(host, authorization.value.nonce);
    ledger.start(authorization, authorization.sha256, uuid);
    const found = await checkUpstream(context(host, ledger, authorization.value), acquisition);
    const checkId = putRecord(host, 'upstream', {
      schemaVersion: 'b4-upstream-check-v1',
      acquisitionId,
      ...found,
    });
    const counts: Record<string, number> = {};
    for (const result of Object.values(found.results)) counts[result] = (counts[result] ?? 0) + 1;
    return { result: 'ok', checkId, overall: found.overall, stopped: found.stopped, counts };
  },
};

/** Commands that run only inside the sandbox, under the outer command's lock. */
const innerCommands: Record<InnerCommand, (host: CliHost) => Output> = {
  'seal-inner'(host) {
    // The outer command has checked these records; here only their text and digests are needed.
    const [terms, record] = ['terms-acceptance.json', 'download-authorization.json'].map((name) =>
      fs.readFileSync(path.join(host.controlDir, name)),
    );
    const { nonce } = JSON.parse(record!.toString('utf8')) as { nonce: string };
    const ledger = new Ledger(host, nonce);
    const authorizationSha256 = sha256(record!);
    const [first] = ledger.entries;
    if (first?.type !== 'OPEN' || first.authorizationSha256 !== authorizationSha256)
      throw new Refusal('AUTHORIZATION_REPLAYED');
    const sealed = seal(host, host.plan(), ledger, nonce, {
      termsSha256: sha256(terms!),
      authorizationSha256,
    });
    return { result: 'ok', ...sealed };
  },

  'validate-inner'(host) {
    const { acquisition, read, recheck } = sealedReader(host, onlyAcquisition(host));
    const { report, summary } = validate(host.plan(), acquisition.datasetId, read, {
      toolManifestSha256: host.tool().manifestSha256,
      outages: readOutages(host),
    });
    recheck();
    return {
      result: 'ok',
      datasetId: acquisition.datasetId,
      validationId: putRecord(host, 'reports/full', report),
      summarySha256: putRecord(host, 'reports/summary', summary),
      validation: report.result,
      warnings: report.warnings.length,
    };
  },
};

/** Every output is a fixed set of codes, digests and counts. No message, path or stack. */
export async function run(command: string | undefined, host: CliHost): Promise<Output> {
  try {
    if (command === 'plan') {
      const { sha256: planSha256, files } = host.plan();
      const bytes = files.reduce((sum, file) => sum + file.zip.bytes, 0);
      return { result: 'ok', planSha256, specSha256: SPEC_SHA256, files: files.length, bytes };
    }
    if (command === 'seal-inner' || command === 'validate-inner') {
      await host.offline();
      return innerCommands[command](host);
    }
    if (command !== 'recover' && !Object.hasOwn(commands, command ?? ''))
      throw new Refusal('UNKNOWN_COMMAND');
    checkLocation(host.controlDir);
    if (command === 'recover') {
      host.tool();
      recoverLock(host);
      return { result: 'ok' };
    }
    const release = acquireLock(host);
    try {
      return await commands[command!]!(host);
    } finally {
      release();
    }
  } catch (error) {
    return error instanceof Refusal
      ? { result: 'refused', code: error.code }
      : { result: 'failed', code: 'INTERNAL' };
  }
}

// ---------------------------------------------------------------------------------------------
// The real machine.

const MANIFEST = 'scripts/track_b/b4/TOOL-MANIFEST.sha256';

/** The folder holds the manifest and exactly the files it lists, unchanged and read-only. */
export function verifyTool(root: string) {
  const text = fs.readFileSync(path.join(root, MANIFEST), 'utf8');
  const listed = new Map(
    text
      .trimEnd()
      .split('\n')
      .map((line) => {
        const match = /^([0-9a-f]{64}) {2}([\w./-]+)$/.exec(line);
        if (!match) throw new Refusal('TOOL_CHANGED');
        return [match[2]!, match[1]!];
      }),
  );
  const present = fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((item) => !item.isDirectory());
  for (const item of present) {
    const full = path.join(item.parentPath, item.name);
    const name = path.relative(root, full).split(path.sep).join('/');
    const { mode } = fs.lstatSync(full);
    if (!item.isFile() || (mode & 0o222) !== 0) throw new Refusal('TOOL_CHANGED');
    if (name !== MANIFEST && listed.get(name) !== sha256(fs.readFileSync(full)))
      throw new Refusal('TOOL_CHANGED');
  }
  if (present.length !== listed.size + 1) throw new Refusal('TOOL_CHANGED');
  const commit = path.basename(root);
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Refusal('TOOL_CHANGED');
  return { commit, manifestSha256: sha256(text) };
}

/** No inherited variable (NODE_OPTIONS, proxies, DYLD_*) and no Node option may alter the run. */
export function verifyProcess(env: NodeJS.ProcessEnv, execArgv: string[]) {
  // macOS adds this one to every process that has none.
  const extra = Object.keys(env).filter((name) => name !== '__CF_USER_TEXT_ENCODING');
  if (extra.length || execArgv.length) throw new Refusal('ENVIRONMENT_NOT_EMPTY');
}

const system = (file: string, args: string[], input?: string) =>
  execFileSync(file, args, {
    env: {},
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    ...(input === undefined ? {} : { input }),
  });
const plist = (xml: string) =>
  JSON.parse(system('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], xml));

/** The mount point is backed by exactly this encrypted image, and FileVault is on. */
export function verifyVolume(image: string, mount: string) {
  type Image = {
    'image-path': string;
    'image-encrypted'?: boolean;
    'system-entities'?: { 'mount-point'?: string }[];
  };
  const { images } = plist(system('/usr/bin/hdiutil', ['info', '-plist'])) as { images: Image[] };
  const found = images.filter((item) =>
    item['system-entities']?.some((entity) => entity['mount-point'] === mount),
  );
  if (found.length !== 1 || found[0]!['image-path'] !== image || !found[0]!['image-encrypted'])
    throw new Refusal('VOLUME_REFUSED');
  const info = plist(system('/usr/sbin/diskutil', ['info', '-plist', mount]));
  if (info.MountPoint !== mount || typeof info.VolumeUUID !== 'string')
    throw new Refusal('VOLUME_REFUSED');
  if (!system('/usr/bin/fdesetup', ['status']).startsWith('FileVault is On.'))
    throw new Refusal('VOLUME_REFUSED');
  return { uuid: info.VolumeUUID as string };
}

export const sandboxProfile = (writable: string[]) =>
  [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    `(allow file-write* ${writable.map((dir) => `(subpath ${JSON.stringify(dir)})`).join(' ')} (literal "/dev/null"))`,
  ].join('\n');

export function runSandboxed(argv: string[], writable: string[]): string {
  const child = spawnSync(
    '/usr/bin/sandbox-exec',
    ['-p', sandboxProfile(writable), '/usr/bin/env', '-i', process.execPath, ...argv],
    { env: {}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 },
  );
  const line = child.stdout.trimEnd();
  if (!line.startsWith('{')) throw new Refusal('SANDBOX_FAILED');
  return line;
}

/** Both must be refused by the sandbox itself. A timeout or any other answer is not proof. */
export async function requireOffline() {
  const attempt = (options: net.NetConnectOpts) =>
    new Promise<string>((resolve) => {
      const socket = net.connect(options);
      const finish = (outcome: string) => {
        socket.destroy();
        resolve(outcome);
      };
      socket.on('connect', () => finish('CONNECTED'));
      socket.on('error', (error: NodeJS.ErrnoException) => finish(error.code ?? 'ERROR'));
      socket.setTimeout(2_000, () => finish('TIMEOUT'));
    });
  const outcomes = [
    await attempt({ host: '192.0.2.1', port: 9 }),
    await attempt({ path: '/private/var/run/mDNSResponder' }),
  ];
  if (outcomes.some((outcome) => outcome !== 'EPERM')) throw new Refusal('NETWORK_NOT_BLOCKED');
}

function productionHost(): CliHost {
  if (process.platform !== 'darwin') throw new Refusal('UNSUPPORTED_PLATFORM');
  const restricted = path.join(os.userInfo().homedir, 'popup-restricted');
  const root = path.resolve(import.meta.dirname, '../../..');
  const vaultDir = '/Volumes/PopupB4';
  const controlDir = path.join(restricted, 'b4-control');
  return {
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    pid: process.pid,
    pidAlive(pid) {
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ESRCH';
      }
    },
    bootId: () => system('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid']).trim(),
    controlDir,
    vaultDir,
    freeBytes() {
      const { bavail, bsize } = fs.statfsSync(controlDir);
      return bavail * bsize;
    },
    volume: () => verifyVolume(path.join(restricted, 'b4-vault.sparseimage'), vaultDir),
    tool() {
      verifyProcess(process.env, process.execArgv);
      if (path.dirname(root) !== path.join(restricted, 'b4-tool'))
        throw new Refusal('TOOL_CHANGED');
      const nodeSha256 = sha256(fs.readFileSync(process.execPath));
      return { ...verifyTool(root), nodeSha256, nodeVersion: process.version };
    },
    fetch: globalThis.fetch,
    plan: () => loadPlan(fs.readFileSync(path.join(import.meta.dirname, PLAN_FILE))),
    sandbox: (command, writable) => runSandboxed([import.meta.filename, command], writable),
    offline: requireOffline,
  };
}

export async function main(argv: string[], host: () => CliHost = productionHost) {
  let output: Output;
  try {
    if (argv.length !== 1) throw new Refusal('UNKNOWN_COMMAND');
    output = await run(argv[0], host());
  } catch (error) {
    output = { result: 'refused', code: error instanceof Refusal ? error.code : 'INTERNAL' };
  }
  console.log(JSON.stringify(output));
  return output.result === 'ok' ? 0 : output.result === 'refused' ? 2 : 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = await main(process.argv.slice(2));
