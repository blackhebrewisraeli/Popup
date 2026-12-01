/**
 * One intraday SHORT entry rule on saved Binance USDⓈ-M klines (docs/PERP_SHORT_RETEST.md): the
 * pure part. The existing 15m downside breakout confirmation (perpBreakoutScan.ts, unchanged)
 * defines one set of setups. Two arms enter each setup with the same entry bound, fill proxy,
 * costs and frozen exits: the reference arm right after the confirmation, the retest arm only
 * after a failed retest of the broken level on 5m candles. No network, clock or file access.
 *
 * Research only. Nothing here reads the owner's execution allowlist or places an order.
 */
import {
  dec,
  fmt,
  parseSymbolRules,
  planOrder,
  SYMBOL,
  type SymbolRules,
} from '../supabase/functions/futures-execution/plan';
import {
  breakoutSetup,
  type Candle,
  CANDLES,
  DEFAULT_SETTINGS,
  economics,
  economicsRefusal,
  fixed,
  INTERVAL_MS as M15,
  marketDirection,
  parseCandle,
  REFERENCE,
  RULE as BASELINE,
  type ScanSettings,
  tickLevels,
} from './perpBreakoutScan';

export const RULE = { id: 'short-failed-retest-5m', version: '1.0.0' } as const;
export const M5 = 5 * 60_000;
/** Closed 5m candles after the confirmation close that the retest arm inspects. Fixed. */
export const RETEST_CANDLES = 6;
/** Maximum hold from each fill. Fixed. */
export const HOLD_MS = 6 * 3_600_000;
/** From a setup to the latest exit either arm can have; also each contract's setup cooldown. */
export const HORIZON_MS = RETEST_CANDLES * M5 + M5 + HOLD_MS;
const DAY = 86_400_000;
export const MIN_DEVELOPMENT_MS = 14 * DAY;
export const MIN_EVALUATION_MS = 7 * DAY;
/** Illustrative available collateral for the separate feasibility check. */
export const COLLATERAL_USDT = '37';

const SCALE = 10n ** 18n;
const mul = (a: bigint, b: bigint) => (a * b) / SCALE;
const div = (a: bigint, b: bigint) => (a * SCALE) / b;
const iso = (ms: number) => new Date(ms).toISOString();
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// ---------------------------------------------------------------- saved data

export const DATA_SCHEMA = 'popup.perp-short-retest.data';

/** One saved candle set for an explicitly supplied list of contracts. */
export interface Dataset {
  schema: typeof DATA_SCHEMA;
  schemaVersion: 1;
  /** GET /fapi/v1/exchangeInfo symbol entries of the supplied contracts: the contract rules. */
  contracts: unknown[];
  /** Per fill, decimal strings in basis points. */
  costs: { takerFeeBps: string; slippageBps: string };
  /** Raw GET /fapi/v1/klines rows by symbol: the contracts and the five reference contracts. */
  klines15m: Record<string, unknown>;
  /** Raw 5m kline rows by symbol: the contracts. */
  klines5m: Record<string, unknown>;
}

/**
 * Every problem with a parsed data file, as fixed text only: nothing from the file is echoed. With
 * none, the file can be read as a Dataset.
 */
export function datasetProblems(raw: unknown): string[] {
  if (!isRecord(raw)) return ['the file is not a JSON object'];
  const problems: string[] = [];
  if (raw['schema'] !== DATA_SCHEMA || raw['schemaVersion'] !== 1)
    problems.push(`schema must be ${DATA_SCHEMA} version 1`);
  if (!Array.isArray(raw['contracts'])) problems.push('contracts must be a list');
  const costs = raw['costs'];
  if (!isRecord(costs) || dec(costs['takerFeeBps']) === null || dec(costs['slippageBps']) === null)
    problems.push('costs.takerFeeBps and costs.slippageBps must be decimal strings');
  for (const key of ['klines15m', 'klines5m'])
    if (!isRecord(raw[key])) problems.push(`${key} must be an object of kline rows by symbol`);
  return problems;
}

interface Series {
  candles: Map<number, Candle>;
  invalid: number;
}

function indexSeries(rows: unknown, interval: number): Series {
  const series: Series = { candles: new Map(), invalid: 0 };
  for (const row of Array.isArray(rows) ? rows : []) {
    const candle = parseCandle(row, interval);
    if (candle) series.candles.set(candle.openTime, candle);
    else series.invalid++;
  }
  return series;
}

/** The dataset indexed: contract rules, costs as scan settings, and candles by open time. */
export interface View {
  contracts: Map<string, SymbolRules>;
  rejectedContracts: string[];
  settings: ScanSettings;
  m15: Map<string, Series>;
  m5: Map<string, Series>;
}

