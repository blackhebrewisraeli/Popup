import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  captureBtcusdtLiveSnapshot,
  type DataOrigin,
  liveSnapshotIntact,
} from './binanceLiveCapture.ts';
import { createBinancePublicRestTransport, type Fetch } from './binanceRestTransport.ts';

// B2.3 one-shot live capture command, disabled by default. It sends no request unless it is run
// with --once, its release verifies against MANIFEST.sha256, no block or cooldown is recorded, and
// it finds an owner-issued authorization bound to this release and this host, which it consumes
// before the first request. The contract is docs/track-b/b2-live-capture.md.

export const AUTHORIZATION_PURPOSE = 'b2.3-one-shot-capture';
export const EXIT = Object.freeze({ complete: 0, incomplete: 1, refused: 2, usage: 64 });
const MANIFEST = 'MANIFEST.sha256';
const MAX_AUTHORIZATION_WINDOW_MS = 24 * 60 * 60 * 1000;
// The least time to wait after a rate limit, whatever Retry-After says; longer if it asks.
const MIN_COOLDOWN_SECONDS: Readonly<Record<number, number>> = Object.freeze({
  418: 86_400,
  429: 3_600,
});
const HEX = (length: number) => new RegExp(`^[0-9a-f]{${length}}$`);
const UTC_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const AUTHORIZATION_KEYS = [
  'version',
  'purpose',
  'nonce',
  'releaseCommit',
  'manifestSha256',
  'machineId',
  'notBefore',
  'notAfter',
];

class Refusal extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

export type CliDeps = {
  argv: string[];
  /** Injected only by tests: the data are then recorded as `simulated`. */
  fetch?: Fetch;
  now?: () => number;
  monotonicNow?: () => number;
  machineIdPath?: string;
  processUid?: number;
  /** The account that issues authorizations: root on the host unless a test injects another. */
  issuerUid?: number;
  nodeVersion?: string;
  selfPath?: string;
  stdout?: (line: string) => void;
};

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

/** A regular file, opened without following a final symlink, of at most `maxBytes`. */
function readSmall(path: string, maxBytes: number, subject: string) {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    throw new Refusal(`${subject}_${errorCode(error) === 'ENOENT' ? 'MISSING' : 'UNREADABLE'}`);
  }
  try {
    const stat: Stats = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) throw new Refusal(`${subject}_UNREADABLE`);
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const read = readSync(fd, bytes, offset, stat.size - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    if (offset !== stat.size) throw new Refusal(`${subject}_UNREADABLE`);
    return { bytes, stat };
  } finally {
    closeSync(fd);
  }
}

/** The release's commit and manifest digest, once every file matches the manifest exactly. */
function verifyRelease(release: string, self: string) {
  try {
    return checkRelease(release, self);
  } catch (error) {
    if (error instanceof Refusal) throw new Refusal('RELEASE_UNVERIFIED');
    throw error;
  }
}

