/**
 * Evaluate one manually specified Binance USDⓈ-M Futures plan from a local JSON file
 * (docs/FUTURES_EXECUTION.md, "Dry-run Long/Short plans"). It validates the file, runs planOrder's
 * risk sizing and prints orderPlanText plus the limit that stops the next lot step. Offline: no
 * network, key, account, order, database or Telegram. The contract rules are the file's own.
 *
 *   npx tsx scripts/futuresPlanFile.ts <plan.json>
 *
 * Exit 0: planned. 1: valid input, but no quantity fits the limits. 2: invalid input.
 * docs/futures-plan.example.json shows every field.
 */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  dec,
  EXPERIMENT_BUDGET_USDT,
  nextLotStep,
  orderCandidateRefusal,
  orderPlanText,
  planOrder,
  SYMBOL,
  type OrderCandidate,
  type SymbolRules,
} from '../supabase/functions/futures-execution/plan';

const SHAPE = {
  candidate: [
    'symbol',
    'side',
    'entryTrigger',
    'entryTriggerPriceType',
    'entryLimit',
    'stopLoss',
    'takeProfit',
  ],
  rules: [
    'tickSize',
    'minPrice',
    'maxPrice',
    'stepSize',
    'minQty',
    'maxQty',
    'marketMaxQty',
    'minNotional',
    'percentUp',
  ],
  limits: ['maxLossPerTradeUsdt', 'maxCumulativeLossUsdt'],
  account: ['cumulativeLossUsdt', 'availableCollateralUsdt'],
  assumptions: ['takerFeeRate', 'stopSlippageBps'],
} as const;
const PRICES = ['entryTrigger', 'entryLimit', 'stopLoss', 'takeProfit'] as const;
const MAX_FEE_RATE = dec('0.01') as bigint;

type Group = Record<string, unknown>;
export interface Outcome {
  code: 0 | 1 | 2;
  text: string;
}

const isRecord = (value: unknown): value is Group =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The file's groups when every expected key is present, else null. Unknown keys are reported
 * without stopping, so the values are still checked and every problem shows at once.
 */
function shaped(value: unknown, problems: string[]): Record<keyof typeof SHAPE, Group> | null {
  if (!isRecord(value)) {
    problems.push(`the file must hold one object with: ${Object.keys(SHAPE).join(', ')}`);
    return null;
  }
  let complete = true;
  for (const key of Object.keys(value)) if (!(key in SHAPE)) problems.push(`${key}: unknown key`);
  for (const [group, keys] of Object.entries(SHAPE) as [keyof typeof SHAPE, readonly string[]][]) {
    const fields = value[group];
    if (!isRecord(fields)) {
      problems.push(`${group}: an object with ${keys.join(', ')} is required`);
      complete = false;
      continue;
    }
    for (const key of keys) {
      if (!(key in fields)) {
        problems.push(`${group}.${key}: missing`);
        complete = false;
      }
    }
    for (const key of Object.keys(fields)) {
      if (!keys.includes(key)) problems.push(`${group}.${key}: unknown key`);
    }
  }
  return complete ? (value as Record<keyof typeof SHAPE, Group>) : null;
}

/** The exact decimal of a string field; a JSON number is refused, since parsing can round it. */
function decimal(file: Record<string, Group>, path: string, problems: string[]): bigint | null {
  const [group = '', key = ''] = path.split('.');
  const raw = file[group]?.[key];
  const value = dec(raw);
  if (value === null) {
    problems.push(
      typeof raw === 'number'
        ? `${path}: write the decimal as a string, "${raw}", so it stays exact`
        : `${path}: a plain decimal string such as "70.05" is required`,
    );
  }
  return value;
}

/**
 * Validate a plan file's text and plan it with planOrder's risk sizing. Invalid input (code 2)
 * covers the JSON, its shape and values, and anything planOrder refuses about the candidate's own
 * prices; a refusal from sizing or the loss allowance is a plan that does not fit (code 1).
 */
