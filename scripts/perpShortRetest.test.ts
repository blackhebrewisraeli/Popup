// @vitest-environment node
/**
 * The Short failed-retest comparison on deterministic SYNTHETIC fixtures: the entry bound, the
 * retest trigger, invalidation and expiry, the entry attempt (fill, no-fill, skip), exits (target,
 * stop, time, gap, ambiguous, unresolved, a partial fill), the end-to-end comparison, coverage
 * blockers and the split, and the freeze-then-run command. No request leaves a test.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dec, signedDec } from '../supabase/functions/futures-execution/plan';
import {
  type Candle,
  DEFAULT_SETTINGS,
  economics,
  INTERVAL_MS as M15,
  parseCandle,
  REFERENCE,
} from './perpBreakoutScan';
import {
  attemptEntry,
  coverage,
  type Coverage,
  DATA_SCHEMA,
  datasetProblems,
  type Dataset,
  entryMin,
  evaluate,
  exitOutcome,
  HOLD_MS,
  M5,
  retestSignal,
  viewOf,
} from './perpShortRetest';
import { fetchDataset, ranges } from './perpShortRetestFetch';
import { command } from './perpShortRetestRun';

const T = Date.UTC(2026, 10, 28, 12, 0); // the setup: the confirmation close
const iso = (ms: number) => new Date(ms).toISOString();
const s = DEFAULT_SETTINGS;
type Ohlc = [number, number, number, number];
const row = (openTime: number, interval: number, [o, h, l, c]: Ohlc) => [
  openTime,
  o.toFixed(4),
  h.toFixed(4),
  l.toFixed(4),
  c.toFixed(4),
  '0',
  openTime + interval - 1,
];
const rows = (start: number, interval: number, bars: Ohlc[]) =>
  bars.map((bar, i) => row(start + i * interval, interval, bar));
const m5Map = (start: number, bars: Ohlc[]) =>
  new Map(rows(start, M5, bars).map((r) => [r[0] as number, parseCandle(r, M5) as Candle]));
const flat = (price: number, count: number): Ohlc[] =>
  Array(count).fill([price, price, price, price]);

// The fixture's frozen levels (see the end-to-end test): breakout level 9.9, stop 9.961, target
// 9.629, entry_min 9.848.
const LEVEL = dec('9.9') as bigint;
const levels = { stop: dec('9.961') as bigint, target: dec('9.629') as bigint };
const setup = { ...levels, entryMin: dec('9.848') as bigint };
const ratioAt = (quote: string) =>
  dec(economics('SHORT', dec(quote) as bigint, levels, s).fields.netRewardRisk) as bigint;

const ALT = {
  symbol: 'ALTUSDT',
  status: 'TRADING',
  contractType: 'PERPETUAL',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
  underlyingType: 'COIN',
  filters: [
    { filterType: 'PRICE_FILTER', tickSize: '0.001', minPrice: '0.001', maxPrice: '1000' },
    { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1', maxQty: '1000000' },
    { filterType: 'MARKET_LOT_SIZE', maxQty: '100000' },
    { filterType: 'MIN_NOTIONAL', notional: '5' },
    { filterType: 'PERCENT_PRICE', multiplierUp: '1.05' },
  ],
};
const rules = viewOf({
  schema: DATA_SCHEMA,
  schemaVersion: 1,
  contracts: [ALT],
  costs: { takerFeeBps: '5', slippageBps: '5' },
  klines15m: {},
  klines5m: {},
}).contracts.get('ALTUSDT');

describe('entry_min', () => {
  it('is the lowest tick price at which the scan economics reach net reward:risk 1.5', () => {
    expect(entryMin(levels, rules!, s)).toBe(dec('9.848'));
    expect(ratioAt('9.848') >= (dec('1.5') as bigint)).toBe(true);
    expect(ratioAt('9.847') < (dec('1.5') as bigint)).toBe(true);
  });

  it('reports a setup with no economic entry below the stop', () => {
    const tight = { stop: dec('10') as bigint, target: dec('9.999') as bigint };
    expect(entryMin(tight, rules!, s)).toBe(
      'no Short entry below the stop reaches net reward:risk 1.5',
    );
  });
});

describe('retest arm signal', () => {
  it('triggers at the close of the first candle whose high reaches the level and closes below', () => {
    const m5 = m5Map(T, [
      [9.84, 9.86, 9.83, 9.85],
      [9.85, 9.9, 9.84, 9.87],
    ]);
    expect(retestSignal(T, LEVEL, m5)).toEqual({ signalTime: T + 2 * M5 });
  });

  it('is invalidated by a close at the level', () => {
    const m5 = m5Map(T, [
      [9.84, 9.86, 9.83, 9.85],
      [9.85, 9.95, 9.84, 9.9],
    ]);
    expect(retestSignal(T, LEVEL, m5)).toEqual({ status: 'invalidated', at: T + 2 * M5 });
  });

  it('expires after six candles, ignoring a seventh that would trigger', () => {
    const m5 = m5Map(T, [...flat(9.85, 6), [9.85, 9.95, 9.84, 9.87]]);
    expect(retestSignal(T, LEVEL, m5)).toEqual({ status: 'expired', at: T + 6 * M5 });
  });

  it('records missing 5m data instead of guessing', () => {
    expect(retestSignal(T, LEVEL, new Map())).toEqual({ status: 'data missing', at: T });
  });
});

describe('entry attempt', () => {
  const S = T + 2 * M5;
  it('fills at the close of the 5m candle opened at the signal, at or above entry_min', () => {
    const { attempt, fill } = attemptEntry(S, setup, m5Map(S, [[9.86, 9.89, 9.85, 9.88]]));
    expect(attempt).toEqual({
      time: iso(S + M5),
      quote: '9.88',
      outcome: 'filled',
      reason: 'at or above entry_min',
    });
    expect(fill).toEqual({ time: S + M5, quote: dec('9.88'), fraction: dec('1') });
  });

  it('is a no-fill below entry_min or without a candle, and skipped at the stop', () => {
    const below = attemptEntry(S, setup, m5Map(S, [[9.85, 9.86, 9.84, 9.847]]));
    expect([below.attempt.outcome, below.attempt.reason, below.fill]).toEqual([
      'no-fill',
      'price below entry_min',
      null,
    ]);
    const none = attemptEntry(S, setup, new Map());
    expect([none.attempt.outcome, none.attempt.quote, none.fill]).toEqual(['no-fill', null, null]);
    expect(none.attempt.reason).toBe(`entry price unavailable: no 5m candle at ${iso(S)}`);
    const beyond = attemptEntry(S, setup, m5Map(S, [[9.9, 9.97, 9.9, 9.961]]));
    expect([beyond.attempt.outcome, beyond.attempt.reason]).toEqual([
      'skipped',
      'price at or beyond the stop',
    ]);
  });
});

describe('exits', () => {
  const F = T + M5;
  const fill = { time: F, quote: dec('9.85') as bigint, fraction: dec('1') as bigint };
  const hold = (bars: Ohlc[]) => m5Map(F, [...bars, ...flat(9.8, 72 - bars.length)]);

  it('exits at the target, with R equal to the scan economics at the fill', () => {
    const exit = exitOutcome(
      fill,
      levels,
      hold([
        [9.85, 9.86, 9.8, 9.81],
        [9.81, 9.82, 9.62, 9.63],
      ]),
      s,
    );
    expect(exit).toMatchObject({ kind: 'target', time: iso(F + 2 * M5), quote: '9.629' });
    expect(exit.result?.r).toBe(ratioAt('9.85'));
  });

  it('exits at the stop for exactly −1 R, and at the open on a gap through the stop', () => {
    const stop = exitOutcome(fill, levels, hold([[9.85, 9.97, 9.84, 9.9]]), s);
    expect(stop).toMatchObject({
      kind: 'stop',
      time: iso(F + M5),
      quote: '9.961',
      targetAfterStop: null,
    });
    expect(stop.result?.r).toBe(signedDec('-1'));
    const gap = exitOutcome(
      fill,
      levels,
      hold([
        [9.85, 9.86, 9.84, 9.86],
        [9.99, 9.99, 9.95, 9.96],
      ]),
      s,
    );
    expect(gap).toMatchObject({ kind: 'stop', time: iso(F + M5), quote: '9.99' });
    expect((gap.result?.r as bigint) < (signedDec('-1') as bigint)).toBe(true);
  });

  it('exits at the close six hours after the fill when neither level is reached', () => {
    const exit = exitOutcome(fill, levels, hold([]), s);
    expect(exit).toMatchObject({ kind: 'time', time: iso(F + HOLD_MS), quote: '9.8' });
  });

  it('reports a candle touching both levels as ambiguous, with both resolutions apart', () => {
    const exit = exitOutcome(fill, levels, hold([[9.85, 9.97, 9.62, 9.7]]), s);
    expect(exit).toMatchObject({ kind: 'ambiguous', time: iso(F + M5), quote: null, result: null });
    expect(exit.ifStopFirst?.r).toBe(signedDec('-1'));
    expect(exit.ifTargetFirst?.r).toBe(ratioAt('9.85'));
  });

  it('leaves the trade unresolved when a 5m candle is missing', () => {
    const m5 = hold([]);
    m5.delete(F + 3 * M5);
    expect(exitOutcome(fill, levels, m5, s)).toMatchObject({ kind: 'unresolved', result: null });
  });

  it('records a partially filled Short stopped out as a stop, keeping the later target move apart', () => {
    const partial = { ...fill, fraction: dec('0.4') as bigint };
    const m5 = hold([[9.85, 9.97, 9.84, 9.9], ...flat(9.85, 4), [9.85, 9.86, 9.6, 9.61]]);
    const exit = exitOutcome(partial, levels, m5, s);
    expect(exit).toMatchObject({ kind: 'stop', quote: '9.961', targetAfterStop: iso(F + 6 * M5) });
    expect(exit.result?.r).toBe(signedDec('-0.4'));
    const full = exitOutcome(fill, levels, m5, s);
    expect(exit.result?.ret).toBe(((full.result?.ret as bigint) * 4n) / 10n);
  });
});

// ---------------------------------------------------------------- end to end

/** 98 closed 15m candles ending at `end`, falling (DOWN) or rising. */
const trend = (end: number, down: boolean) =>
  rows(
    end - 98 * M15,
    M15,
    Array.from({ length: 98 }, (_, i): Ohlc => {
      const p = down ? 100 - 0.05 * i : 100 + 0.05 * i;
      const c = down ? p - 0.05 : p + 0.05;
      return [p, Math.max(p, c) + 0.01, Math.min(p, c) - 0.01, c];
    }),
  );
