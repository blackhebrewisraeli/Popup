// @vitest-environment node
/**
 * The offline plan-file command on SYNTHETIC SOLUSDT inputs (docs/futures-plan.example.json):
 * validation, planOrder's risk sizing, the limit that stops the next lot step, and the split
 * between invalid input (2) and a valid plan that does not fit (1). No request leaves a test.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { evaluatePlan, JSON_VERSION, PLAN_DIR, planFileCommand } from './futuresPlanFile';

// The real readFile unless a test makes it fail: chmod 000 cannot, since root reads such a file.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const EXAMPLE = 'docs/futures-plan.example.json';
const example = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as Record<
  string,
  Record<string, unknown>
>;

/** The example with some fields replaced, as file text. */
function file(changes: Record<string, Record<string, unknown>> = {}) {
  const merged = Object.fromEntries(
    Object.entries(example).map(([group, fields]) => [group, { ...fields, ...changes[group] }]),
  );
  return JSON.stringify(merged);
}
const run = (changes?: Record<string, Record<string, unknown>>) =>
  evaluatePlan(file(changes), 'plan.json');
/** A stand-in for PLAN_DIR holding a copy of the example. */
let dir = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'futures-plan-'));
  await copyFile(EXAMPLE, join(dir, 'sol-short.json'));
});
afterAll(() => rm(dir, { recursive: true }));
const RULES_NOTE =
  'Contract rules: as supplied in plan.json, local inputs only; not checked against current Binance rules.';

