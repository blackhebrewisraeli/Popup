import fs from 'node:fs';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { canonical, ensureDir, writeOnce } from './control.ts';
import type { Host, Ledger } from './control.ts';
import {
  DATASET_NAME,
  LIMITS,
  Refusal,
  byText,
  md5,
  sameInstant,
  sha256,
  sidecarTarget,
  zipTarget,
} from './plan.ts';
import type { Plan, PlanEntry, Target } from './plan.ts';

/** Exact size and MD5 = the planned ETag. */
export function checkBody(bytes: Uint8Array, target: Target) {
  if (bytes.length !== target.bytes || md5(bytes) !== target.etag)
    throw new Refusal('UPSTREAM_CHANGED');
}

/** The ZIP digest stated by a sidecar that is byte for byte `<sha256>  <zip name>\n`. */
export function readSidecar(bytes: Uint8Array, file: PlanEntry): string {
  const text = Buffer.from(bytes).toString('latin1');
  const digest = text.slice(0, 64);
  if (!/^[0-9a-f]{64}$/.test(digest) || text !== `${digest}  ${file.key.split('/').at(-1)}\n`)
    throw new Refusal('SIDECAR_INVALID');
  return digest;
}

const unsafe = (): never => {
  throw new Refusal('ZIP_UNSAFE');
};

function hasZip64(extra: Buffer) {
  let at = 0;
  while (at + 4 <= extra.length) {
    if (extra.readUInt16LE(at) === 0x0001) return true;
    at += 4 + extra.readUInt16LE(at + 2);
  }
  return at !== extra.length;
}

/** The one planned member, inflated in memory. Every byte of the file must belong to a record. */
export function readZip(input: Uint8Array, member: string): Buffer {
  const zip = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const end = zip.length - 22;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) unsafe();
  const centralSize = zip.readUInt32LE(end + 12);
  const central = zip.readUInt32LE(end + 16);
  if (
    zip.readUInt32LE(end + 4) !== 0 || // disk numbers
    zip.readUInt16LE(end + 8) !== 1 ||
    zip.readUInt16LE(end + 10) !== 1 ||
    zip.readUInt16LE(end + 20) !== 0 || // archive comment
    central + centralSize !== end ||
    centralSize < 46 ||
    zip.readUInt32LE(central) !== 0x02014b50
  )
    unsafe();
  const flags = zip.readUInt16LE(central + 8);
  const method = zip.readUInt16LE(central + 10);
  const crc = zip.readUInt32LE(central + 16);
  const packed = zip.readUInt32LE(central + 20);
  const size = zip.readUInt32LE(central + 24);
  const nameLength = zip.readUInt16LE(central + 28);
  const extraLength = zip.readUInt16LE(central + 30);
  const unixType = (zip.readUInt32LE(central + 38) >>> 28) & 0xf;
  if (
    flags !== 0 || // encryption, data descriptors
    (method !== 0 && method !== 8) ||
    zip.readUInt16LE(central + 32) !== 0 || // member comment
    zip.readUInt16LE(central + 34) !== 0 ||
    zip.readUInt32LE(central + 42) !== 0 || // the member must start the file
    46 + nameLength + extraLength !== centralSize ||
    (unixType !== 0 && unixType !== 8) || // regular files only
    zip.toString('latin1', central + 46, central + 46 + nameLength) !== member ||
    hasZip64(zip.subarray(central + 46 + nameLength, end)) ||
    size === 0 ||
    size > LIMITS.memberBytes ||
    size > packed * LIMITS.inflationRatio
  )
    unsafe();
  if (central < 30 || zip.readUInt32LE(0) !== 0x04034b50) unsafe();
  const localName = zip.readUInt16LE(26);
  const body = 30 + localName + zip.readUInt16LE(28);
  if (
    zip.readUInt16LE(6) !== flags ||
    zip.readUInt16LE(8) !== method ||
    zip.readUInt32LE(14) !== crc ||
    zip.readUInt32LE(18) !== packed ||
    zip.readUInt32LE(22) !== size ||
    zip.toString('latin1', 30, 30 + localName) !== member ||
    body + packed !== central ||
    hasZip64(zip.subarray(30 + localName, body))
  )
    unsafe();
  const data = zip.subarray(body, central);
  let content = data;
  if (method === 8) {
    try {
      // With `info`, the engine reports how much input the stream used.
      const result = inflateRawSync(data, { maxOutputLength: size, info: true }) as unknown as {
        buffer: Buffer;
        engine: { bytesWritten: number };
      };
      if (result.engine.bytesWritten !== packed) unsafe();
      content = result.buffer;
    } catch {
      unsafe();
    }
  }
  if (content.length !== size || crc32(content) !== crc) unsafe();
  return content;
}

