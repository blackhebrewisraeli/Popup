import { analyzeMarket } from '../ws05/analysis.ts';
import { datasetIdOf, getAcquisition, getObject, getRecord, readZip } from './archive.ts';
import type { ContentManifest } from './archive.ts';
import { canonical } from './control.ts';
import type { Host, Loaded, Outage } from './control.ts';
import {
  AGGREGATION_MISMATCH,
  CANDLE_MISSING,
  DATA_START,
  DECISIONS,
  DECISION_MONTHS,
  FRAMES,
  FRAME_NAMES,
  FUNDING_TOLERANCE,
  JOINT_METRICS,
  MINUTE,
  MINUTES,
  MISSING,
  MONTH_TOTALS,
  THRESHOLDS,
  TRADED,
  UNDERLYING_MISSING,
  VOLUME_INCONSISTENT,
  ZERO_VOLUME,
  concentration,
  count,
  decisionTime,
  evaluate,
  fundingEdges,
  fundingStep,
  jointPasses,
  monthlyWarnings,
  rawCoveragePasses,
} from './eligibility.ts';
import type { Counts, Evaluation, Frame, SymbolState } from './eligibility.ts';
import {
  INTERVAL_MS,
  LIMITS,
  MONTHS,
  Refusal,
  SPEC_SHA256,
  SYMBOLS,
  monthEnd,
  monthStart,
  sha256,
} from './plan.ts';
import type { Plan, PlanEntry, SymbolName } from './plan.ts';

// ---------------------------------------------------------------------------------------------
// Rows.

const CANDLE_HEADER =
  'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore';
const FUNDING_HEADER = 'calc_time,funding_interval_hours,last_funding_rate';
const DECIMAL = /^\d{1,20}(?:\.(\d{1,18}))?$/;
const refuse = (code: string): never => {
  throw new Refusal(code);
};

/** Exact units of 10^-18. */
export function units(text: string): bigint {
  const match = DECIMAL.exec(text) ?? refuse('MALFORMED_NUMBER');
  const fraction = match[1] ?? '';
  const whole = fraction ? text.slice(0, -fraction.length - 1) : text;
  return BigInt(whole + fraction.padEnd(18, '0'));
}
const unitsToNumber = (value: bigint) => Number(`${value}e-18`);

function rowsOf(bytes: Buffer, header: string): string[] {
  if (bytes.some((byte) => byte > 0x7e || byte === 0x22)) refuse('SCHEMA_CHANGED');
  const text = bytes.toString('latin1');
  const lineEnd = text.includes('\r') ? '\r\n' : '\n';
  const lines = text.split(lineEnd);
  if (lines.at(-1) === '') lines.pop();
  // A stray \r or \n left inside a line is a mixed line end; an empty line is a blank row.
  if (lines.shift() !== header || lines.some((line) => line === '' || /[\r\n]/.test(line)))
    refuse('SCHEMA_CHANGED');
  return lines;
}

function time(text: string): number {
  if (/^\d{16}$/.test(text)) refuse('TIMESTAMP_UNIT');
  if (!/^\d{13}$/.test(text)) refuse('MALFORMED_NUMBER');
  return Number(text);
}

export type Row = {
  open: number;
  text: string[];
  prices: [bigint, bigint, bigint, bigint];
  /** volume, quote volume, count, taker volume, taker quote volume; trade candles only. */
  volumes: [bigint, bigint, bigint, bigint, bigint] | null;
};

