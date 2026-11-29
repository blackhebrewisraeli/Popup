/**
 * Evaluate one manually specified Binance USDⓈ-M Futures plan from a local JSON file
 * (docs/FUTURES_EXECUTION.md, "Dry-run Long/Short plans"). It validates the file, runs planOrder's
 * risk sizing and prints orderPlanText plus every limit the next lot step breaks. Offline: no
 * network, key, account, order, database or Telegram. The contract rules are the file's own.
 *
 *   npx tsx scripts/futuresPlanFile.ts [--json] <plan.json>   (a file in .zerochart-plans/futures/)
 *
 * Exit 0: planned. 1: valid input, but no quantity fits the limits. 2: invalid input.
 * --json prints one versioned result on stdout instead of the text, for every exit code:
 *   { version: 1, status: 'planned', source, plan, nextLotStep }
 *   { version: 1, status: 'does_not_fit' | 'invalid_input', source, reasons }
 * plan is planOrder's OrderPlan as is; decimals stay exact strings, as in the plan file.
 * Callers branch on status and the exit code; reasons and blockedBy are text for a person.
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
/**
 * Bump when a --json field changes meaning or goes away; adding a field keeps the version, and so
 * does rewording reasons or blockedBy, which are explanations rather than codes to match.
 */
export const JSON_VERSION = 1;
export type Result =
  | { status: 'planned'; plan: OrderPlan; nextLotStep: ReturnType<typeof nextLotStep> }
  | { status: 'does_not_fit'; reasons: string[] }
  | { status: 'invalid_input'; reasons: string[] };
const CODE = { planned: 0, does_not_fit: 1, invalid_input: 2 } as const;

export const isRecord = (value: unknown): value is Group =>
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

/** The groups every entry of a batch shares (futuresPlanBatch.ts --entries). */
export const SHARED_GROUPS = ['limits', 'account', 'assumptions'] as const;

/** Every problem in the shared groups alone, checked exactly as a plan file checks them. */
export function sharedProblems(groups: Group): string[] {
  const problems: string[] = [];
  const complete = SHARED_GROUPS.map((group) =>
    groupComplete(group, SHAPE[group], groups[group], problems),
  );
  if (complete.every(Boolean)) {
    limitsProblems(groups as PlanFile, problems);
    accountAndAssumptionProblems(groups as PlanFile, problems);
  }
  return problems;
}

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
function nextStepLines(plan: OrderPlan, next: ReturnType<typeof nextLotStep>): string[] {
  const head = `Next lot step: ${next.quantity} ${plan.symbol.replace(/USDT$/, '')} does not fit:`;
  const [only] = next.blockedBy;
  if (next.blockedBy.length === 1) return [`${head} ${only}`];
  return [
    `${head} it breaks ${next.blockedBy.length} limits`,
    ...next.blockedBy.map((reason) => `  - ${reason}`),
  ];
}

/** planValue on a plan file's text. */
function planResult(raw: string): Result {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    // JSON.parse messages quote the input; report a fixed message instead.
    return { status: 'invalid_input', reasons: ['not valid JSON'] };
  }
  return planValue(value);
}

/**
 * Validate a parsed plan file and plan it with planOrder's risk sizing. Invalid input covers its
 * shape and values, and anything planOrder refuses about the candidate's own prices; a refusal
 * from sizing or the loss allowance is a plan that does not fit.
 */
export function planValue(value: unknown): Result {
  const problems: string[] = [];
  const file = shaped(value, problems);
  if (file) for (const check of VALUE_CHECKS) check(file, problems);
  if (!file || problems.length > 0) return { status: 'invalid_input', reasons: problems };

  const input = orderInput(file);
  const refusal = orderCandidateRefusal(input.candidate, input.rules);
  if (refusal) return { status: 'invalid_input', reasons: [refusal] };
  const plan = planOrder(input);
  if (typeof plan === 'string') return { status: 'does_not_fit', reasons: [plan] };
  return { status: 'planned', plan, nextLotStep: nextLotStep(input, plan) };
}

function resultText(result: Result, source: string): string {
  if (result.status === 'invalid_input') {
    return [
      `INVALID INPUT · ${source} · nothing planned`,
      ...result.reasons.map((problem) => `- ${problem}`),
    ].join('\n');
  }
  const rulesNote = `Contract rules: as supplied in ${source}, local inputs only; not checked against current Binance rules.`;
  if (result.status === 'does_not_fit') {
    return [
      'DOES NOT FIT · Binance USDⓈ-M Futures order plan · nothing planned, nothing sent',
      '',
      ...result.reasons,
      rulesNote,
    ].join('\n');
  }
  return [
    orderPlanText(result.plan),
    ...nextStepLines(result.plan, result.nextLotStep),
    rulesNote,
  ].join('\n');
}

/** The versioned --json result object. */
export function resultJson(result: Result, source: string) {
  const { status, ...fields } = result;
  return { version: JSON_VERSION, status, source, ...fields };
}

function outcome(result: Result, source: string, json: boolean): Outcome {
  const text = json
    ? JSON.stringify(resultJson(result, source), null, 2)
    : resultText(result, source);
  return { code: CODE[result.status], text };
}

/** Exit 0 planned, 1 does not fit, 2 invalid input; `json` gives the versioned result as text. */
export function evaluatePlan(raw: string, source: string, json = false): Outcome {
  return outcome(planResult(raw), source, json);
}

/** Where plan files live: gitignored, so the owner's figures stay out of the repository. */
export const PLAN_DIR = '.zerochart-plans/futures';
const USAGE = `usage: npx tsx scripts/futuresPlanFile.ts [--json] <plan.json in ${PLAN_DIR}/>`;

/**
 * Read one plan file from `dir` and evaluate it. The argument names the file alone or by a path
 * into `dir`; the breakout replay's guard (snapshotFile) resolves symlinks and accepts only a
 * regular .json file whose real parent is `dir`, so no other file on the machine is read.
 */
export async function planFileCommand(
  argument: string | undefined,
  dir = PLAN_DIR,
  json = false,
): Promise<Outcome> {
  const refused = (reasons: string[]) => ({ status: 'invalid_input' as const, reasons });
  if (!argument) return outcome(refused([USAGE]), '(no file)', json);
  const file = await snapshotFile(argument, dir).catch(() => null);
  if (!file) {
    const reasons = [`plans are read only as regular .json files in ${dir}/`, USAGE];
    return outcome(refused(reasons), argument, json);
  }
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    // --json promises one result on stdout; text mode still lets the error through, as on main.
    if (!json) throw error;
    // The error code alone: the message quotes the file's full path.
    const code = (error as NodeJS.ErrnoException | null)?.code ?? 'unknown error';
    return outcome(refused([`the plan file could not be read (${code})`]), argument, json);
  }
  return evaluatePlan(raw, argument, json);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const result = await planFileCommand(
    args.find((arg) => arg !== '--json'),
    PLAN_DIR,
    json,
  );
  // With --json every status goes to stdout, so a caller parses one stream; exit codes are kept.
  (result.code === 2 && !json ? console.error : console.log)(result.text);
  process.exitCode = result.code;
}