// ---------------------------------------------------------------------------------------------
// Content store. Market data is only ever written under the vault.

const objects = (host: Host) => path.join(host.vaultDir, 'objects');

export function vaultBytes(dir: string): number {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, item) => {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) return sum + vaultBytes(full);
    return sum + (item.isFile() ? fs.statSync(full).size : 0);
  }, 0);
}

export function putObject(host: Host, bytes: Uint8Array): string {
  const dir = objects(host);
  ensureDir(dir);
  const digest = sha256(bytes);
  writeOnce(dir, digest, bytes);
  if (sha256(fs.readFileSync(path.join(dir, digest))) !== digest) throw new Refusal('STORE_FAILED');
  return digest;
}

export function getObject(host: Host, digest: string): Buffer {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(path.join(objects(host), digest));
  } catch {
    throw new Refusal('DIGEST_MISMATCH');
  }
  if (sha256(bytes) !== digest) throw new Refusal('DIGEST_MISMATCH');
  return bytes;
}

export type ContentManifest = {
  schemaVersion: 'b4-dataset-content-v1';
  datasetName: string;
  files: { key: string; member: string; memberBytes: number; memberSha256: string }[];
};
export const datasetIdOf = (manifest: ContentManifest) =>
  `${DATASET_NAME}-${sha256(canonical(manifest))}`;

export type AcquisitionFile = {
  key: string;
  url: string;
  bytes: number;
  sha256: string;
  etag: string;
  lastModified: string;
  retrievedAt: number;
};
export type AcquisitionManifest = {
  schemaVersion: 'b4-acquisition-manifest-v1';
  datasetId: string;
  planSha256: string;
  files: { zip: AcquisitionFile; sidecar: AcquisitionFile & { text: string } }[];
  [field: string]: unknown;
};

/** The stored acquisition, refused unless it lists exactly the plan's files with the plan's metadata. */
export function getAcquisition(host: Host, plan: Plan, id: string): AcquisitionManifest {
  const acquisition = getRecord(host, 'acquisitions', id) as AcquisitionManifest;
  const same = (stored: AcquisitionFile, target: Target) =>
    stored.key === target.key &&
    stored.url === target.url &&
    stored.bytes === target.bytes &&
    stored.etag === target.etag &&
    sameInstant(stored.lastModified, target.lastModified);
  const { files } = acquisition;
  if (
    acquisition.schemaVersion !== 'b4-acquisition-manifest-v1' ||
    acquisition.planSha256 !== plan.sha256 ||
    !Array.isArray(files) ||
    files.length !== plan.files.length ||
    !plan.files.every((file, index) => {
      const { zip, sidecar } = files[index]!;
      const text = Buffer.from(sidecar.text, 'latin1');
      return (
        same(zip, zipTarget(file)) &&
        same(sidecar, sidecarTarget(file)) &&
        sha256(text) === sidecar.sha256 &&
        readSidecar(text, file) === zip.sha256
      );
    })
  )
    throw new Refusal('ACQUISITION_MISMATCH');
  return acquisition;
}

