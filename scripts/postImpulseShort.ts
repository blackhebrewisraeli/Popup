/**
 * Post-impulse Short entry study (docs/POST_IMPULSE_SHORT_ENTRY.md), pure. One shared event
 * cohort (upward impulse → confirmed pullback low), three entry variants on it:
 *   A early: touch of the zone near the impulse high
 *   B breakdown: 5m close below the confirmed pullback low
 *   C failed retest: after B's breakdown, high back to the level and close below it
 * Same execution (next 5m open), same 6 h hold, same costs and funding for all three.
 * Prices are plain numbers: this is research arithmetic, not order sizing.
 */

export const M5 = 300_000;
export const M15 = 900_000;

export const RULE = { id: 'post-impulse-short-entry', version: '1.0.0' } as const;

export const PARAMS = {
  atrBars: 96,
  impulseBars5: 24,
  impulseAtr: 6,
  impulseMinMove: 0.01,
  impulseMinCloseFrac: 0.5,
  pullbackMinFrac: 0.25,
  confirmBars: 3,
  armTimeoutBars: 48,
  zoneFrac: 0.25,
  expiryBars: 96,
  retestBars: 12,
  blockBars: 108,
  holdBars: 72,
  /** Bars after the arming bar through the latest possible exit bar (T_e + 15 h 05 min). */
  horizonBars: 181,
  stopAtr: 2,
  costs: {
    primary: { feeBps: 5, slipBps: 2 },
    sensitivity: [
      { feeBps: 0, slipBps: 0 },
      { feeBps: 5, slipBps: 5 },
      { feeBps: 5, slipBps: 10 },
    ],
  },
  start: '2020-01-01T00:00:00Z',
  split: '2024-01-01T00:00:00Z',
  end: '2026-12-14T00:00:00Z',
  exclusion: ['2026-11-28T00:00:00Z', '2026-12-11T00:00:00Z'],
  bootstrap: { draws: 10_000, seed: 20261215 },
  minDevEvents: 120,
  minTrades: 30,
} as const;

export interface Bars {
  t0: number;
  interval: number;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
}

export interface Funding {
  time: number;
  rate: number;
}

export type Variant = 'A' | 'B' | 'C';
export const VARIANTS: Variant[] = ['A', 'B', 'C'];

export type Status = 'ARMED' | 'RETRACED' | 'NO_PULLBACK' | 'DATA_GAP' | 'END_OF_DATA';

export interface Event {
  status: Status;
  detectT: number;
  atr: number;
  L: number;
  /** Set once armed. */
  armT?: number;
  H?: number | undefined;
  PL?: number;
  zone?: number;
  /** 5m bar indices of each variant's signal bar (entry is the next bar). */
  signal?: Partial<Record<Variant, number>>;
  cOutcome?: 'signal' | 'cancelled' | 'expired' | 'no-breakdown' | 'invalidated';
  invalidatedT?: number;
  /** Last 5m bar index blocked by this event; detection resumes after its close. */
  resumeAfter: number;
}

const closeTime = (b: Bars, i: number) => b.t0 + (i + 1) * b.interval;
const missing = (b: Bars, i: number) => i < 0 || i >= b.open.length || Number.isNaN(b.open[i]!);

interface Detection {
  k: number;
  closeT: number;
  atr: number;
  L: number;
  H: number;
  iH: number;
}

