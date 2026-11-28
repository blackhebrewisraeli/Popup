/**
 * Evaluate one manually specified Binance USDⓈ-M Futures plan from a local JSON file
 * (docs/FUTURES_EXECUTION.md, "Dry-run Long/Short plans"). It validates the file, runs planOrder's
 * risk sizing and prints orderPlanText plus every limit the next lot step breaks. Offline: no
 * network, key, account, order, database or Telegram. The contract rules are the file's own.
 *
 *   npx tsx scripts/futuresPlanFile.ts <plan.json>   (a file in .zerochart-plans/futures/)
 *
 * Exit 0: planned. 1: valid input, but no quantity fits the limits. 2: invalid input.
 * docs/futures-plan.example.json shows every field; copy it into that directory.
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
  type OrderPlan,
  type SymbolRules,
} from '../supabase/functions/futures-execution/plan';
import { snapshotFile } from './perpBreakoutScanRun';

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
/** Filters a real contract never sets to 0; a zero minQty would let the sizing floor to 0. */
const POSITIVE_RULES = new Set<string>([
  'tickSize',
  'stepSize',
  'minQty',
  'maxQty',
  'marketMaxQty',
  'minNotional',
]);

type Group = Record<string, unknown>;
type PlanFile = Record<keyof typeof SHAPE, Group>;
export interface Outcome {
  code: 0 | 1 | 2;
  text: string;
}

const isRecord = (value: unknown): value is Group =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Report a group's missing and unknown keys; true when every expected key is present. */
function groupComplete(
  group: string,
  keys: readonly string[],
  fields: unknown,
  problems: string[],
) {
  if (!isRecord(fields)) {
    problems.push(`${group}: an object with ${keys.join(', ')} is required`);
    return false;
  }
  const missing = keys.filter((key) => !(key in fields));
  for (const key of missing) problems.push(`${group}.${key}: missing`);
  for (const key of Object.keys(fields)) {
    if (!keys.includes(key)) problems.push(`${group}.${key}: unknown key`);
  }
  return missing.length === 0;
}

/**
 * The file's groups when every expected key is present, else null. Unknown keys are reported
 * without stopping, so the values are still checked and every problem shows at once.
 */
