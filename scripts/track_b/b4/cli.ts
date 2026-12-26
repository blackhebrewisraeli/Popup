import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { getAcquisition, getRecord, listRecords, putRecord, putText, seal } from './archive.ts';
import type { AcquisitionManifest } from './archive.ts';
import {
  Ledger,
  acquireLock,
  checkLocation,
  checkVault,
  exact,
  parseAcceptance,
  parseJson,
  readAcceptance,
  readAuthorization,
  readEnvironment,
  readOutages,
  readTerms,
  recoverLock,
  requireParentLock,
} from './control.ts';
import type { Host } from './control.ts';
import { LIMITS, PLAN_FILE, Refusal, SPEC_SHA256, loadPlan, sha256 } from './plan.ts';
import type { Plan } from './plan.ts';
import { sealedReader, validate } from './validate.ts';
import type { Report } from './validate.ts';

// acquire.ts, the only module that sends requests, is loaded by `fetch` and `check-upstream` alone.

export type CliHost = Host & {
  plan: () => Plan;
  /** Runs an inner command in a child process without network access and returns its output line. */
  sandbox: (command: InnerCommand, writable: string[], ticket: string) => string;
  /** What the parent handed to this process, for an inner command. */
  ticket: () => string;
  /** Refuses unless the network is blocked for this process. */
  offline: () => Promise<void>;
};
export type InnerCommand = 'seal-inner' | 'validate-inner' | 'accept-inner' | 'upstream-inner';
export type Output = { result: 'ok' | 'refused' | 'failed'; [field: string]: unknown };

const readable = (host: Host, id: string) => getRecord(host, 'reports/full', id) as Report;

type Summary = { validationId: string; datasetId: string; specSha256: string; result: string };
const inconsistent = (): never => {
  throw new Refusal('INCONSISTENT_RECORDS');
};

/** A vault holds one acquisition; anything else needs the owner. */
function onlyAcquisition(host: Host) {
  const ids = listRecords(host, 'acquisitions');
  if (ids.length !== 1) throw new Refusal(ids.length ? 'AMBIGUOUS_VAULT' : 'INCOMPLETE');
  return ids[0]!;
}

/**
 * Derived from all the records, never stored. Records are named by digest, so nothing here may depend
 * on their order, and none counts as the newest. Under the governing specification:
 *
 * - a rejection always shows, then a failed validation, whatever was accepted before or since;
 * - ACCEPTED needs every validation to have passed and to have an acceptance of its own.
 *
 * Reports and decisions of an earlier specification are kept as history and decide nothing. It opens
 * full reports, so only the sandboxed process calls it.
 */
export function datasetStatus(host: Host) {
  const reports = listRecords(host, 'reports/full').map((id) => ({
    id,
    ...readable(host, id),
  })) as (Report & { id: string })[];
  const decisions = listRecords(host, 'acceptances').map((id) =>
    parseAcceptance(getRecord(host, 'acceptances', id)),
  );
  // Every failure in the vault, those of an earlier specification included.
  const failedValidations = reports.filter(({ result }) => result === 'FAILED').length;
  const status = (state: string) => ({ state, failedValidations });
  if (!listRecords(host, 'acquisitions').length)
    return reports.length || decisions.length ? inconsistent() : status('INCOMPLETE');
  const acquisitionId = onlyAcquisition(host);
  const { datasetId } = getRecord(host, 'acquisitions', acquisitionId) as AcquisitionManifest;

  const summaries = listRecords(host, 'reports/summary').map((id) => ({
    id,
    ...(getRecord(host, 'reports/summary', id) as Summary),
  }));
  const validations = new Map(
    reports
      .filter((report) => report['specSha256'] === SPEC_SHA256)
      .map((report) => {
        const own = summaries.filter(({ validationId }) => validationId === report.id);
        const [summary] = own;
        if (
          report.datasetId !== datasetId ||
          !['PASSED', 'FAILED'].includes(report.result) ||
          own.length !== 1 ||
          summary!.datasetId !== datasetId ||
          summary!.specSha256 !== SPEC_SHA256 ||
          summary!.result !== report.result
        )
          inconsistent();
        const { result, warnings } = report;
        return [report.id, { result, warnings: warnings.length, summarySha256: summary!.id }];
      }),
  );
  const accepted = new Set<string>();
  let rejected = false;
  for (const decision of decisions) {
    if (decision.specSha256 !== SPEC_SHA256) continue;
    const validation = validations.get(decision.validationId);
    if (
      !validation ||
      decision.datasetId !== datasetId ||
      decision.acquisitionId !== acquisitionId ||
      decision.summarySha256 !== validation.summarySha256 ||
      decision.acknowledgedWarnings !== validation.warnings ||
      (decision.decision === 'ACCEPTED' && validation.result !== 'PASSED')
    )
      inconsistent();
    if (decision.decision === 'ACCEPTED') accepted.add(decision.validationId);
    else rejected = true;
  }
  if (rejected) return status('REJECTED');
  if ([...validations.values()].some(({ result }) => result === 'FAILED'))
    return status('VALIDATED_FAILED');
  if (!validations.size) return status('SEALED');
  return status(accepted.size === validations.size ? 'ACCEPTED' : 'VALIDATED_PASSED');
}
export const datasetState = (host: Host) => datasetStatus(host).state;