/** The upward impulse at the close of 5m bar k (a 15m close), or null. */
export function detect(m5: Bars, m15: Bars, k: number): Detection | null {
  const P = PARAMS;
  const closeT = closeTime(m5, k);
  const j = (closeT - M15 - m15.t0) / M15;
  if (!Number.isInteger(j) || j - P.atrBars - 8 < 0 || j >= m15.open.length) return null;
  let sum = 0;
  for (let i = j - P.atrBars - 7; i <= j - 8; i++) {
    const pc = m15.close[i - 1]!;
    sum += Math.max(m15.high[i]!, pc) - Math.min(m15.low[i]!, pc);
  }
  const atr = sum / P.atrBars;
  if (Number.isNaN(atr)) return null;
  const first = k - P.impulseBars5 + 1;
  if (first < 0) return null;
  let L = Infinity;
  let iL = -1;
  for (let i = first; i <= k; i++) {
    if (missing(m5, i)) return null;
    if (m5.low[i]! < L) {
      L = m5.low[i]!;
      iL = i;
    }
  }
  let H = -Infinity;
  let iH = -1;
  for (let i = iL; i <= k; i++)
    if (m5.high[i]! >= H) {
      H = m5.high[i]!;
      iH = i;
    }
  const move = H - L;
  const ok =
    move >= P.impulseAtr * atr &&
    move / L >= P.impulseMinMove &&
    m5.close[k]! >= L + P.impulseMinCloseFrac * move;
  return ok ? { k, closeT, atr, L, H, iH } : null;
}

/** Follow one detection to its pullback confirmation and, if armed, scan the variants. */
export function follow(m5: Bars, d: Detection): Event {
  const P = PARAMS;
  const base = { detectT: d.closeT, atr: d.atr, L: d.L };
  let H = d.H;
  let PL = Infinity;
  let iPL = -1;
  for (let m = d.iH + 1; ; m++) {
    if (m >= m5.open.length) return { ...base, status: 'END_OF_DATA', resumeAfter: m };
    if (missing(m5, m)) return { ...base, status: 'DATA_GAP', resumeAfter: m };
    if (m5.low[m]! < d.L) return { ...base, status: 'RETRACED', resumeAfter: m };
    if (m5.high[m]! > H) {
      H = m5.high[m]!;
      PL = Infinity;
      iPL = -1;
    } else if (m5.low[m]! <= PL) {
      PL = m5.low[m]!;
      iPL = m;
    }
    if (m < d.k) continue;
    if (iPL >= 0 && m - iPL >= P.confirmBars && H - PL >= P.pullbackMinFrac * (H - d.L))
      return arm(m5, d, H, PL, m);
    if (m >= d.k + P.armTimeoutBars) return { ...base, status: 'NO_PULLBACK', resumeAfter: m };
  }
}

function arm(m5: Bars, d: Detection, H: number, PL: number, mE: number): Event {
  const P = PARAMS;
  const zone = H - P.zoneFrac * (H - PL);
  const ev: Event = {
    status: 'ARMED',
    detectT: d.closeT,
    atr: d.atr,
    L: d.L,
    armT: closeTime(m5, mE),
    H,
    PL,
    zone,
    signal: {},
    resumeAfter: mE + P.blockBars,
  };
  for (let i = d.k - P.impulseBars5 + 1; i <= mE + P.horizonBars; i++)
    if (missing(m5, i)) {
      ev.status = i >= m5.open.length ? 'END_OF_DATA' : 'DATA_GAP';
      return ev;
    }
  const s = ev.signal!;
  let breakdown = -1;
  let c: Event['cOutcome'] = 'no-breakdown';
  for (let b = mE + 1; b <= mE + P.blockBars; b++) {
    const live = b <= mE + P.expiryBars;
    if (live && s.A === undefined && m5.high[b]! >= zone) s.A = b;
    if (live && breakdown < 0 && m5.close[b]! < PL) {
      s.B = b;
      breakdown = b;
      c = 'expired';
    } else if (
      breakdown >= 0 &&
      c === 'expired' &&
      s.C === undefined &&
      b <= breakdown + P.retestBars
    ) {
      if (m5.close[b]! >= PL) c = 'cancelled';
      else if (m5.high[b]! >= PL) {
        s.C = b;
        c = 'signal';
      }
    }
    if (m5.close[b]! > H) {
      ev.invalidatedT = closeTime(m5, b);
      ev.resumeAfter = b;
      if (breakdown < 0) c = 'invalidated';
      break;
    }
  }
  ev.cOutcome = c;
  return ev;
}