export function parseCandles(bytes: Buffer, file: PlanEntry, visit: (row: Row) => void): number {
  const interval = INTERVAL_MS[file.interval!];
  const [from, to] = [monthStart(file.month), monthEnd(file.month)];
  const traded = file.dataset === 'klines';
  const rows = rowsOf(bytes, CANDLE_HEADER);
  let previous = -1;
  for (const line of rows) {
    const text = line.split(',');
    if (text.length !== 12) refuse('SCHEMA_CHANGED');
    const open = time(text[0]!);
    if (open % interval !== 0 || time(text[6]!) !== open + interval - 1) refuse('ALIGNMENT');
    if (open < from || open >= to) refuse('MONTH_BOUNDARY');
    if (open === previous) refuse('DUPLICATE');
    if (open < previous) refuse('ORDER');
    previous = open;
    const [o, h, l, c] = [units(text[1]!), units(text[2]!), units(text[3]!), units(text[4]!)];
    const [least, most] = o < c ? [o, c] : [c, o];
    if (!(0n < l && l <= least && most <= h)) refuse('PRICE_INVALID');
    let volumes: Row['volumes'] = null;
    if (traded) {
      if (!/^\d{1,15}$/.test(text[8]!)) refuse('VOLUME_INVALID');
      const base = units(text[5]!);
      const quote = units(text[7]!);
      const takerBase = units(text[9]!);
      const takerQuote = units(text[10]!);
      if (takerBase > base || takerQuote > quote) refuse('VOLUME_INVALID');
      volumes = [base, quote, BigInt(text[8]!), takerBase, takerQuote];
    } else {
      for (const at of [5, 7, 8, 9, 10]) if (!DECIMAL.test(text[at]!)) refuse('MALFORMED_NUMBER');
    }
    if (!DECIMAL.test(text[11]!)) refuse('MALFORMED_NUMBER');
    visit({ open, text, prices: [o, h, l, c], volumes });
  }
  return rows.length;
}

export function parseFunding(bytes: Buffer, file: PlanEntry) {
  const [from, to] = [monthStart(file.month), monthEnd(file.month)];
  let previous = -1;
  return rowsOf(bytes, FUNDING_HEADER).map((line) => {
    const text = line.split(',');
    if (text.length !== 3) refuse('SCHEMA_CHANGED');
    const at = time(text[0]!);
    if (at === previous) refuse('DUPLICATE');
    if (at < previous) refuse('ORDER');
    previous = at;
    // The recorded time may miss its hour slightly, also at the start of a month.
    if (at < from - FUNDING_TOLERANCE || at >= to - FUNDING_TOLERANCE) refuse('MONTH_BOUNDARY');
    if (Math.abs(at - Math.round(at / 3_600_000) * 3_600_000) > FUNDING_TOLERANCE)
      refuse('ALIGNMENT');
    if (!['1', '2', '4', '8'].includes(text[1]!) || !DECIMAL.test(text[2]!.replace(/^-/, '')))
      refuse('MALFORMED_NUMBER');
    return { time: at, hours: Number(text[1]) };
  });
}

export function observationState(volumes: NonNullable<Row['volumes']>): number {
  const zeros = [volumes[0], volumes[1], volumes[2]].filter((value) => value === 0n).length;
  return zeros === 0 ? TRADED : zeros === 3 ? ZERO_VOLUME : VOLUME_INCONSISTENT;
}

// ---------------------------------------------------------------------------------------------
// Aggregation: open, high, low, close, volume, quote volume, count and both taker volumes.

export type Bar = { values: bigint[]; minutes: number };
export function addTo(bar: Bar | undefined, values: bigint[], minutes = 1): Bar {
  if (!bar) return { values: [...values], minutes };
  const v = bar.values;
  if (values[1]! > v[1]!) v[1] = values[1]!;
  if (values[2]! < v[2]!) v[2] = values[2]!;
  v[3] = values[3]!;
  for (let i = 4; i < 9; i++) v[i]! += values[i]!;
  bar.minutes += minutes;
  return bar;
}
/** Zero tolerance: any of the nine values differing by one unit is a mismatch. */
export function taintOf(published: bigint[] | undefined, rebuilt: Bar | undefined, size: number) {
  const missing = published ? 0 : CANDLE_MISSING;
  const underlying = rebuilt?.minutes === size ? 0 : UNDERLYING_MISSING;
  const mismatch =
    published && !underlying && published.some((value, i) => value !== rebuilt!.values[i])
      ? AGGREGATION_MISMATCH
      : 0;
  return missing | underlying | mismatch;
}

type EngineCandle = {
  timestamp: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  baseVolume: number;
  quoteVolume: number;
};
const PUBLISHED = ['15m', '1h', '4h'] as const;
const SERIES = ['1m', '15m', '1h', '4h', 'mark1m', 'index1m'] as const;
type Series = (typeof SERIES)[number];
type Rows = { present: number; expected: number };
type Coverage = Rows & { months: Record<string, Rows> };

