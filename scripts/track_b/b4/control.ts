import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS, Refusal, SPEC_SHA256, TERMS, byText, sha256 } from './plan.ts';

// ---------------------------------------------------------------------------------------------
// Canonical JSON: sorted keys by code unit (all keys are ASCII), integers only, no whitespace.

export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Refusal('NOT_CANONICAL');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object') throw new Refusal('NOT_CANONICAL');
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : 1));
  if (keys.some((key) => !/^[\x20-\x7e]+$/.test(key))) throw new Refusal('NOT_CANONICAL');
  const fields = keys.map(
    (key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
  );
  return `{${fields.join(',')}}`;
}

const countKeys = (value: unknown): number => {
  if (typeof value !== 'object' || value === null) return 0;
  const own = Array.isArray(value) ? 0 : Object.keys(value).length;
  return Object.values(value).reduce((sum: number, item) => sum + countKeys(item), own);
};

/** JSON.parse keeps the last of two equal keys; this refuses the text instead. */
export function parseJson(text: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refusal('RECORD_INVALID');
  }
  const written = [...text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)].filter((match) => match[1]);
  if (written.length !== countKeys(value)) throw new Refusal('RECORD_INVALID');
  return value;
}

// ---------------------------------------------------------------------------------------------
// Durable writes. On macOS, Node's fs.fsync calls fcntl(F_FULLFSYNC) through libuv, for files and
// folders; cli.test.ts observes the call. On Linux it is an ordinary fsync.

export function syncDir(dir: string) {
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function ensureDir(dir: string) {
  if (fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { mode: 0o700 });
  syncDir(path.dirname(dir));
}

function writeTemporary(dir: string, bytes: Uint8Array | string) {
  const temporary = path.join(dir, `.tmp-${randomBytes(12).toString('hex')}`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return temporary;
}

/** Publishes an immutable file. A hard link never overwrites, so an existing file must be equal. */
export function writeOnce(dir: string, name: string, bytes: Uint8Array | string): 'new' | 'same' {
  const target = path.join(dir, name);
  const temporary = writeTemporary(dir, bytes);
  let outcome: 'new' | 'same' = 'new';
  try {
    fs.linkSync(temporary, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!fs.readFileSync(target).equals(Buffer.from(bytes))) throw new Refusal('WOULD_OVERWRITE');
    outcome = 'same';
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  syncDir(dir);
  return outcome;
}

function replaceFile(dir: string, name: string, bytes: string) {
  fs.renameSync(writeTemporary(dir, bytes), path.join(dir, name));
  syncDir(dir);
}

/** Only under the lock: a temporary file left by a crash was never published. */
export function clearTemporary(dir: string) {
  for (const name of fs.readdirSync(dir))
    if (name.startsWith('.tmp-')) fs.rmSync(path.join(dir, name), { force: true });
}

// ---------------------------------------------------------------------------------------------
// Host: everything that differs between the real machine and a synthetic test.

export type Volume = { uuid: string };
export type Host = {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  pid: number;
  ppid: () => number;
  pidAlive: (pid: number) => boolean;
  bootId: () => string;
  controlDir: string;
  vaultDir: string;
  freeBytes: () => number;
  /** Checks the mounted, encrypted image and FileVault; refuses with a code. */
  volume: () => Volume;
  /** Checks the exported tool folder, Node binary and environment; refuses with a code. */
  tool: () => { commit: string; manifestSha256: string; nodeSha256: string; nodeVersion: string };
  fetch: typeof fetch;
};

const FORBIDDEN_FOLDERS =
  /^(Desktop|Documents|Downloads|CloudStorage|Mobile Documents|Google Drive|Dropbox|OneDrive.*|iCloud.*|\.zerochart-.*)$/;

/** The control folder: real, private, owned by this user, and outside repositories and sync roots. */
export function checkLocation(dir: string, uid = process.getuid?.()) {
  if (!path.isAbsolute(dir) || path.normalize(dir) !== dir) throw new Refusal('LOCATION_REFUSED');
  const parts = dir.split(path.sep).filter(Boolean);
  let current: string = path.sep;
  for (const part of parts) {
    if (FORBIDDEN_FOLDERS.test(part)) throw new Refusal('LOCATION_REFUSED');
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || fs.existsSync(path.join(current, '.git')))
      throw new Refusal('LOCATION_REFUSED');
  }
  const { uid: owner, mode } = fs.lstatSync(dir);
  if (owner !== uid || (mode & 0o077) !== 0) throw new Refusal('LOCATION_REFUSED');
}

/** The folders the tool makes in the vault. macOS adds its own beside them. */
const VAULT_FOLDERS =
  'objects checkpoints datasets acquisitions reports runs acceptances upstream'.split(' ');

/**
 * The vault's root and everything the tool wrote: owned by this user, with nothing for anyone else.
 * It means something only on a volume that honours ownership, which `host.volume()` checks.
 */
export function checkVault(vaultDir: string, uid = process.getuid?.()) {
  const check = (file: string, deep: boolean) => {
    const stat = fs.lstatSync(file);
    if (stat.uid !== uid || (stat.mode & 0o077) !== 0 || !(stat.isDirectory() || stat.isFile()))
      throw new Refusal('VAULT_NOT_PRIVATE');
    if (deep && stat.isDirectory())
      for (const name of fs.readdirSync(file)) check(path.join(file, name), true);
  };
  if (!fs.lstatSync(vaultDir, { throwIfNoEntry: false })?.isDirectory())
    throw new Refusal('VAULT_NOT_PRIVATE');
  check(vaultDir, false);
  for (const name of VAULT_FOLDERS) {
    const folder = path.join(vaultDir, name);
    if (fs.lstatSync(folder, { throwIfNoEntry: false })) check(folder, true);
  }
}

// ---------------------------------------------------------------------------------------------
// Owner records. They are unsigned statements: a digest binds text, not an author.

type Field = (value: unknown) => boolean;
const text: Field = (v) => typeof v === 'string' && v.trim() !== '' && !v.includes('...');
const hex: Field = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) && !/^(.)\1+$/.test(v);
const commit: Field = (v) => typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
const uuid: Field = (v) =>
  typeof v === 'string' && /^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(v);
const iso: Field = (v) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(v) &&
  !Number.isNaN(Date.parse(v));
const https: Field = (v) =>
  typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v) && !v.includes('...');