/** All events whose detection close is in [from, to]. */
export function detectEvents(m5: Bars, m15: Bars, from: number, to: number): Event[] {
  const out: Event[] = [];
  for (let k = Math.max(0, Math.floor((from - m5.t0) / M5) - 1); k < m5.open.length; k++) {
    const t = closeTime(m5, k);
    if (t > to) break;
    if (t < from || t % M15 !== 0) continue;
    const d = detect(m5, m15, k);
    if (!d) continue;
    const ev = follow(m5, d);
    out.push(ev);
    k = ev.resumeAfter;
  }
  return out;
}

export interface Cost {
  feeBps: number;
  slipBps: number;
}

export interface Trade {
  entryT: number;
  exitT: number;
  entry: number;
  exit: number;
  net: number;
  funding: number;
  stopped: boolean;
  mae: number;
  mfe: number;
}

/** One Short entered at the open after `signalIdx`, held 6 h or to the common stop. */
export function trade(
  m5: Bars,
  funding: Funding[],
  signalIdx: number,
  atr: number,
  cost: Cost,
  withStop: boolean,
): Trade {
  const P = PARAMS;
  const e = signalIdx + 1;
  const last = e + P.holdBars;
  const entry = m5.open[e]!;
  const stop = entry + P.stopAtr * atr;
  let exitIdx = last;
  let exit = m5.open[last]!;
  let stopped = false;
  let maxHigh = -Infinity;
  let minLow = Infinity;
  for (let b = e; b < last; b++) {
    maxHigh = Math.max(maxHigh, m5.high[b]!);
    minLow = Math.min(minLow, m5.low[b]!);
    if (withStop && !stopped && m5.high[b]! >= stop) {
      stopped = true;
      exitIdx = b;
      exit = Math.max(stop, m5.open[b]!);
    }
  }
  const slip = cost.slipBps / 1e4;
  const fee = cost.feeBps / 1e4;
  const E = entry * (1 - slip);
  const X = exit * (1 + slip);
  const entryT = m5.t0 + e * M5;
  const exitT = m5.t0 + exitIdx * M5;
  let fund = 0;
  for (const f of funding)
    if (f.time > entryT && f.time <= exitT) {
      const i = Math.floor((f.time - m5.t0) / M5);
      fund += (f.rate * m5.open[i]!) / E;
    }
  return {
    entryT,
    exitT,
    entry,
    exit,
    net: (E - X) / E - fee * (1 + X / E) + fund,
    funding: fund,
    stopped,
    mae: maxHigh / entry - 1,
    mfe: 1 - minLow / entry,
  };
}

// ---------------------------------------------------------------- statistics

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Interval {
  n: number;
  mean: number;
  lo95: number;
  hi95: number;
  lo975: number;
  hi975: number;
}

/** Ratio-of-sums mean with a bootstrap over calendar-month clusters. */
export function clusterMean(items: { month: string; value: number }[]): Interval {
  const byMonth = new Map<string, [number, number]>();
  for (const { month, value } of items) {
    const m = byMonth.get(month) ?? [0, 0];
    m[0] += value;
    m[1] += 1;
    byMonth.set(month, m);
  }
  const months = [...byMonth.values()];
  const n = items.length;
  const mean = n ? items.reduce((s, x) => s + x.value, 0) / n : Number.NaN;
  if (months.length < 2) return { n, mean, lo95: NaN, hi95: NaN, lo975: NaN, hi975: NaN };
  const rand = mulberry32(PARAMS.bootstrap.seed);
  const draws: number[] = [];
  for (let d = 0; d < PARAMS.bootstrap.draws; d++) {
    let num = 0;
    let den = 0;
    for (let i = 0; i < months.length; i++) {
      const m = months[Math.floor(rand() * months.length)]!;
      num += m[0];
      den += m[1];
    }
    draws.push(num / den);
  }
  draws.sort((a, b) => a - b);
  const q = (p: number) => draws[Math.floor(p * (draws.length - 1))]!;
  return { n, mean, lo95: q(0.025), hi95: q(0.975), lo975: q(0.0125), hi975: q(0.9875) };
}