const seriesOf = (file: PlanEntry): Series =>
  file.dataset === 'markPriceKlines'
    ? 'mark1m'
    : file.dataset === 'indexPriceKlines'
      ? 'index1m'
      : file.interval!;

/** B1's own verdict on the 21 candles before each decision boundary, called unchanged. */
function engineVerdicts(frame: Frame, candles: (EngineCandle | undefined)[], taint: Uint8Array) {
  const size = FRAMES[frame];
  const verdicts = new Uint8Array(taint.length + 1);
  const first = Math.floor((decisionTime(0) - DATA_START) / MINUTE / size);
  const last = Math.floor((decisionTime(DECISIONS - 1) - DATA_START) / MINUTE / size);
  for (let boundary = first; boundary <= last; boundary++) {
    const window = candles.slice(boundary - 21, boundary);
    // A tainted window is ineligible whatever B1 says.
    if (taint.subarray(boundary - 21, boundary).some((bits) => bits !== 0)) continue;
    const observed = DATA_START + boundary * size * MINUTE;
    const result = analyzeMarket(observed, { [frame]: window }, null).timeframes[frame]!;
    if (result.status === 'valid' && result.diagnostics.length === 0) verdicts[boundary] = 1;
  }
  return verdicts;
}

/** Compact [first, last] index pairs. */
function runs(length: number, marked: (index: number) => boolean): [number, number][] {
  const found: [number, number][] = [];
  for (let i = 0; i < length; i++) {
    if (!marked(i)) continue;
    const open = found.at(-1);
    if (open?.[1] === i - 1) open[1] = i;
    else found.push([i, i]);
  }
  return found;
}

export type ReadMember = (file: PlanEntry) => Buffer;
type SymbolData = {
  state: SymbolState;
  coverage: Record<Series, Coverage>;
  index: Uint8Array;
  disagreements: number;
};

