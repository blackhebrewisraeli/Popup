// @vitest-environment node
/**
 * The offline batch runner on SYNTHETIC SOLUSDT plans (docs/futures-plan.example.json): one report,
 * one per-plan --json result per file in input order, and the batch exit codes. No request leaves.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BATCH_JSON_VERSION, BATCH_USAGE, main, planBatchCommand } from './futuresPlanBatch';
import { JSON_VERSION, PLAN_DIR, planFileCommand } from './futuresPlanFile';

// The real readFile unless a test makes it fail: chmod 000 cannot, since root reads such a file.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const example = JSON.parse(readFileSync('docs/futures-plan.example.json', 'utf8')) as Record<
  string,
  Record<string, unknown>
>;
/** The example with some fields replaced, as file text. */
const file = (changes: Record<string, Record<string, unknown>> = {}) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(example).map(([group, fields]) => [group, { ...fields, ...changes[group] }]),
    ),
  );
const fixtures = {
  // The shipped example: 0.71 SOL, collateral binds.
  'planned.json': file(),
  'does-not-fit.json': file({ limits: { maxLossPerTradeUsdt: '0.15' } }),
  'invalid.json': file({ candidate: { side: 'SELL' } }),
};
type Report = { version: number; results: { version: number; status: string; source: string }[] };

/** A temporary root holding its own .zerochart-plans/futures/ with the fixtures. */
let root = '';
let dir = '';
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'futures-plan-batch-'));
  dir = join(root, PLAN_DIR);
  await mkdir(dir, { recursive: true });
  for (const [name, text] of Object.entries(fixtures)) await writeFile(join(dir, name), text);
});
afterAll(() => rm(root, { recursive: true }));

const single = async (name: string) =>
  JSON.parse((await planFileCommand(name, dir, true)).text) as unknown;

describe('a mixed batch through the real CLI', () => {
  it('reports planned, does_not_fit and invalid_input in input order, with batch exit 1', async () => {
    // Not alphabetical, so the order shown is the order given.
    const names = ['does-not-fit.json', 'planned.json', 'invalid.json'];
    const tsx = resolve('node_modules/.bin/tsx');
    const script = resolve('scripts/futuresPlanBatch.ts');
    const run = await promisify(execFile)(tsx, [script, ...names], { cwd: root }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      // execFile rejects on a non-zero exit, with code, stdout and stderr.
      (error: { code: number; stdout: string; stderr: string }) => error,
    );
    expect(run.code).toBe(1);
    expect(run.stderr).toBe('');
    const report = JSON.parse(run.stdout) as Report;
    expect(report.version).toBe(BATCH_JSON_VERSION);
    expect(report.results.map(({ status, source }) => [status, source])).toEqual([
      ['does_not_fit', 'does-not-fit.json'],
      ['planned', 'planned.json'],
      ['invalid_input', 'invalid.json'],
    ]);
    // Each entry is the single-file --json result for that file, field for field.
    expect(report.results).toEqual(await Promise.all(names.map(single)));
    expect(report.results[1]).toMatchObject({
      version: JSON_VERSION,
      plan: { quantity: '0.71', notional: '49.7', collateral: '9.94' },
      nextLotStep: { quantity: '0.72' },
    });
    expect(report.results[0]).toMatchObject({
      reasons: [expect.stringContaining('Skipped: the smallest valid order (0.08')],
    });
    expect(report.results[2]).toMatchObject({
      reasons: ['candidate.side: "LONG" or "SHORT" is required'],
    });
  }, 60_000);
});

describe('batch exit codes', () => {
  it('is 0 only when every plan is planned', async () => {
    const { code, text } = await planBatchCommand(['planned.json', 'planned.json'], dir);
    expect(code).toBe(0);
    expect((JSON.parse(text) as Report).results.map((r) => r.status)).toEqual([
      'planned',
      'planned',
    ]);
    expect((await planBatchCommand(['planned.json', 'does-not-fit.json'], dir)).code).toBe(1);
  });

  it('is 2 with the usage and no report when no file is named', async () => {
    expect(await planBatchCommand([], dir)).toEqual({ code: 2, text: BATCH_USAGE });
  });

  it('is what the command line sets, with the report on stdout and the usage on stderr', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await main(['planned.json', 'invalid.json'], dir);
      expect(process.exitCode).toBe(1);
      expect(log).toHaveBeenCalledOnce();
      const { results } = JSON.parse(log.mock.calls[0]?.[0] as string) as Report;
      expect(results.map((r) => r.status)).toEqual(['planned', 'invalid_input']);
      await main([], dir);
      expect(process.exitCode).toBe(2);
      expect(error).toHaveBeenCalledExactlyOnceWith(BATCH_USAGE);
      expect(log).toHaveBeenCalledOnce();
    } finally {
      // The runner's own exit code must not inherit the batch's.
      process.exitCode = undefined;
      log.mockRestore();
      error.mockRestore();
    }
  });
});

describe('a refused or unreadable plan does not stop the others', () => {
  it('reports a file outside the plan directory and one that cannot be read, then goes on', async () => {
    vi.mocked(readFile).mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    );
    const names = ['planned.json', 'absent.json', 'invalid.json', 'planned.json'];
    const { code, text } = await planBatchCommand(names, dir);
    expect(code).toBe(1);
    const { results } = JSON.parse(text) as Report;
    expect(results).toHaveLength(4);
    expect(results.map(({ status, source }) => [status, source])).toEqual([
      // The first read fails: invalid input, with the error code alone.
      ['invalid_input', 'planned.json'],
      ['invalid_input', 'absent.json'],
      ['invalid_input', 'invalid.json'],
      // The same file, read for real this time.
      ['planned', 'planned.json'],
    ]);
    expect(results[0]).toMatchObject({ reasons: ['the plan file could not be read (EACCES)'] });
    expect(results[1]).toMatchObject({
      reasons: [`plans are read only as regular .json files in ${dir}/`, expect.any(String)],
    });
  });
});