const breakout15m = rows(T - 98 * M15, M15, [
  ...Array(96).fill([10, 10.1, 9.9, 10]),
  [9.95, 9.96, 9.8, 9.85],
  [9.85, 9.86, 9.83, 9.84],
]);
const retest5m: Ohlc[] = [
  [9.84, 9.86, 9.83, 9.85], // reference fills at its close, 9.85
  [9.85, 9.91, 9.84, 9.87], // failed retest: high above 9.9, close below
  [9.87, 9.89, 9.86, 9.88], // retest fills at its close, 9.88
  [9.88, 9.88, 9.75, 9.76],
  [9.76, 9.77, 9.62, 9.63], // both reach the target
];
function dataset(down: boolean): Dataset {
  return {
    schema: DATA_SCHEMA,
    schemaVersion: 1,
    contracts: [ALT],
    costs: { takerFeeBps: '5', slippageBps: '5' },
    klines15m: {
      ...Object.fromEntries(REFERENCE.map((r) => [r, trend(T, down)])),
      ALTUSDT: breakout15m,
    },
    klines5m: { ALTUSDT: rows(T, M5, [...retest5m, ...flat(9.63, 80)]) },
  };
}
const oneBoundary: Coverage = {
  contracts: ['ALTUSDT'],
  series: [],
  firstSetup: iso(T),
  lastSetup: iso(T),
  evaluationFrom: iso(T),
  blockers: [],
};

