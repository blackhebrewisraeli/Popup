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
import { userInfo } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureBtcusdtLiveSnapshot, liveSnapshotIntact } from './binanceLiveCapture.ts';
import type { Fetch } from './binanceRestTransport.ts';

// B2.3 one-shot live capture command, disabled by default. It sends no request unless it runs with
// --once as the service account, its release verifies against MANIFEST.sha256, its state folder is
// trusted, no capture is unresolved, no block or cooldown is recorded, and it finds a root-issued
// authorization bound to this release and this host. Before the first request it takes a durable
// capture lock and consumes the authorization durably. The lock is released only once the capture
// is fully recorded, so an interrupted or failed run needs the operator before another can start.
// Every location is fixed: nothing on the command line can move the state or the authorization.
// The contract and threat model are in docs/track-b/b2-live-capture.md.

export const AUTHORIZATION_PURPOSE = 'b2.3-one-shot-capture';
export const EXIT = Object.freeze({ complete: 0, incomplete: 1, refused: 2, usage: 64 });
const MANIFEST = 'MANIFEST.sha256';
const MAX_AUTHORIZATION_WINDOW_MS = 24 * 60 * 60 * 1000;
// The least time to wait after a rate limit, longer if Retry-After asks. Binance's 418 bans grow
// from minutes to three days, so a 418 without a usable count waits three days, and a 429 whose
// Retry-After is present but not a count of seconds waits a day.
const MIN_COOLDOWN_SECONDS: Readonly<Record<number, number>> = Object.freeze({
  418: 86_400,
  429: 3_600,
});
const UNKNOWN_COOLDOWN_SECONDS: Readonly<Record<number, number>> = Object.freeze({
  418: 259_200,
  429: 86_400,
});
/**
 * The only locations and accounts a production run uses. Neither the command line nor the
 * environment can change them; offline tests substitute a `host`, which only code can pass.
 */
export const PRODUCTION = Object.freeze({
  release: '/opt/popup-track-b/current',
  state: '/var/lib/popup-track-b',
  authorization: '/etc/popup-track-b/authorization.json',
  machineId: '/etc/machine-id',
  serviceUser: 'popup-track-b',
  issuerUid: 0,
});
/** Present from just before a capture until it is fully recorded; removed by the operator otherwise. */
export const PENDING = 'capture-pending.json';
const LEDGER = 'authorizations';
const SNAPSHOTS = 'snapshots';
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

export type Host = {
  release: string;
  state: string;
  authorization: string;
  machineId: string;
  serviceUser: string;
  issuerUid: number;
  /** This file, which must be one of the verified release's files. */
  self: string;
  /** The account running the command. */
  identity: { uid: number; user: string };
};

export type CliDeps = {
  argv: string[];
  /** Offline tests only: a stand-in for the host. Without it, PRODUCTION applies. */
  host?: Host;
  /** Offline tests only: the data are then recorded as `simulated`. */
  fetch?: Fetch;
  now?: () => number;
  monotonicNow?: () => number;
  nodeVersion?: string;
  stdout?: (line: string) => void;
};

function productionHost(): Host {
  let user = '';
  try {
    user = userInfo().username;
  } catch {
    // An account without a name is refused.
  }
  return {
    ...PRODUCTION,
    self: fileURLToPath(import.meta.url),
    identity: { uid: process.getuid?.() ?? -1, user },
  };
}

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

/**
 * Refuses with `reason` unless `path` is a real folder reached through no symlink, owned by
 * `owner`, with none of the `forbidden` permission bits, and every folder above it is owned by root
 * or `owner` and writable by nobody else, except a root-owned sticky folder such as /tmp.
 */
function trustedDirectory(path: string, owner: number, forbidden: number, reason: string) {
  try {
    const stat = lstatSync(path);
    if (realpathSync(path) !== path || !stat.isDirectory() || stat.uid !== owner) throw 0;
    if ((stat.mode & forbidden) !== 0) throw 0;
    for (let folder = dirname(path); ; folder = dirname(folder)) {
      const above = lstatSync(folder);
      if (above.uid !== 0 && above.uid !== owner) throw 0;
      const shared = (above.mode & 0o022) !== 0;
      if (shared && (above.uid !== 0 || (above.mode & 0o1000) === 0)) throw 0;
      if (folder === dirname(folder)) break;
    }
  } catch {
    throw new Refusal(reason);
  }
}

/** A private subfolder of the state folder: checked when present, else created durably if asked. */
function privateFolder(state: string, name: string, owner: number, create: boolean) {
  const path = join(state, name);
  let stat: Stats;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw new Refusal('STATE_UNTRUSTED');
    if (create) {
      mkdirSync(path, { mode: 0o700 });
      // The new folder is durable before anything is written in it.
      syncDirectory(state);
    }
    return path;
  }
  if (!stat.isDirectory() || stat.uid !== owner || (stat.mode & 0o077) !== 0)
    throw new Refusal('STATE_UNTRUSTED');
  return path;
}

