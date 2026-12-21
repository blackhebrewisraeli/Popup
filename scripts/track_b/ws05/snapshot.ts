import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digestBytes } from '../../../supabase/functions/_shared/webSha256.ts';
import type { Provenance } from './analysis.ts';

const ROOT = fileURLToPath(new URL('./fixtures/', import.meta.url));
const INVENTORY = {
  'synthetic-flat.json': {
    source: 'synthetic',
    fixture: 'synthetic-flat.json',
    generator: 'b1.3-constant-ohlc-and-volume-v1',
    byteLength: 20051,
    sha256: '2d53fb7ea32e04dd6140b834b342baf5274474c2e2100ff7ad36b15a5bd7fb25',
  },
  'synthetic-partial.json': {
    source: 'synthetic',
    fixture: 'synthetic-partial.json',
    generator: 'b1.3-constant-15m-only-v1',
    byteLength: 5381,
    sha256: 'a08bd8b9e6008d2431888d67793a3998636c046a7b447dd76682c03658357dc0',
  },
} satisfies Record<string, Provenance & { byteLength: number }>;

export class SnapshotError extends Error {}

export async function loadSnapshot(name: string) {
  if (!Object.hasOwn(INVENTORY, name)) throw new SnapshotError('UNAUTHORIZED_FIXTURE');
  const { byteLength, ...provenance } = INVENTORY[name as keyof typeof INVENTORY];
  const path = join(ROOT, name);
  // A canonical root and file path rule out symlinks anywhere in their ancestry.
  if (realpathSync(ROOT) !== dirname(path)) {
    throw new SnapshotError('UNSAFE_FIXTURE_PATH');
  }
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1 || realpathSync(path) !== path) {
    throw new SnapshotError('UNSAFE_FIXTURE_PATH');
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes: Buffer;
  try {
    const opened = fstatSync(fd);
    const current = lstatSync(path);
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.dev !== current.dev ||
      opened.ino !== current.ino ||
      !current.isFile() ||
      current.nlink !== 1 ||
      realpathSync(path) !== path
    ) {
      throw new SnapshotError('UNSAFE_FIXTURE_PATH');
    }
    if (opened.size !== byteLength || current.size !== byteLength) {
      throw new SnapshotError('FIXTURE_HASH_MISMATCH');
    }
    const buffer = Buffer.alloc(byteLength + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    const after = fstatSync(fd);
    const afterPath = lstatSync(path);
    if (
      !after.isFile() ||
      after.nlink !== 1 ||
      !afterPath.isFile() ||
      afterPath.nlink !== 1 ||
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      after.dev !== afterPath.dev ||
      after.ino !== afterPath.ino ||
      realpathSync(path) !== path
    ) {
      throw new SnapshotError('UNSAFE_FIXTURE_PATH');
    }
    if (
      length !== byteLength ||
      after.size !== byteLength ||
      afterPath.size !== byteLength ||
      after.mtimeMs !== opened.mtimeMs ||
      after.ctimeMs !== opened.ctimeMs
    ) {
      throw new SnapshotError('FIXTURE_HASH_MISMATCH');
    }
    bytes = buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
  if ((await digestBytes(bytes)) !== provenance.sha256)
    throw new SnapshotError('FIXTURE_HASH_MISMATCH');
  try {
    return {
      snapshot: JSON.parse(bytes.toString('utf8')) as unknown,
      provenance,
    };
  } catch {
    throw new SnapshotError('MALFORMED_JSON');
  }
}