export function viewOf(d: Dataset): View {
  const contracts = new Map<string, SymbolRules>();
  const rejectedContracts: string[] = [];
  for (const entry of d.contracts) {
    const value = isRecord(entry) ? entry['symbol'] : undefined;
    const symbol = typeof value === 'string' && SYMBOL.test(value) ? value : '';
    const rules = symbol
      ? parseSymbolRules({ symbols: [entry] }, symbol)
      : 'a contract entry without a valid USDT symbol';
    if (typeof rules === 'string') rejectedContracts.push(rules);
    else contracts.set(symbol, rules);
  }
  const symbols = [...new Set([...contracts.keys(), ...REFERENCE])];
  const index = (rows: Record<string, unknown>, interval: number) =>
    new Map(symbols.map((s) => [s, indexSeries(rows[s], interval)]));
  return {
    contracts,
    rejectedContracts,
    settings: {
      ...DEFAULT_SETTINGS,
      takerFeeBps: fmt(dec(d.costs.takerFeeBps) as bigint),
      slippageBps: fmt(dec(d.costs.slippageBps) as bigint),
    },
    m15: index(d.klines15m, M15),
    m5: index(d.klines5m, M5),
  };
}

// ---------------------------------------------------------------- coverage and the split

export interface SeriesCoverage {
  symbol: string;
  interval: '15m' | '5m';
  candles: number;
  first: string | null;
  /** Close of the last candle. */
  last: string | null;
  /** Intervals between the first and last candle with no valid candle. */
  missing: number;
  invalidRows: number;
}

export interface Coverage {
  contracts: string[];
  series: SeriesCoverage[];
  /** Setup (confirmation close) times the data can evaluate: warm-up before, horizon after. */
  firstSetup: string | null;
  lastSetup: string | null;
  /**
   * Chronological split of setup times, fixed before any result: the first two thirds are
   * development, the rest evaluation. A development setup's horizon must end before
   * evaluationFrom; setups closer than that are embargoed (in neither period).
   */
  evaluationFrom: string | null;
  blockers: string[];
}

function seriesCoverage(symbol: string, interval: '15m' | '5m', s: Series): SeriesCoverage {
  const ms = interval === '15m' ? M15 : M5;
  const times = [...s.candles.keys()].sort((a, b) => a - b);
  const first = times[0];
  const last = times.at(-1);
  return {
    symbol,
    interval,
    candles: times.length,
    first: first === undefined ? null : iso(first),
    last: last === undefined ? null : iso(last + ms),
    missing: first === undefined || last === undefined ? 0 : (last - first) / ms + 1 - times.length,
    invalidRows: s.invalid,
  };
}

const ceilTo = (ms: number, step: number) => Math.ceil(ms / step) * step;
const floorTo = (ms: number, step: number) => Math.floor(ms / step) * step;
const days = (ms: number) => (ms / DAY).toFixed(1);

/** What the data covers, the split, and exactly what is missing for a run. */
export function coverage(v: View): Coverage {
  const contracts = [...v.contracts.keys()].sort((a, b) => a.localeCompare(b));
  const needed: SeriesCoverage[] = [
    ...[...new Set([...REFERENCE, ...contracts])].map((s) =>
      seriesCoverage(s, '15m', v.m15.get(s) as Series),
    ),
    ...contracts.map((s) => seriesCoverage(s, '5m', v.m5.get(s) as Series)),
  ];
  const blockers = v.rejectedContracts.map((r) => `contract rules refused: ${r}`);
  if (contracts.length === 0) blockers.push('no contracts supplied');
  for (const c of needed) {
    if (c.candles === 0) {
      const role =
        (REFERENCE as readonly string[]).includes(c.symbol) && !contracts.includes(c.symbol)
          ? 'reference contract'
          : 'contract';
      blockers.push(`${role} ${c.symbol} has no valid ${c.interval} candles`);
    }
  }
  const none = {
    contracts,
    series: needed,
    firstSetup: null,
    lastSetup: null,
    evaluationFrom: null,
  };
  if (blockers.length > 0 || needed.length === 0) return { ...none, blockers };
  const start15 = Math.max(
    ...needed.filter((c) => c.interval === '15m').map((c) => Date.parse(c.first as string)),
  );
  const start5 = Math.max(
    ...needed.filter((c) => c.interval === '5m').map((c) => Date.parse(c.first as string)),
  );
  const end = Math.min(...needed.map((c) => Date.parse(c.last as string)));
  const firstSetup = Math.max(start15 + CANDLES * M15, ceilTo(start5, M15));
  const lastSetup = floorTo(end - HORIZON_MS, M15);
  const evaluationFrom = firstSetup + floorTo(((lastSetup - firstSetup) * 2) / 3, M15);
  const development = evaluationFrom - firstSetup;
  const evaluation = lastSetup - evaluationFrom;
  if (
    lastSetup < firstSetup ||
    development < MIN_DEVELOPMENT_MS ||
    evaluation < MIN_EVALUATION_MS
  ) {
    blockers.push(
      `common coverage gives ${days(Math.max(0, development))} development and ${days(Math.max(0, evaluation))} evaluation days of setups; at least ${days(MIN_DEVELOPMENT_MS)} and ${days(MIN_EVALUATION_MS)} are required`,
    );
    return { ...none, blockers };
  }
  return {
    contracts,
    series: needed,
    firstSetup: iso(firstSetup),
    lastSetup: iso(lastSetup),
    evaluationFrom: iso(evaluationFrom),
    blockers,
  };
}

// ---------------------------------------------------------------- setups

export type Period = 'development' | 'evaluation' | 'embargoed';