function readAuthorization(
  path: string,
  issuerUid: number,
  release: { releaseCommit: string; manifestSha256: string },
  machineId: string,
  now: number,
) {
  // Owner-controlled: issued by the pinned issuer (root in production), in a trusted folder the
  // issuer owns, and writable by nobody else, file and folder alike.
  trustedDirectory(dirname(path), issuerUid, 0o022, 'AUTHORIZATION_NOT_OWNER_CONTROLLED');
  const { bytes, stat } = readSmall(path, 4096, 'AUTHORIZATION');
  if (stat.uid !== issuerUid || (stat.mode & 0o022) !== 0)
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

/** Creates `path` holding `text`, synced with its folder before returning. Never replaces. */
function createDurable(path: string, text: string) {
  const fd = openSync(path, CREATE_NEW, 0o440);
  try {
    writeAll(fd, text);
  } finally {
    closeSync(fd);
  }
  syncDirectory(dirname(path));
}

function removeDurable(path: string) {
  unlinkSync(path);
  syncDirectory(dirname(path));
}

/** Whether a state entry exists; anything that cannot be checked refuses. */
function present(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw new Refusal('STATE_UNREADABLE');
  }
}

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

type Parsed = { mode: 'disabled' | 'usage' | 'once' | 'check' } | { mode: 'verify'; file: string };

function parse(argv: string[]): Parsed {
  if (argv.length === 0) return { mode: 'disabled' };
  if (argv.length === 1 && argv[0] === '--once') return { mode: 'once' };
  if (argv.length === 1 && argv[0] === '--check') return { mode: 'check' };
  if (argv.length === 2 && argv[0] === '--verify' && !argv[1]!.startsWith('--'))
    return { mode: 'verify', file: argv[1]! };
  return { mode: 'usage' };
}

/** Every check a capture needs before its authorization; `--check` stops here. */
function preflight(host: Host, now: number) {
  // Only the service account, never root: root issues authorizations.
  if (host.identity.uid <= 0 || host.identity.user !== host.serviceUser)
    throw new Refusal('ACCOUNT_REFUSED');
  const release = verifyRelease(host.release, host.self);
  const machineId = readSmall(host.machineId, 64, 'HOST').bytes.toString('utf8').trim();
  if (!HEX(32).test(machineId)) throw new Refusal('HOST_UNREADABLE');
  trustedDirectory(host.state, host.identity.uid, 0o077, 'STATE_UNTRUSTED');
  for (const name of [LEDGER, SNAPSHOTS]) privateFolder(host.state, name, host.identity.uid, false);
  if (stateFile(host.state, PENDING) !== null) throw new Refusal('CAPTURE_UNRESOLVED');
  restricted(host.state, now);
  return { release, machineId };
}

/** Refuses while a block or an unexpired cooldown is recorded. */
function restricted(state: string, now: number) {
  if (stateFile(state, 'blocked.json') !== null) throw new Refusal('BLOCKED');
  const cooldown = stateFile(state, 'cooldown.json');
  if (cooldown !== null) {
    let until: number | null = null;
    try {
      until = utcSecond((JSON.parse(cooldown) as { until?: unknown }).until);
    } catch {
      // Unparsable: refused below.
    }
    if (until === null) throw new Refusal('STATE_UNREADABLE');
    if (now < until) throw new Refusal('COOLDOWN');
  }
}