const quantile = (xs: number[], p: number) => {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(p * (s.length - 1))]!;
};

function maxDrawdown(trades: Trade[]): number {
  let cum = 0;
  let peak = 0;
  let dd = 0;
  for (const t of [...trades].sort((a, b) => a.entryT - b.entryT)) {
    cum += t.net;
    peak = Math.max(peak, cum);
    dd = Math.max(dd, peak - cum);
  }
  return dd;
}

type Row = { ev: Event; month: string; year: number };
type Book = Partial<Record<Variant, Trade>>[];

export interface VariantStats {
  triggers: number;
  triggerRate: number;
  perEvent: Interval;
  perTrade: Interval;
  medianTrade: number;
  winRate: number;
  total: number;
  maxDrawdown: number;
  stopped: number;
  meanFunding: number;
  mae: { p25: number; p50: number; p75: number; p90: number };
  mfe: { p25: number; p50: number; p75: number; p90: number };
}

function variantStats(rows: Row[], book: Book, v: Variant): VariantStats {
  const trades = book.map((b) => b[v]).filter((t): t is Trade => !!t);
  const tradeItems = rows.flatMap((r, i) =>
    book[i]![v] ? [{ month: r.month, value: book[i]![v]!.net }] : [],
  );
  const q = (xs: number[]) => ({
    p25: quantile(xs, 0.25),
    p50: quantile(xs, 0.5),
    p75: quantile(xs, 0.75),
    p90: quantile(xs, 0.9),
  });
  return {
    triggers: trades.length,
    triggerRate: rows.length ? trades.length / rows.length : Number.NaN,
    perEvent: clusterMean(rows.map((r, i) => ({ month: r.month, value: book[i]![v]?.net ?? 0 }))),
    perTrade: clusterMean(tradeItems),
    medianTrade: quantile(
      trades.map((t) => t.net),
      0.5,
    ),
    winRate: trades.length ? trades.filter((t) => t.net > 0).length / trades.length : Number.NaN,
    total: trades.reduce((s, t) => s + t.net, 0),
    maxDrawdown: maxDrawdown(trades),
    stopped: trades.filter((t) => t.stopped).length,
    meanFunding: trades.length ? trades.reduce((s, t) => s + t.funding, 0) / trades.length : 0,
    mae: q(trades.map((t) => t.mae)),
    mfe: q(trades.map((t) => t.mfe)),
  };
}

export interface PairStats {
  perEvent: Interval;
  both: Interval;
  /** Among events where both traded: MAE(x) − MAE(y). */
  maeBoth: { mean: number; median: number; xLower: number };
  /** Events y traded and x did not: count, y's total and how much of it was positive. */
  missedByX: { events: number; yTotal: number; yPositive: number };
  onlyX: { events: number; xTotal: number };
}

export const PAIRS: [Variant, Variant][] = [
  ['B', 'A'],
  ['C', 'A'],
  ['C', 'B'],
];

function pairStats(rows: Row[], book: Book, x: Variant, y: Variant): PairStats {
  const both = rows.flatMap((r, i) =>
    book[i]![x] && book[i]![y] ? [{ r, X: book[i]![x]!, Y: book[i]![y]! }] : [],
  );
  const missed = book.filter((b) => b[y] && !b[x]).map((b) => b[y]!.net);
  const only = book.filter((b) => b[x] && !b[y]).map((b) => b[x]!.net);
  const dMae = both.map((b) => b.X.mae - b.Y.mae);
  return {
    perEvent: clusterMean(
      rows.map((r, i) => ({
        month: r.month,
        value: (book[i]![x]?.net ?? 0) - (book[i]![y]?.net ?? 0),
      })),
    ),
    both: clusterMean(both.map((b) => ({ month: b.r.month, value: b.X.net - b.Y.net }))),
    maeBoth: {
      mean: dMae.length ? dMae.reduce((s, d) => s + d, 0) / dMae.length : Number.NaN,
      median: quantile(dMae, 0.5),
      xLower: dMae.filter((d) => d < 0).length,
    },
    missedByX: {
      events: missed.length,
      yTotal: missed.reduce((s, v) => s + v, 0),
      yPositive: missed.filter((v) => v > 0).reduce((s, v) => s + v, 0),
    },
    onlyX: { events: only.length, xTotal: only.reduce((s, v) => s + v, 0) },
  };
}