/** One downside breakout confirmed by the existing rule, with its frozen levels. */
export interface ShortSetup {
  symbol: string;
  /** The confirmation close. */
  setupTime: number;
  period: Period;
  breakoutLevel: bigint;
  rawStop: bigint;
  rawTarget: bigint;
  /** The breakout rule's levels on the tick grid, as its economics use them; the same in both arms. */
  stop: bigint;
  target: bigint;
  /** The lowest tick price at which a Short entry meets the existing net reward:risk minimum. */
  entryMin: bigint | null;
  ineligible: string | null;
}

const ceilGrid = (value: bigint, min: bigint, step: bigint) =>
  value <= min ? min : min + ((value - min + step - 1n) / step) * step;

/**
 * The entry price bound: the lowest price on the tick grid at which the breakout scan's economics
 * (entry and exits slipped against the trade, taker fee per fill) give a net reward:risk of at
 * least its minimum for a Short. A sell limit there fills only at or above it.
 */
export function entryMin(
  levels: { stop: bigint; target: bigint },
  rules: SymbolRules,
  s: ScanSettings,
): bigint | string {
  const step = dec(rules.tickSize) as bigint;
  const min = dec(rules.minPrice) as bigint;
  const slip = (dec(s.slippageBps) as bigint) / 10_000n;
  const fee = (dec(s.takerFeeBps) as bigint) / 10_000n;
  const k = dec(s.minNetRewardRisk) as bigint;
  // e(1 − f)(1 + k) ≥ (1 + f)(t + k·s), with e, t and s the slipped fills; then e back to a quote.
  const exits = mul(SCALE + slip, levels.target + mul(k, levels.stop));
  const bound = div(div(mul(SCALE + fee, exits), mul(SCALE - fee, SCALE + k)), SCALE - slip);
  const refused = (p: bigint) => {
    const e = economics('SHORT', p, levels, s);
    return economicsRefusal(e.reward, e.risk, s) !== null;
  };
  let price = ceilGrid(bound, min, step);
  while (refused(price) && price < levels.stop) price += step;
  while (price - step > levels.target && !refused(price - step)) price -= step;
  if (price >= levels.stop)
    return `no Short entry below the stop reaches net reward:risk ${s.minNetRewardRisk}`;
  return price;
}

/**
 * The 98 closed 15m candles ending at `boundary`, or null if any is missing: what validCandles
 * accepts (each row parsed by the same parseCandle, contiguous, the last closing at the boundary),
 * without re-parsing the rows at every boundary.
 */
function slice(s: Series, boundary: number): Candle[] | null {
  const candles = Array.from({ length: CANDLES }, (_, k) =>
    s.candles.get(boundary - (CANDLES - k) * M15),
  );
  return candles.includes(undefined) ? null : (candles as Candle[]);
}

function periodOf(t: number, evaluationFrom: number): Period {
  if (t >= evaluationFrom) return 'evaluation';
  return t + HORIZON_MS <= evaluationFrom ? 'development' : 'embargoed';
}

/**
 * Every Short setup of the existing rule, at each 15m boundary from coverage.firstSetup to
 * lastSetup: the reference basket's market direction DOWN and two closes below the 96-candle range
 * low (breakoutSetup, unchanged), on validated candles that had closed by the boundary. After a
 * setup, the same contract starts no new one within HORIZON_MS, so arms never overlap a setup.
 */
export function findSetups(
  v: View,
  c: Coverage,
): { setups: ShortSetup[]; skipped: Record<string, number> } {
  const setups: ShortSetup[] = [];
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1);
  if (!c.firstSetup || !c.lastSetup || !c.evaluationFrom) return { setups, skipped };
  const evaluationFrom = Date.parse(c.evaluationFrom);
  const cooldown = new Map<string, number>();
  for (let t = Date.parse(c.firstSetup); t <= Date.parse(c.lastSetup); t += M15) {
    const down = marketIsDown(v, t);
    if (down === null) skip('boundary without the reference basket');
    if (!down) continue;
    for (const setup of setupsAt(v, t, cooldown, skip))
      setups.push({ ...setup, period: periodOf(t, evaluationFrom) });
  }
  return { setups, skipped };
}

/** Each contract's Short setup at boundary `t`, outside its cooldown; starts the cooldown. */
function setupsAt(
  v: View,
  t: number,
  cooldown: Map<string, number>,
  skip: (reason: string) => void,
): Omit<ShortSetup, 'period'>[] {
  const found: Omit<ShortSetup, 'period'>[] = [];
  for (const [symbol, rules] of v.contracts) {
    if ((cooldown.get(symbol) ?? 0) > t) continue;
    const setup = setupAt(v, symbol, rules, t);
    if (setup === 'missing') skip('contract boundary with missing 15m candles');
    if (typeof setup === 'string' || !setup) continue;
    found.push(setup);
    cooldown.set(symbol, t + HORIZON_MS);
  }
  return found;
}

/** The reference basket's direction at boundary `t` is DOWN, or null if its candles are missing. */
function marketIsDown(v: View, t: number): boolean | null {
  const reference: Record<string, Candle[]> = {};
  for (const symbol of REFERENCE) {
    const candles = slice(v.m15.get(symbol) as Series, t);
    if (!candles) return null;
    reference[symbol] = candles;
  }
  return marketDirection(reference).direction === 'DOWN';
}