describe('comparison', () => {
  it('builds one shared setup from the unchanged breakout rule and runs both arms on it', () => {
    const r = evaluate(viewOf(dataset(true)), oneBoundary);
    expect(r.setups).toBe(1);
    expect(r.trades[0]?.setup).toMatchObject({
      symbol: 'ALTUSDT',
      setupTime: iso(T),
      period: 'evaluation',
      breakoutLevel: '9.9',
      rawStop: '9.960996',
      rawTarget: '9.628008',
      stop: '9.961',
      target: '9.629',
      entryMin: '9.848',
    });
    const { reference, retest } = r.trades[0]!;
    expect(reference.signal).toEqual({
      symbol: 'ALTUSDT',
      side: 'SHORT',
      setupTime: iso(T),
      signalTime: iso(T),
      entryMin: '9.848',
      stop: '9.961',
      target: '9.629',
      expiresAt: iso(T + M5),
    });
    expect(retest.signal).toMatchObject({
      signalTime: iso(T + 2 * M5),
      expiresAt: iso(T + 3 * M5),
    });
    expect([reference.attempt?.quote, retest.attempt?.quote]).toEqual(['9.85', '9.88']);
    expect([reference.exit?.kind, retest.exit?.kind]).toEqual(['target', 'target']);
    const evaluation = r.periods[1]!;
    expect(evaluation.reference).toMatchObject({ setups: 1, signals: 1, attempted: 1, filled: 1 });
    expect(evaluation.paired).toMatchObject({ setups: 1, bothFilled: 1, excluded: 0 });
    expect(evaluation.paired.difference.r).toBe(ratioAt('9.88') - ratioAt('9.85'));
    expect(r.periods[0]?.paired.setups).toBe(0);
    expect(r.feasibility).toMatchObject({
      setups: 1,
      plannable: 1,
      medianNotional: '177.264',
      medianLossAtStop: '2.302326',
    });
  });

  it('counts a retest miss as zero for the retest arm and keeps the reference result', () => {
    const d = dataset(true);
    d.klines5m['ALTUSDT'] = rows(T, M5, [
      [9.84, 9.86, 9.83, 9.85],
      [9.85, 9.95, 9.84, 9.92], // close above the level: invalidated
      [9.92, 9.93, 9.62, 9.63],
      ...flat(9.63, 80),
    ]);
    const r = evaluate(viewOf(d), oneBoundary);
    const { retest } = r.trades[0]!;
    expect(retest).toMatchObject({
      signal: null,
      notEligible: `invalidated at ${iso(T + 2 * M5)}`,
    });
    const p = r.periods[1]!.paired;
    expect(p).toMatchObject({ referenceOnly: 1, bothFilled: 0 });
    expect(p.referenceWhereRetestMissed.r).toBe(ratioAt('9.85'));
    expect(p.difference.r).toBe(-ratioAt('9.85'));
    expect(r.periods[1]!.retest.notEligible).toEqual({ invalidated: 1 });
  });

  it('finds no Short setup unless the reference basket is DOWN', () => {
    expect(evaluate(viewOf(dataset(false)), oneBoundary).setups).toBe(0);
  });
});