function bookFor(m5: Bars, funding: Funding[], rows: Row[], cost: Cost, withStop: boolean): Book {
  return rows.map(({ ev }) => {
    const b: Partial<Record<Variant, Trade>> = {};
    for (const v of VARIANTS) {
      const s = ev.signal?.[v];
      if (s !== undefined) b[v] = trade(m5, funding, s, ev.atr, cost, withStop);
    }
    return b;
  });
}

export interface Slice {
  events: number;
  variants: Record<Variant, VariantStats>;
  pairs: Record<string, PairStats>;
}

function slice(m5: Bars, funding: Funding[], rows: Row[], cost: Cost, withStop: boolean): Slice {
  const book = bookFor(m5, funding, rows, cost, withStop);
  return {
    events: rows.length,
    variants: Object.fromEntries(VARIANTS.map((v) => [v, variantStats(rows, book, v)])) as Record<
      Variant,
      VariantStats
    >,
    pairs: Object.fromEntries(PAIRS.map(([x, y]) => [`${x}-${y}`, pairStats(rows, book, x, y)])),
  };
}

export type Period = 'development' | 'holdout';
type Assigned = Period | 'embargoed' | 'excluded' | 'beyond' | 'before';

export function periodOf(ev: Event): Assigned {
  const t = (s: string) => Date.parse(s);
  const P = PARAMS;
  const end = (ev.armT ?? ev.detectT) + P.horizonBars * M5;
  if (ev.detectT < t(P.start)) return 'before';
  if (ev.detectT < t(P.split)) return end < t(P.split) ? 'development' : 'embargoed';
  if (end > t(P.end)) return 'beyond';
  if (ev.detectT < t(P.exclusion[1]) && end > t(P.exclusion[0])) return 'excluded';
  return 'holdout';
}

export interface Verdict {
  variant: Variant;
  verdict: 'WARRANTS FURTHER VALIDATION' | 'NOT SUPPORTED' | 'INCONCLUSIVE';
  reasons: string[];
}

export function decide(h: Slice, devPairs: Record<string, PairStats>): Verdict[] {
  const A = h.variants.A;
  return (['B', 'C'] as const).map((x) => {
    const X = h.variants[x];
    const p = h.pairs[`${x}-A`]!;
    const checks: [boolean, string][] = [
      [
        p.perEvent.mean > 0 && p.perEvent.lo975 > 0,
        `paired ${x}−A per event > 0 with 97.5% CI above 0`,
      ],
      [X.perTrade.mean > A.perTrade.mean, `${x} per trade > A per trade`],
      [X.perEvent.mean > 0, `${x} per event > 0`],
      [devPairs[`${x}-A`]!.perEvent.mean > 0, `development paired ${x}−A > 0`],
    ];
    const reasons = checks.map(([ok, s]) => `${ok ? 'met' : 'NOT met'}: ${s}`);
    if (A.triggers < PARAMS.minTrades || X.triggers < PARAMS.minTrades)
      return {
        variant: x,
        verdict: 'INCONCLUSIVE',
        reasons: [
          `thin: A ${A.triggers}, ${x} ${X.triggers} trades (< ${PARAMS.minTrades})`,
          ...reasons,
        ],
      };
    if (checks.every(([ok]) => ok))
      return { variant: x, verdict: 'WARRANTS FURTHER VALIDATION', reasons };
    if (p.perEvent.mean <= 0) return { variant: x, verdict: 'NOT SUPPORTED', reasons };
    return { variant: x, verdict: 'INCONCLUSIVE', reasons };
  });
}

