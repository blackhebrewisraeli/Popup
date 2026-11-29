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
import { evaluatePlan, JSON_VERSION, PLAN_DIR, planFileCommand } from './futuresPlanFile';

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
type Group = Record<string, unknown>;
/** The shipped --entries example: SOLUSDT Short and ETHUSDT Long, 10 USDT shared collateral. */
const batchExample = JSON.parse(
  readFileSync('docs/futures-batch.example.json', 'utf8'),
) as Group & {
  entries: [Group, Group];
};
const [solShort, ethLong] = batchExample.entries;
const batchFile = (changes: Group = {}) => JSON.stringify({ ...batchExample, ...changes });
const fixtures = {
  // The shipped example: 0.71 SOL, collateral binds.
  'planned.json': file(),
  'does-not-fit.json': file({ limits: { maxLossPerTradeUsdt: '0.15' } }),
  'invalid.json': file({ candidate: { side: 'SELL' } }),
  'batch.json': batchFile(),
  'batch-more-collateral.json': batchFile({
    account: { cumulativeLossUsdt: '0', availableCollateralUsdt: '43.92' },
  }),
  'batch-mixed.json': batchFile({
    entries: [
      solShort,
      // A field of the shared account inside the candidate is an unknown key, not an override.
      {
        id: 'sol-bad',
        candidate: {
          ...(solShort['candidate'] as Group),
          side: 'SELL',
          availableCollateralUsdt: '40',
        },
        rules: solShort['rules'],
      },
      // A shared group in an entry is refused, never applied.
      {
        ...ethLong,
        id: 'eth-more-room',
        account: { cumulativeLossUsdt: '0', availableCollateralUsdt: '43.92' },
      },
      ethLong,
    ],
  }),
  'batch-bad-shared.json': batchFile({
    version: 2,
    note: 'x',
    limits: { maxLossPerTradeUsdt: 2, maxCumulativeLossUsdt: '20' },
    account: { cumulativeLossUsdt: '0', availableCollateralUsdt: '-1' },
    entries: [solShort, solShort, 'eth-long', { ...ethLong, id: ' eth-long' }],
  }),
  'batch-empty.json': JSON.stringify({ version: 1, entries: [] }),
};
type Result = { id?: string; version: number; status: string; source: string } & Group;
type Report = { version: number; results: Result[] };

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

/** The real CLI in a child process, from the temporary root: stdout, stderr and the exit code. */
const cli = (args: string[]) =>
  promisify(execFile)(
    resolve('node_modules/.bin/tsx'),
    [resolve('scripts/futuresPlanBatch.ts'), ...args],
    { cwd: root },
  ).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    // execFile rejects on a non-zero exit, with code, stdout and stderr.
    (error: { code: number; stdout: string; stderr: string }) => error,
  );