const count: Field = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const is =
  (...allowed: unknown[]): Field =>
  (v) =>
    allowed.includes(v);

/** Exactly these fields, each valid. */
export function exact(value: unknown, fields: Record<string, Field>): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Refusal('RECORD_INVALID');
  const record = value as Record<string, unknown>;
  const names = Object.keys(fields);
  if (
    Object.keys(record).length !== names.length ||
    !names.every((name) => Object.hasOwn(record, name) && fields[name]!(record[name]))
  )
    throw new Refusal('RECORD_INVALID');
  return record;
}

export type Loaded<T> = { value: T; sha256: string };
export function readRecord(dir: string, name: string): Loaded<unknown> {
  const file = path.join(dir, name);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Refusal('RECORD_MISSING');
  const bytes = fs.readFileSync(file);
  return { value: parseJson(bytes.toString('utf8')), sha256: sha256(bytes) };
}

const ATTESTATION = is('unsigned-statement');
const TERMS_TITLES = ['Binance Vision Dataset Terms', 'Binance Terms of Use', 'CC BY-NC-SA 4.0'];

export function readTerms(host: Host): Loaded<{ aiProcessing: string }> {
  const record = readRecord(host.controlDir, 'terms-acceptance.json');
  const value = exact(record.value, {
    schemaVersion: is('b4-terms-acceptance-v3'),
    documents: Array.isArray,
    use: is('personal-non-commercial-research'),
    aiProcessing: is('none', 'summary-only'),
    acceptedBy: text,
    acceptedAt: iso,
    statement: text,
    attestation: ATTESTATION,
  });
  const documents = (value['documents'] as unknown[]).map((document) =>
    exact(document, { title: text, version: text, url: https, retrievedAt: iso, sha256: hex }),
  );
  const digests = new Set(documents.map((document) => document['sha256']));
  if (
    TERMS_TITLES.some((title) => !documents.some((document) => document['title'] === title)) ||
    documents.find((d) => d['title'] === TERMS_TITLES[0])!['sha256'] !== TERMS.sha256 ||
    digests.size !== documents.length ||
    Date.parse(value['acceptedAt'] as string) > host.now()
  )
    throw new Refusal('TERMS_NOT_ACCEPTED');
  return { sha256: record.sha256, value: { aiProcessing: value['aiProcessing'] as string } };
}