function shaped(value: unknown, problems: string[]): PlanFile | null {
  if (!isRecord(value)) {
    problems.push(`the file must hold one object with: ${Object.keys(SHAPE).join(', ')}`);
    return null;
  }
  for (const key of Object.keys(value)) if (!(key in SHAPE)) problems.push(`${key}: unknown key`);
  const complete = Object.entries(SHAPE).map(([group, keys]) =>
    groupComplete(group, keys, value[group], problems),
  );
  return complete.every(Boolean) ? (value as PlanFile) : null;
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

function candidateProblems(file: PlanFile, problems: string[]) {
  const { symbol, side, entryTriggerPriceType: priceType } = file.candidate;
  if (typeof symbol !== 'string' || !SYMBOL.test(symbol)) {
    problems.push('candidate.symbol: a USDT perpetual such as "SOLUSDT" is required');
  }
  if (side !== 'LONG' && side !== 'SHORT') {
    problems.push('candidate.side: "LONG" or "SHORT" is required');
  }
  if (priceType !== 'MARK_PRICE' && priceType !== 'CONTRACT_PRICE') {
    problems.push('candidate.entryTriggerPriceType: "MARK_PRICE" or "CONTRACT_PRICE" is required');
  }
  for (const key of PRICES) decimal(file, `candidate.${key}`, problems);
}

function rulesProblems(file: PlanFile, problems: string[]) {
  for (const key of SHAPE.rules) {
    const filter = decimal(file, `rules.${key}`, problems);
    if (POSITIVE_RULES.has(key) && filter === 0n) {
      problems.push(`rules.${key}: must be above 0`);
    }
  }
}

function limitsProblems(file: PlanFile, problems: string[]) {
  const perTrade = decimal(file, 'limits.maxLossPerTradeUsdt', problems);
  const cumulativeCap = decimal(file, 'limits.maxCumulativeLossUsdt', problems);
  if (perTrade === 0n) problems.push('limits.maxLossPerTradeUsdt: must be above 0');
  if (cumulativeCap !== null && (cumulativeCap === 0n || cumulativeCap > EXPERIMENT_BUDGET_USDT)) {
    problems.push('limits.maxCumulativeLossUsdt: must be above 0 and at most the 44 USDT budget');
  }
  if (perTrade !== null && cumulativeCap !== null && perTrade > cumulativeCap) {
    problems.push('limits.maxLossPerTradeUsdt: must not exceed limits.maxCumulativeLossUsdt');
  }
}

function accountAndAssumptionProblems(file: PlanFile, problems: string[]) {
  decimal(file, 'account.cumulativeLossUsdt', problems);
  decimal(file, 'account.availableCollateralUsdt', problems);
  const fee = decimal(file, 'assumptions.takerFeeRate', problems);
  if (fee !== null && fee > MAX_FEE_RATE) {
    problems.push('assumptions.takerFeeRate: a rate per fill, at most 0.01 (0.0005 is 5 bps)');
  }
  const slippage = file.assumptions['stopSlippageBps'];
  if (!Number.isSafeInteger(slippage) || (slippage as number) < 0 || (slippage as number) > 500) {
    problems.push('assumptions.stopSlippageBps: a whole number of bps from 0 to 500 is required');
  }
}

const VALUE_CHECKS = [
  candidateProblems,
  rulesProblems,
  limitsProblems,
  accountAndAssumptionProblems,
];

/** planOrder's input from a validated file: every decimal is known to be readable. */
function orderInput({ candidate, rules, limits, account, assumptions }: PlanFile) {
  const order = candidate as unknown as OrderCandidate;
  const exact = (value: unknown) => dec(value) as bigint;
  return {
    candidate: order,
    limits: {
      symbols: [order.symbol],
      maxLossPerTradeUsdt: exact(limits['maxLossPerTradeUsdt']),
      maxCumulativeLossUsdt: exact(limits['maxCumulativeLossUsdt']),
    },
    rules: rules as unknown as SymbolRules,
    takerFeeRate: assumptions['takerFeeRate'] as string,
    stopSlippageBps: assumptions['stopSlippageBps'] as number,
    availableCollateral: account['availableCollateralUsdt'] as string,
    cumulativeLoss: exact(account['cumulativeLossUsdt']),
  };
}

/** Every limit the next lot step breaks: one line, or a list when it breaks several. */
function nextStepLines(input: ReturnType<typeof orderInput>, plan: OrderPlan): string[] {
  const next = nextLotStep(input, plan);
  const head = `Next lot step: ${next.quantity} ${input.candidate.symbol.replace(/USDT$/, '')} does not fit:`;
  const [only] = next.blockedBy;
  if (next.blockedBy.length === 1) return [`${head} ${only}`];
  return [
    `${head} it breaks ${next.blockedBy.length} limits`,
    ...next.blockedBy.map((reason) => `  - ${reason}`),
  ];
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
  } catch {
    // JSON.parse messages quote the input; report a fixed message instead.
    return invalid(source, ['not valid JSON']);
  }
  const problems: string[] = [];
  const file = shaped(value, problems);
  if (file) for (const check of VALUE_CHECKS) check(file, problems);
  if (!file || problems.length > 0) return invalid(source, problems);

  const input = orderInput(file);
  const refusal = orderCandidateRefusal(input.candidate, input.rules);
  if (refusal) return invalid(source, [refusal]);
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
  return {
    code: 0,
    text: [orderPlanText(plan), ...nextStepLines(input, plan), rulesNote].join('\n'),
  };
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

/** Where plan files live: gitignored, so the owner's figures stay out of the repository. */
export const PLAN_DIR = '.zerochart-plans/futures';
const USAGE = `usage: npx tsx scripts/futuresPlanFile.ts <plan.json in ${PLAN_DIR}/>`;

/**
 * Read one plan file from `dir` and evaluate it. The argument names the file alone or by a path
 * into `dir`; the breakout replay's guard (snapshotFile) resolves symlinks and accepts only a
 * regular .json file whose real parent is `dir`, so no other file on the machine is read.
 */
export async function planFileCommand(
  argument: string | undefined,
  dir = PLAN_DIR,
): Promise<Outcome> {
  if (!argument) return invalid('(no file)', [USAGE]);
  const file = await snapshotFile(argument, dir).catch(() => null);
  if (!file) {
    return invalid(argument, [`plans are read only as regular .json files in ${dir}/`, USAGE]);
  }
  return evaluatePlan(await readFile(file, 'utf8'), argument);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const outcome = await planFileCommand(process.argv[2]);
  (outcome.code === 2 ? console.error : console.log)(outcome.text);
  process.exitCode = outcome.code;
}