export function evaluatePlan(raw: string, source: string): Outcome {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return invalid(source, [`not valid JSON (${(error as Error).message})`]);
  }
  const problems: string[] = [];
  const file = shaped(value, problems);
  if (!file) return invalid(source, problems);
  const { candidate, rules, limits, account, assumptions } = file;

  if (typeof candidate['symbol'] !== 'string' || !SYMBOL.test(candidate['symbol'])) {
    problems.push('candidate.symbol: a USDT perpetual such as "SOLUSDT" is required');
  }
  if (candidate['side'] !== 'LONG' && candidate['side'] !== 'SHORT') {
    problems.push('candidate.side: "LONG" or "SHORT" is required');
  }
  const priceType = candidate['entryTriggerPriceType'];
  if (priceType !== 'MARK_PRICE' && priceType !== 'CONTRACT_PRICE') {
    problems.push('candidate.entryTriggerPriceType: "MARK_PRICE" or "CONTRACT_PRICE" is required');
  }
  for (const key of PRICES) decimal(file, `candidate.${key}`, problems);
  for (const key of SHAPE.rules) {
    const filter = decimal(file, `rules.${key}`, problems);
    if ((key === 'tickSize' || key === 'stepSize') && filter === 0n) {
      problems.push(`rules.${key}: must be above 0`);
    }
  }
  const perTrade = decimal(file, 'limits.maxLossPerTradeUsdt', problems);
  const cumulativeCap = decimal(file, 'limits.maxCumulativeLossUsdt', problems);
  if (perTrade === 0n) problems.push('limits.maxLossPerTradeUsdt: must be above 0');
  if (cumulativeCap !== null && (cumulativeCap === 0n || cumulativeCap > EXPERIMENT_BUDGET_USDT)) {
    problems.push('limits.maxCumulativeLossUsdt: must be above 0 and at most the 44 USDT budget');
  }
  if (perTrade !== null && cumulativeCap !== null && perTrade > cumulativeCap) {
    problems.push('limits.maxLossPerTradeUsdt: must not exceed limits.maxCumulativeLossUsdt');
  }
  const cumulativeLoss = decimal(file, 'account.cumulativeLossUsdt', problems);
  decimal(file, 'account.availableCollateralUsdt', problems);
  const fee = decimal(file, 'assumptions.takerFeeRate', problems);
  if (fee !== null && fee > MAX_FEE_RATE) {
    problems.push('assumptions.takerFeeRate: a rate per fill, at most 0.01 (0.0005 is 5 bps)');
  }
  const slippage = assumptions['stopSlippageBps'];
  if (!Number.isSafeInteger(slippage) || (slippage as number) < 0 || (slippage as number) > 500) {
    problems.push('assumptions.stopSlippageBps: a whole number of bps from 0 to 500 is required');
  }
  if (problems.length > 0) return invalid(source, problems);

  const order = candidate as unknown as OrderCandidate;
  const contract = rules as unknown as SymbolRules;
  const refusal = orderCandidateRefusal(order, contract);
  if (refusal) return invalid(source, [refusal]);

  const input = {
    candidate: order,
    limits: {
      symbols: [order.symbol],
      maxLossPerTradeUsdt: perTrade as bigint,
      maxCumulativeLossUsdt: cumulativeCap as bigint,
    },
    rules: contract,
    takerFeeRate: assumptions['takerFeeRate'] as string,
    stopSlippageBps: slippage as number,
    availableCollateral: account['availableCollateralUsdt'] as string,
    cumulativeLoss: cumulativeLoss as bigint,
  };
  const rulesNote = `Contract rules: as supplied in ${source}, local inputs only; not checked against current Binance rules.`;
  const plan = planOrder(input);
  if (typeof plan === 'string') {
    return {
      code: 1,
      text: [
        'DOES NOT FIT · Binance USDⓈ-M Futures order plan · nothing planned, nothing sent',
        '',
        plan,
        rulesNote,
      ].join('\n'),
    };
  }
  const next = nextLotStep(input, plan);
  const base = order.symbol.replace(/USDT$/, '');
  const [only] = next.blockedBy;
  const stop =
    next.blockedBy.length === 1
      ? [`Next lot step: ${next.quantity} ${base} does not fit: ${only}`]
      : [
          `Next lot step: ${next.quantity} ${base} does not fit: ${next.blockedBy.length} limits bind at once (tie)`,
          ...next.blockedBy.map((reason) => `  - ${reason}`),
        ];
  return { code: 0, text: [orderPlanText(plan), ...stop, rulesNote].join('\n') };
}

function invalid(source: string, problems: string[]): Outcome {
  return {
    code: 2,
    text: [
      `INVALID INPUT · ${source} · nothing planned`,
      ...problems.map((problem) => `- ${problem}`),
    ].join('\n'),
  };
}

/** Read the plan file and evaluate it; an unreadable file is invalid input. */
export async function planFileCommand(path: string | undefined): Promise<Outcome> {
  if (!path) return invalid('(no file)', ['usage: npx tsx scripts/futuresPlanFile.ts <plan.json>']);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    return invalid(path, [`cannot read the file (${(error as { code?: string }).code})`]);
  }
  return evaluatePlan(raw, path);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outcome = await planFileCommand(process.argv[2]);
  (outcome.code === 2 ? console.error : console.log)(outcome.text);
  process.exitCode = outcome.code;
}