const ENVIRONMENT_CHECKS = [
  'encryptedVolume',
  'fileVault',
  'spotlightOff',
  'backupCanaryAbsent',
  'cloudFoldersExcluded',
  'timeMachineExcluded',
  'separateAccountWithoutAiTools',
];
const DAY = 86_400_000;

export function readEnvironment(host: Host, volumeUuid: string): Loaded<null> {
  const record = readRecord(host.controlDir, 'environment-attestation.json');
  const value = exact(record.value, {
    schemaVersion: is('b4-environment-attestation-v1'),
    volumeUuid: uuid,
    checkedAt: iso,
    checkedBy: text,
    checks: (v) => typeof v === 'object',
    attestation: ATTESTATION,
  });
  exact(
    value['checks'],
    Object.fromEntries(ENVIRONMENT_CHECKS.map((name) => [name, is('verified')])),
  );
  const age = host.now() - Date.parse(value['checkedAt'] as string);
  if (value['volumeUuid'] !== volumeUuid || age < 0 || age > DAY)
    throw new Refusal('ENVIRONMENT_NOT_VERIFIED');
  return { value: null, sha256: record.sha256 };
}

export type Authorization = {
  purpose: 'download-399-file-plan' | 'head-only-upstream-check';
  maxRequests: number;
  maxBodyBytes: number;
  notBefore: number;
  expiresAt: number;
  nonce: string;
  acquisitionId: string | null;
};

export function readAuthorization(
  host: Host,
  purpose: Authorization['purpose'],
  bound: { planSha256: string; termsSha256: string; volumeUuid: string },
): Loaded<Authorization> {
  const download = purpose === 'download-399-file-plan';
  const record = readRecord(
    host.controlDir,
    download ? 'download-authorization.json' : 'upstream-check-authorization.json',
  );
  const tool = host.tool();
  const value = exact(record.value, {
    schemaVersion: is(
      download ? 'b4-download-authorization-v3' : 'b4-upstream-check-authorization-v1',
    ),
    purpose: is(purpose),
    planSha256: is(bound.planSha256),
    termsAcceptanceSha256: is(bound.termsSha256),
    toolCommit: (v) => commit(v) && v === tool.commit,
    toolManifestSha256: (v) => hex(v) && v === tool.manifestSha256,
    nodeSha256: (v) => hex(v) && v === tool.nodeSha256,
    maxRequests: is(download ? LIMITS.requests : LIMITS.headRequests),
    maxBodyBytes: is(download ? LIMITS.bodyBytes : 0),
    notBefore: iso,
    expiresAt: iso,
    nonce: hex,
    authorizedBy: text,
    attestation: ATTESTATION,
    ...(download
      ? {
          specSha256: is(SPEC_SHA256),
          otherTermsConfirmedUnchangedAt: iso,
          vaultUuid: is(bound.volumeUuid),
        }
      : { method: is('HEAD'), acquisitionId: hex }),
  });
  const notBefore = Date.parse(value['notBefore'] as string);
  const expiresAt = Date.parse(value['expiresAt'] as string);
  const longest = download ? 3 * DAY : DAY;
  if (
    expiresAt <= notBefore ||
    expiresAt - notBefore > longest ||
    (download && Date.parse(value['otherTermsConfirmedUnchangedAt'] as string) > host.now())
  )
    throw new Refusal('RECORD_INVALID');
  return {
    sha256: record.sha256,
    value: {
      purpose,
      maxRequests: value['maxRequests'] as number,
      maxBodyBytes: value['maxBodyBytes'] as number,
      notBefore,
      expiresAt,
      nonce: value['nonce'] as string,
      acquisitionId: download ? null : (value['acquisitionId'] as string),
    },
  };
}

export type Acceptance = {
  specSha256: string;
  datasetId: string;
  acquisitionId: string;
  validationId: string;
  summarySha256: string;
  acknowledgedWarnings: number;
  decision: 'ACCEPTED' | 'REJECTED';
};
/** Any well-formed decision, also one kept from an earlier specification. */
export function parseAcceptance(record: unknown): Acceptance {
  const value = exact(record, {
    schemaVersion: is('b4-dataset-acceptance-v1'),
    datasetId: text,
    acquisitionId: hex,
    validationId: hex,
    summarySha256: hex,
    specSha256: hex,
    acknowledgedWarnings: count,
    decision: is('ACCEPTED', 'REJECTED'),
    evidenceClass: is('development-only'),
    acceptedBy: text,
    acceptedAt: iso,
    statement: text,
    attestation: ATTESTATION,
  });
  return value as unknown as Acceptance;
}

