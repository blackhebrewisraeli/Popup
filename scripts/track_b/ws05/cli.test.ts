import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli.ts';

const name = 'synthetic-flat.json';
const args = ['--input', name, '--json'];
const checkout = fileURLToPath(new URL('../../../', import.meta.url));
const entry = 'scripts/track_b/ws05/cli.ts';
const fixtureDir = 'scripts/track_b/ws05/fixtures';
const fixturePath = join(fixtureDir, name);
const digests = {
  [fixturePath]: '2d53fb7ea32e04dd6140b834b342baf5274474c2e2100ff7ad36b15a5bd7fb25',
  [join(fixtureDir, 'synthetic-partial.json')]:
    'a08bd8b9e6008d2431888d67793a3998636c046a7b447dd76682c03658357dc0',
};
const originalFixtures = new Map<string, Buffer>();
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

beforeAll(() => {
  for (const [path, sha256] of Object.entries(digests)) {
    const bytes = readFileSync(join(checkout, path));
    expect(digest(bytes)).toBe(sha256);
    originalFixtures.set(path, bytes);
  }
});

function assertFixtureIntegrity() {
  for (const [path, sha256] of Object.entries(digests)) {
    const bytes = readFileSync(join(checkout, path));
    expect(bytes.equals(originalFixtures.get(path)!)).toBe(true);
    expect(digest(bytes)).toBe(sha256);
  }
}

afterEach(assertFixtureIntegrity);

// Each destructive test gets byte-identical runtime and fixture copies. The production
// loader stays bound to its own fixture root, with no alternate-root CLI or runtime option.
function withScratch(run: (root: string) => void) {
  const root = mkdtempSync(join(checkout, '.ws05-test-'));
  try {
    for (const file of [
      entry,
      'scripts/track_b/ws05/analysis.ts',
      'scripts/track_b/ws05/snapshot.ts',
      'src/lib/indicators.ts',
      'src/lib/candleValidation.ts',
      'supabase/functions/_shared/stableSerialize.ts',
      'supabase/functions/_shared/webSha256.ts',
      ...Object.keys(digests),
    ]) {
      const target = join(root, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(checkout, file), target);
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function scratchDiagnostic(root: string) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', join(root, entry), ...args], {
    encoding: 'utf8',
    timeout: 10000,
  });
  expect(result.status, result.stderr).toBe(2);
  return JSON.parse(result.stdout).diagnostics;
}