/** The contract's Short setup at boundary `t` in a DOWN market, null without one, or 'missing'. */
function setupAt(
  v: View,
  symbol: string,
  rules: SymbolRules,
  t: number,
): Omit<ShortSetup, 'period'> | 'missing' | null {
  const candles = slice(v.m15.get(symbol) as Series, t);
  if (!candles) return 'missing';
  const found = breakoutSetup(symbol, candles, 'DOWN');
  if (typeof found === 'string' || found.side !== 'SHORT') return null;
  const levels = tickLevels(found, { symbol, tickSize: rules.tickSize, minPrice: rules.minPrice });
  const bound = entryMin(levels, rules, v.settings);
  return {
    symbol,
    setupTime: t,
    breakoutLevel: found.breakoutLevel,
    rawStop: found.stop,
    rawTarget: found.target,
    ...levels,
    entryMin: typeof bound === 'string' ? null : bound,
    ineligible: typeof bound === 'string' ? bound : null,
  };
}

// ---------------------------------------------------------------- the two arms

/**
 * The retest arm's signal: of up to six closed 5m candles from the confirmation close, the first
 * whose close is at or above the broken level invalidates the setup, and the first whose high
 * reaches it while closing below it signals a Short at its close. Otherwise it expires.
 */
export function retestSignal(
  setupTime: number,
  level: bigint,
  m5: Map<number, Candle>,
): { signalTime: number } | { status: 'invalidated' | 'expired' | 'data missing'; at: number } {
  for (let k = 0; k < RETEST_CANDLES; k++) {
    const open = setupTime + k * M5;
    const candle = m5.get(open);
    if (!candle) return { status: 'data missing', at: open };
    if (candle.close >= level) return { status: 'invalidated', at: open + M5 };
    if (candle.high >= level) return { signalTime: open + M5 };
  }
  return { status: 'expired', at: setupTime + RETEST_CANDLES * M5 };
}

/** What either arm emits: a Short signal with its frozen bound and exits. */
export interface ShortSignal {
  symbol: string;
  side: 'SHORT';
  setupTime: string;
  signalTime: string;
  entryMin: string;
  stop: string;
  target: string;
  /** The breakout scan's quote window end; the entry is attempted at it. */
  expiresAt: string;
}

export interface Attempt {
  time: string;
  /** The bid proxy: the close of the 5m candle that opened at the signal. */
  quote: string | null;
  outcome: 'filled' | 'skipped' | 'no-fill';
  reason: string;
}

/** A filled (possibly partially filled) Short. `fraction` is of the intended quantity. */
export interface Fill {
  time: number;
  quote: bigint;
  fraction: bigint;
}

/**
 * One entry attempt once the signal is known: a sell limit at entry_min, checked against the close
 * of the 5m candle that opened at the signal (the scan's +5 min quote window end). A price at or
 * beyond a frozen exit is skipped (the scan's barrier check); below entry_min, or with no candle,
 * it is a no-fill; otherwise it fills at that price.
 */
export function attemptEntry(
  signalTime: number,
  setup: Pick<ShortSetup, 'stop' | 'target'> & { entryMin: bigint },
  m5: Map<number, Candle>,
): { attempt: Attempt; fill: Fill | null } {
  const time = signalTime + M5;
  const candle = m5.get(signalTime);
  const attempt = (outcome: Attempt['outcome'], reason: string): Attempt => ({
    time: iso(time),
    quote: candle ? fmt(candle.close) : null,
    outcome,
    reason,
  });
  if (!candle)
    return {
      attempt: attempt('no-fill', `entry price unavailable: no 5m candle at ${iso(signalTime)}`),
      fill: null,
    };
  const q = candle.close;
  if (q >= setup.stop)
    return { attempt: attempt('skipped', 'price at or beyond the stop'), fill: null };
  if (q <= setup.target)
    return { attempt: attempt('skipped', 'price at or beyond the target'), fill: null };
  if (q < setup.entryMin)
    return { attempt: attempt('no-fill', 'price below entry_min'), fill: null };
  return {
    attempt: attempt('filled', 'at or above entry_min'),
    fill: { time, quote: q, fraction: SCALE },
  };
}

/** Net result of one trade after costs: of the intended notional, and in R of its risk at the fill. */
export interface TradeResult {
  ret: bigint;
  r: bigint;
}

export type ExitKind = 'stop' | 'target' | 'time' | 'ambiguous' | 'unresolved';

export interface Exit {
  kind: ExitKind;
  time: string | null;
  /** The exit price before slippage. */
  quote: string | null;
  /** Null when ambiguous or unresolved. */
  result: TradeResult | null;
  ifStopFirst?: TradeResult;
  ifTargetFirst?: TradeResult;
  /** For a stop exit: when price later reached the target within the hold (not the outcome). */
  targetAfterStop?: string | null;
  reason?: string;
}

/**
 * Net per unit = entry fill − exit fill − taker fee on both, each fill slipped against the trade:
 * the breakout scan's economics, applied to the actual exit price.
 */
export function tradeResult(
  fill: Fill,
  exitQuote: bigint,
  levels: { stop: bigint; target: bigint },
  s: ScanSettings,
): TradeResult {
  const slip = (dec(s.slippageBps) as bigint) / 10_000n;
  const fee = (dec(s.takerFeeBps) as bigint) / 10_000n;
  const entry = mul(fill.quote, SCALE - slip);
  const exit = mul(exitQuote, SCALE + slip);
  const net = entry - exit - mul(entry + exit, fee);
  const risk = economics('SHORT', fill.quote, levels, s).risk;
  return { ret: mul(fill.fraction, div(net, entry)), r: mul(fill.fraction, div(net, risk)) };
}

