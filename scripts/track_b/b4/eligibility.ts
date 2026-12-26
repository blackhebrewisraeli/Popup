import { MONTHS, monthEnd, monthStart } from './plan.ts';

// Which decisions the data can support. Nothing here looks at a price or an outcome.

export const MINUTE = 60_000;
export const DATA_START = monthStart(MONTHS[0]!);
export const DATA_END = monthEnd(MONTHS.at(-1)!);
export const MINUTES = (DATA_END - DATA_START) / MINUTE;
export const FIRST_DECISION = monthStart(MONTHS[1]!);
const QUARTER = 15;
/** Every quarter hour whose 12-hour horizon ends inside the window. It never shrinks. */
export const DECISIONS = 52_560;
export const HORIZONS = [60, 240, 720] as const;

export const FRAMES = { '15m': 15, '1h': 60, '4h': 240, '1D': 1_440 } as const;
export type Frame = keyof typeof FRAMES;
export const FRAME_NAMES = Object.keys(FRAMES) as Frame[];
const WINDOW = 21;

/** Observation state of an expected 1m trade candle. */
export const MISSING = 0;
export const TRADED = 1;
export const ZERO_VOLUME = 2;
export const VOLUME_INCONSISTENT = 3;

export const CANDLE_MISSING = 1;
export const UNDERLYING_MISSING = 2;
export const AGGREGATION_MISMATCH = 4;

export type FundingEvent = { time: number; hours: number };
export type SymbolState = {
  /** One observation state per minute of the data window. */
  minutes: Uint8Array;
  /** 1 where the mark-price minute is present and valid. */
  mark: Uint8Array;
  /** Taint bits per published candle; `1D` carries those of its six 4h candles. */
  taint: Record<Frame, Uint8Array>;
  /** 1 where B1 calls the 21 candles before this boundary `valid`. */
  engine: Record<Frame, Uint8Array>;
  funding: FundingEvent[];
};

export const decisionTime = (index: number) => FIRST_DECISION + index * QUARTER * MINUTE;
export const DECISION_MONTHS = MONTHS.slice(1);
const monthOfDecision = Uint8Array.from({ length: DECISIONS }, (_, index) =>
  DECISION_MONTHS.findIndex((month) => decisionTime(index) < monthEnd(month)),
);
export const MONTH_TOTALS = DECISION_MONTHS.map(
  (_, month) => monthOfDecision.filter((value) => value === month).length,
);

/** any(a, b): does a marked element lie in [a, b)? */
function ranges(length: number, marked: (index: number) => boolean) {
  const sums = new Int32Array(length + 1);
  for (let i = 0; i < length; i++) sums[i + 1] = sums[i]! + (marked(i) ? 1 : 0);
  return (from: number, to: number) => sums[to]! > sums[from]!;
}

const HOUR = 3_600_000;
export const FUNDING_TOLERANCE = 1_000;
export type FundingStep = 'verified' | 'FUNDING_GAP' | 'FUNDING_TRANSITION' | 'FUNDING_DUPLICATE';

export function fundingStep(a: FundingEvent, b: FundingEvent): FundingStep {
  if (Math.round(a.time / HOUR) === Math.round(b.time / HOUR)) return 'FUNDING_DUPLICATE';
  if (a.hours !== b.hours) return 'FUNDING_TRANSITION';
  return Math.abs(b.time - a.time - a.hours * HOUR) <= FUNDING_TOLERANCE
    ? 'verified'
    : 'FUNDING_GAP';
}
/** Does the series reach each end of the data window? */
export function fundingEdges(events: FundingEvent[]) {
  const [first, last] = [events[0], events.at(-1)];
  return {
    start: !!first && first.time <= DATA_START + first.hours * HOUR + FUNDING_TOLERANCE,
    end: !!last && last.time >= DATA_END - last.hours * HOUR - FUNDING_TOLERANCE,
  };
}