describe('offline CLI', () => {
  it('replays byte-identically and renders equal observations in both modes', async () => {
    const first = await runCli(args);
    expect(first.exitCode).toBe(0);
    expect(await runCli(args)).toEqual(first);
    const human = await runCli(args.slice(0, 2));
    expect(human.exitCode).toBe(first.exitCode);
    expect(JSON.parse(human.text.slice(human.text.indexOf('\n') + 1))).toEqual(
      JSON.parse(first.text),
    );
  });
  it('executes the normal entry point with exit codes 0, 1 and 2', () => {
    for (const [input, code] of [
      [name, 0],
      ['synthetic-partial.json', 1],
      ['unauthorized.json', 2],
    ] as const) {
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', join(checkout, entry), '--input', input, '--json'],
        { encoding: 'utf8', timeout: 10000 },
      );
      expect(result.status, result.stderr).toBe(code);
      expect(JSON.parse(result.stdout).exitCode).toBe(code);
    }
  });
  it.each([
    '/synthetic-flat.json',
    '../synthetic-flat.json',
    'fixtures/synthetic-flat.json',
    './synthetic-flat.json',
    'unknown.json',
    'other\\synthetic-flat.json',
  ])('rejects unauthorized input %s', async (input) => {
    const result = await runCli(['--input', input, '--json']);
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.text).diagnostics).toEqual([{ code: 'UNAUTHORIZED_FIXTURE' }]);
  });
  it('rejects malformed arguments', async () => {
    expect((await runCli(['--json'])).exitCode).toBe(2);
  });
  it('rejects a symlink, directory, hardlink and unpinned content at the authorized filename', () => {
    withScratch((root) => {
      const path = join(root, fixturePath);
      const backup = path + '.test-backup';
      renameSync(path, backup);
      symlinkSync(backup, path);
      expect(scratchDiagnostic(root)).toEqual([{ code: 'UNSAFE_FIXTURE_PATH' }]);
      unlinkSync(path);
      mkdirSync(path);
      expect(scratchDiagnostic(root)).toEqual([{ code: 'UNSAFE_FIXTURE_PATH' }]);
      rmdirSync(path);
      linkSync(backup, path);
      expect(scratchDiagnostic(root)).toEqual([{ code: 'UNSAFE_FIXTURE_PATH' }]);
      unlinkSync(path);
      writeFileSync(path, '{"source":"synthetic"}');
      expect(scratchDiagnostic(root)).toEqual([{ code: 'FIXTURE_HASH_MISMATCH' }]);
      writeFileSync(path, ' '.repeat(originalFixtures.get(fixturePath)!.length));
      expect(scratchDiagnostic(root)).toEqual([{ code: 'FIXTURE_HASH_MISMATCH' }]);
    });
  });
  it('rejects a symlinked fixture directory', () => {
    withScratch((root) => {
      const path = join(root, fixtureDir);
      const moved = path + '.test-backup';
      renameSync(path, moved);
      symlinkSync(moved, path);
      expect(scratchDiagnostic(root)).toEqual([{ code: 'UNSAFE_FIXTURE_PATH' }]);
    });
  });
  it('cleans scratch copies after an intentionally failed test operation', () => {
    let scratch: string | undefined;
    expect(() =>
      withScratch((root) => {
        scratch = root;
        writeFileSync(join(root, fixturePath), 'invented replacement');
        throw new Error('intentional scratch failure');
      }),
    ).toThrow('intentional scratch failure');
    expect(scratch).toBeDefined();
    expect(existsSync(scratch!)).toBe(false);
    assertFixtureIntegrity();
  });
  it.each([
    ['grow', 2, 'FIXTURE_HASH_MISMATCH', 20052],
    ['truncate', 2, 'FIXTURE_HASH_MISMATCH', 20050],
    ['replace', 2, 'UNSAFE_FIXTURE_PATH', 20051],
    ['short reads', 0, null, 20051],
  ] as const)(
    'handles %s after descriptor validation with bounded reads',
    (operation, exitCode, diagnostic, bytes) => {
      withScratch((root) => {
        // The first read of this exact scratch inode occurs after the production metadata checks.
        // Inject a deterministic change at that boundary in a separate process.
        const script = `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        import { pathToFileURL } from 'node:url';
        const [entry, path, operation] = process.argv.slice(2);
        const fixture = fs.statSync(path);
        const read = fs.readSync;
        let first = true;
        let bytes = 0;
        let requests = 0;
        fs.readSync = (fd, buffer, offset, length, position) => {
          const stat = fs.fstatSync(fd);
          if (stat.dev !== fixture.dev || stat.ino !== fixture.ino) {
            return read(fd, buffer, offset, length, position);
          }
          requests++;
          if (first) {
            first = false;
            if (operation === 'grow') fs.appendFileSync(path, Buffer.alloc(65536, 32));
            if (operation === 'truncate') fs.truncateSync(path, fixture.size - 1);
            if (operation === 'replace') {
              fs.renameSync(path, path + '.moved');
              fs.copyFileSync(path + '.moved', path);
            }
          }
          const limit = operation === 'short reads' ? Math.min(length, 127) : length;
          const count = read(fd, buffer, offset, limit, position);
          bytes += count;
          return count;
        };
        syncBuiltinESMExports();
        const { runCli } = await import(pathToFileURL(entry).href);
        const result = await runCli(['--input', 'synthetic-flat.json', '--json']);
        process.stdout.write(JSON.stringify({ ...result, bytes, requests }));
      `;
        const result = spawnSync(
          process.execPath,
          [
            '--import',
            'tsx',
            '--input-type=module',
            '-e',
            script,
            'ws05-race-probe',
            join(root, entry),
            join(root, fixturePath),
            operation,
          ],
          { encoding: 'utf8', timeout: 10000 },
        );
        expect(result.status, result.stderr).toBe(0);
        const observed = JSON.parse(result.stdout);
        expect(observed.exitCode).toBe(exitCode);
        expect(observed.bytes).toBe(bytes);
        expect(observed.bytes).toBeLessThanOrEqual(originalFixtures.get(fixturePath)!.length + 1);
        expect(observed.requests).toBeGreaterThan(0);
        expect(JSON.parse(observed.text).diagnostics).toEqual(
          diagnostic ? [{ code: diagnostic }] : [],
        );
      });
    },
  );
  it('does not use fetch', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
    try {
      expect((await runCli(args)).exitCode).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