/**
 * Walk 5m candles from the fill for at most HOLD_MS: a gap through the stop exits at the open, a
 * high at the stop at the stop, a low at the target at the target. A candle touching both, opened
 * between them, is ambiguous: 5m data can't show which came first. With neither, the close at
 * fill + 6 h. A missing candle leaves the trade unresolved.
 */
export function exitOutcome(
  fill: Fill,
  levels: { stop: bigint; target: bigint },
  m5: Map<number, Candle>,
  s: ScanSettings,
): Exit {
  const end = fill.time + HOLD_MS;
  const result = (quote: bigint) => tradeResult(fill, quote, levels, s);
  const exit = (kind: ExitKind, at: number, quote: bigint): Exit => ({
    kind,
    time: iso(at),
    quote: fmt(quote),
    result: result(quote),
  });
  for (let t = fill.time; t < end; t += M5) {
    const c = m5.get(t);
    if (!c)
      return {
        kind: 'unresolved',
        time: null,
        quote: null,
        result: null,
        reason: `no 5m candle at ${iso(t)}`,
      };
    if (c.open >= levels.stop)
      return {
        ...exit('stop', t, c.open),
        targetAfterStop: targetAfter(t, end, levels.target, m5),
      };
    if (c.open <= levels.target) return exit('target', t, levels.target);
    const stop = c.high >= levels.stop;
    const target = c.low <= levels.target;
    if (stop && target) {
      return {
        kind: 'ambiguous',
        time: iso(t + M5),
        quote: null,
        result: null,
        ifStopFirst: result(levels.stop),
        ifTargetFirst: result(levels.target),
      };
    }
    if (stop)
      return {
        ...exit('stop', t + M5, levels.stop),
        targetAfterStop: targetAfter(t + M5, end, levels.target, m5),
      };
    if (target) return exit('target', t + M5, levels.target);
  }
  const last = m5.get(end - M5) as Candle;
  return exit('time', end, last.close);
}

function targetAfter(
  from: number,
  end: number,
  target: bigint,
  m5: Map<number, Candle>,
): string | null {
  for (let t = from; t < end; t += M5) {
    const c = m5.get(t);
    if (c && c.low <= target) return iso(t + M5);
  }
  return null;
}

export interface ArmOutcome {
  signal: ShortSignal | null;
  /** Why the setup gave this arm no signal. */
  notEligible: string | null;
  attempt: Attempt | null;
  exit: Exit | null;
}

function arm(
  setup: ShortSetup,
  signal: { signalTime: number } | { status: string; at: number },
  m5: Map<number, Candle>,
  s: ScanSettings,
): ArmOutcome {
  const none = { signal: null, attempt: null, exit: null };
  if (setup.entryMin === null) return { ...none, notEligible: setup.ineligible };
  if (!('signalTime' in signal))
    return { ...none, notEligible: `${signal.status} at ${iso(signal.at)}` };
  const bound = { ...setup, entryMin: setup.entryMin };
  const { attempt, fill } = attemptEntry(signal.signalTime, bound, m5);
  return {
    signal: {
      symbol: setup.symbol,
      side: 'SHORT',
      setupTime: iso(setup.setupTime),
      signalTime: iso(signal.signalTime),
      entryMin: fmt(setup.entryMin),
      stop: fmt(setup.stop),
      target: fmt(setup.target),
      expiresAt: iso(signal.signalTime + M5),
    },
    notEligible: null,
    attempt,
    exit: fill ? exitOutcome(fill, setup, m5, s) : null,
  };
}

/** Both arms of one setup. */
export function evaluateSetup(
  setup: ShortSetup,
  v: View,
): { reference: ArmOutcome; retest: ArmOutcome } {
  const m5 = (v.m5.get(setup.symbol) as Series).candles;
  return {
    reference: arm(setup, { signalTime: setup.setupTime }, m5, v.settings),
    retest: arm(setup, retestSignal(setup.setupTime, setup.breakoutLevel, m5), m5, v.settings),
  };
}

// ---------------------------------------------------------------- summary

const ZERO: TradeResult = { ret: 0n, r: 0n };
const add = (a: TradeResult, b: TradeResult): TradeResult => ({ ret: a.ret + b.ret, r: a.r + b.r });
const sub = (a: TradeResult, b: TradeResult): TradeResult => ({ ret: a.ret - b.ret, r: a.r - b.r });

export interface ArmStats {
  setups: number;
  signals: number;
  notEligible: Record<string, number>;
  attempted: number;
  filled: number;
  skipped: number;
  noFill: number;
  exits: Record<ExitKind, number>;
  /** Stop, target and time exits. */
  net: TradeResult;
  ambiguousIfStopFirst: TradeResult;
  ambiguousIfTargetFirst: TradeResult;
  targetAfterStop: number;
}