function folderOf(host: Host, name: string) {
  let dir = host.vaultDir;
  for (const part of name.split('/')) {
    dir = path.join(dir, part);
    ensureDir(dir);
  }
  return dir;
}
/** Stores a record under its own digest. */
export function putRecord(host: Host, folder: string, value: unknown): string {
  return putText(host, folder, canonical(value));
}
export function putText(host: Host, folder: string, text: string): string {
  const digest = sha256(text);
  writeOnce(folderOf(host, folder), `${digest}.json`, text);
  return digest;
}
export function getRecord(host: Host, folder: string, digest: string): unknown {
  let text: string;
  try {
    text = fs.readFileSync(path.join(host.vaultDir, folder, `${digest}.json`), 'utf8');
  } catch {
    throw new Refusal('RECORD_MISSING');
  }
  if (sha256(text) !== digest) throw new Refusal('DIGEST_MISMATCH');
  return JSON.parse(text);
}
export function listRecords(host: Host, folder: string): string[] {
  const dir = path.join(host.vaultDir, folder);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => /^[0-9a-f]{64}\.json$/.test(name))
    .map((name) => name.slice(0, 64))
    .sort(byText);
}

/**
 * Rechecks all 399 files and writes both manifests. Everything in them comes from the ledger and the
 * stored bytes, so sealing again after a crash writes the same files.
 */
export function seal(
  host: Host,
  plan: Plan,
  ledger: Ledger,
  nonce: string,
  records: { termsSha256: string; authorizationSha256: string },
  beforeWriting: () => void = () => undefined,
) {
  const stopped = ledger.stopped();
  if (stopped) throw new Refusal(stopped);
  const done = ledger.completed();
  const stored = (target: Target): [AcquisitionFile, Buffer] => {
    const settle = done.get(target.key);
    if (!settle?.sha256 || !settle.lastModified) throw new Refusal('INCOMPLETE');
    if (!sameInstant(settle.lastModified, target.lastModified))
      throw new Refusal('UPSTREAM_CHANGED');
    const bytes = getObject(host, settle.sha256);
    checkBody(bytes, target);
    const { key, url } = target;
    const file = { key, url, bytes: bytes.length, sha256: settle.sha256, etag: target.etag };
    return [{ ...file, lastModified: settle.lastModified, retrievedAt: settle.at }, bytes];
  };
  const stated = new Set<string>();
  const content: ContentManifest['files'] = [];
  const files = plan.files.map((file) => {
    const [sidecar, text] = stored(sidecarTarget(file));
    const [zip, bytes] = stored(zipTarget(file));
    if (readSidecar(text, file) !== zip.sha256) throw new Refusal('DIGEST_MISMATCH');
    stated.add(zip.sha256);
    const member = readZip(bytes, file.member);
    content.push({
      key: file.key,
      member: file.member,
      memberBytes: member.length,
      memberSha256: sha256(member),
    });
    return { zip, sidecar: { ...sidecar, text: text.toString('latin1') } };
  });
  if (stated.size !== plan.files.length) throw new Refusal('SIDECAR_INVALID');

  beforeWriting();
  if (!ledger.entries.some((entry) => entry.type === 'SEAL')) ledger.append({ type: 'SEAL' });
  const manifest: ContentManifest = {
    schemaVersion: 'b4-dataset-content-v1',
    datasetName: DATASET_NAME,
    files: content,
  };
  const datasetId = datasetIdOf(manifest);
  putRecord(host, 'datasets', manifest);
  const { nodeVersion, ...tool } = host.tool();
  const acquisition: AcquisitionManifest = {
    schemaVersion: 'b4-acquisition-manifest-v1',
    datasetId,
    planSha256: plan.sha256,
    nonce,
    termsAcceptanceSha256: records.termsSha256,
    authorizationSha256: records.authorizationSha256,
    environmentAttestationSha256s: [
      ...new Set(
        ledger.entries.flatMap((entry) =>
          entry.type === 'OPEN' || entry.type === 'RESUME' ? [entry.environmentSha256] : [],
        ),
      ),
    ],
    toolCommit: tool.commit,
    toolManifestSha256: tool.manifestSha256,
    nodeSha256: tool.nodeSha256,
    nodeVersion,
    ledgerSha256: ledger.head(),
    startedAt: ledger.entries[0]!.at,
    sealedAt: ledger.entries.at(-1)!.at,
    files,
  };
  return { datasetId, acquisitionId: putRecord(host, 'acquisitions', acquisition) };
}