describe('a plan that fits', () => {
  it('is limited by the per-trade loss cap: 0.88 SOL, and 0.89 would lose 2.0034701 USDT', () => {
    const { code, text } = run({ account: { availableCollateralUsdt: '43.92' } });
    expect(code).toBe(0);
    for (const line of [
      'DRY RUN · Binance USDⓈ-M Futures order plan · not sent',
      'Size: 0.88 SOL · notional 61.6 USDT',
      'Collateral: 12.32 USDT initial margin (before fees)',
      'Entry fee reserve: 0.0308 USDT (taker fee on the notional) · margin + reserve 12.3508 USDT of the 43.92 USDT collateral room',
      'Planned loss at stop: 1.9809592 USDT if the stop fills at 72.18',
      // 0.89 × 2.25109 per unit.
      'Next lot step: 0.89 SOL does not fit: estimated loss at the stop 2.0034701 USDT, above the 2 USDT per-trade loss cap',
      RULES_NOTE,
    ]) {
      expect(text).toContain(line);
    }
  });

  it('is limited by collateral: 0.71 SOL fits with its entry fee, 0.72 SOL does not', async () => {
    // The shipped example, copied into the plan directory: the SOLUSDT Short with 10 USDT available.
    const { code, text } = await planFileCommand('sol-short.json', dir);
    expect(code).toBe(0);
    for (const line of [
      'Size: 0.71 SOL · notional 49.7 USDT',
      'Collateral: 9.94 USDT initial margin (before fees)',
      // 9.94 + 49.7 × 0.0005 = 9.96485 ≤ 10.
      'Entry fee reserve: 0.02485 USDT (taker fee on the notional) · margin + reserve 9.96485 USDT of the 10 USDT collateral room',
      'Planned loss at stop: 1.5982739 USDT if the stop fills at 72.18',
      // 0.72 × 70 / 5 + 50.4 × 0.0005 = 10.1052 > 10.
      'Next lot step: 0.72 SOL does not fit: initial margin 10.08 + entry fee 0.0252 = 10.1052 USDT, above the 10 USDT available collateral',
      'Contract rules: as supplied in sol-short.json',
    ]) {
      expect(text).toContain(line);
    }
  });

  it('lists every limit the next step breaks, not only the tightest', () => {
    // Regression: 1.99 per trade and 20 − 18 = 2 left of the cumulative cap. 0.89 SOL would lose
    // 2.0034701 USDT, which breaks both caps, though only the 1.99 cap sized the plan.
    const bothLoss = run({
      limits: { maxLossPerTradeUsdt: '1.99' },
      account: { cumulativeLossUsdt: '18', availableCollateralUsdt: '43.92' },
    });
    expect(bothLoss.code).toBe(0);
    expect(bothLoss.text).toContain('Size: 0.88 SOL');
    expect(bothLoss.text).toContain(
      [
        'Next lot step: 0.89 SOL does not fit: it breaks 2 limits',
        '  - estimated loss at the stop 2.0034701 USDT, above the 1.99 USDT per-trade loss cap',
        '  - estimated loss at the stop 2.0034701 USDT, above the 2 USDT left of the cumulative loss cap',
      ].join('\n'),
    );
    // Equal caps: 2 per trade and 2 left of the cumulative cap.
    const sameLoss = run({
      account: { cumulativeLossUsdt: '18', availableCollateralUsdt: '43.92' },
    });
    expect(sameLoss.text).toContain(
      [
        'Next lot step: 0.89 SOL does not fit: it breaks 2 limits',
        '  - estimated loss at the stop 2.0034701 USDT, above the 2 USDT per-trade loss cap',
        '  - estimated loss at the stop 2.0034701 USDT, above the 2 USDT left of the cumulative loss cap',
      ].join('\n'),
    );
    // 12.4 USDT caps collateral at 0.8835… → 0.88, the same step the loss cap allows.
    const lossAndCollateral = run({ account: { availableCollateralUsdt: '12.4' } });
    expect(lossAndCollateral.text).toContain(
      [
        'it breaks 2 limits',
        '  - estimated loss at the stop 2.0034701 USDT, above the 2 USDT per-trade loss cap',
        '  - initial margin 12.46 + entry fee 0.03115 = 12.49115 USDT, above the 12.4 USDT available collateral',
      ].join('\n'),
    );
  });

  it('names the budget left and the lot maxima when they bind', () => {
    // 44 − 40 = 4 USDT of budget: 4 × 5 / 70.175 = 0.285… → 0.28.
    expect(
      run({
        limits: { maxCumulativeLossUsdt: '44' },
        account: { cumulativeLossUsdt: '40', availableCollateralUsdt: '43.92' },
      }).text,
    ).toContain(
      'Next lot step: 0.29 SOL does not fit: initial margin 4.06 + entry fee 0.01015 = 4.07015 USDT, above the 4 USDT left of the 44 USDT budget',
    );
    const lots = run({ rules: { maxQty: '0.5', marketMaxQty: '0.5' } });
    expect(lots.text).toContain('Size: 0.5 SOL');
    expect(lots.text).toContain(
      [
        '  - above the LOT_SIZE maximum quantity 0.5',
        '  - above the MARKET_LOT_SIZE maximum quantity 0.5 (the stop closes at market)',
      ].join('\n'),
    );
  });
});

describe('a valid plan that does not fit', () => {
  it('is rejected when the minimum valid order is too large, with the planner’s reason', () => {
    expect(run({ limits: { maxLossPerTradeUsdt: '0.15' } })).toEqual({
      code: 1,
      text: [
        'DOES NOT FIT · Binance USDⓈ-M Futures order plan · nothing planned, nothing sent',
        '',
        'Skipped: the smallest valid order (0.08, 5.6 USDT notional, 1.12 USDT collateral, 0.1800872 USDT estimated loss) exceeds the limits (0.15 USDT loss, 10 USDT collateral left)',
        RULES_NOTE,
      ].join('\n'),
    });
  });

  it('is rejected when the cumulative loss allowance is used up', () => {
    const { code, text } = run({ account: { cumulativeLossUsdt: '20' } });
    expect(code).toBe(1);
    expect(text).toContain('The cumulative loss limit is reached (20 USDT)');
  });
});