export function loadSymbol(
  files: PlanEntry[],
  read: ReadMember,
  refused: (file: PlanEntry, code: string) => void,
): SymbolData {
  const length = (minutes: number) => MINUTES / minutes;
  const minutes = new Uint8Array(MINUTES).fill(MISSING);
  const mark = new Uint8Array(MINUTES);
  const index = new Uint8Array(MINUTES);
  const taint = Object.fromEntries(
    FRAME_NAMES.map((frame) => [frame, new Uint8Array(length(FRAMES[frame]))]),
  ) as Record<Frame, Uint8Array>;
  const engineCandles = Object.fromEntries(
    FRAME_NAMES.map((frame) => [frame, new Array(length(FRAMES[frame])).fill(undefined)]),
  ) as Record<Frame, (EngineCandle | undefined)[]>;
  const coverage = Object.fromEntries(
    SERIES.map((name) => [name, { present: 0, expected: 0, months: {} }]),
  ) as unknown as Record<Series, Coverage>;
  const funding: SymbolState['funding'] = [];
  let disagreements = 0;

  const guarded = (file: PlanEntry, parse: (bytes: Buffer) => number) => {
    let rows = 0;
    try {
      rows = parse(read(file));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused(file, error.code);
    }
    if (file.expectedRows === null) return;
    const series = coverage[seriesOf(file)];
    series.present += rows;
    series.expected += file.expectedRows;
    series.months[file.month] = { present: rows, expected: file.expectedRows };
  };

  for (const month of MONTHS) {
    const own = files.filter((file) => file.month === month);
    const pick = (series: Series) =>
      own.find((file) => file.interval !== null && seriesOf(file) === series)!;
    const start = (monthStart(month) - DATA_START) / MINUTE;
    const size = (monthEnd(month) - monthStart(month)) / MINUTE;
    const closes = [0, 1, 2].map(() => new Array<bigint | undefined>(size).fill(undefined));
    const rebuilt = Object.fromEntries(
      PUBLISHED.map((frame) => [frame, new Array<Bar | undefined>(size / FRAMES[frame])]),
    ) as Record<(typeof PUBLISHED)[number], (Bar | undefined)[]>;

    guarded(pick('1m'), (bytes) =>
      parseCandles(bytes, pick('1m'), ({ open, prices, volumes }) => {
        const at = (open - monthStart(month)) / MINUTE;
        minutes[start + at] = observationState(volumes!);
        closes[0]![at] = prices[3];
        const values = [...prices, ...volumes!];
        for (const frame of PUBLISHED) {
          const bucket = Math.floor(at / FRAMES[frame]);
          rebuilt[frame][bucket] = addTo(rebuilt[frame][bucket], values);
        }
      }),
    );

    const day: (Bar | undefined)[] = [];
    for (const frame of PUBLISHED) {
      const step = FRAMES[frame];
      const published = new Array<bigint[] | undefined>(size / step);
      guarded(pick(frame), (bytes) =>
        parseCandles(bytes, pick(frame), ({ open, text, prices, volumes }) => {
          const at = (open - monthStart(month)) / MINUTE / step;
          published[at] = [...prices, ...volumes!];
          engineCandles[frame][start / step + at] = {
            timestamp: open,
            closeTime: open + step * MINUTE - 1,
            open: Number(text[1]),
            high: Number(text[2]),
            low: Number(text[3]),
            close: Number(text[4]),
            baseVolume: Number(text[5]),
            quoteVolume: Number(text[7]),
          };
          if (frame === '4h') {
            const at1D = Math.floor(at / 6);
            day[at1D] = addTo(day[at1D], [...prices, ...volumes!]);
          }
        }),
      );
      for (let at = 0; at < published.length; at++) {
        const bits = taintOf(published[at], rebuilt[frame][at], step);
        taint[frame][start / step + at] = bits;
        if (frame === '4h') taint['1D'][start / 1_440 + Math.floor(at / 6)]! |= bits;
      }
    }
    day.forEach((bar, at) => {
      if (!bar || bar.minutes !== 6) return;
      const [open, high, low, close, base, quote] = bar.values.map(unitsToNumber);
      const timestamp = monthStart(month) + at * 1_440 * MINUTE;
      engineCandles['1D'][start / 1_440 + at] = {
        timestamp,
        closeTime: timestamp + 1_440 * MINUTE - 1,
        open: open!,
        high: high!,
        low: low!,
        close: close!,
        baseVolume: base!,
        quoteVolume: quote!,
      };
    });

    for (const [slot, name, present] of [
      [1, 'mark1m', mark],
      [2, 'index1m', index],
    ] as const)
      guarded(pick(name), (bytes) =>
        parseCandles(bytes, pick(name), ({ open, prices }) => {
          const at = (open - monthStart(month)) / MINUTE;
          present[start + at] = 1;
          closes[slot]![at] = prices[3];
        }),
      );
    for (let at = 0; at < size; at++) {
      const known = closes.flatMap((close) => (close[at] === undefined ? [] : [close[at]!]));
      if (known.length < 2) continue;
      const least = known.reduce((a, b) => (a < b ? a : b), known[0]!);
      const most = known.reduce((a, b) => (a > b ? a : b), known[0]!);
      if (10n * most > 12n * least) disagreements++;
    }

    const fundingFile = own.find((file) => file.dataset === 'fundingRate')!;
    guarded(fundingFile, (bytes) => {
      const events = parseFunding(bytes, fundingFile);
      if (funding.length && events.length && events[0]!.time <= funding.at(-1)!.time)
        refuse('ORDER');
      funding.push(...events);
      return events.length;
    });
  }
  const engine = Object.fromEntries(
    FRAME_NAMES.map((frame) => [frame, engineVerdicts(frame, engineCandles[frame], taint[frame])]),
  ) as SymbolState['engine'];
  return { state: { minutes, mark, taint, engine, funding }, coverage, index, disagreements };
}

// ---------------------------------------------------------------------------------------------
// Reports.