describe('a mixed batch through the real CLI', () => {
  it('reports planned, does_not_fit and invalid_input in input order, with batch exit 1', async () => {
    // Not alphabetical, so the order shown is the order given.
    const names = ['does-not-fit.json', 'planned.json', 'invalid.json'];
    const run = await cli(names);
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
      // A batch-level input error is a JSON result, so it goes to stdout like a report.
      await main(['--entries', 'batch-bad-shared.json'], dir);
      expect(process.exitCode).toBe(2);
      expect(log).toHaveBeenCalledTimes(2);
      expect(JSON.parse(log.mock.calls[1]?.[0] as string)).toMatchObject({
        status: 'invalid_batch_input',
      });
      expect(error).toHaveBeenCalledOnce();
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

describe('--entries: one batch file, shared inputs once, one result per entry', () => {
  const entries = async (name: string) => {
    const { code, text } = await planBatchCommand(['--entries', name], dir);
    return { code, json: JSON.parse(text) as Report & Group };
  };
  const sizes = (report: Report) =>
    report.results.map(({ id, plan }) => [id, (plan as Group)['quantity']]);

  it('sizes both candidates against the shared collateral, so changing it changes both', async () => {
    // 10 USDT binds both. SOL: 0.71 × 70 / 5 + fee 0.02485 = 9.96485 ≤ 10, 0.72 needs 10.1052.
    // ETH: 0.016 × 3001.5 / 5 + fee 0.024012 = 9.628812 ≤ 10, 0.017 needs 10.23061275.
    const tight = await entries('batch.json');
    expect(tight.code).toBe(0);
    expect(sizes(tight.json)).toEqual([
      ['sol-short', '0.71'],
      ['eth-long', '0.016'],
    ]);
    // 43.92 USDT: the 2 USDT loss cap binds both instead. SOL: 2 ÷ 2.25109 → 0.88. ETH: the stop
    // fills at 2940 × 0.9995 = 2938.53, so 62.97 + (3001.5 + 2938.53) × 0.0005 = 65.940015 per
    // unit, and 2 ÷ 65.940015 → 0.03 (1.97820045 USDT; 0.031 would lose 2.044140465).
    const roomy = await entries('batch-more-collateral.json');
    expect(roomy.code).toBe(0);
    expect(sizes(roomy.json)).toEqual([
      ['sol-short', '0.88'],
      ['eth-long', '0.03'],
    ]);
    expect(roomy.json.results[1]).toMatchObject({
      plan: { estimatedLossAtStop: '1.97820045', collateralRoom: '43.92' },
      nextLotStep: {
        quantity: '0.031',
        blockedBy: [
          'estimated loss at the stop 2.044140465 USDT, above the 2 USDT per-trade loss cap',
        ],
      },
    });
  });

  it('gives each entry the single-plan result for it plus the shared groups, decimals exact', async () => {
    const { json } = await entries('batch.json');
    expect(json.version).toBe(BATCH_JSON_VERSION);
    const { limits, account, assumptions } = batchExample;
    for (const [i, entry] of batchExample.entries.entries()) {
      const { id, ...result } = json.results[i] as Result;
      expect(id).toBe(entry['id']);
      const planFile = {
        candidate: entry['candidate'],
        rules: entry['rules'],
        limits,
        account,
        assumptions,
      };
      expect(result).toEqual(
        JSON.parse(evaluatePlan(JSON.stringify(planFile), 'batch.json', true).text) as unknown,
      );
    }
    // Decimals stay exact strings, never JSON numbers, in the planner's canonical form ("3001.50"
    // is "3001.5"), from the entry and from the shared groups alike.
    expect(json.results[1]).toMatchObject({
      version: JSON_VERSION,
      source: 'batch.json',
      plan: {
        entryTrigger: '3000',
        entryLimit: '3001.5',
        stopLoss: '2940',
        notional: '48.024',
        takerFeeRate: '0.0005',
        collateralRoom: '10',
        rules: ethLong['rules'],
      },
    });
  });

  it('gives a bad candidate and an override their own results without stopping the others', async () => {
    const { code, json } = await entries('batch-mixed.json');
    expect(code).toBe(1);
    expect(json.results.map(({ id, status }) => [id, status])).toEqual([
      ['sol-short', 'planned'],
      ['sol-bad', 'invalid_input'],
      ['eth-more-room', 'invalid_input'],
      ['eth-long', 'planned'],
    ]);
    expect(json.results[1]).toMatchObject({
      reasons: [
        'candidate.availableCollateralUsdt: unknown key',
        'candidate.side: "LONG" or "SHORT" is required',
      ],
    });
    // Refused rather than applied: with 43.92 USDT it would have planned 0.03 ETH.
    expect(json.results[2]).toMatchObject({
      reasons: ['account: shared by every entry; set it once at the top of the batch file'],
    });
    expect(json.results[2]).not.toHaveProperty('plan');
    // The candidates around them plan as they do alone, against the 10 USDT shared collateral.
    expect(sizes({ ...json, results: [json.results[0], json.results[3]] as Result[] })).toEqual([
      ['sol-short', '0.71'],
      ['eth-long', '0.016'],
    ]);
  });

  it('runs through the real CLI with the report on stdout', async () => {
    const run = await cli(['--entries', 'batch-mixed.json']);
    expect(run.code).toBe(1);
    expect(run.stderr).toBe('');
    expect(JSON.parse(run.stdout)).toEqual((await entries('batch-mixed.json')).json);
  }, 60_000);

  it('reports invalid shared inputs or entry ids as one batch error, and plans nothing', async () => {
    expect(await entries('batch-bad-shared.json')).toEqual({
      code: 2,
      json: {
        version: BATCH_JSON_VERSION,
        status: 'invalid_batch_input',
        source: 'batch-bad-shared.json',
        reasons: [
          'note: unknown key',
          'version: 1 is required',
          'limits.maxLossPerTradeUsdt: write the decimal as a string, "2", so it stays exact',
          'account.availableCollateralUsdt: a plain decimal string such as "70.05" is required',
          'entries[1].id: "sol-short" is already used',
          'entries[2]: an object with id, candidate, rules is required',
          'entries[3].id: 1 to 64 letters, digits, ".", "_", ":" or "-", starting with a letter or digit, is required',
        ],
      },
    });
    expect((await entries('batch-empty.json')).json['reasons']).toEqual([
      'limits: an object with maxLossPerTradeUsdt, maxCumulativeLossUsdt is required',
      'account: an object with cumulativeLossUsdt, availableCollateralUsdt is required',
      'assumptions: an object with takerFeeRate, stopSlippageBps is required',
      'entries: a non-empty list of { id, candidate, rules } is required',
    ]);
  });

  it('refuses a batch file outside the plan directory, unreadable, or not JSON', async () => {
    const refused = async (name: string) => (await entries(name)).json['reasons'];
    expect(await refused('absent.json')).toEqual([
      `batch files are read only as regular .json files in ${dir}/`,
    ]);
    expect(await refused('../batch.json')).toEqual([
      `batch files are read only as regular .json files in ${dir}/`,
    ]);
    vi.mocked(readFile)
      .mockRejectedValueOnce(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
      .mockRejectedValueOnce(new Error('no code'))
      .mockResolvedValueOnce('{"version": 1, x}');
    expect(await refused('batch.json')).toEqual(['the batch file could not be read (EACCES)']);
    expect(await refused('batch.json')).toEqual([
      'the batch file could not be read (unknown error)',
    ]);
    expect(await refused('batch.json')).toEqual(['not valid JSON']);
    expect(await refused('planned.json')).toEqual([
      'candidate: unknown key',
      'rules: unknown key',
      'version: 1 is required',
      'entries: a non-empty list of { id, candidate, rules } is required',
    ]);
    expect((await entries('[]')).code).toBe(2);
  });

  it('takes exactly one batch file after --entries, as the first argument', async () => {
    for (const args of [
      ['--entries'],
      ['--entries', 'a.json', 'b.json'],
      ['a.json', '--entries'],
    ]) {
      expect(await planBatchCommand(args, dir)).toEqual({ code: 2, text: BATCH_USAGE });
    }
  });
});