describe('MIN_NOTIONAL: the first lot-grid quantity whose notional meets it', () => {
  // At the 70 entry limit, 0.01 SOL is exactly 0.7 USDT of notional.
  const capped = (minNotional: string, maxQty: string) =>
    run({ rules: { minNotional, maxQty, marketMaxQty: maxQty } });

  it('rejects a maximum of 0.01 when its notional is 1e-18 below the minimum', () => {
    // Regression: minNotional ÷ entry rounded down to exactly 0.01, so this planned 0.7 USDT.
    expect(capped('0.700000000000000001', '0.01')).toEqual({
      code: 1,
      text: [
        'DOES NOT FIT · Binance USDⓈ-M Futures order plan · nothing planned, nothing sent',
        '',
        'The smallest valid order is above the maximum quantity',
        RULES_NOTE,
      ].join('\n'),
    });
  });

  it('plans 0.01 when its notional equals the minimum exactly', () => {
    const { code, text } = capped('0.7', '0.01');
    expect(code).toBe(0);
    expect(text).toContain('Size: 0.01 SOL · notional 0.7 USDT');
  });

  it('plans the next lot step when that one reaches the minimum and fits the other limits', () => {
    const { code, text } = capped('0.700000000000000001', '0.02');
    expect(code).toBe(0);
    expect(text).toContain('Size: 0.02 SOL · notional 1.4 USDT');
  });
});

describe('the loss cap at the smallest valid order, exactly', () => {
  // Minimum 0.02 SOL (minQty 0.02, MIN_NOTIONAL 1); no fees or slippage, so the loss per unit is
  // the stop distance alone. The cap is 0.04 USDT per trade.
  const atMinimum = (stopLoss: string) =>
    run({
      candidate: { stopLoss },
      rules: { tickSize: '0.000000000000000001', minQty: '0.02', minNotional: '1' },
      limits: { maxLossPerTradeUsdt: '0.04' },
      assumptions: { takerFeeRate: '0', stopSlippageBps: 0 },
    });

  it('rejects a loss that exceeds the cap by less than 1e-18', () => {
    // Regression: 0.02 × 2.000000000000000001 = 0.04000000000000000002. Rounded down it passed the
    // minimum check, then the sizing fell one step below minQty and planned 0.01 SOL.
    expect(atMinimum('72.000000000000000001')).toEqual({
      code: 1,
      text: [
        'DOES NOT FIT · Binance USDⓈ-M Futures order plan · nothing planned, nothing sent',
        '',
        'Skipped: the smallest valid order (0.02, 1.4 USDT notional, 0.28 USDT collateral, 0.040000000000000001 USDT estimated loss) exceeds the limits (0.04 USDT loss, 10 USDT collateral left)',
        RULES_NOTE,
      ].join('\n'),
    });
  });

  it('accepts the minimum when its loss equals the cap exactly', () => {
    const { code, text } = atMinimum('72');
    expect(code).toBe(0);
    for (const line of [
      'Size: 0.02 SOL · notional 1.4 USDT',
      'Planned loss at stop: 0.04 USDT if the stop fills at 72',
      'Next lot step: 0.03 SOL does not fit: estimated loss at the stop 0.06 USDT, above the 0.04 USDT per-trade loss cap',
    ]) {
      expect(text).toContain(line);
    }
  });
});