function armStats(outcomes: ArmOutcome[]): ArmStats {
  const stats: ArmStats = {
    setups: outcomes.length,
    signals: 0,
    notEligible: {},
    attempted: 0,
    filled: 0,
    skipped: 0,
    noFill: 0,
    exits: { stop: 0, target: 0, time: 0, ambiguous: 0, unresolved: 0 },
    net: ZERO,
    ambiguousIfStopFirst: ZERO,
    ambiguousIfTargetFirst: ZERO,
    targetAfterStop: 0,
  };
  const attempts = { filled: 'filled', skipped: 'skipped', 'no-fill': 'noFill' } as const;
  for (const o of outcomes) {
    if (o.notEligible) {
      const key = o.notEligible.split(' at ')[0] as string;
      stats.notEligible[key] = (stats.notEligible[key] ?? 0) + 1;
    }
    if (o.signal) stats.signals++;
    if (o.attempt) {
      stats.attempted++;
      stats[attempts[o.attempt.outcome]]++;
    }
    if (o.exit) addExit(stats, o.exit);
  }
  return stats;
}

function addExit(stats: ArmStats, exit: Exit): void {
  stats.exits[exit.kind]++;
  stats.net = add(stats.net, exit.result ?? ZERO);
  stats.ambiguousIfStopFirst = add(stats.ambiguousIfStopFirst, exit.ifStopFirst ?? ZERO);
  stats.ambiguousIfTargetFirst = add(stats.ambiguousIfTargetFirst, exit.ifTargetFirst ?? ZERO);
  if (exit.targetAfterStop) stats.targetAfterStop++;
}

/** One arm's value on a setup: its result, zero without a fill, null when ambiguous or unresolved. */
function valueOf(o: ArmOutcome, ambiguous: 'exclude' | 'stop' | 'target'): TradeResult | null {
  if (!o.exit) return ZERO;
  if (o.exit.result) return o.exit.result;
  if (o.exit.kind === 'ambiguous' && ambiguous !== 'exclude')
    return (ambiguous === 'stop' ? o.exit.ifStopFirst : o.exit.ifTargetFirst) as TradeResult;
  return null;
}

/** Retest minus reference over every shared setup; a setup an arm didn't trade counts zero for it. */
export interface Paired {
  setups: number;
  /** Setups with an ambiguous or unresolved exit in either arm, left out of `difference`. */
  excluded: number;
  bothFilled: number;
  referenceOnly: number;
  retestOnly: number;
  neither: number;
  reference: TradeResult;
  retest: TradeResult;
  difference: TradeResult;
  /** The reference arm's result on the setups the retest arm did not fill. */
  referenceWhereRetestMissed: TradeResult;
  /** The difference with every ambiguous exit resolved one way, unresolved still left out. */
  differenceIfStopFirst: TradeResult;
  differenceIfTargetFirst: TradeResult;
}

function paired(rows: { reference: ArmOutcome; retest: ArmOutcome }[]): Paired {
  const p: Paired = {
    setups: rows.length,
    excluded: 0,
    bothFilled: 0,
    referenceOnly: 0,
    retestOnly: 0,
    neither: 0,
    reference: ZERO,
    retest: ZERO,
    difference: ZERO,
    referenceWhereRetestMissed: ZERO,
    differenceIfStopFirst: ZERO,
    differenceIfTargetFirst: ZERO,
  };
  for (const { reference, retest } of rows) {
    const b = !!retest.exit;
    p[fillKey(!!reference.exit, b)]++;
    p.differenceIfStopFirst = add(p.differenceIfStopFirst, differenceOf(reference, retest, 'stop'));
    p.differenceIfTargetFirst = add(
      p.differenceIfTargetFirst,
      differenceOf(reference, retest, 'target'),
    );
    const x = valueOf(reference, 'exclude');
    const y = valueOf(retest, 'exclude');
    if (!x || !y) {
      p.excluded++;
      continue;
    }
    p.reference = add(p.reference, x);
    p.retest = add(p.retest, y);
    p.difference = add(p.difference, sub(y, x));
    if (!b) p.referenceWhereRetestMissed = add(p.referenceWhereRetestMissed, x);
  }
  return p;
}

function fillKey(reference: boolean, retest: boolean) {
  if (reference && retest) return 'bothFilled' as const;
  if (reference) return 'referenceOnly' as const;
  return retest ? ('retestOnly' as const) : ('neither' as const);
}

/** Retest minus reference on one setup with ambiguous exits resolved one way; zero if unresolved. */
function differenceOf(reference: ArmOutcome, retest: ArmOutcome, mode: 'stop' | 'target') {
  const x = valueOf(reference, mode);
  const y = valueOf(retest, mode);
  return x && y ? sub(y, x) : ZERO;
}

/** The separate collateral check: planOrder's dry run at the setup's entry bound and exits. */
export interface Feasibility {
  setups: number;
  plannable: number;
  skipped: Record<string, number>;
  /** Over plannable setups, USDT: the median estimated loss at the stop and median notional. */
  medianLossAtStop: string | null;
  medianNotional: string | null;
}