export const DISCLOSURES = [
  'Development evidence only. No period in this dataset is untouched confirmation data.',
  'Earlier studies examined BTC perpetual outcomes for 2020 to 2026-12-13, ETH and SOL perpetuals for September to November 2026, and 20 Spot pairs for 2024-11-22 to 2026-11-22.',
  'The three symbols were hand-picked and still trade, so the cohort has selection and survivorship bias.',
  'Passing shows fitness for development research, not statistical independence, representativeness or a trading edge.',
];
const WATCH_DATES = ['2025-08-29', '2026-06-29', '2026-10-28'];

const byMonth = (months: string[], values: number[]) =>
  Object.fromEntries(months.map((month, i) => [month, values[i]!]));

function symbolReport(symbol: SymbolName, data: SymbolData, outages: Outage[]) {
  const { state, coverage, index } = data;
  const { minutes, mark, taint, funding } = state;
  const evaluation: Evaluation = evaluate(state);
  const counts: Record<string, Counts> = Object.fromEntries(
    Object.entries(evaluation.masks).map(([name, mask]) => [name, count(mask)]),
  );
  const tally = (from: number, to: number) => {
    const slice = minutes.subarray(from, to);
    const having = (value: number) => slice.filter((item) => item === value).length;
    return {
      MISSING: having(MISSING),
      TRADED: having(TRADED),
      ZERO_VOLUME: having(ZERO_VOLUME),
      VOLUME_INCONSISTENT: having(VOLUME_INCONSISTENT),
      MARK_MISSING: mark.subarray(from, to).filter((item) => !item).length,
      INDEX_MISSING: index.subarray(from, to).filter((item) => !item).length,
    };
  };
  const inOutage = (minute: number) => {
    const at = DATA_START + minute * MINUTE;
    return outages.some(
      (outage) =>
        (outage.symbol === 'ALL' || outage.symbol === symbol) &&
        at + MINUTE > outage.start &&
        at < outage.end,
    );
  };
  const taints = Object.fromEntries(
    FRAME_NAMES.map((frame) => {
      const having = (bit: number) => taint[frame].filter((bits) => (bits & bit) !== 0).length;
      return [
        frame,
        {
          CANDLE_MISSING: having(CANDLE_MISSING),
          UNDERLYING_MISSING: having(UNDERLYING_MISSING),
          AGGREGATION_MISMATCH: having(AGGREGATION_MISMATCH),
        },
      ];
    }),
  );
  const steps = funding.slice(1).map((event, i) => fundingStep(funding[i]!, event));
  const edges = fundingEdges(funding);
  const having = (step: string) => steps.filter((item) => item === step).length;
  const joint = JOINT_METRICS.map((metric) => ({
    metric,
    eligible: counts[metric]!.eligible,
    warnings: monthlyWarnings(counts[metric]!),
    concentration: concentration(evaluation.masks[metric]!),
  }));
  const summary = {
    rawCoverage: coverage,
    minutes: tally(0, MINUTES),
    confirmedOutageMinutes: outages.length
      ? minutes.filter((value, i) => value !== TRADED && inOutage(i)).length
      : 0,
    candles: taints,
    funding: {
      events: funding.length,
      reachesStart: edges.start,
      reachesEnd: edges.end,
      FUNDING_GAP: having('FUNDING_GAP'),
      FUNDING_TRANSITION: having('FUNDING_TRANSITION'),
      FUNDING_DUPLICATE: having('FUNDING_DUPLICATE'),
    },
    priceDisagreements: data.disagreements,
    metrics: Object.fromEntries(
      Object.entries(counts).map(([name, { eligible, months }]) => [
        name,
        { eligible, months: byMonth(DECISION_MONTHS, months) },
      ]),
    ),
    reasons: evaluation.reasons,
    concentration: Object.fromEntries(joint.map((item) => [item.metric, item.concentration])),
    watchDates: Object.fromEntries(
      WATCH_DATES.map((date) => {
        const from = (Date.parse(`${date}T00:00:00Z`) - DATA_START) / MINUTE;
        return [date, tally(from, from + 1_440)];
      }),
    ),
  };
  const affected = {
    minutes: Object.fromEntries(
      Object.entries({ MISSING, ZERO_VOLUME, VOLUME_INCONSISTENT }).map(([code, value]) => [
        code,
        runs(MINUTES, (i) => minutes[i] === value),
      ]),
    ),
    markMissing: runs(MINUTES, (i) => !mark[i]),
    taintedCandles: Object.fromEntries(
      FRAME_NAMES.map((frame) => [frame, runs(taint[frame].length, (i) => taint[frame][i] !== 0)]),
    ),
    excludedDecisions: Object.fromEntries(
      JOINT_METRICS.map((metric) => [
        metric,
        runs(DECISIONS, (i) => !evaluation.masks[metric]![i]),
      ]),
    ),
  };
  return { summary, affected, joint };
}