/** The verified volume, private to this account. */
function openVault(host: CliHost) {
  const { uuid } = host.volume();
  checkVault(host.vaultDir);
  return uuid;
}

/** The records a download, and sealing it, depend on. */
function downloadRecords(host: CliHost, plan: Plan, uuid: string) {
  const terms = readTerms(host);
  const authorization = readAuthorization(host, 'download-399-file-plan', {
    planSha256: plan.sha256,
    termsSha256: terms.sha256,
    volumeUuid: uuid,
  });
  return { terms, authorization };
}

const upstreamRecords = (host: CliHost, plan: Plan, volumeUuid: string) =>
  readAuthorization(host, 'head-only-upstream-check', {
    planSha256: plan.sha256,
    termsSha256: readTerms(host).sha256,
    volumeUuid,
  });

/**
 * Hands an operation to the sandboxed child. The ticket shows that the child was started by the holder
 * of this lock, after its checks, and tells it which volume was verified.
 */
const inner = (
  host: CliHost,
  command: InnerCommand,
  writable: string[],
  ticket: { token: string; volumeUuid: string },
): Output => {
  const output = JSON.parse(host.sandbox(command, writable, JSON.stringify(ticket))) as Output;
  if (output.result === 'refused') throw new Refusal(String(output['code']));
  if (output.result !== 'ok') throw new Error('inner command failed');
  return output;
};