export function readAcceptance(host: Host): Loaded<Acceptance> {
  const record = readRecord(host.controlDir, 'dataset-acceptance.json');
  const value = parseAcceptance(record.value);
  if (value.specSha256 !== SPEC_SHA256) throw new Refusal('RECORD_INVALID');
  return { value, sha256: record.sha256 };
}

export type Outage = { symbol: string; start: number; end: number };
const NO_OUTAGES = '{"entries":[],"schemaVersion":"b4-outage-register-v1"}';

/** Labels only: a confirmed outage never makes a decision eligible. */
export function readOutages(host: Host): Loaded<Outage[]> {
  if (!fs.existsSync(path.join(host.controlDir, 'outage-register.json')))
    return { value: [], sha256: sha256(NO_OUTAGES) };
  const record = readRecord(host.controlDir, 'outage-register.json');
  const value = exact(record.value, {
    schemaVersion: is('b4-outage-register-v1'),
    entries: Array.isArray,
  });
  const entries = (value['entries'] as unknown[]).map((item) => {
    const entry = exact(item, {
      symbol: is('ALL', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'),
      startUtc: iso,
      endUtc: iso,
      noticeUrl: (v) => https(v) && /^https:\/\/([a-z0-9-]+\.)*binance\.com\//.test(v as string),
      noticeSha256: hex,
      approvedBy: text,
    });
    const start = Date.parse(entry['startUtc'] as string);
    const end = Date.parse(entry['endUtc'] as string);
    if (end <= start) throw new Refusal('RECORD_INVALID');
    return { symbol: entry['symbol'] as string, start, end };
  });
  return { value: entries, sha256: record.sha256 };
}

// ---------------------------------------------------------------------------------------------
// Lock.

const LOCK = 'acquire.lock';

const lockFields = { pid: count, bootId: text, token: text, command: text };

export function acquireLock(host: Host, command: string) {
  const token = randomBytes(16).toString('hex');
  const lock = { pid: host.pid, bootId: host.bootId(), token, command };
  try {
    writeOnce(host.controlDir, LOCK, canonical(lock));
  } catch (error) {
    if (error instanceof Refusal) throw new Refusal('LOCKED');
    throw error;
  }
  const release = () => {
    fs.unlinkSync(path.join(host.controlDir, LOCK));
    syncDir(host.controlDir);
  };
  return { token, release };
}

/**
 * For an inner command: the lock must name this process's living parent and the matching command, and
 * the parent must have handed over the lock's token. Returns a check to repeat just before writing,
 * because a killed parent leaves its child running after `recover` has cleared the lock.
 */
export function requireParentLock(host: Host, command: string, token: () => string) {
  const read = () => {
    const file = path.join(host.controlDir, LOCK);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
      throw new Refusal('LOCK_REQUIRED');
    const lock = exact(parseJson(fs.readFileSync(file, 'utf8')), lockFields);
    if (lock['pid'] !== host.ppid() || lock['command'] !== command)
      throw new Refusal('LOCK_REQUIRED');
    return lock['token'];
  };
  // The lock first: the token comes from standard input, which a direct call may leave open.
  const held = read();
  if (token() !== held) throw new Refusal('LOCK_REQUIRED');
  return () => {
    if (read() !== held) throw new Refusal('LOCK_REQUIRED');
  };
}

/** Owner-only: clears a lock whose process is gone. Claiming its digest first makes it race-free. */
export function recoverLock(host: Host) {
  const file = path.join(host.controlDir, LOCK);
  if (!fs.existsSync(file)) throw new Refusal('NOT_LOCKED');
  const bytes = fs.readFileSync(file);
  const lock = exact(parseJson(bytes.toString('utf8')), lockFields);
  if (lock['bootId'] === host.bootId() && host.pidAlive(lock['pid'] as number))
    throw new Refusal('LOCK_HOLDER_ALIVE');
  const recovered = path.join(host.controlDir, 'recovered');
  ensureDir(recovered);
  if (writeOnce(recovered, `${sha256(bytes)}.json`, bytes) === 'same')
    throw new Refusal('RECOVERY_INCOMPLETE');
  fs.unlinkSync(file);
  syncDir(host.controlDir);
}

// ---------------------------------------------------------------------------------------------
// Ledger: a hash-linked series of files with a checkpoint in the control folder and in the vault.

export type Outcome = 'OK' | 'FAILED' | 'NOT_SENT';
type EntryBody =
  | { type: 'OPEN'; authorizationSha256: string; environmentSha256: string }
  | { type: 'RESUME'; environmentSha256: string }
  | { type: 'RESERVE'; key: string; method: 'GET' | 'HEAD'; bytes: number }
  | {
      type: 'SETTLE';
      reserve: number;
      outcome: Outcome;
      code: string;
      /** The authorization ends here, whether or not SPENT follows. */
      terminal: boolean;
      /** Body bytes handed to the tool, whether or not it accepted them. */
      delivered: number;
      sha256: string | null;
      etag: string | null;
      lastModified: string | null;
    }
  | { type: 'SPENT'; code: string }
  | { type: 'SEAL' };
export type Entry = { seq: number; previous: string; at: number } & EntryBody;
type Checkpoint = { seq: number; sha256: string };

const ZERO = '0'.repeat(64);
const entryName = (seq: number) => `${String(seq).padStart(6, '0')}.json`;

export class Ledger {
  readonly entries: Entry[] = [];
  private readonly digests: string[] = [ZERO];
  private readonly dir: string;
  private readonly parent: string;
  private readonly mirror: string;
  private readonly nonce: string;
  private readonly host: Host;

  /** Opens the ledger as it stands and refuses any state a crash alone could not have left. */
  constructor(host: Host, nonce: string) {
    this.host = host;
    this.nonce = nonce;
    this.parent = path.join(host.controlDir, 'ledger');
    this.dir = path.join(this.parent, nonce);
    this.mirror = path.join(host.vaultDir, 'checkpoints');
    for (const dir of [this.parent, this.dir, this.mirror]) {
      ensureDir(dir);
      clearTemporary(dir);
    }
    fs.readdirSync(this.dir)
      .sort(byText)
      .forEach((name, index) => {
        const bytes = fs.readFileSync(path.join(this.dir, name), 'utf8');
        let entry: Entry;
        try {
          entry = parseJson(bytes) as Entry;
        } catch {
          throw new Refusal('LEDGER_DAMAGED');
        }
        if (
          name !== entryName(index + 1) ||
          entry.seq !== index + 1 ||
          entry.previous !== this.digests[index]
        )
          throw new Refusal('LEDGER_DAMAGED');
        this.entries.push(entry);
        this.digests.push(sha256(bytes));
      });
    const written = this.entries.length;
    // A checkpoint past the last entry matches no digest, so it is refused while it is read.
    const control = this.checkpoint(path.join(this.parent, `${nonce}.checkpoint.json`));
    const vault = this.checkpoint(path.join(this.mirror, `${nonce}.json`));
    if (vault > control || written - vault > 1) throw new Refusal('LEDGER_DAMAGED');
    const marked = fs.existsSync(this.nonceFile());
    if (marked ? written === 0 : written > 1) throw new Refusal('LEDGER_DAMAGED');
    if (written > vault) this.writeCheckpoints();
  }

  private nonceFile() {
    return path.join(this.host.controlDir, 'nonces', `${this.nonce}.json`);
  }

  private checkpoint(file: string): number {
    if (!fs.existsSync(file)) return 0;
    let point: Checkpoint;
    try {
      point = exact(parseJson(fs.readFileSync(file, 'utf8')), {
        seq: count,
        sha256: hex,
      }) as Checkpoint;
    } catch {
      throw new Refusal('LEDGER_DAMAGED');
    }
    if (point.seq === 0 || this.digests[point.seq] !== point.sha256)
      throw new Refusal('LEDGER_DAMAGED');
    return point.seq;
  }

  private writeCheckpoints() {
    const point = canonical({ seq: this.entries.length, sha256: this.head() });
    replaceFile(this.parent, `${this.nonce}.checkpoint.json`, point);
    replaceFile(this.mirror, `${this.nonce}.json`, point);
  }

  head() {
    return this.digests.at(-1)!;
  }

  /** Durable, with both checkpoints, before it returns. */
  append(body: EntryBody): number {
    if (body.type === 'RESERVE') this.requireOpen();
    const at = this.host.now();
    if (at < (this.entries.at(-1)?.at ?? 0)) throw new Refusal('CLOCK_REGRESSED');
    const entry = { seq: this.entries.length + 1, previous: this.head(), at, ...body };
    const bytes = canonical(entry);
    writeOnce(this.dir, entryName(entry.seq), bytes);
    this.entries.push(entry);
    this.digests.push(sha256(bytes));
    this.writeCheckpoints();
    return entry.seq;
  }

  /** The first entry is durable before the nonce marker, and the marker before any request. */
  start(authorization: Loaded<Authorization>, environmentSha256: string, volumeUuid: string) {
    const first = this.entries[0];
    if (!first)
      this.append({ type: 'OPEN', authorizationSha256: authorization.sha256, environmentSha256 });
    else if (first.type !== 'OPEN' || first.authorizationSha256 !== authorization.sha256)
      throw new Refusal('AUTHORIZATION_REPLAYED');
    const nonces = path.join(this.host.controlDir, 'nonces');
    ensureDir(nonces);
    clearTemporary(nonces);
    const marker = canonical({
      authorizationSha256: authorization.sha256,
      purpose: authorization.value.purpose,
      volumeUuid,
    });
    try {
      writeOnce(nonces, `${this.nonce}.json`, marker);
    } catch (error) {
      if (error instanceof Refusal) throw new Refusal('AUTHORIZATION_REPLAYED');
      throw error;
    }
    this.requireOpen();
    if (first) this.append({ type: 'RESUME', environmentSha256 });
  }

  /**
   * Why no further request may be sent, or null. It is derived from the entries alone, so no crash can
   * lose it. After a reservation with no settlement the reply is unknown: it may have been a block, or
   * more bytes than were reserved.
   */
  stopped(): 'NONCE_SPENT' | 'UNRECONCILED' | null {
    const settled = this.settlements();
    if (
      this.entries.some(
        // Anything but an explicit `false` is terminal.
        (entry) => entry.type === 'SPENT' || (entry.type === 'SETTLE' && entry.terminal !== false),
      )
    )
      return 'NONCE_SPENT';
    return this.entries.some((entry) => entry.type === 'RESERVE' && !settled.has(entry.seq))
      ? 'UNRECONCILED'
      : null;
  }

  private requireOpen() {
    const stopped = this.stopped();
    if (stopped) throw new Refusal(stopped);
    if (this.entries.some((entry) => entry.type === 'SEAL')) throw new Refusal('NONCE_SPENT');
  }

  settlements() {
    return new Map(
      this.entries.flatMap((entry) => (entry.type === 'SETTLE' ? [[entry.reserve, entry]] : [])),
    );
  }

  /**
   * What the budget has been charged. An unsettled GET is charged the whole allowance, because what it
   * delivered is unknown.
   */
  used() {
    const settled = this.settlements();
    let requests = 0;
    let bytes = 0;
    for (const entry of this.entries) {
      if (entry.type !== 'RESERVE') continue;
      requests++;
      const settle = settled.get(entry.seq);
      if (!settle) bytes += entry.method === 'GET' ? LIMITS.bodyBytes : 0;
      else if (settle.outcome === 'OK') bytes += settle.delivered;
      else if (settle.outcome === 'FAILED') bytes += Math.max(entry.bytes, settle.delivered);
    }
    return { requests, bytes };
  }

  /** Requests beyond the first for each file, over the whole authorization. */
  retries() {
    const keys = this.entries.flatMap((entry) => (entry.type === 'RESERVE' ? [entry.key] : []));
    return keys.length - new Set(keys).size;
  }

  attempts(key: string) {
    return this.entries.filter((entry) => entry.type === 'RESERVE' && entry.key === key).length;
  }

  /** key → its successful settlement. */
  completed() {
    const settled = this.settlements();
    return new Map(
      this.entries.flatMap((entry) => {
        const settle = entry.type === 'RESERVE' ? settled.get(entry.seq) : undefined;
        return entry.type === 'RESERVE' && settle?.outcome === 'OK' ? [[entry.key, settle]] : [];
      }),
    );
  }
}