function checkRelease(release: string, self: string) {
  let root: string;
  try {
    root = realpathSync(release);
  } catch {
    throw new Refusal('RELEASE_UNVERIFIED');
  }
  const manifest = readSmall(join(root, MANIFEST), 64 * 1024, 'RELEASE').bytes;
  const listed = new Map<string, string>();
  let previous = '';
  for (const line of manifest.toString('utf8').split('\n')) {
    if (line === '') continue;
    const match = /^([0-9a-f]{64}) {2}([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/.exec(line);
    const path = match?.[2];
    if (!match || !path || path.split('/').includes('..') || path <= previous)
      throw new Refusal('RELEASE_UNVERIFIED');
    listed.set(path, match[1]!);
    previous = path;
  }
  for (const [path, digest] of listed) {
    const file = join(root, path);
    let real: string;
    try {
      real = realpathSync(file);
    } catch {
      throw new Refusal('RELEASE_UNVERIFIED');
    }
    if (real !== file || sha256(readSmall(file, 1024 * 1024, 'RELEASE').bytes) !== digest)
      throw new Refusal('RELEASE_UNVERIFIED');
  }
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (path !== MANIFEST && !listed.has(path)) throw new Refusal('RELEASE_UNVERIFIED');
  }
  let me: string;
  try {
    me = relative(root, realpathSync(self)).split(sep).join('/');
  } catch {
    throw new Refusal('RELEASE_UNVERIFIED');
  }
  const commit = readSmall(join(root, 'RELEASE_COMMIT'), 64, 'RELEASE').bytes.toString().trim();
  if (!listed.has(me) || !listed.has('RELEASE_COMMIT') || !HEX(40).test(commit))
    throw new Refusal('RELEASE_UNVERIFIED');
  return { releaseCommit: commit, manifestSha256: sha256(manifest) };
}

/** The bytes of a state file, or null when there is none. Anything unreadable refuses. */
function stateFile(state: string, name: string) {
  try {
    return readSmall(join(state, name), 4096, 'STATE').bytes.toString('utf8');
  } catch (error) {
    if (error instanceof Refusal && error.reason === 'STATE_MISSING') return null;
    throw new Refusal('STATE_UNREADABLE');
  }
}

function utcSecond(value: unknown) {
  if (typeof value !== 'string' || !UTC_SECOND.test(value)) return null;
  const time = Date.parse(value);
  return new Date(time).toISOString().replace('.000Z', 'Z') === value ? time : null;
}

function plainRecord(value: unknown, keys: string[]): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === keys.length &&
    keys.every((key) => Object.hasOwn(record, key))
    ? record
    : null;
}

function readAuthorization(
  path: string,
  accounts: { process: number; issuer: number },
  release: { releaseCommit: string; manifestSha256: string },
  machineId: string,
  now: number,
) {
  const { bytes, stat } = readSmall(path, 4096, 'AUTHORIZATION');
  // Owner-controlled: issued by the pinned issuer, never the account running this command, in a
  // real folder the issuer owns, and writable by nobody else, file and folder alike.
  let folder: Stats | null = null;
  try {
    folder = lstatSync(dirname(path));
  } catch {
    // Refused below.
  }
  if (
    accounts.process === accounts.issuer ||
    stat.uid !== accounts.issuer ||
    (stat.mode & 0o022) !== 0 ||
    !folder?.isDirectory() ||
    folder.uid !== accounts.issuer ||
    (folder.mode & 0o022) !== 0
  )
    throw new Refusal('AUTHORIZATION_NOT_OWNER_CONTROLLED');
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Refusal('AUTHORIZATION_INVALID');
  }
  const grant = plainRecord(parsed, AUTHORIZATION_KEYS);
  const nonce = grant?.['nonce'];
  if (
    !grant ||
    grant['version'] !== 1 ||
    grant['purpose'] !== AUTHORIZATION_PURPOSE ||
    typeof nonce !== 'string' ||
    !HEX(32).test(nonce)
  )
    throw new Refusal('AUTHORIZATION_INVALID');
  if (
    grant['releaseCommit'] !== release.releaseCommit ||
    grant['manifestSha256'] !== release.manifestSha256
  )
    throw new Refusal('AUTHORIZATION_WRONG_RELEASE');
  if (grant['machineId'] !== machineId) throw new Refusal('AUTHORIZATION_WRONG_HOST');
  const [from, until] = [utcSecond(grant['notBefore']), utcSecond(grant['notAfter'])];
  if (
    from === null ||
    until === null ||
    until <= from ||
    until - from > MAX_AUTHORIZATION_WINDOW_MS
  )
    throw new Refusal('AUTHORIZATION_INVALID');
  if (now < from || now >= until) throw new Refusal('AUTHORIZATION_NOT_CURRENT');
  return nonce;
}