/** A folder the child may write to must exist before it starts. */
function folder(host: CliHost, name: string) {
  const dir = path.join(host.vaultDir, name);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

/** Run by the launching process, which holds the lock. None of them opens a full report. */
const commands: Record<string, (host: CliHost, token: string) => Promise<Output> | Output> = {
  async fetch(host) {
    host.tool();
    const plan = host.plan();
    const uuid = openVault(host);
    const { authorization } = downloadRecords(host, plan, uuid);
    const environment = readEnvironment(host, uuid);
    if (host.freeBytes() < LIMITS.freeBytes) throw new Refusal('DISK_SPACE');
    const { context, download } = await import('./acquire.ts');
    const ledger = new Ledger(host, authorization.value.nonce);
    ledger.start(authorization, environment.sha256, uuid);
    const used = await download(context(host, ledger, authorization.value), plan);
    return { result: 'ok', state: 'DOWNLOADED', ...used };
  },

  seal(host, token) {
    host.tool();
    // Checked here, because the sandboxed process may start no program to inspect the volume.
    const volumeUuid = openVault(host);
    downloadRecords(host, host.plan(), volumeUuid);
    const writable = [host.controlDir, host.vaultDir];
    return inner(host, 'seal-inner', writable, { token, volumeUuid });
  },

  validate(host, token) {
    host.tool();
    const volumeUuid = openVault(host);
    readTerms(host);
    const acquisitionId = onlyAcquisition(host);
    const reports = folder(host, 'reports');
    const earlier = listRecords(host, 'reports/full');
    const startedAt = host.now();
    const output = inner(host, 'validate-inner', [reports], { token, volumeUuid });
    putRecord(host, 'runs', {
      schemaVersion: 'b4-validation-run-v1',
      acquisitionId,
      validationId: output['validationId'],
      earlierValidationIds: earlier.filter((id) => id !== output['validationId']),
      startedAt,
      finishedAt: host.now(),
      nodeVersion: process.version,
    });
    return output;
  },

  accept(host, token) {
    host.tool();
    const volumeUuid = openVault(host);
    readTerms(host);
    const acceptances = folder(host, 'acceptances');
    return inner(host, 'accept-inner', [acceptances], { token, volumeUuid });
  },

  async 'check-upstream'(host, token) {
    host.tool();
    const plan = host.plan();
    const uuid = openVault(host);
    const authorization = upstreamRecords(host, plan, uuid);
    // The stored acquisition is compared with the plan in the sandbox. This process, which uses the
    // network, never opens it and sends nothing unless it matched.
    const { acquisitionId } = inner(host, 'upstream-inner', [], { token, volumeUuid: uuid });
    const { checkUpstream, context } = await import('./acquire.ts');
    const ledger = new Ledger(host, authorization.value.nonce);
    ledger.start(authorization, authorization.sha256, uuid);
    const found = await checkUpstream(context(host, ledger, authorization.value), plan);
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

type Admission = { volumeUuid: string; confirm: () => void };

/**
 * Every check an inner command can make for itself, so that starting one directly gains nothing: the
 * control folder, the tool and environment, the parent's lock and ticket, the vault's permissions and
 * the owner's terms record. Network denial is one more control, not a replacement for these.
 */
function admit(host: CliHost, command: InnerCommand): Admission {
  checkLocation(host.controlDir);
  host.tool();
  let volumeUuid = '';
  const confirm = requireParentLock(host, OUTER[command], () => {
    const isText = (value: unknown) => typeof value === 'string';
    const ticket = exact(parseJson(host.ticket()), { token: isText, volumeUuid: isText });
    volumeUuid = ticket['volumeUuid'] as string;
    return ticket['token'] as string;
  });
  checkVault(host.vaultDir);
  readTerms(host);
  return { volumeUuid, confirm };
}

const OUTER: Record<InnerCommand, string> = {
  'seal-inner': 'seal',
  'validate-inner': 'validate',
  'accept-inner': 'accept',
  'upstream-inner': 'check-upstream',
};

/** Commands that run only inside the sandbox, as the child of the matching outer command. */
const innerCommands: Record<InnerCommand, (host: CliHost, admission: Admission) => Output> = {
  'seal-inner'(host, { volumeUuid, confirm }) {
    const plan = host.plan();
    const { terms, authorization } = downloadRecords(host, plan, volumeUuid);
    const { nonce } = authorization.value;
    const ledger = new Ledger(host, nonce);
    const [first] = ledger.entries;
    if (first?.type !== 'OPEN' || first.authorizationSha256 !== authorization.sha256)
      throw new Refusal('AUTHORIZATION_REPLAYED');
    const records = { termsSha256: terms.sha256, authorizationSha256: authorization.sha256 };
    const sealed = seal(host, plan, ledger, nonce, records, confirm);
    return { result: 'ok', ...sealed, state: datasetState(host) };
  },

  'validate-inner'(host, { confirm }) {
    const plan = host.plan();
    datasetStatus(host); // Inconsistent records are refused before anything is added to them.
    const { acquisition, read, recheck } = sealedReader(host, plan, onlyAcquisition(host));
    const { report, summary } = validate(plan, acquisition.datasetId, read, {
      toolManifestSha256: host.tool().manifestSha256,
      outages: readOutages(host),
    });
    recheck();
    confirm();
    // The summary first: a crash between the two then leaves no report without one.
    const summarySha256 = putRecord(host, 'reports/summary', summary);
    return {
      result: 'ok',
      datasetId: acquisition.datasetId,
      validationId: putRecord(host, 'reports/full', report),
      summarySha256,
      validation: report.result,
      warnings: report.warnings.length,
      ...datasetStatus(host),
    };
  },

  'accept-inner'(host, { confirm }) {
    const { value, sha256: digest } = readAcceptance(host);
    const report = readable(host, value.validationId);
    const summary = getRecord(host, 'reports/summary', value.summarySha256) as {
      validationId: string;
    };
    const acquisition = getAcquisition(host, host.plan(), value.acquisitionId);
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
    // An acceptance that could have no effect is refused. A rejection is always taken, also as the
    // withdrawal of an acceptance.
    const { state } = datasetStatus(host);
    if (value.decision === 'ACCEPTED' && state === 'VALIDATED_FAILED')
      throw new Refusal('VALIDATION_FAILED');
    if (value.decision === 'ACCEPTED' && state === 'REJECTED')
      throw new Refusal('DECISION_CONFLICT');
    const text = fs.readFileSync(path.join(host.controlDir, 'dataset-acceptance.json'), 'utf8');
    if (sha256(text) !== digest) throw new Refusal('RECORD_INVALID');
    confirm();
    const acceptanceId = putText(host, 'acceptances', text);
    return { result: 'ok', acceptanceId, ...datasetStatus(host) };
  },

  'upstream-inner'(host, { volumeUuid }) {
    const plan = host.plan();
    const { acquisitionId } = upstreamRecords(host, plan, volumeUuid).value;
    getAcquisition(host, plan, acquisitionId!);
    return { result: 'ok', acquisitionId };
  },
};

export const runInner = (command: InnerCommand, host: CliHost) =>
  innerCommands[command](host, admit(host, command));

/** Every output is a fixed set of codes, digests and counts. No message, path or stack. */
export async function run(command: string | undefined, host: CliHost): Promise<Output> {
  try {
    if (command === 'plan') {
      const { sha256: planSha256, files } = host.plan();
      const bytes = files.reduce((sum, file) => sum + file.zip.bytes, 0);
      return { result: 'ok', planSha256, specSha256: SPEC_SHA256, files: files.length, bytes };
    }
    if (Object.hasOwn(innerCommands, command ?? '')) {
      await host.offline();
      return runInner(command as InnerCommand, host);
    }
    if (command !== 'recover' && !Object.hasOwn(commands, command ?? ''))
      throw new Refusal('UNKNOWN_COMMAND');
    checkLocation(host.controlDir);
    if (command === 'recover') {
      host.tool();
      recoverLock(host);
      return { result: 'ok' };
    }
    const { token, release } = acquireLock(host, command!);
    try {
      return await commands[command!]!(host, token);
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

/**
 * The mount point is backed by exactly this encrypted image, FileVault is on, and the volume honours
 * ownership. macOS mounts an image without that by default, and then every local account passes as the
 * owner of every file, whatever the permissions say.
 */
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
  const { uid, mode } = fs.lstatSync(image);
  // An access list could still let another account in.
  const lists = system('/bin/ls', ['-lde', mount, image, path.dirname(image)]);
  if (
    info.GlobalPermissionsEnabled !== true ||
    uid !== process.getuid!() ||
    (mode & 0o077) !== 0 ||
    /^ \d+: .* allow /m.test(lists)
  )
    throw new Refusal('VAULT_NOT_PRIVATE');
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

export function runSandboxed(argv: string[], writable: string[], input = ''): string {
  const child = spawnSync(
    '/usr/bin/sandbox-exec',
    ['-p', sandboxProfile(writable), '/usr/bin/env', '-i', process.execPath, ...argv],
    { env: {}, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 },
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
    ppid: () => process.ppid,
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
    sandbox: (command, writable, ticket) =>
      runSandboxed([import.meta.filename, command], writable, ticket),
    ticket: () => fs.readFileSync(0, 'utf8'),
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