describe('invalid input', () => {
  it('lists every problem at once and plans nothing', () => {
    const raw = JSON.parse(
      file({
        candidate: { side: 'SELL', entryLimit: 70, symbol: 'sol' },
        rules: { tickSize: '0', stepSize: '1e-2' },
        limits: { maxLossPerTradeUsdt: '50', maxCumulativeLossUsdt: '45' },
        account: { availableCollateralUsdt: '-1' },
        assumptions: { takerFeeRate: '5', stopSlippageBps: 1.5 },
      }),
    ) as Record<string, unknown>;
    expect(evaluatePlan(JSON.stringify({ ...raw, note: 'x' }), 'plan.json')).toEqual({
      code: 2,
      text: [
        'INVALID INPUT · plan.json · nothing planned',
        '- note: unknown key',
        '- candidate.symbol: a USDT perpetual such as "SOLUSDT" is required',
        '- candidate.side: "LONG" or "SHORT" is required',
        '- candidate.entryLimit: write the decimal as a string, "70", so it stays exact',
        '- rules.tickSize: must be above 0',
        '- rules.stepSize: a plain decimal string such as "70.05" is required',
        '- limits.maxCumulativeLossUsdt: must be above 0 and at most the 44 USDT budget',
        '- limits.maxLossPerTradeUsdt: must not exceed limits.maxCumulativeLossUsdt',
        '- account.availableCollateralUsdt: a plain decimal string such as "70.05" is required',
        '- assumptions.takerFeeRate: a rate per fill, at most 0.01 (0.0005 is 5 bps)',
        '- assumptions.stopSlippageBps: a whole number of bps from 0 to 500 is required',
      ].join('\n'),
    });
  });

  it('refuses zero lot filters, so a plan never succeeds with quantity 0', () => {
    // Regression: minQty and minNotional 0 with no collateral planned 0 SOL with exit 0.
    expect(
      run({
        rules: { minQty: '0', minNotional: '0', maxQty: '0', marketMaxQty: '0' },
        account: { availableCollateralUsdt: '0' },
      }),
    ).toEqual({
      code: 2,
      text: [
        'INVALID INPUT · plan.json · nothing planned',
        '- rules.minQty: must be above 0',
        '- rules.maxQty: must be above 0',
        '- rules.marketMaxQty: must be above 0',
        '- rules.minNotional: must be above 0',
      ].join('\n'),
    });
    // No collateral with real filters is a valid plan that does not fit.
    const empty = run({ account: { availableCollateralUsdt: '0' } });
    expect(empty.code).toBe(1);
    expect(empty.text).toContain('(2 USDT loss, 0 USDT collateral left)');
  });

  it('reports missing groups and keys, and JSON that does not parse', () => {
    const { rules: _, ...noRules } = example;
    expect(evaluatePlan(JSON.stringify(noRules), 'plan.json').text).toContain(
      '- rules: an object with tickSize, minPrice',
    );
    expect(run({ limits: { maxLossPerTradeUsdt: undefined } }).text).toContain(
      '- limits.maxLossPerTradeUsdt: missing',
    );
    expect(run({ limits: { maxLossPerTradeUsdt: '0' } }).text).toContain(
      '- limits.maxLossPerTradeUsdt: must be above 0',
    );
    expect(evaluatePlan('[]', 'plan.json').text).toContain('- the file must hold one object');
    // The parser's message quotes the input, so a fixed message is shown instead.
    expect(evaluatePlan('{"secret": x}', 'plan.json')).toEqual({
      code: 2,
      text: 'INVALID INPUT · plan.json · nothing planned\n- not valid JSON',
    });
  });

  it('treats the planner’s refusal of the candidate’s own prices as invalid input', () => {
    expect(run({ candidate: { stopLoss: '69.00' } })).toEqual({
      code: 2,
      text: [
        'INVALID INPUT · plan.json · nothing planned',
        '- A SHORT needs take profit < entry limit ≤ entry trigger < stop loss',
      ].join('\n'),
    });
    expect(run({ candidate: { entryLimit: '70.005' } }).text).toContain(
      '- The entry limit 70.005 is not a price on the 0.01 tick grid within the price filter',
    );
    expect(run({ candidate: { entryTriggerPriceType: 'INDEX' } }).text).toContain(
      '- candidate.entryTriggerPriceType: "MARK_PRICE" or "CONTRACT_PRICE" is required',
    );
  });

  it('reads only regular .json files in the plan directory', async () => {
    await writeFile(join(dir, 'tight.json'), file({ limits: { maxLossPerTradeUsdt: '0.15' } }));
    expect((await planFileCommand('tight.json', dir)).code).toBe(1);
    expect((await planFileCommand(join(dir, 'tight.json'), dir)).code).toBe(1);
    const refused = (argument: string) => ({
      code: 2,
      text: [
        `INVALID INPUT · ${argument} · nothing planned`,
        `- plans are read only as regular .json files in ${dir}/`,
        `- usage: npx tsx scripts/futuresPlanFile.ts [--json] <plan.json in ${PLAN_DIR}/>`,
      ].join('\n'),
    });
    for (const argument of [EXAMPLE, '../../etc/passwd', 'absent.json', 'sol-short.txt']) {
      expect(await planFileCommand(argument, dir)).toEqual(refused(argument));
    }
    expect((await planFileCommand(undefined)).text).toContain(
      `usage: npx tsx scripts/futuresPlanFile.ts [--json] <plan.json in ${PLAN_DIR}/>`,
    );
  });
});