export interface StudyResult {
  rule: typeof RULE;
  period: Period;
  counts: Record<string, Record<string, number>>;
  armedEligible: number;
  cOutcomes: Record<string, number>;
  primary: Slice;
  stop: Slice;
  costs: { cost: Cost; slice: Slice }[];
  byYear: Record<string, Slice>;
  verdicts?: Verdict[];
  events: {
    detect: string;
    arm?: string | undefined;
    status: Status;
    H?: number | undefined;
    PL?: number | undefined;
    zone?: number | undefined;
    atr: number;
    signal?: Partial<Record<Variant, string>>;
  }[];
}

export function study(
  m5: Bars,
  m15: Bars,
  funding: Funding[],
  period: Period,
  dev?: StudyResult,
): StudyResult {
  const P = PARAMS;
  const all = detectEvents(m5, m15, Date.parse(P.start), Date.parse(P.end));
  const counts: StudyResult['counts'] = {};
  for (const ev of all) {
    const a = periodOf(ev);
    counts[a] ??= {};
    counts[a][ev.status] = (counts[a][ev.status] ?? 0) + 1;
  }
  const iso = (t: number) => new Date(t).toISOString();
  const rows: Row[] = all
    .filter((ev) => ev.status === 'ARMED' && periodOf(ev) === period)
    .map((ev) => ({
      ev,
      month: iso(ev.armT!).slice(0, 7),
      year: new Date(ev.armT!).getUTCFullYear(),
    }));
  const cOutcomes: Record<string, number> = {};
  for (const { ev } of rows) cOutcomes[ev.cOutcome!] = (cOutcomes[ev.cOutcome!] ?? 0) + 1;
  const primary = slice(m5, funding, rows, P.costs.primary, false);
  const years = [...new Set(rows.map((r) => r.year))];
  const result: StudyResult = {
    rule: RULE,
    period,
    counts,
    armedEligible: rows.length,
    cOutcomes,
    primary,
    stop: slice(m5, funding, rows, P.costs.primary, true),
    costs: P.costs.sensitivity.map((cost) => ({
      cost,
      slice: slice(m5, funding, rows, cost, false),
    })),
    byYear: Object.fromEntries(
      years.map((y) => [
        String(y),
        slice(
          m5,
          funding,
          rows.filter((r) => r.year === y),
          P.costs.primary,
          false,
        ),
      ]),
    ),
    events: rows.map(({ ev }) => ({
      detect: iso(ev.detectT),
      arm: iso(ev.armT!),
      status: ev.status,
      H: ev.H,
      PL: ev.PL,
      zone: ev.zone,
      atr: ev.atr,
      signal: Object.fromEntries(
        Object.entries(ev.signal ?? {}).map(([v, i]) => [v, iso(m5.t0 + (i + 1) * M5)]),
      ) as Partial<Record<Variant, string>>,
    })),
  };
  if (period === 'holdout' && dev) result.verdicts = decide(primary, dev.primary.pairs);
  return result;
}

// ---------------------------------------------------------------- coverage and text

type Loaded = { bars: Bars; invalid: number; duplicates: number; zeroVolume: number };

export interface SeriesCoverage {
  first: string;
  last: string;
  bars: number;
  missing: number;
  invalid: number;
  duplicates: number;
  zeroVolume: number;
  missingRuns: { from: string; bars: number }[];
}

export interface CoverageReport {
  m5: SeriesCoverage;
  m15: SeriesCoverage;
  m15Mismatch: number;
  funding: {
    records: number;
    first: string;
    last: string;
    offGrid: number;
    gapsOver8h: number;
    rateRange: [number, number];
  };
}