/** Whether funding is known for [entry, end], and if not, why. */
function fundingCoverage(events: FundingEvent[], mark: Uint8Array) {
  const steps = events.slice(1).map((event, index) => fundingStep(events[index]!, event));
  const edges = fundingEdges(events);
  let before = -1;
  return (entry: number, end: number): string | null => {
    // Decisions arrive in time order, so the event at or before the entry only moves forward.
    while (before + 1 < events.length && events[before + 1]!.time <= entry) before++;
    if (before < 0) return 'FUNDING_GAP';
    for (let at = before; ; at++) {
      if (at > before && events[at]!.time > entry && events[at]!.time <= end) {
        const minute = Math.floor((events[at]!.time - DATA_START) / MINUTE);
        if (!mark[minute]) return 'MARK_MISSING';
      }
      if (events[at]!.time >= end) return null;
      if (at === events.length - 1) return edges.end ? 'FUNDING_RIGHT_EDGE' : 'FUNDING_GAP';
      if (steps[at] !== 'verified') return steps[at]!;
    }
  };
}

export type Counts = { eligible: number; months: number[] };
export type Evaluation = { masks: Record<string, Uint8Array>; reasons: Record<string, number> };

export const count = (mask: Uint8Array): Counts => {
  const months = DECISION_MONTHS.map(() => 0);
  mask.forEach((value, index) => (months[monthOfDecision[index]!]! += value));
  return { eligible: months.reduce((sum, value) => sum + value, 0), months };
};

const TAINTS = { CANDLE_MISSING, UNDERLYING_MISSING, AGGREGATION_MISMATCH };
const STATES = { MISSING, ZERO_VOLUME, VOLUME_INCONSISTENT };

export function evaluate(state: SymbolState): Evaluation {
  const masks: Record<string, Uint8Array> = {};
  const mask = (name: string) => (masks[name] = new Uint8Array(DECISIONS));
  const reasons: Record<string, number> = {};
  const note = (codes: Set<string>) => {
    for (const code of codes) reasons[code] = (reasons[code] ?? 0) + 1;
  };

  const frames = FRAME_NAMES.map((name) => {
    const taint = state.taint[name];
    return {
      mask: mask(`F_${name}`),
      minutes: FRAMES[name],
      engine: state.engine[name],
      tainted: ranges(taint.length, (i) => taint[i] !== 0),
      codes: Object.entries(TAINTS).map(
        ([code, bit]) => [code, ranges(taint.length, (i) => (taint[i]! & bit) !== 0)] as const,
      ),
    };
  });
  const quarter = state.taint['15m'];
  const quarterTainted = ranges(quarter.length, (i) => quarter[i] !== 0);
  const quarterCodes = frames[0]!.codes;
  const { minutes, mark } = state;
  const untraded = ranges(MINUTES, (i) => minutes[i] !== TRADED);
  const states = Object.entries(STATES).map(
    ([code, value]) => [code, ranges(MINUTES, (i) => minutes[i] === value)] as const,
  );
  const unmarked = ranges(MINUTES, (i) => !mark[i]);
  const [features, entries] = [mask('F'), mask('E')];
  const horizons = HORIZONS.map((minutesAhead) => ({
    minutesAhead,
    label: mask(`P_${minutesAhead}`),
    mark: mask(`M_${minutesAhead}`),
    funding: mask(`K_${minutesAhead}`),
    joint: mask(`J_${minutesAhead}`),
    jointMark: mask(`JM_${minutesAhead}`),
    jointFunding: mask(`JK_${minutesAhead}`),
    coverage: fundingCoverage(state.funding, mark),
  }));

  for (let index = 0; index < DECISIONS; index++) {
    const minute = (decisionTime(index) - DATA_START) / MINUTE;
    // Reasons are counted once per decision, for the features and the 12-hour horizon.
    const codes = new Set<string>();
    let feature = 1;
    for (const frame of frames) {
      const boundary = Math.floor(minute / frame.minutes);
      const from = boundary - WINDOW;
      const clean = !frame.tainted(from, boundary);
      const valid = clean && frame.engine[boundary] === 1;
      if (valid) frame.mask[index] = 1;
      else {
        feature = 0;
        if (clean) codes.add('FEATURE_NOT_VALID');
        else for (const [code, any] of frame.codes) if (any(from, boundary)) codes.add(code);
      }
    }
    features[index] = feature;
    const entry = minute + 1;
    const entered = minutes[entry] === TRADED ? 1 : 0;
    entries[index] = entered;
    for (const horizon of horizons) {
      const end = entry + horizon.minutesAhead;
      const [firstQuarter, lastQuarter] = [Math.floor(entry / 15), Math.ceil(end / 15)];
      const label =
        entered && !untraded(entry, end) && !quarterTainted(firstQuarter, lastQuarter) ? 1 : 0;
      const marked = unmarked(entry, end) ? 0 : 1;
      const uncovered = horizon.coverage(DATA_START + entry * MINUTE, DATA_START + end * MINUTE);
      horizon.label[index] = label;
      horizon.mark[index] = marked;
      horizon.funding[index] = uncovered ? 0 : 1;
      horizon.joint[index] = feature & label;
      horizon.jointMark[index] = feature & label & marked;
      horizon.jointFunding[index] = feature & label & (uncovered ? 0 : 1);
      if (horizon.minutesAhead !== 720) continue;
      if (!label) {
        for (const [code, any] of states) if (any(entry, end)) codes.add(code);
        for (const [code, any] of quarterCodes) if (any(firstQuarter, lastQuarter)) codes.add(code);
      }
      if (!marked) codes.add('MARK_MISSING');
      if (uncovered) codes.add(uncovered);
    }
    note(codes);
  }
  return { masks, reasons };
}