export async function runLiveCli(deps: CliDeps): Promise<number> {
  const emit = (value: object) =>
    (deps.stdout ?? ((line: string) => process.stdout.write(`${line}\n`)))(JSON.stringify(value));
  const args = parse(deps.argv);
  if (args.mode === 'usage') {
    emit({
      result: 'usage',
      usage: 'liveCli.ts --once | --check | --verify <snapshot file>',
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
    // Integrity only: the digest shows the file is unchanged, not that its data came from Binance.
    emit(
      intact ? { result: 'integrity-ok', attestation: 'none' } : { result: 'integrity-mismatch' },
    );
    return intact ? EXIT.complete : EXIT.incomplete;
  }

  const now = deps.now ?? Date.now;
  const host = deps.host ?? productionHost();
  const state = host.state;
  const pending = join(state, PENDING);
  let nonce: string;
  let release: { releaseCommit: string; manifestSha256: string };
  let hostIdSha256: string;
  try {
    const checked = preflight(host, now());
    if (args.mode === 'check') {
      emit({ result: 'ready' });
      return EXIT.complete;
    }
    release = checked.release;
    hostIdSha256 = sha256(`popup-track-b:${checked.machineId}`);
    nonce = readAuthorization(
      host.authorization,
      host.issuerUid,
      release,
      checked.machineId,
      now(),
    );
    if (present(join(state, LEDGER, `${nonce}.used`))) throw new Refusal('AUTHORIZATION_USED');

    // The capture lock: only one capture at a time, and none after one that did not finish.
    const record = { nonce, since: new Date(now()).toISOString(), ...release };
    try {
      createDurable(pending, `${JSON.stringify(record)}\n`);
    } catch (error) {
      throw new Refusal(errorCode(error) === 'EEXIST' ? 'CAPTURE_UNRESOLVED' : 'STATE_UNWRITABLE');
    }
    // Under the lock, check again what another capture or the owner may have changed since the
    // checks above: a block or cooldown recorded meanwhile, or an authorization revoked, replaced or
    // expired. Nothing is spent or sent yet, so a refusal here releases the lock.
    try {
      restricted(state, now());
      const again = readAuthorization(
        host.authorization,
        host.issuerUid,
        release,
        checked.machineId,
        now(),
      );
      if (again !== nonce) throw new Refusal('AUTHORIZATION_CHANGED');
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      removeDurable(pending);
      throw error;
    }
    // Single use, durable before the first request. Any failure here but a marker already there
    // keeps the lock: the authorization may be spent, so the operator decides.
    let ledger: string;
    try {
      ledger = privateFolder(state, LEDGER, host.identity.uid, true);
    } catch (error) {
      throw new Refusal(error instanceof Refusal ? error.reason : 'STATE_UNWRITABLE');
    }
    try {
      createDurable(join(ledger, `${nonce}.used`), `${JSON.stringify(record)}\n`);
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw new Refusal('STATE_UNWRITABLE');
      removeDurable(pending);
      throw new Refusal('AUTHORIZATION_USED');
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    emit({ result: 'refused', reason: error.reason });
    return EXIT.refused;
  }

  // Without an injected fetch the capture uses the platform fetch; with one, its data are simulated.
  const startedAt = new Date(now()).toISOString();
  const snapshot = await captureBtcusdtLiveSnapshot({
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    provenance: {
      ...release,
      hostIdSha256,
      authorizationNonce: nonce,
      nodeVersion: deps.nodeVersion ?? process.version,
      startedAt,
    },
    ...(deps.monotonicNow ? { monotonicNow: deps.monotonicNow } : {}),
  });

  const { dataOrigin } = snapshot;
  const name = `${dataOrigin}-${startedAt.replace(/[-:.]/g, '')}-${nonce}.json`;
  // A block or cooldown is recorded before the snapshot, so no later failure can lose it.
  const { access } = snapshot;
  if (access.state === 'restricted')
    writeOnce(
      state,
      'blocked.json',
      `${JSON.stringify({ since: startedAt, status: access.status, snapshot: name })}\n`,
    );
  if (access.state === 'rate-limited') {
    const least = MIN_COOLDOWN_SECONDS[access.status] ?? 3_600;
    const unknown = UNKNOWN_COOLDOWN_SECONDS[access.status] ?? 86_400;
    const retryAfter =
      access.retryAfterSeconds ?? (access.retryAfterUnparsed ? 'unparsed' : 'absent');
    const seconds =
      access.retryAfterSeconds !== null
        ? Math.max(access.retryAfterSeconds, least)
        : access.retryAfterUnparsed || access.status === 418
          ? unknown
          : least;
    const until = new Date(now() + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    writeReplacing(
      state,
      'cooldown.json',
      `${JSON.stringify({ until, status: access.status, retryAfter, snapshot: name })}\n`,
    );
  }

  const snapshots = privateFolder(state, SNAPSHOTS, host.identity.uid, true);
  writeOnce(snapshots, name, `${JSON.stringify(snapshot)}\n`);
  const stored: unknown = JSON.parse(
    readSmall(join(snapshots, name), 4 * 1024 * 1024, 'SNAPSHOT').bytes.toString('utf8'),
  );
  const verified =
    (await liveSnapshotIntact(stored)) &&
    (stored as { snapshotSha256: unknown }).snapshotSha256 === snapshot.snapshotSha256;
  // Fully recorded: release the lock. Anything short of that keeps it for the operator.
  if (verified) removeDurable(pending);

  emit({
    result: verified ? 'snapshot-written' : 'snapshot-unverified',
    outcome: snapshot.outcome,
    dataOrigin,
    snapshot: name,
    snapshotSha256: snapshot.snapshotSha256,
    requests: snapshot.requests.length,
    access: access.state,
    ...(verified ? {} : { reconcile: PENDING }),
  });
  return verified && snapshot.outcome === 'complete' ? EXIT.complete : EXIT.incomplete;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await runLiveCli({ argv: process.argv.slice(2) });
}
