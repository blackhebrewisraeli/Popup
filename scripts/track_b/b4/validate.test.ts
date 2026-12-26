import { beforeAll, describe, expect, it } from 'vitest';
import { analyzeMarket } from '../ws05/analysis.ts';
import {
  CANDLE_MISSING,
  DATA_END,
  DATA_START,
  DECISIONS,
  DECISION_MONTHS,
  FIRST_DECISION,
  FRAMES,
  FRAME_NAMES,
  JOINT_METRICS,
  MINUTE,
  MINUTES,
  MONTH_TOTALS,
  THRESHOLDS,
  TRADED,
  ZERO_VOLUME,
  concentration,
  count,
  decisionTime,
  evaluate,
  fundingEdges,
  fundingStep,
  jointPasses,
  meets,
  monthlyWarnings,
  rawCoveragePasses,
} from './eligibility.ts';
import type { Frame, SymbolState } from './eligibility.ts';
import { INTERVAL_MS, SYMBOLS, loadPlan, monthStart, sha256 } from './plan.ts';
import type { PlanEntry } from './plan.ts';
import {
  CANDLE_HEADER,
  FUNDING_HEADER,
  aggregate,
  candleRow,
  csv,
  minuteCandles,
  realPlanBytes,
  rowsFor,
} from './synthetic.ts';
import type { Candle } from './synthetic.ts';
import {
  DISCLOSURES,
  addTo,
  checkSummary,
  decide,
  loadSymbol,
  observationState,
  parseCandles,
  parseFunding,
  taintOf,
  units,
  validate,
} from './validate.ts';

const code = (value: string) => expect.objectContaining({ code: value });
const HOUR = 3_600_000;
const plan = loadPlan(realPlanBytes());
const fileOf = (dataset: string, interval: string | null, month = '2025-06') =>
  plan.files.find(
    (f) =>
      f.symbol === 'BTCUSDT' &&
      f.dataset === dataset &&
      f.interval === interval &&
      f.month === month,
  )!;

// ---------------------------------------------------------------------------------------------