// ---------------------------------------------------------------------------------------------
// Gates, in whole numbers. Months can warn; they cannot change a gate.

export const THRESHOLDS = {
  rawCoveragePercent: 99,
  jointPercent: 95,
  monthlyWarningPercent: 90,
  decisionsPerSymbol: DECISIONS,
  minimumEligible: 49_932,
  maximumIneligible: 2_628,
};
export const JOINT_METRICS = ['J_720', 'JM_720', 'JK_720'] as const;

export const meets = (part: number, total: number, percent: number) =>
  total > 0 && 100 * part >= percent * total;
export const rawCoveragePasses = (present: number, expected: number) =>
  meets(present, expected, THRESHOLDS.rawCoveragePercent);
export const jointPasses = (eligible: number) =>
  meets(eligible, THRESHOLDS.decisionsPerSymbol, THRESHOLDS.jointPercent);

export const monthlyWarnings = ({ months }: Counts) =>
  DECISION_MONTHS.flatMap((month, index) =>
    meets(months[index]!, MONTH_TOTALS[index]!, THRESHOLDS.monthlyWarningPercent)
      ? []
      : [{ month, eligible: months[index]!, total: MONTH_TOTALS[index]! }],
  );

/** Where the exclusions fall, so that a pass cannot hide a cluster. */
export function concentration(mask: Uint8Array) {
  const { months, eligible } = count(mask);
  const excluded = months.map((value, index) => MONTH_TOTALS[index]! - value);
  let run = 0;
  let longestRun = 0;
  for (const value of mask) {
    run = value ? 0 : run + 1;
    longestRun = Math.max(longestRun, run);
  }
  const worst = excluded.indexOf(Math.max(...excluded));
  return {
    excluded: DECISIONS - eligible,
    excludedByMonth: Object.fromEntries(
      DECISION_MONTHS.map((month, index) => [month, excluded[index]!]),
    ),
    worstMonth: excluded[worst]! > 0 ? DECISION_MONTHS[worst]! : null,
    longestRun,
  };
}