type JointResult = ReturnType<typeof symbolReport>['joint'];
type Gate = {
  gate: string;
  symbol: string;
  name: string;
  count: number;
  total: number;
  pass: boolean;
};

/** Every gate stands alone: nothing is averaged, and no warning is an input. */
export function decide(
  files: { planned: number; verified: number },
  symbols: { symbol: string; rawCoverage: Record<string, Coverage>; joint: JointResult }[],
) {
  const gates: Gate[] = [
    {
      gate: 'G1',
      symbol: 'ALL',
      name: 'files',
      count: files.verified,
      total: files.planned,
      pass: files.planned === 399 && files.verified === files.planned,
    },
  ];
  const warnings: Record<string, string | number>[] = [];
  for (const { symbol, rawCoverage, joint } of symbols) {
    for (const [name, { present, expected }] of Object.entries(rawCoverage))
      gates.push({
        gate: 'G2',
        symbol,
        name,
        count: present,
        total: expected,
        pass: rawCoveragePasses(present, expected),
      });
    for (const { metric, eligible, warnings: months } of joint) {
      gates.push({
        gate: 'G3',
        symbol,
        name: metric,
        count: eligible,
        total: THRESHOLDS.decisionsPerSymbol,
        pass: jointPasses(eligible),
      });
      for (const { month, eligible: inMonth, total } of months)
        warnings.push({
          code: 'MONTHLY_COVERAGE_WARNING',
          symbol,
          name: metric,
          month,
          count: inMonth,
          total,
        });
    }
  }
  const passed = gates.length === 28 && gates.every((gate) => gate.pass);
  return { gates, warnings, result: passed ? ('PASSED' as const) : ('FAILED' as const) };
}

export type Report = {
  schemaVersion: 'b4-validation-report-v1';
  datasetId: string;
  result: 'PASSED' | 'FAILED';
  warnings: unknown[];
  [field: string]: unknown;
};

/** Builds the full report, which stays in the vault, and the closed summary. */
export function validate(
  plan: Plan,
  datasetId: string,
  read: ReadMember,
  bound: { toolManifestSha256: string; outages: Loaded<Outage[]> },
): { report: Report; summary: Record<string, unknown> } {
  const refusals: { key: string; code: string }[] = [];
  const results = SYMBOLS.map((symbol) => {
    const files = plan.files.filter((file) => file.symbol === symbol);
    const data = loadSymbol(files, read, (file, code) => refusals.push({ key: file.key, code }));
    return { symbol, ...symbolReport(symbol, data, bound.outages.value) };
  });
  const files = { planned: plan.files.length, verified: plan.files.length - refusals.length };
  const { gates, warnings, result } = decide(
    files,
    results.map(({ symbol, summary, joint }) => ({
      symbol,
      rawCoverage: summary.rawCoverage,
      joint,
    })),
  );
  const refusalCounts: Record<string, number> = {};
  for (const { code } of refusals) refusalCounts[code] = (refusalCounts[code] ?? 0) + 1;
  const common = {
    datasetId,
    evidenceClass: 'development-only',
    disclosures: DISCLOSURES,
    specSha256: SPEC_SHA256,
    toolManifestSha256: bound.toolManifestSha256,
    outageRegisterSha256: bound.outages.sha256,
    thresholds: THRESHOLDS,
    decisionsByMonth: byMonth(DECISION_MONTHS, MONTH_TOTALS),
    files,
    refusals: refusalCounts,
    symbols: Object.fromEntries(results.map(({ symbol, summary }) => [symbol, summary])),
    gates,
    warnings,
    result,
  };
  const report: Report = {
    ...common,
    schemaVersion: 'b4-validation-report-v1',
    refusedFiles: refusals,
    affected: Object.fromEntries(results.map(({ symbol, affected }) => [symbol, affected])),
  };
  const summary = {
    ...common,
    schemaVersion: 'b4-validation-summary-v1',
    validationId: sha256(canonical(report)),
  };
  checkSummary(summary);
  return { report, summary };
}