function syncDirectory(directory: string) {
  const fd = openSync(directory, constants.O_RDONLY);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeAll(fd: number, text: string) {
  const bytes = Buffer.from(text, 'utf8');
  for (let offset = 0; offset < bytes.length;)
    offset += writeSync(fd, bytes, offset, bytes.length - offset);
  fsyncSync(fd);
}

const CREATE_NEW = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

/** Written whole under a temporary name, then linked into place: never partial, never replacing. */
function writeOnce(directory: string, name: string, text: string) {
  const temporary = join(directory, `.${name}.tmp`);
  // A leftover from a run killed mid-write is ours to clear: the state folder is this service's.
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, CREATE_NEW, 0o440);
  try {
    writeAll(fd, text);
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(temporary, join(directory, name));
  } finally {
    unlinkSync(temporary);
  }
  syncDirectory(directory);
}

/** Written whole under a temporary name, then renamed over any earlier version. */
function writeReplacing(directory: string, name: string, text: string) {
  const temporary = join(directory, `.${name}.tmp`);
  // A leftover from a run killed mid-write is ours to clear: the state folder is this service's.
  rmSync(temporary, { force: true });
  const fd = openSync(temporary, CREATE_NEW, 0o440);
  try {
    writeAll(fd, text);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, join(directory, name));
  syncDirectory(directory);
}

type Parsed =
  | { mode: 'disabled' }
  | { mode: 'usage' }
  | { mode: 'verify'; file: string }
  | { mode: 'once'; release: string; state: string; authorization: string };

function parse(argv: string[]): Parsed {
  const values = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (values.has(flag)) return { mode: 'usage' };
    if (flag === '--once') values.set(flag, true);
    else if (['--verify', '--release', '--state', '--authorization'].includes(flag)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { mode: 'usage' };
      values.set(flag, value);
      i += 1;
    } else return { mode: 'usage' };
  }
  const value = (flag: string) => values.get(flag) as string | undefined;
  const file = value('--verify');
  if (file !== undefined) return values.size === 1 ? { mode: 'verify', file } : { mode: 'usage' };
  if (!values.has('--once')) return { mode: values.size ? 'usage' : 'disabled' };
  const [release, state, authorization] = ['--release', '--state', '--authorization'].map(value);
  return release && state && authorization
    ? { mode: 'once', release, state, authorization }
    : { mode: 'usage' };
}