// ---------------------------------------------------------------- coverage, split and the command

const START = Date.UTC(2026, 9, 1);
/** 23 days of flat candles: enough for 14 development and 7 evaluation days of setups. */
function longDataset(): Dataset {
  const n15 = (23 * 86_400_000) / M15;
  return {
    schema: DATA_SCHEMA,
    schemaVersion: 1,
    contracts: [ALT],
    costs: { takerFeeBps: '5', slippageBps: '5' },
    klines15m: Object.fromEntries(
      [...REFERENCE, 'ALTUSDT'].map((symbol) => [symbol, rows(START, M15, flat(10, n15))]),
    ),
    klines5m: { ALTUSDT: rows(START, M5, flat(10, n15 * 3)) },
  };
}

describe('coverage', () => {
  it('names exactly what is missing', () => {
    const empty = { ...dataset(true), contracts: [], klines5m: {} };
    expect(coverage(viewOf(empty)).blockers).toEqual(['no contracts supplied']);
    const badSymbol = { ...dataset(true), contracts: [{ ...ALT, symbol: 'ALT USDT\n' }] };
    expect(coverage(viewOf(badSymbol)).blockers).toEqual([
      'contract rules refused: a contract entry without a valid USDT symbol',
      'no contracts supplied',
    ]);
    const no5m = { ...dataset(true), klines5m: {} };
    expect(coverage(viewOf(no5m)).blockers).toEqual(['contract ALTUSDT has no valid 5m candles']);
    const noBtc = dataset(true);
    delete noBtc.klines15m['BTCUSDT'];
    expect(coverage(viewOf(noBtc)).blockers).toEqual([
      'reference contract BTCUSDT has no valid 15m candles',
    ]);
    expect(coverage(viewOf(dataset(true))).blockers).toEqual([
      'common coverage gives 0.0 development and 0.0 evaluation days of setups; at least 14.0 and 7.0 are required',
    ]);
  });

  it('fixes the chronological split from coverage alone', () => {
    const c = coverage(viewOf(longDataset()));
    expect(c).toMatchObject({
      blockers: [],
      firstSetup: '2026-10-02T00:30:00.000Z',
      lastSetup: '2026-10-23T17:15:00.000Z',
      evaluationFrom: '2026-10-16T11:30:00.000Z',
    });
    expect(c.series.find((x) => x.symbol === 'ALTUSDT' && x.interval === '5m')).toMatchObject({
      candles: 6624,
      missing: 0,
    });
  });

  it('refuses a malformed data file', () => {
    expect(datasetProblems({ schema: 'x' })).toEqual([
      `schema must be ${DATA_SCHEMA} version 1`,
      'contracts must be a list',
      'costs.takerFeeBps and costs.slippageBps must be decimal strings',
      'klines15m must be an object of kline rows by symbol',
      'klines5m must be an object of kline rows by symbol',
    ]);
  });
});