describe('T09 T10 T29 rows', () => {
  const at = monthStart('2025-06');
  const minute: Candle = {
    open: at,
    prices: [100, 120, 90, 110],
    volume: 5,
    quote: 50,
    count: 3,
    takerVolume: 2,
    takerQuote: 20,
  };
  const good = candleRow(minute, MINUTE);
  const trade = fileOf('klines', '1m');
  const parse = (rows: string[], file: PlanEntry = trade, header = CANDLE_HEADER) =>
    parseCandles(csv(header, rows), file, () => undefined);
  const raw = (text: string) => () => parseCandles(Buffer.from(text), trade, () => undefined);
  const next = candleRow({ ...minute, open: at + MINUTE }, MINUTE);
  const field = (index: number, value: string, row = good) =>
    row
      .split(',')
      .map((old, i) => (i === index ? value : old))
      .join(',');

  it('accepts consistent line ends, with or without the last one', () => {
    expect(parse([good, next])).toBe(2);
    expect(raw(`${CANDLE_HEADER}\r\n${good}\r\n${next}\r\n`)()).toBe(2);
    expect(raw(`${CANDLE_HEADER}\n${good}`)()).toBe(1);
  });

  it.each([
    ['another header', `open,high\n${good}\n`],
    ['no header', `${good}\n`],
    ['a byte-order mark', `\ufeff${CANDLE_HEADER}\n${good}\n`],
    ['a quote', `${CANDLE_HEADER}\n"${good}"\n`],
    ['mixed line ends', `${CANDLE_HEADER}\r\n${good}\n${next}\r\n`],
    ['a blank line', `${CANDLE_HEADER}\n${good}\n\n${next}\n`],
    ['an extra column', `${CANDLE_HEADER}\n${good},0\n`],
    ['a missing column', `${CANDLE_HEADER}\n${good.slice(0, -2)}\n`],
    ['an empty file', ''],
  ])('refuses %s', (_, text) => {
    expect(raw(text)).toThrow(code('SCHEMA_CHANGED'));
  });

  it.each([
    ['microseconds', field(0, `${at}000`), 'TIMESTAMP_UNIT'],
    ['a close in microseconds', field(6, `${at + MINUTE - 1}000`), 'TIMESTAMP_UNIT'],
    ['seconds', field(0, String(at / 1000)), 'MALFORMED_NUMBER'],
    ['an open off the grid', field(6, String(at + MINUTE), field(0, String(at + 1))), 'ALIGNMENT'],
    ['another close time', field(6, String(at + MINUTE)), 'ALIGNMENT'],
    ['scientific notation', field(1, '1e2'), 'MALFORMED_NUMBER'],
    ['a sign', field(1, '-1'), 'MALFORMED_NUMBER'],
    ['19 decimals', field(1, `1.${'1'.repeat(19)}`), 'MALFORMED_NUMBER'],
    ['a fractional count', field(8, '3.5'), 'VOLUME_INVALID'],
    ['more taker than total volume', field(9, '0.006'), 'VOLUME_INVALID'],
    ['more taker than total quote', field(10, '0.00051'), 'VOLUME_INVALID'],
    ['an unreadable last column', field(11, 'x'), 'MALFORMED_NUMBER'],
  ])('refuses %s', (_, row, expected) => {
    expect(() => parse([row])).toThrow(code(expected));
  });

  it('refuses duplicates, reversed rows and rows of another month, and allows a gap', () => {
    const before = candleRow({ ...minute, open: at - MINUTE }, MINUTE);
    const after = candleRow({ ...minute, open: monthStart('2025-07') }, MINUTE);
    const last = candleRow({ ...minute, open: monthStart('2025-07') - MINUTE }, MINUTE);
    expect(() => parse([good, good])).toThrow(code('DUPLICATE'));
    expect(() => parse([next, good])).toThrow(code('ORDER'));
    expect(() => parse([before])).toThrow(code('MONTH_BOUNDARY'));
    expect(() => parse([after])).toThrow(code('MONTH_BOUNDARY'));
    expect(parse([good, last])).toBe(2);
  });

  const unit = '0.000000000000000001';
  const one = `1.${'0'.repeat(17)}1`;
  it.each([
    ['klines', '1m'],
    ['markPriceKlines', '1m'],
    ['indexPriceKlines', '1m'],
  ])('enforces 0 < low <= open, close <= high to the 18th place: %s', (dataset, interval) => {
    const file = fileOf(dataset, interval);
    const row = (o: string, h: string, l: string, c: string) =>
      [o, h, l, c].reduce((text, value, i) => field(i + 1, value, text), good);
    for (const ok of [row('1', '1', '1', '1'), row(unit, one, unit, one), row(one, one, '1', '1')])
      expect(parse([ok], file)).toBe(1);
    for (const bad of [
      row('1', '1', '0', '1'),
      row('1', '1', one, '1'),
      row('1', '1', one, one),
      row(one, '1', '1', '1'),
      row('1', '1', '1', one),
      row('0', '1', '0', '1'),
      row('1', '1', '1', '0.999999999999999999'),
      row('0.999999999999999999', '1', '1', '1'),
    ])
      expect(() => parse([bad], file), bad).toThrow(code('PRICE_INVALID'));
  });

  it('converts exactly', () => {
    expect(units('12.5')).toBe(12_500_000_000_000_000_000n);
    expect(units('0')).toBe(0n);
    expect(units(unit)).toBe(1n);
  });

  it('T11 tells traded, zero, partly zero and missing minutes apart', () => {
    const state = (base: bigint, quote: bigint, trades: bigint) =>
      observationState([base, quote, trades, 0n, 0n]);
    expect(state(1n, 1n, 1n)).toBe(TRADED);
    expect(state(0n, 0n, 0n)).toBe(ZERO_VOLUME);
    for (const mixed of [
      state(0n, 1n, 1n),
      state(1n, 0n, 1n),
      state(1n, 1n, 0n),
      state(0n, 0n, 1n),
    ])
      expect(mixed).toBe(3);
  });
});

describe('T14 funding', () => {
  const file = fileOf('fundingRate', null);
  const at = monthStart('2025-06');
  const parse = (...rows: string[]) => parseFunding(csv(FUNDING_HEADER, rows), file);
  it('reads jitter within a second, and a negative rate', () => {
    expect(parse(`${at + 7},8,-0.00010000`, `${at + 8 * HOUR + 1000},8,0.0001`)).toHaveLength(2);
    expect(parse(`${at - 1000},8,0.0001`)).toHaveLength(1);
    expect(() => parse(`${at + 1001},8,0.0001`)).toThrow(code('ALIGNMENT'));
    expect(() => parse(`${at - 1001},8,0.0001`)).toThrow(code('MONTH_BOUNDARY'));
    expect(() => parse(`${monthStart('2025-07')},8,0.0001`)).toThrow(code('MONTH_BOUNDARY'));
    expect(() => parse(`${at},3,0.0001`)).toThrow(code('MALFORMED_NUMBER'));
    expect(() => parse(`${at},8,0.0001`, `${at},8,0.0001`)).toThrow(code('DUPLICATE'));
    expect(() => parse(`${at + 8 * HOUR},8,0.1`, `${at},8,0.1`)).toThrow(code('ORDER'));
    expect(() => parse(`${at},8`)).toThrow(code('SCHEMA_CHANGED'));
  });
  it('classifies steps without choosing which side an interval describes', () => {
    const step = (hours: number, next: number, distance: number) =>
      fundingStep({ time: 0, hours }, { time: distance, hours: next });
    expect(step(8, 8, 8 * HOUR + 1000)).toBe('verified');
    expect(step(8, 8, 8 * HOUR + 1001)).toBe('FUNDING_GAP');
    expect(step(8, 8, 16 * HOUR)).toBe('FUNDING_GAP');
    expect(step(8, 4, 8 * HOUR)).toBe('FUNDING_TRANSITION');
    expect(step(8, 4, 4 * HOUR)).toBe('FUNDING_TRANSITION');
    expect(step(8, 8, 500)).toBe('FUNDING_DUPLICATE');
  });
});