function seriesCoverage(x: Loaded): SeriesCoverage {
  const b = x.bars;
  const iso = (t: number) => new Date(t).toISOString();
  const runs: { from: string; bars: number }[] = [];
  let missingBars = 0;
  for (let i = 0; i < b.open.length; i++) {
    if (!Number.isNaN(b.open[i]!)) continue;
    missingBars++;
    const prevMissing = i > 0 && Number.isNaN(b.open[i - 1]!);
    if (prevMissing) runs.at(-1)!.bars++;
    else runs.push({ from: iso(b.t0 + i * b.interval), bars: 1 });
  }
  return {
    first: iso(b.t0),
    last: iso(b.t0 + (b.open.length - 1) * b.interval),
    bars: b.open.length - missingBars,
    missing: missingBars,
    invalid: x.invalid,
    duplicates: x.duplicates,
    zeroVolume: x.zeroVolume,
    missingRuns: runs,
  };
}

export function coverageOf(m5: Loaded, m15: Loaded, funding: Funding[]): CoverageReport {
  let mismatch = 0;
  const a = m15.bars;
  const b = m5.bars;
  for (let j = 0; j < a.open.length; j++) {
    if (Number.isNaN(a.open[j]!)) continue;
    const i = (a.t0 + j * M15 - b.t0) / M5;
    if (i < 0 || i + 2 >= b.open.length) continue;
    if ([i, i + 1, i + 2].some((x) => Number.isNaN(b.open[x]!))) continue;
    const h = Math.max(b.high[i]!, b.high[i + 1]!, b.high[i + 2]!);
    const l = Math.min(b.low[i]!, b.low[i + 1]!, b.low[i + 2]!);
    if (
      a.open[j]! !== b.open[i]! ||
      a.close[j]! !== b.close[i + 2]! ||
      a.high[j]! !== h ||
      a.low[j]! !== l
    )
      mismatch++;
  }
  const times = funding.map((f) => f.time);
  let gaps = 0;
  for (let i = 1; i < times.length; i++) if (times[i]! - times[i - 1]! > 8 * 3_600_000) gaps++;
  const rates = funding.map((f) => f.rate);
  return {
    m5: seriesCoverage(m5),
    m15: seriesCoverage(m15),
    m15Mismatch: mismatch,
    funding: {
      records: funding.length,
      first: new Date(times[0]!).toISOString(),
      last: new Date(times.at(-1)!).toISOString(),
      offGrid: times.filter((t) => t % M5 !== 0).length,
      gapsOver8h: gaps,
      rateRange: [Math.min(...rates), Math.max(...rates)],
    },
  };
}

export function coverageText(c: CoverageReport): string {
  const s = (name: string, x: SeriesCoverage) =>
    `${name}: ${x.bars} bars ${x.first} → ${x.last}; missing ${x.missing} in ${x.missingRuns.length} runs; invalid ${x.invalid}; duplicates ${x.duplicates}; zero-volume bars treated as missing ${x.zeroVolume}` +
    (x.missingRuns.length
      ? `\n    gaps: ${x.missingRuns.map((r) => `${r.from.slice(0, 16)}Z×${r.bars}`).join(', ')}`
      : '');
  return [
    'Coverage (BTCUSDT USDⓈ-M perpetual, UTC)',
    s('  5m ', c.m5),
    s('  15m', c.m15),
    `  15m bars differing from their three 5m bars: ${c.m15Mismatch}`,
    `  funding: ${c.funding.records} records ${c.funding.first} → ${c.funding.last}; off the 5m grid ${c.funding.offGrid}; intervals > 8 h ${c.funding.gapsOver8h}; rate ${c.funding.rateRange.map((r) => (r * 100).toFixed(4) + '%').join(' … ')}`,
  ].join('\n');
}