describe('freeze, then run', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'perp-short-retest-'));
    await writeFile(join(dir, 'long.json'), JSON.stringify(longDataset()));
    await writeFile(join(dir, 'short.json'), JSON.stringify(dataset(true)));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('records the protocol before any result, then runs only against it', async () => {
    expect(await command('run', 'long.json', dir)).toEqual({
      code: 1,
      text: 'Not frozen: run freeze on long.json first',
    });
    const frozen = await command('freeze', 'long.json', dir);
    expect(frozen.code).toBe(0);
    expect(frozen.text).toContain('Frozen before any result');
    expect(frozen.text).toContain('evaluation from it');
    const protocol = JSON.parse(await readFile(join(dir, 'long.protocol.json'), 'utf8'));
    expect(protocol.coverage.evaluationFrom).toBe('2026-10-16T11:30:00.000Z');
    expect((await command('freeze', 'long.json', dir)).text).toMatch(/^Already frozen\n/);
    const run = await command('run', 'long.json', dir);
    expect(run.code).toBe(0);
    expect(run.text).toContain('DEVELOPMENT');
    expect(run.text).toContain('EVALUATION');
    expect(JSON.parse(await readFile(join(dir, 'long.result.json'), 'utf8')).setups).toBe(0);
  });

  it('refuses a run after the data changed, and reports blocked data', async () => {
    const changed = { ...longDataset(), costs: { takerFeeBps: '4', slippageBps: '5' } };
    await writeFile(join(dir, 'long.json'), JSON.stringify(changed));
    expect((await command('run', 'long.json', dir)).text).toBe(
      'Refused: the data or the fixed assumptions changed since the freeze',
    );
    expect((await command('freeze', 'long.json', dir)).code).toBe(1);
    const blocked = await command('freeze', 'short.json', dir);
    expect(blocked.code).toBe(1);
    expect(blocked.text).toContain('BLOCKED');
    expect(blocked.text).toContain('ALTUSDT 5m: 85 candles');
    expect((await command('run', '../elsewhere.json', dir)).code).toBe(2);
  });
});

describe('fetch', () => {
  it('requests the warm-up and exit coverage the spec needs', () => {
    expect(ranges(Date.UTC(2026, 8, 1), Date.UTC(2026, 10, 30))).toEqual({
      m15: { start: Date.UTC(2026, 7, 30, 23, 30), endClose: Date.UTC(2026, 10, 30, 6, 30) },
      m5: { start: Date.UTC(2026, 8, 1), endClose: Date.UTC(2026, 10, 30, 6, 20) },
    });
  });

  it('pages through klines, records gaps, keeps only the contracts and covers the window', async () => {
    const from = START;
    const to = START + 22 * 86_400_000;
    const gap = START + 86_400_000;
    const urls: string[] = [];
    const get = async (url: string) => {
      urls.push(url);
      if (url.endsWith('/fapi/v1/exchangeInfo'))
        return { serverTime: 7, symbols: [ALT, { ...ALT, symbol: 'OTHERUSDT' }] };
      const q = new URL(url).searchParams;
      const ms = q.get('interval') === '15m' ? M15 : M5;
      const out: unknown[] = [];
      for (
        let t = Number(q.get('startTime'));
        t <= Number(q.get('endTime')) && out.length < 1500;
        t += ms
      )
        if (!(ms === M5 && t === gap)) out.push(row(t, ms, [10, 10, 10, 10]));
      return out;
    };
    const { dataset, provenance } = await fetchDataset({
      get,
      now: () => 0,
      contracts: ['ALTUSDT'],
      from,
      to,
    });
    expect(dataset.contracts).toEqual([ALT]);
    expect(dataset.costs).toEqual({ takerFeeBps: '5', slippageBps: '5' });
    expect(provenance.exchangeInfo.serverTime).toBe(7);
    expect(provenance.series.find((x) => x.interval === '5m')).toMatchObject({
      symbol: 'ALTUSDT',
      expected: 22 * 288 + 76, // to − 15 min + 6 h 35 min
      received: 22 * 288 + 75,
      missing: 1,
    });
    expect(provenance.requests.filter((r) => r.url.includes('interval=5m'))).toHaveLength(5);
    const c = coverage(viewOf(dataset));
    expect([c.firstSetup, c.lastSetup]).toEqual([iso(from), iso(to - M15)]);
    expect(c.series.find((x) => x.interval === '5m')?.missing).toBe(1);
    await expect(
      fetchDataset({ get, now: () => 0, contracts: ['ALT USDT'], from, to }),
    ).rejects.toThrow('contracts must be USDT symbols');
  });
});