export async function runLiveCli(deps: CliDeps): Promise<number> {
  const emit = (value: object) =>
    (deps.stdout ?? ((line: string) => process.stdout.write(`${line}\n`)))(JSON.stringify(value));
  const args = parse(deps.argv);
  if (args.mode === 'usage') {
    emit({
      result: 'usage',
      usage:
        'liveCli.ts --once --release <dir> --state <dir> --authorization <file> | --verify <file>',
    });
    return EXIT.usage;
  }
  if (args.mode === 'disabled') {
    emit({ result: 'refused', reason: 'DISABLED' });
    return EXIT.refused;
  }
  if (args.mode === 'verify') {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(readSmall(args.file, 4 * 1024 * 1024, 'SNAPSHOT').bytes.toString('utf8'));
    } catch {
      // Unreadable or not JSON: reported as a mismatch.
    }
    const intact = await liveSnapshotIntact(parsed);
    emit({ result: intact ? 'verified' : 'mismatch' });
    return intact ? EXIT.complete : EXIT.incomplete;
  }

  const now = deps.now ?? Date.now;
  let nonce: string;
  let release: { releaseCommit: string; manifestSha256: string };
  let hostIdSha256: string;
  try {
    // Never as root or an unknown account: root could issue its own authorization.
    const processUid = deps.processUid ?? process.getuid?.() ?? -1;
    if (processUid <= 0) throw new Refusal('ACCOUNT_REFUSED');
    release = verifyRelease(args.release, deps.selfPath ?? fileURLToPath(import.meta.url));
    const machineId = readSmall(deps.machineIdPath ?? '/etc/machine-id', 64, 'HOST')
      .bytes.toString('utf8')
      .trim();
    if (!HEX(32).test(machineId)) throw new Refusal('HOST_UNREADABLE');
    hostIdSha256 = sha256(`popup-track-b:${machineId}`);
    let stateRoot: Stats;
    try {
      stateRoot = lstatSync(args.state);
    } catch {
      throw new Refusal('STATE_UNREADABLE');
    }
    if (!stateRoot.isDirectory()) throw new Refusal('STATE_UNREADABLE');
    if (stateFile(args.state, 'blocked.json') !== null) throw new Refusal('BLOCKED');
    const cooldown = stateFile(args.state, 'cooldown.json');
    if (cooldown !== null) {
      let until: number | null = null;
      try {
        until = utcSecond((JSON.parse(cooldown) as { until?: unknown }).until);
      } catch {
        // Unparsable: refused below.
      }
      if (until === null) throw new Refusal('STATE_UNREADABLE');
      if (now() < until) throw new Refusal('COOLDOWN');
    }
    nonce = readAuthorization(
      args.authorization,
      { process: processUid, issuer: deps.issuerUid ?? 0 },
      release,
      machineId,
      now(),
    );
    // Single use: the first run to create this marker wins; any other run refuses.
    const used = join(args.state, 'authorizations');
    mkdirSync(used, { recursive: true, mode: 0o700 });
    let fd: number;
    try {
      fd = openSync(join(used, `${nonce}.used`), CREATE_NEW, 0o440);
    } catch (error) {
      throw new Refusal(errorCode(error) === 'EEXIST' ? 'AUTHORIZATION_USED' : 'STATE_UNREADABLE');
    }
    try {
      writeAll(
        fd,
        `${JSON.stringify({ nonce, consumedAt: new Date(now()).toISOString(), ...release })}\n`,
      );
    } finally {
      closeSync(fd);
    }
    syncDirectory(used);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    emit({ result: 'refused', reason: error.reason });
    return EXIT.refused;
  }

  // The platform fetch is named only here, and only when no fetch was injected.
  const dataOrigin: DataOrigin = deps.fetch ? 'simulated' : 'binance-usdm-public-rest';
  const startedAt = new Date(now()).toISOString();
  const snapshot = await captureBtcusdtLiveSnapshot({
    transport: createBinancePublicRestTransport({ fetch: deps.fetch ?? globalThis.fetch }),
    dataOrigin,
    provenance: {
      ...release,
      hostIdSha256,
      authorizationNonce: nonce,
      nodeVersion: deps.nodeVersion ?? process.version,
      startedAt,
    },
    ...(deps.monotonicNow ? { monotonicNow: deps.monotonicNow } : {}),
  });

  const name = `${dataOrigin}-${startedAt.replace(/[-:.]/g, '')}-${nonce}.json`;
  // A block or cooldown is recorded before the snapshot, so no later failure can lose it.
  const { access } = snapshot;
  if (access.state === 'restricted')
    writeOnce(
      args.state,
      'blocked.json',
      `${JSON.stringify({ since: startedAt, status: access.status, snapshot: name })}\n`,
    );
  if (access.state === 'rate-limited') {
    const seconds = Math.max(
      access.retryAfterSeconds ?? 0,
      MIN_COOLDOWN_SECONDS[access.status] ?? 3_600,
    );
    const until = new Date(now() + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    writeReplacing(
      args.state,
      'cooldown.json',
      `${JSON.stringify({ until, status: access.status, snapshot: name })}\n`,
    );
  }

  const snapshots = join(args.state, 'snapshots');
  mkdirSync(snapshots, { recursive: true, mode: 0o700 });
  writeOnce(snapshots, name, `${JSON.stringify(snapshot)}\n`);
  const stored: unknown = JSON.parse(
    readSmall(join(snapshots, name), 4 * 1024 * 1024, 'SNAPSHOT').bytes.toString('utf8'),
  );
  const verified =
    (await liveSnapshotIntact(stored)) &&
    (stored as { snapshotSha256: unknown }).snapshotSha256 === snapshot.snapshotSha256;

  emit({
    result: verified ? 'snapshot-written' : 'snapshot-unverified',
    outcome: snapshot.outcome,
    dataOrigin,
    snapshot: name,
    snapshotSha256: snapshot.snapshotSha256,
    requests: snapshot.requests.length,
    access: access.state,
  });
  return verified && snapshot.outcome === 'complete' ? EXIT.complete : EXIT.incomplete;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await runLiveCli({ argv: process.argv.slice(2) });
}