function compare(a: bigint, b: bigint): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function feasibility(setups: ShortSetup[], v: View): Feasibility {
  const fee = fmt((dec(v.settings.takerFeeBps) as bigint) / 10_000n);
  const cap = dec(COLLATERAL_USDT) as bigint;
  const losses: bigint[] = [];
  const notionals: bigint[] = [];
  const skipped: Record<string, number> = {};
  const eligible = setups.filter((x) => x.entryMin !== null);
  for (const x of eligible) {
    const price = fmt(x.entryMin as bigint);
    const plan = planOrder({
      candidate: {
        symbol: x.symbol,
        side: 'SHORT',
        entryTrigger: price,
        entryTriggerPriceType: 'CONTRACT_PRICE',
        entryLimit: price,
        stopLoss: fmt(x.stop),
        takeProfit: fmt(x.target),
      },
      limits: { symbols: [x.symbol], maxLossPerTradeUsdt: cap, maxCumulativeLossUsdt: cap },
      rules: v.contracts.get(x.symbol) as SymbolRules,
      takerFeeRate: fee,
      stopSlippageBps: Number(v.settings.slippageBps),
      availableCollateral: COLLATERAL_USDT,
      cumulativeLoss: 0n,
      sizing: 'maxCollateral',
    });
    if (typeof plan === 'string') {
      const key = plan.split(' (')[0] as string;
      skipped[key] = (skipped[key] ?? 0) + 1;
      continue;
    }
    losses.push(dec(plan.estimatedLossAtStop) as bigint);
    notionals.push(dec(plan.notional) as bigint);
  }
  const median = (xs: bigint[]) =>
    xs.length === 0 ? null : fmt([...xs].sort(compare)[(xs.length - 1) >> 1] as bigint);
  return {
    setups: eligible.length,
    plannable: losses.length,
    skipped,
    medianLossAtStop: median(losses),
    medianNotional: median(notionals),
  };
}

export interface PeriodReport {
  period: 'development' | 'evaluation';
  reference: ArmStats;
  retest: ArmStats;
  paired: Paired;
}

export interface Report {
  rule: typeof RULE;
  baseline: typeof BASELINE;
  coverage: Coverage;
  skippedBoundaries: Record<string, number>;
  setups: number;
  embargoed: number;
  periods: PeriodReport[];
  feasibility: Feasibility;
  /** Every setup and both arms, in time order. */
  trades: { setup: Record<string, string | null>; reference: ArmOutcome; retest: ArmOutcome }[];
}

/** The whole comparison on one dataset whose coverage has no blocker. */
export function evaluate(v: View, c: Coverage): Report {
  const { setups, skipped } = findSetups(v, c);
  const rows = setups.map((setup) => ({ setup, ...evaluateSetup(setup, v) }));
  const periods = (['development', 'evaluation'] as const).map((period) => {
    const inPeriod = rows.filter((r) => r.setup.period === period);
    return {
      period,
      reference: armStats(inPeriod.map((r) => r.reference)),
      retest: armStats(inPeriod.map((r) => r.retest)),
      paired: paired(inPeriod),
    };
  });
  return {
    rule: RULE,
    baseline: BASELINE,
    coverage: c,
    skippedBoundaries: skipped,
    setups: setups.length,
    embargoed: setups.filter((x) => x.period === 'embargoed').length,
    periods,
    feasibility: feasibility(
      setups.filter((x) => x.period !== 'embargoed'),
      v,
    ),
    trades: rows.map(({ setup, reference, retest }) => ({
      setup: {
        symbol: setup.symbol,
        setupTime: iso(setup.setupTime),
        period: setup.period,
        breakoutLevel: fmt(setup.breakoutLevel),
        rawStop: fmt(setup.rawStop),
        rawTarget: fmt(setup.rawTarget),
        stop: fmt(setup.stop),
        target: fmt(setup.target),
        entryMin: setup.entryMin === null ? null : fmt(setup.entryMin),
        ineligible: setup.ineligible,
      },
      reference,
      retest,
    })),
  };
}

// ---------------------------------------------------------------- frozen protocol

export const PROTOCOL_SCHEMA = 'popup.perp-short-retest.protocol';

/** Fixed for this run; written into the protocol before any result is computed. */
export const ASSUMPTIONS = [
  `Setups: ${BASELINE.id} ${BASELINE.version} Shorts (market DOWN, two closes below the 96-candle 15m range low), on the supplied contracts only; no liquidity screen or discovery.`,
  `One setup per contract at a time: none within ${HORIZON_MS / 60_000} min of the previous one.`,
  'Levels: the breakout rule stop and target on the tick grid (a Short rounds both up), frozen at the setup, the same in both arms.',
  `entry_min: the lowest tick price at which the scan economics give net reward:risk ≥ ${DEFAULT_SETTINGS.minNetRewardRisk}; a sell limit there.`,
  'Reference arm signal: the confirmation close. Retest arm signal: the close of the first of up to 6 closed 5m candles whose high reaches the broken level and whose close is below it; a close at or above it invalidates; otherwise it expires.',
  'Entry attempt: at signal + 5 min (the scan quote window end), bid proxy = close of the 5m candle opened at the signal. At or beyond the stop or target: skipped. Below entry_min or no candle: no-fill. Otherwise filled at the proxy.',
  'Fills: entry and every exit slip against the trade by the slippage, and each pays the taker fee; funding is not modeled.',
  'Exits from the fill on 5m candles, at most 6 h: open at or beyond the stop exits at the open; high at the stop exits at the stop; low at the target exits at the target; both in one candle is ambiguous and reported separately; else the close at fill + 6 h.',
  `Split: setups in the first two thirds of the setup window are development (horizon ending before the evaluation start), the rest evaluation; at least ${days(MIN_DEVELOPMENT_MS)} and ${days(MIN_EVALUATION_MS)} days.`,
  `Feasibility (separate): planOrder dry run, Short, 5× isolated, maximum-collateral sizing within ${COLLATERAL_USDT} USDT, loss capped at ${COLLATERAL_USDT} USDT, entry limit = entry_min, stop slippage = the slippage.`,
];