const SUMMARY_KEYS = new Set(
  (
    'datasetId evidenceClass disclosures specSha256 toolManifestSha256 outageRegisterSha256 ' +
    'thresholds decisionsByMonth files refusals symbols gates warnings result schemaVersion ' +
    'validationId rawCoveragePercent jointPercent monthlyWarningPercent decisionsPerSymbol ' +
    'minimumEligible maximumIneligible planned verified rawCoverage minutes ' +
    'confirmedOutageMinutes candles funding priceDisagreements metrics reasons concentration ' +
    'watchDates present expected months events reachesStart reachesEnd eligible excluded ' +
    'excludedByMonth worstMonth longestRun gate symbol name count total pass code month'
  ).split(' '),
);
const CODE = /^[A-Z][A-Z0-9_]{2,30}$/;
const METRIC = /^(F|E|F_(15m|1h|4h|1D)|(P|M|K|J|JM|JK)_(60|240|720))$/;
const MONTH = /^20\d\d-\d\d$/;
const NAMES: readonly string[] = [...SYMBOLS, ...SERIES, ...FRAME_NAMES, ...WATCH_DATES];
const WORDS = new Set([
  ...DISCLOSURES,
  ...['development-only', 'b4-validation-summary-v1', 'G1', 'G2', 'G3', 'files'],
]);

/** The closed schema: known field names, whole counts and fixed words. No price, time or path. */
export function checkSummary(value: unknown): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0 || value > 10_000_000) refuse('SUMMARY_REFUSED');
  } else if (typeof value === 'string') {
    const known =
      WORDS.has(value) ||
      NAMES.includes(value) ||
      [CODE, METRIC, MONTH, /^(b4-binance-um-pilot-)?[0-9a-f]{64}$/].some((r) => r.test(value));
    if (!known) refuse('SUMMARY_REFUSED');
  } else if (Array.isArray(value)) value.forEach(checkSummary);
  else
    for (const [key, item] of Object.entries(value as object)) {
      const known =
        SUMMARY_KEYS.has(key) ||
        NAMES.includes(key) ||
        [CODE, METRIC, MONTH].some((r) => r.test(key));
      if (!known) refuse('SUMMARY_REFUSED');
      checkSummary(item);
    }
}

/** Reads the sealed files, checking each digest again and the total inflated size. */
export function sealedReader(host: Host, plan: Plan, acquisitionId: string) {
  const acquisition = getAcquisition(host, plan, acquisitionId);
  const contentId = acquisition.datasetId.slice(-64);
  const content = getRecord(host, 'datasets', contentId) as ContentManifest;
  if (datasetIdOf(content) !== acquisition.datasetId) refuse('DIGEST_MISMATCH');
  const zips = new Map(acquisition.files.map(({ zip }) => [zip.key, zip.sha256]));
  const members = new Map(content.files.map((file) => [file.key, file]));
  const stored = new Set<string>();
  let inflated = 0;
  const read: ReadMember = (file) => {
    const member = members.get(file.key) ?? refuse('INCOMPLETE');
    const digest = zips.get(file.key) ?? refuse('INCOMPLETE');
    const zip = getObject(host, digest);
    stored.add(digest);
    const bytes = readZip(zip, file.member);
    inflated += bytes.length;
    if (inflated > LIMITS.inflatedBytes) refuse('ZIP_UNSAFE');
    if (sha256(bytes) !== member.memberSha256) refuse('DIGEST_MISMATCH');
    return bytes;
  };
  /** The stored files must still be what was read; a difference voids the run. */
  const recheck = () => {
    for (const digest of zips.values()) if (stored.has(digest)) getObject(host, digest);
  };
  return { acquisition, read, recheck };
}