const bps = (x: number) => (Number.isFinite(x) ? (x * 1e4).toFixed(1) : '—');
const ci = (i: Interval) => `${bps(i.mean)} [${bps(i.lo95)}, ${bps(i.hi95)}]`;
const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(0)}%` : '—');

export function sliceText(s: Slice, title: string): string {
  const lines = [`${title} — ${s.events} events (bps of notional; 95% month-cluster bootstrap)`];
  lines.push(
    '  var  trades  rate  per event              per trade              median  win   total%  maxDD%  stops  MAE p50/p90   MFE p50',
  );
  for (const v of VARIANTS) {
    const x = s.variants[v];
    lines.push(
      `  ${v}    ${String(x.triggers).padStart(5)}  ${pct(x.triggerRate).padStart(4)}  ${ci(x.perEvent).padEnd(22)} ${ci(x.perTrade).padEnd(22)} ${bps(x.medianTrade).padStart(6)}  ${pct(x.winRate).padStart(4)}  ${(x.total * 100).toFixed(2).padStart(6)}  ${(x.maxDrawdown * 100).toFixed(2).padStart(6)}  ${String(x.stopped).padStart(5)}  ${bps(x.mae.p50)}/${bps(x.mae.p90)}  ${bps(x.mfe.p50)}`,
    );
  }
  for (const [k, p] of Object.entries(s.pairs)) {
    lines.push(
      `  ${k}: per event ${ci(p.perEvent)} (97.5% lo ${bps(p.perEvent.lo975)}); both traded n=${p.both.n} ${ci(p.both)}; MAE diff mean ${bps(p.maeBoth.mean)} median ${bps(p.maeBoth.median)} (${p.maeBoth.xLower}/${p.both.n} lower); ${k[2]} traded & ${k[0]} not: ${p.missedByX.events} events, ${k[2]} total ${(p.missedByX.yTotal * 100).toFixed(2)}% (winners ${(p.missedByX.yPositive * 100).toFixed(2)}%); ${k[0]} only: ${p.onlyX.events} events ${(p.onlyX.xTotal * 100).toFixed(2)}%`,
    );
  }
  return lines.join('\n');
}

export function reportText(r: StudyResult): string {
  const lines = [
    `${r.rule.id} ${r.rule.version} — ${r.period.toUpperCase()}`,
    `Detections by period and status: ${JSON.stringify(r.counts)}`,
    `Eligible armed events: ${r.armedEligible}; C outcomes ${JSON.stringify(r.cOutcomes)}`,
    '',
    sliceText(r.primary, 'PRIMARY: 6 h hold, fee 5 + slip 2 bps per fill, funding'),
    '',
    sliceText(r.stop, `SENSITIVITY: common stop entry + ${PARAMS.stopAtr}×ATR, else 6 h`),
    '',
    'COST SENSITIVITY (6 h hold): per event mean, bps — A | B | C | B−A | C−A',
    ...r.costs.map(
      ({ cost, slice: s }) =>
        `  fee ${cost.feeBps} + slip ${cost.slipBps}: ${VARIANTS.map((v) => bps(s.variants[v].perEvent.mean)).join(' | ')} | ${ci(s.pairs['B-A']!.perEvent)} | ${ci(s.pairs['C-A']!.perEvent)}`,
    ),
    '',
    'BY YEAR (primary): events; per event A | B | C; B−A; C−A',
    ...Object.entries(r.byYear).map(
      ([y, s]) =>
        `  ${y}: ${s.events}; ${VARIANTS.map((v) => bps(s.variants[v].perEvent.mean)).join(' | ')}; ${bps(s.pairs['B-A']!.perEvent.mean)}; ${bps(s.pairs['C-A']!.perEvent.mean)}`,
    ),
  ];
  if (r.verdicts) {
    lines.push('', 'DECISION (pre-registered)');
    for (const v of r.verdicts)
      lines.push(`  ${v.variant} vs A: ${v.verdict}`, ...v.reasons.map((x) => `    ${x}`));
  }
  return lines.join('\n');
}