export interface Protocol {
  schema: typeof PROTOCOL_SCHEMA;
  schemaVersion: 1;
  rule: typeof RULE;
  baseline: typeof BASELINE;
  dataSha256: string;
  costs: { takerFeeBps: string; slippageBps: string; minNetRewardRisk: string };
  assumptions: string[];
  coverage: Coverage;
}

export function protocolFor(v: View, c: Coverage, dataSha256: string): Protocol {
  const { takerFeeBps, slippageBps, minNetRewardRisk } = v.settings;
  return {
    schema: PROTOCOL_SCHEMA,
    schemaVersion: 1,
    rule: RULE,
    baseline: BASELINE,
    dataSha256,
    costs: { takerFeeBps, slippageBps, minNetRewardRisk },
    assumptions: ASSUMPTIONS,
    coverage: c,
  };
}

// ---------------------------------------------------------------- text

const pct = (x: bigint) => `${fixed(x * 100n, 4)}%`;
const rr = (x: bigint) => `${fixed(x, 3)}R`;
const both = (x: TradeResult) => `${pct(x.ret)} / ${rr(x.r)}`;
const perTrade = (x: TradeResult, n: number) =>
  n === 0 ? 'n/a' : both({ ret: x.ret / BigInt(n), r: x.r / BigInt(n) });
const tally = (counts: Record<string, number>) =>
  Object.entries(counts)
    .map(([k, n]) => `${k} ${n}`)
    .join(', ') || 'none';

function armLines(name: string, a: ArmStats): string[] {
  const resolved = a.exits.stop + a.exits.target + a.exits.time;
  return [
    `  ${name}: ${a.setups} setups → ${a.signals} signals (no signal: ${tally(a.notEligible)}) → ${a.attempted} attempted → ${a.filled} filled, ${a.skipped} skipped, ${a.noFill} no-fill`,
    `    exits: stop ${a.exits.stop}, target ${a.exits.target}, time ${a.exits.time}, ambiguous ${a.exits.ambiguous}, unresolved ${a.exits.unresolved} · target reached after a stop exit ${a.targetAfterStop}`,
    `    net after costs (stop/target/time exits, equal notional / R): total ${both(a.net)} · per filled trade ${perTrade(a.net, resolved)}`,
    `    ambiguous exits, shown apart: if stop first ${both(a.ambiguousIfStopFirst)}, if target first ${both(a.ambiguousIfTargetFirst)}`,
  ];
}

export function reportText(r: Report): string {
  const c = r.coverage;
  const lines = [
    `Short entry comparison · ${r.rule.id} ${r.rule.version} on ${r.baseline.id} ${r.baseline.version} setups`,
    `Contracts: ${c.contracts.join(', ')}`,
    `Setup window ${c.firstSetup} → ${c.lastSetup} · evaluation from ${c.evaluationFrom}`,
    `Setups: ${r.setups} (${r.embargoed} embargoed at the split) · boundaries skipped: ${tally(r.skippedBoundaries)}`,
  ];
  for (const p of r.periods) {
    const d = p.paired;
    lines.push(
      `${p.period.toUpperCase()}`,
      ...armLines('reference (enter after confirmation)', p.reference),
      ...armLines('retest (enter after a failed retest)', p.retest),
      `  shared setups ${d.setups}: both filled ${d.bothFilled}, reference only ${d.referenceOnly}, retest only ${d.retestOnly}, neither ${d.neither} · ${d.excluded} left out (ambiguous or unresolved)`,
      `    reference ${both(d.reference)} · retest ${both(d.retest)} · retest − reference ${both(d.difference)} (per shared setup ${perTrade(d.difference, d.setups - d.excluded)})`,
      `    reference on the setups the retest missed: ${both(d.referenceWhereRetestMissed)}`,
      `    retest − reference with ambiguous exits resolved: stop first ${both(d.differenceIfStopFirst)}, target first ${both(d.differenceIfTargetFirst)}`,
    );
  }
  const f = r.feasibility;
  lines.push(
    `FEASIBILITY (separate from the comparison) · ${COLLATERAL_USDT} USDT illustrative collateral, 5× isolated, entry limit = entry_min`,
    `  ${f.plannable} of ${f.setups} non-embargoed setups plannable · median loss at stop ${f.medianLossAtStop ?? 'n/a'} USDT, median notional ${f.medianNotional ?? 'n/a'} USDT · skipped: ${tally(f.skipped)}`,
  );
  return lines.join('\n');
}

export function blockerText(c: Coverage): string {
  return [
    'BLOCKED: the saved data cannot support this comparison.',
    ...c.blockers.map((b) => `- ${b}`),
    'Coverage:',
    ...c.series.map((s) => {
      const span = s.first ? ` ${s.first} → ${s.last}` : '';
      return `  ${s.symbol} ${s.interval}: ${s.candles} candles${span}, ${s.missing} missing, ${s.invalidRows} invalid rows`;
    }),
  ].join('\n');
}