describe('T12 aggregation', () => {
  const rebuilt = () => {
    const minutes = [
      [5n, 9n, 4n, 6n, 1n, 1n, 1n, 1n, 1n],
      [6n, 8n, 2n, 7n, 2n, 2n, 2n, 2n, 2n],
    ];
    return minutes.reduce<ReturnType<typeof addTo> | undefined>(
      (bar, m) => addTo(bar, m),
      undefined,
    )!;
  };
  const exact = [5n, 9n, 2n, 7n, 3n, 3n, 3n, 3n, 3n];
  it('accepts an exact match and catches one unit in each of nine values', () => {
    expect(taintOf(exact, rebuilt(), 2)).toBe(0);
    for (let i = 0; i < 9; i++)
      for (const change of [1n, -1n])
        expect(
          taintOf(
            exact.map((v, at) => (at === i ? v + change : v)),
            rebuilt(),
            2,
          ),
        ).toBe(4);
  });
  it('separates a missing candle from missing minutes', () => {
    expect(taintOf(undefined, rebuilt(), 2)).toBe(1);
    expect(taintOf(exact, rebuilt(), 3)).toBe(2);
    expect(taintOf(undefined, undefined, 2)).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------
// Predicates, on a clean state with one defect at a time.

function clean(): SymbolState {
  const frames = <T>(make: (frame: Frame) => T) =>
    Object.fromEntries(FRAME_NAMES.map((name) => [name, make(name)])) as Record<Frame, T>;
  const funding = [];
  for (let time = DATA_START; time < DATA_END; time += 8 * HOUR) funding.push({ time, hours: 8 });
  return {
    minutes: new Uint8Array(MINUTES).fill(TRADED),
    mark: new Uint8Array(MINUTES).fill(1),
    taint: frames((name) => new Uint8Array(MINUTES / FRAMES[name])),
    engine: frames((name) => new Uint8Array(MINUTES / FRAMES[name] + 1).fill(1)),
    funding,
  };
}
const START = (FIRST_DECISION - DATA_START) / MINUTE;
const minuteAt = (iso: string) => (Date.parse(iso) - DATA_START) / MINUTE;
/** What a missing 1m candle does, by the definitions. */
function loseMinute(state: SymbolState, minute: number) {
  state.minutes[minute] = 0;
  for (const name of FRAME_NAMES) state.taint[name][Math.floor(minute / FRAMES[name])] = 2;
}
const lost = (state: SymbolState, metric = 'J_720') =>
  DECISIONS - count(evaluate(state).masks[metric]!).eligible;

/** The definitions of section 10 read literally: no prefix sums and no shared helper. */
function bruteForce(state: SymbolState) {
  const result = { J_720: 0, JM_720: 0 };
  for (let i = 0; i < DECISIONS; i++) {
    const t = START + 15 * i;
    let feature = true;
    for (const name of FRAME_NAMES) {
      const size = FRAMES[name];
      const b = Math.floor(t / size) * size;
      for (let k = 1; k <= 21; k++) if (state.taint[name][(b - k * size) / size]) feature = false;
    }
    let label = true;
    let marked = true;
    for (let m = t + 1; m < t + 721; m++) {
      if (state.minutes[m] !== TRADED || state.taint['15m'][Math.floor(m / 15)]) label = false;
      if (!state.mark[m]) marked = false;
    }
    if (!(feature && label)) result.J_720++;
    if (!(feature && label && marked)) result.JM_720++;
  }
  return result;
}

describe('T26 T30 propagation and denominators', () => {
  it('has 52,560 decisions in 18 fixed months, however much is missing', () => {
    expect(MONTH_TOTALS).toEqual([
      2880, 2976, 2976, 2880, 2976, 2880, 2976, 2976, 2688, 2976, 2880, 2976, 2880, 2976, 2976,
      2880, 2976, 2832,
    ]);
    expect(MONTH_TOTALS.reduce((a, b) => a + b)).toBe(DECISIONS);
    expect(new Date(decisionTime(DECISIONS - 1)).toISOString()).toBe('2026-11-30T11:45:00.000Z');
    expect(lost(clean())).toBe(0);
    expect(lost(clean(), 'JM_720')).toBe(0);
    expect(lost(clean(), 'JK_720')).toBe(32);
    const empty = clean();
    empty.minutes.fill(0);
    expect(lost(empty)).toBe(DECISIONS);
    const { masks } = evaluate(empty);
    expect(Object.values(masks).every((mask) => mask.length === DECISIONS)).toBe(true);
  });

  it('a published candle alone costs 70, 84 and 2,016 to 2,096 decisions', () => {
    const day = minuteAt('2025-09-10T00:00:00Z');
    const costs = (name: Frame) =>
      Array.from({ length: 1440 / FRAMES[name] }, (_, k) => {
        const state = clean();
        const index = day / FRAMES[name] + k;
        state.taint[name][index] = 4;
        if (name === '4h') state.taint['1D'][Math.floor(index / 6)] = 4;
        return lost(state);
      });
    const range = (values: number[]) => [Math.min(...values), Math.max(...values)];
    expect(range(costs('15m').slice(0, 12))).toEqual([70, 70]);
    expect(range(costs('1h').slice(0, 12))).toEqual([84, 84]);
    expect(range(costs('4h'))).toEqual([2016, 2096]);
  });

  it('one missing minute costs 2,065 to 2,160 decisions', () => {
    const day = minuteAt('2025-09-10T00:00:00Z');
    const costs = Array.from({ length: 96 }, (_, k) => {
      const state = clean();
      loseMinute(state, day + 15 * k + (k % 15));
      return lost(state);
    });
    expect([Math.min(...costs), Math.max(...costs)]).toEqual([2065, 2160]);
    expect(THRESHOLDS.maximumIneligible - 2160).toBe(468);
  });

  it('agrees with a literal reading of the definitions, for scattered defects', () => {
    const state = clean();
    for (const iso of ['2025-05-11T00:00:00Z', '2025-09-10T07:31:00Z', '2026-11-30T23:44:00Z'])
      loseMinute(state, minuteAt(iso));
    state.minutes[minuteAt('2026-02-03T04:05:00Z')] = ZERO_VOLUME;
    state.mark[minuteAt('2026-03-03T04:05:00Z')] = 0;
    state.taint['1h'][minuteAt('2026-04-03T04:00:00Z') / 60] = CANDLE_MISSING;
    state.taint['15m'][minuteAt('2026-05-03T04:00:00Z') / 15] = 4;
    const expected = bruteForce(state);
    expect(lost(state)).toBe(expected.J_720);
    expect(lost(state, 'JM_720')).toBe(expected.JM_720);
    expect(expected.JM_720).toBeGreaterThan(expected.J_720);
  });
});

describe('T16 T27 T28 the edges of each window', () => {
  const index = 20_000;
  const t = START + 15 * index;
  const value = (change: (state: SymbolState) => void, metric: string) => {
    const state = clean();
    change(state);
    return evaluate(state).masks[metric]![index];
  };

  it.each(FRAME_NAMES)('%s uses candles 1 to 21 before the boundary and none from T on', (name) => {
    const boundary = Math.floor(t / FRAMES[name]);
    const tainted = (at: number) => value((state) => (state.taint[name][at] = 4), `F_${name}`);
    expect([tainted(boundary - 22), tainted(boundary - 21)]).toEqual([1, 0]);
    expect([tainted(boundary - 1), tainted(boundary)]).toEqual([0, 1]);
    expect(value((state) => (state.engine[name][boundary] = 0), 'F')).toBe(0);
    expect(value((state) => (state.engine[name][boundary + 1] = 0), 'F')).toBe(1);
  });

  it('changes nothing in F when anything at or after T changes', () => {
    const state = clean();
    state.minutes.fill(0, t);
    state.mark.fill(0, t);
    for (const name of FRAME_NAMES) state.taint[name].fill(4, Math.floor(t / FRAMES[name]));
    const before = evaluate(clean()).masks['F']!.subarray(0, index + 1);
    expect(evaluate(state).masks['F']!.subarray(0, index + 1)).toEqual(before);
  });

  it.each([60, 240, 720])('the %i-minute path covers T+1 to T+H and no more', (horizon) => {
    for (const [metric, series] of [
      [`P_${horizon}`, 'minutes'],
      [`M_${horizon}`, 'mark'],
    ] as const) {
      const without = (at: number) => value((state) => (state[series][at] = 0), metric);
      expect([t, t + 1, t + horizon, t + horizon + 1].map(without)).toEqual([1, 0, 0, 1]);
    }
    const quarter = (at: number) =>
      value((state) => (state.taint['15m'][Math.floor(at / 15)] = 4), `P_${horizon}`);
    expect([t - 1, t + 1, t + horizon, t + horizon + 15].map(quarter)).toEqual([1, 0, 0, 1]);
  });

  it('needs a traded entry minute', () => {
    for (const state of [0, 2, 3]) expect(value((s) => (s.minutes[t + 1] = state), 'E')).toBe(0);
    expect(value((s) => (s.minutes[t] = 0), 'E')).toBe(1);
  });

  it('separates each predicate from the others', () => {
    const { masks } = evaluate(
      (() => {
        const state = clean();
        state.mark[t + 1] = 0;
        return state;
      })(),
    );
    expect([masks['J_720']![index], masks['JM_720']![index], masks['JK_720']![index]]).toEqual([
      1, 0, 1,
    ]);
  });
});

describe('T14 funding coverage of a horizon', () => {
  // T = 2026-01-10 00:00Z: the 12-hour path runs from 00:01 to 12:01 and holds one settlement, 08:00.
  const T = Date.UTC(2026, 0, 10);
  const index = (T - FIRST_DECISION) / (15 * MINUTE);
  const k = (change: (state: SymbolState) => void, horizon = 720, at = index) => {
    const state = clean();
    change(state);
    return evaluate(state).masks[`K_${horizon}`]![at];
  };
  const without = (time: number) => (state: SymbolState) =>
    (state.funding = state.funding.filter((event) => event.time !== time));

  it('needs every step from before the entry to after the end', () => {
    expect(k(() => undefined)).toBe(1);
    for (const hour of [0, 8, 16]) expect(k(without(T + hour * HOUR)), String(hour)).toBe(0);
    expect(k(without(T + 24 * HOUR))).toBe(1);
    expect(k(without(T - 8 * HOUR))).toBe(1);
  });
  it('needs the mark price only at settlements inside the horizon', () => {
    const unmarked = (time: number) => (state: SymbolState) =>
      (state.mark[(time - DATA_START) / MINUTE] = 0);
    expect(k(unmarked(T + 8 * HOUR))).toBe(0);
    expect(k(unmarked(T + 8 * HOUR), 240)).toBe(1);
    expect(k(unmarked(T + 16 * HOUR))).toBe(1);
    expect(k(unmarked(T))).toBe(1);
  });
  it('finds a gap across a month boundary', () => {
    const boundary = Date.UTC(2026, 1, 1);
    const at = (boundary - 4 * HOUR - FIRST_DECISION) / (15 * MINUTE);
    expect(k(() => undefined, 720, at)).toBe(1);
    expect(k(without(boundary), 720, at)).toBe(0);
  });
  it('checks both ends of the dataset', () => {
    const { funding } = clean();
    expect(fundingEdges(funding)).toEqual({ start: true, end: true });
    expect(fundingEdges(funding.slice(1))).toEqual({ start: true, end: true });
    expect(fundingEdges(funding.slice(2))).toEqual({ start: false, end: true });
    expect(fundingEdges(funding.slice(0, -1))).toEqual({ start: true, end: false });
    expect(fundingEdges([])).toEqual({ start: false, end: false });
    const reason = (state: SymbolState) => evaluate(state).reasons;
    expect(reason(clean())).toEqual({ FUNDING_RIGHT_EDGE: 32 });
    const short = clean();
    short.funding.pop();
    expect(reason(short)).toEqual({ FUNDING_GAP: 64 });
    expect(lost({ ...clean(), funding: [] }, 'JK_720')).toBe(DECISIONS);
  });
  it('trusts no step where the interval changes', () => {
    const change = (state: SymbolState) =>
      (state.funding = state.funding.map((e) => (e.time >= T + 8 * HOUR ? { ...e, hours: 4 } : e)));
    expect(k(change)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------

/** Zero-volume minutes that make exactly `n` decisions ineligible, and nothing else. */
function losing(n: number, series: 'minutes' | 'mark' = 'minutes') {
  const state = clean();
  // Far apart, each costs 48. Near the first decision a minute lies in fewer horizons.
  for (let i = 0; i < Math.floor(n / 48); i++)
    state[series][START + 100_000 + i * 2_000] = series === 'minutes' ? ZERO_VOLUME : 0;
  if (n % 48)
    state[series][START + 1 + 15 * ((n % 48) - 1)] = series === 'minutes' ? ZERO_VOLUME : 0;
  return state;
}

describe('T31 gates', () => {
  const months = DECISION_MONTHS.map(() => 0);
  const coverage = (present = 99, expected = 100) =>
    Object.fromEntries(
      ['1m', '15m', '1h', '4h', 'mark1m', 'index1m'].map((name) => [
        name,
        { present, expected, months: {} },
      ]),
    );
  const joint = (eligible: number[] = [49_932, 49_932, 49_932]) =>
    JOINT_METRICS.map((metric, i) => ({
      metric,
      eligible: eligible[i]!,
      warnings: [] as ReturnType<typeof monthlyWarnings>,
      concentration: concentration(new Uint8Array(DECISIONS)),
    }));
  const cohort = () =>
    SYMBOLS.map((symbol) => ({
      symbol: symbol as string,
      rawCoverage: coverage(),
      joint: joint(),
    }));
  const files = { planned: 399, verified: 399 };

  it('states thresholds that agree with one another', () => {
    expect(THRESHOLDS).toEqual({
      rawCoveragePercent: 99,
      jointPercent: 95,
      monthlyWarningPercent: 90,
      decisionsPerSymbol: 52_560,
      minimumEligible: 49_932,
      maximumIneligible: 2_628,
    });
    expect(THRESHOLDS.minimumEligible + THRESHOLDS.maximumIneligible).toBe(DECISIONS);
    expect(95 * DECISIONS).toBe(100 * THRESHOLDS.minimumEligible);
    expect([jointPasses(49_932), jointPasses(49_931)]).toEqual([true, false]);
  });

  it.each(['minutes', 'mark'] as const)('2,628 exclusions pass and 2,629 fail: %s', (series) => {
    const metric = series === 'minutes' ? 'J_720' : 'JM_720';
    for (const [n, passes] of [
      [2_628, true],
      [2_629, false],
    ] as const) {
      const state = losing(n, series);
      expect(lost(state, metric)).toBe(n);
      expect(jointPasses(DECISIONS - lost(state, metric))).toBe(passes);
    }
  });

  it('passes with every gate at its exact limit: 28 gates', () => {
    const decided = decide(files, cohort());
    expect(decided).toMatchObject({ result: 'PASSED', warnings: [] });
    expect(decided.gates).toHaveLength(28);
  });

  it('fails when any single gate is one short, however good the others are', () => {
    for (let s = 0; s < 3; s++) {
      for (let m = 0; m < 3; m++) {
        const symbols = cohort().map((item) => ({
          ...item,
          joint: joint([DECISIONS, DECISIONS, DECISIONS]),
        }));
        symbols[s]!.joint[m]!.eligible = 49_931;
        const { result, gates } = decide(files, symbols);
        expect(result).toBe('FAILED');
        expect(gates.filter((gate) => !gate.pass)).toHaveLength(1);
      }
      for (const name of Object.keys(coverage())) {
        const symbols = cohort().map((item) => ({ ...item, rawCoverage: coverage(100) }));
        symbols[s]!.rawCoverage[name] = { present: 98, expected: 100, months: {} };
        expect(decide(files, symbols).result).toBe('FAILED');
      }
    }
    expect(decide({ planned: 399, verified: 398 }, cohort()).result).toBe('FAILED');
    expect(decide({ planned: 398, verified: 398 }, cohort()).result).toBe('FAILED');
    expect(decide(files, cohort().slice(1)).result).toBe('FAILED');
  });

  it('uses exact whole-number limits for raw coverage', () => {
    // 1m: 833,760 rows, so 99% is 825,422.4 rows.
    expect([rawCoveragePasses(825_423, 833_760), rawCoveragePasses(825_422, 833_760)]).toEqual([
      true,
      false,
    ]);
    expect(rawCoveragePasses(0, 0)).toBe(false);
    expect(meets(9, 10, 90)).toBe(true);
  });

  it('T41 warns about a month without touching a gate, denominator or exclusion', () => {
    const limits = MONTH_TOTALS.map((total) => Math.ceil((90 * total) / 100));
    expect(monthlyWarnings({ eligible: 0, months: limits })).toEqual([]);
    expect(monthlyWarnings({ eligible: 0, months: limits.map((n) => n - 1) })).toHaveLength(18);
    expect(monthlyWarnings({ eligible: 0, months })).toHaveLength(18);

    // One missing minute: passes globally, and one month is badly hit.
    const state = clean();
    loseMinute(state, minuteAt('2025-09-10T12:00:00Z'));
    const mask = evaluate(state).masks['J_720']!;
    const counts = count(mask);
    const warnings = monthlyWarnings(counts);
    expect(warnings.map(({ month }) => month)).toEqual(['2025-09']);
    const symbols = cohort();
    symbols[0]!.joint[0] = { ...symbols[0]!.joint[0]!, eligible: counts.eligible, warnings };
    const warned = decide(files, symbols);
    symbols[0]!.joint[0]!.warnings = [];
    const silent = decide(files, symbols);
    expect(warned.gates).toEqual(silent.gates);
    expect([warned.result, silent.result]).toEqual(['PASSED', 'PASSED']);
    expect(warned.warnings).toEqual([
      {
        code: 'MONTHLY_COVERAGE_WARNING',
        symbol: 'BTCUSDT',
        name: 'J_720',
        month: '2025-09',
        count: counts.months[3],
        total: 2_880,
      },
    ]);
    // Without any warning, a failed gate still fails.
    symbols[0]!.joint[0]!.eligible = 49_931;
    expect(decide(files, symbols).result).toBe('FAILED');

    const where = concentration(mask);
    expect(where.excluded).toBe(DECISIONS - counts.eligible);
    expect(Object.values(where.excludedByMonth).reduce((a, b) => a + b)).toBe(where.excluded);
    expect(where.worstMonth).toBe('2025-09');
    expect(where.longestRun).toBeGreaterThanOrEqual(2_016);
    expect(concentration(new Uint8Array(DECISIONS).fill(1))).toMatchObject({
      excluded: 0,
      worstMonth: null,
      longestRun: 0,
    });
  });
});

// ---------------------------------------------------------------------------------------------
// One symbol, all 19 months, through the real parser and B1.

describe('T11 T12 T13 a full synthetic symbol with known defects', () => {
  const files = plan.files.filter((file) => file.symbol === 'ETHUSDT');
  const minutes = new Map<string, Candle[]>();
  const refusals: [string, string][] = [];
  let loaded: ReturnType<typeof loadSymbol>;
  const zeroAt = Date.UTC(2026, 1, 3, 4, 5);
  const edit = new Map<string, (rows: string[]) => string[]>([
    // A missing minute.
    ['klines/1m/2025-09', (rows) => rows.filter((_, i) => i !== 9 * 1440 + 451)],
    // One unit in the last printed place of a published 1h quote volume.
    ['klines/1h/2026-04', (rows) => rows.map((row, i) => (i === 52 ? bump(row, 7) : row))],
    // A published 15m candle that is absent.
    ['klines/15m/2026-06', (rows) => rows.filter((_, i) => i !== 100)],
    ['markPriceKlines/1m/2026-07', (rows) => rows.slice(1)],
    ['indexPriceKlines/1m/2026-08', (rows) => rows.slice(2)],
  ]);
  const bump = (row: string, at: number) =>
    row
      .split(',')
      .map((value, i) =>
        i === at ? value.replace(/\d$/, (d) => String((Number(d) + 1) % 10)) : value,
      )
      .join(',');
  const candlesOf = (month: string) => {
    if (!minutes.has(month)) {
      const made = minuteCandles('ETHUSDT', month);
      const zero = made.find((candle) => candle.open === zeroAt);
      // No trades: nothing moved and nothing was counted.
      if (zero) {
        const before = made[made.indexOf(zero) - 1]!.prices[3];
        Object.assign(zero, {
          prices: [before, before, before, before],
          volume: 0,
          quote: 0,
          count: 0,
          takerVolume: 0,
          takerQuote: 0,
        });
      }
      minutes.clear();
      minutes.set(month, made);
    }
    return minutes.get(month)!;
  };

  beforeAll(() => {
    loaded = loadSymbol(
      files,
      (file) => {
        const rows = rowsFor(file, candlesOf(file.month));
        const change = edit.get(`${file.dataset}/${file.interval}/${file.month}`);
        return csv(file.interval ? CANDLE_HEADER : FUNDING_HEADER, change ? change(rows) : rows);
      },
      (file, refusal) => refusals.push([file.key, refusal]),
    );
  }, 120_000);

  it('records exactly those defects', () => {
    expect(refusals).toEqual([]);
    const { state, coverage } = loaded;
    const missing = minuteAt('2025-09-10T07:31:00Z');
    expect(state.minutes[missing]).toBe(0);
    expect(state.minutes[(zeroAt - DATA_START) / MINUTE]).toBe(ZERO_VOLUME);
    expect(state.minutes.filter((value) => value !== TRADED)).toHaveLength(2);
    const taints = (name: Frame) =>
      [...state.taint[name].entries()]
        .filter(([, bits]) => bits)
        .map(([at, bits]) => [at * FRAMES[name], bits]);
    const floor = (minute: number, name: Frame) => minute - (minute % FRAMES[name]);
    const hour = minuteAt('2026-04-03T04:00:00Z');
    const quarter = minuteAt('2026-06-01T00:00:00Z') + 1_500;
    expect(taints('15m')).toEqual([
      [floor(missing, '15m'), 2],
      [quarter, 1],
    ]);
    expect(taints('1h')).toEqual([
      [floor(missing, '1h'), 2],
      [hour, 4],
    ]);
    expect(taints('4h')).toEqual([[floor(missing, '4h'), 2]]);
    expect(taints('1D')).toEqual([[floor(missing, '1D'), 2]]);
    expect(coverage['1m']).toMatchObject({ present: 833_759, expected: 833_760 });
    expect(coverage['1m'].months['2025-09']).toEqual({ present: 43_199, expected: 43_200 });
    expect(coverage['15m']).toMatchObject({ present: 55_583, expected: 55_584 });
    expect(coverage.mark1m.present).toBe(833_759);
    expect(coverage.index1m.present).toBe(833_758);
    expect(coverage['4h']).toMatchObject({ present: 3_474, expected: 3_474 });
  });

  it('T26 loses the decisions the definitions say, with B1 valid everywhere else', () => {
    const expected = bruteForce(loaded.state);
    expect(lost(loaded.state)).toBe(expected.J_720);
    expect(lost(loaded.state, 'JM_720')).toBe(expected.JM_720);
    expect(evaluate(loaded.state).reasons).not.toHaveProperty('FEATURE_NOT_VALID');
  });

  it('T13 gives B1 the 21 published candles, and the day built from six 4h candles', () => {
    // Rebuilt here from the generator, without the validator.
    const month = '2026-02';
    const own = minuteCandles('ETHUSDT', month);
    const published = (interval: number) =>
      aggregate(own, interval).map((candle) => {
        const [, open, high, low, close, volume, , quote] = candleRow(candle, interval).split(',');
        return {
          timestamp: candle.open,
          closeTime: candle.open + interval - 1,
          open: Number(open),
          high: Number(high),
          low: Number(low),
          close: Number(close),
          baseVolume: Number(volume),
          quoteVolume: Number(quote),
        };
      });
    const T = Date.UTC(2026, 1, 25, 5, 15);
    const input = {
      '15m': published(INTERVAL_MS['15m'])
        .filter((c) => c.timestamp < T)
        .slice(-21),
      '1h': published(INTERVAL_MS['1h'])
        .filter((c) => c.closeTime < T)
        .slice(-21),
      '4h': published(INTERVAL_MS['4h'])
        .filter((c) => c.closeTime < T)
        .slice(-21),
      '1D': published(1440 * MINUTE)
        .filter((c) => c.closeTime < T)
        .slice(-21),
    };
    const { timeframes, outcome } = analyzeMarket(T, input, null);
    expect(outcome).toBe('invalid_input'); // No book was invented; only the timeframes are read.
    for (const name of FRAME_NAMES) {
      expect(timeframes[name]).toMatchObject({ status: 'valid', windowCount: 21, diagnostics: [] });
      const boundary = Math.floor((T - DATA_START) / MINUTE / FRAMES[name]);
      expect(loaded.state.engine[name][boundary]).toBe(1);
    }
  });
});

describe('T20 T23 T40 reports', () => {
  const bound = {
    toolManifestSha256: sha256('synthetic'),
    outages: { value: [], sha256: sha256('none') },
  };
  const marker = '4815162342';
  const read = () => Buffer.from(`${CANDLE_HEADER}\n${marker}\n`);
  const make = (change = {}) =>
    validate(plan, `b4-binance-um-pilot-${sha256('x')}`, read, { ...bound, ...change });

  it('is identical for identical inputs, changes with any bound input, and hides content', () => {
    const { report, summary } = make();
    expect(make().summary).toEqual(summary);
    expect(make({ toolManifestSha256: sha256('other') }).summary['validationId']).not.toBe(
      summary['validationId'],
    );
    expect(
      make({ outages: { value: [], sha256: sha256('other') } }).summary['validationId'],
    ).not.toBe(summary['validationId']);
    expect(report.result).toBe('FAILED');
    expect(report['evidenceClass']).toBe('development-only');
    expect(summary['disclosures']).toEqual(DISCLOSURES);
    expect(DISCLOSURES.join(' ')).toMatch(
      /not statistical independence, representativeness or a trading edge/,
    );
    expect(JSON.stringify(summary)).not.toContain(marker);
    expect(JSON.stringify(summary)).not.toContain('data/futures');
    expect(summary).not.toHaveProperty('affected');
    expect(summary['warnings']).toHaveLength(3 * 3 * 18);
    // The summary is checked before it is returned.
    expect(() => validate(plan, '/Volumes/PopupB4', read, bound)).toThrow(code('SUMMARY_REFUSED'));
    expect(JSON.stringify(report)).not.toMatch(/nodeVersion|startedAt|\/Users\//);
  }, 120_000);

  it.each([
    ['a price', { count: 104_520.1 }],
    ['a time', { count: 1_748_736_000_000 }],
    ['a negative count', { count: -1 }],
    ['an unknown field', { price: 1 }],
    ['free text', { name: 'BTC rose' }],
    ['a path', { name: '/Volumes/PopupB4/objects' }],
    ['a number as text', { name: '104520.10' }],
    ['something nested', { symbols: { BTCUSDT: { metrics: { J_720: { note: 1 } } } } }],
  ])('refuses %s in the summary', (_, value) => {
    expect(() => checkSummary(value)).toThrow(code('SUMMARY_REFUSED'));
  });
});