describe('--json: one versioned result on stdout, for every exit code', () => {
  // The real CLI in a child process, run from a temporary root that holds its own
  // .zerochart-plans/futures/, so stdout and the exit code are what a caller sees.
  const exec = promisify(execFile);
  const tsx = resolve('node_modules/.bin/tsx');
  const script = resolve('scripts/futuresPlanFile.ts');
  /** 18-decimal prices: as JSON numbers they would round to 72 and 0.04. No fees or slippage. */
  const exact = (maxLossPerTradeUsdt: string) =>
    file({
      candidate: { stopLoss: '72.000000000000000001' },
      rules: { tickSize: '0.000000000000000001', minQty: '0.02', minNotional: '1' },
      limits: { maxLossPerTradeUsdt },
      assumptions: { takerFeeRate: '0', stopSlippageBps: 0 },
    });
  const fixtures = {
    'planned.json': exact('0.05'),
    'does-not-fit.json': exact('0.04'),
    'invalid.json': file({ candidate: { side: 'SELL', entryLimit: 70 } }),
  };
  type Run = { code: number; stdout: string; stderr: string };
  const runs: Record<string, Run> = {};
  let root = '';

  async function cli(name: string): Promise<Run> {
    try {
      const { stdout, stderr } = await exec(tsx, [script, '--json', name], { cwd: root });
      return { code: 0, stdout, stderr };
    } catch (error) {
      return error as Run; // execFile rejects on a non-zero exit, with code, stdout and stderr.
    }
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'futures-plan-json-'));
    await mkdir(join(root, PLAN_DIR), { recursive: true });
    for (const [name, text] of Object.entries(fixtures)) {
      await writeFile(join(root, PLAN_DIR, name), text);
    }
    const names = Object.keys(fixtures);
    const results = await Promise.all(names.map(cli));
    names.forEach((name, i) => (runs[name] = results[i] as Run));
  }, 60_000);
  afterAll(() => rm(root, { recursive: true }));

  const parsed = (name: string) => {
    const run = runs[name] as Run;
    expect(run.stderr).toBe('');
    return { code: run.code, json: JSON.parse(run.stdout) as unknown };
  };

  it('planned (exit 0): the plan and every limit the next lot step breaks, decimals exact', () => {
    expect(parsed('planned.json')).toEqual({
      code: 0,
      json: {
        version: JSON_VERSION,
        status: 'planned',
        source: 'planned.json',
        plan: {
          environment: 'binance_usdm_futures',
          symbol: 'SOLUSDT',
          side: 'SHORT',
          leverage: 5,
          marginType: 'ISOLATED',
          sizing: 'risk',
          entryTrigger: '70.05',
          entryTriggerPriceType: 'MARK_PRICE',
          entryLimit: '70',
          takeProfit: '66.5',
          stopLoss: '72.000000000000000001',
          // 0.05 ÷ 2.000000000000000001 = 0.0249… → 0.02 on the lot grid.
          quantity: '0.02',
          notional: '1.4',
          collateral: '0.28',
          entryFeeReserve: '0',
          takerFeeRate: '0',
          stopSlippageBps: '0',
          modeledStopFill: '72.000000000000000001',
          estimatedFeesAtStop: '0',
          // 0.02 × 2.000000000000000001 = 0.04000000000000000002, rounded up to 18 places.
          estimatedLossAtStop: '0.040000000000000001',
          maxLossUsdt: '0.05',
          collateralRoom: '10',
          cumulativeLossBefore: '0',
          budgetUsdt: '44',
          rules: {
            ...example['rules'],
            tickSize: '0.000000000000000001',
            minQty: '0.02',
            minNotional: '1',
          },
        },
        nextLotStep: {
          quantity: '0.03',
          blockedBy: [
            'estimated loss at the stop 0.060000000000000001 USDT, above the 0.05 USDT per-trade loss cap',
          ],
        },
      },
    });
  });

  it('does not fit (exit 1): the planner’s reason, and no plan', () => {
    expect(parsed('does-not-fit.json')).toEqual({
      code: 1,
      json: {
        version: JSON_VERSION,
        status: 'does_not_fit',
        source: 'does-not-fit.json',
        reasons: [
          'Skipped: the smallest valid order (0.02, 1.4 USDT notional, 0.28 USDT collateral, 0.040000000000000001 USDT estimated loss) exceeds the limits (0.04 USDT loss, 10 USDT collateral left)',
        ],
      },
    });
  });

  it('invalid input (exit 2): every problem, on stdout rather than stderr', () => {
    expect(parsed('invalid.json')).toEqual({
      code: 2,
      json: {
        version: JSON_VERSION,
        status: 'invalid_input',
        source: 'invalid.json',
        reasons: [
          'candidate.side: "LONG" or "SHORT" is required',
          'candidate.entryLimit: write the decimal as a string, "70", so it stays exact',
        ],
      },
    });
  });

  it('reports a file outside the plan directory the same way', async () => {
    const { code, text } = await planFileCommand('absent.json', dir, true);
    expect({ code, json: JSON.parse(text) as unknown }).toEqual({
      code: 2,
      json: {
        version: JSON_VERSION,
        status: 'invalid_input',
        source: 'absent.json',
        reasons: [
          `plans are read only as regular .json files in ${dir}/`,
          `usage: npx tsx scripts/futuresPlanFile.ts [--json] <plan.json in ${PLAN_DIR}/>`,
        ],
      },
    });
  });

  it('reports a plan file that passes the directory guard but cannot be read', async () => {
    // Regression: an unreadable regular .json file in the plan directory threw EACCES, so --json
    // exited 1 with a stack trace and no result. sol-short.json is real; only the read fails.
    const path = join(dir, 'sol-short.json');
    vi.mocked(readFile)
      .mockRejectedValueOnce(
        Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: 'EACCES' }),
      )
      .mockRejectedValueOnce(new Error('no code'));
    const unreadable = (reason: string) => ({
      code: 2,
      json: {
        version: JSON_VERSION,
        status: 'invalid_input',
        source: 'sol-short.json',
        reasons: [reason],
      },
    });
    for (const reason of [
      'the plan file could not be read (EACCES)',
      'the plan file could not be read (unknown error)',
    ]) {
      const { code, text } = await planFileCommand('sol-short.json', dir, true);
      expect(readFile).toHaveBeenLastCalledWith(expect.stringContaining('sol-short.json'), 'utf8');
      expect({ code, json: JSON.parse(text) as unknown }).toEqual(unreadable(reason));
      expect(text).not.toContain(dir); // the error message's full path stays out
    }
    // The next read is real again: the same file plans.
    expect((await planFileCommand('sol-short.json', dir, true)).code).toBe(0);
  });
});
