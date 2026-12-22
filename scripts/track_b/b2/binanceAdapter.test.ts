import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { analyzeSnapshot, INTERVALS } from '../ws05/analysis.ts';
import {
  type B2Snapshot,
  captureBtcusdtSnapshot,
  CONTRACT,
  DEADLINE_MS,
  type MockRequest,
  type MockResponse,
  type MockTransport,
} from './binanceAdapter.ts';

// Invented mock market data only: the WS05 synthetic epoch (2030-01-01T00:02:00Z) and round prices.
const T0 = 1_893_456_120_000;
const T1 = T0 + 1_000;
const HOUR = INTERVALS['1h'];
const TIMEFRAMES = ['15m', '1h', '4h', '1D'] as const;
type Timeframe = (typeof TIMEFRAMES)[number];
type Key =
  'time:start' | 'exchangeInfo' | `klines:${Timeframe}` | 'bookTicker' | 'ticker24hr' | 'time:end';
type Reply =
  MockResponse | undefined | ((request: MockRequest) => Promise<MockResponse | undefined>);
type Row = (string | number)[];

const ok = (body: unknown): MockResponse => ({ status: 200, body: JSON.stringify(body) });
const boundary = (time: number, timeframe: Timeframe) =>
  Math.floor(time / INTERVALS[timeframe]) * INTERVALS[timeframe];
const row = (open: number, interval: number): Row => [
  open,
  '50000.0',
  '50010.0',
  '49990.0',
  '50005.0',
  '12.5',
  open + interval - 1,
  '625000.0',
  100,
  '6.0',
  '300000.0',
  '0',
];
const series = (timeframe: Timeframe, start = T0) =>
  Array.from({ length: 21 }, (_, i) =>
    row(boundary(start, timeframe) - (21 - i) * INTERVALS[timeframe], INTERVALS[timeframe]),
  );
const listing = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT',
  pair: 'BTCUSDT',
  contractType: 'PERPETUAL',
  status: 'TRADING',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
  ...overrides,
});

function bodies(start = T0, end = T1): Record<Key, unknown> {
  return {
    'time:start': { serverTime: start },
    // A deliberately stale exchangeInfo.serverTime, which the adapter must not use.
    exchangeInfo: {
      timezone: 'UTC',
      serverTime: start - 4 * HOUR,
      symbols: [listing({ symbol: 'ETHUSDT', pair: 'ETHUSDT', baseAsset: 'ETH' }), listing()],
    },
    'klines:15m': series('15m', start),
    'klines:1h': series('1h', start),
    'klines:4h': series('4h', start),
    'klines:1D': series('1D', start),
    bookTicker: {
      symbol: 'BTCUSDT',
      bidPrice: '50004.9',
      bidQty: '1.000',
      askPrice: '50005.0',
      askQty: '1.000',
      time: end - 500,
      lastUpdateId: 1,
    },
    ticker24hr: {
      symbol: 'BTCUSDT',
      lastPrice: '50005.0',
      quoteVolume: '2500000000.00',
      openTime: end - 24 * HOUR,
      closeTime: end - 1_000,
    },
    'time:end': { serverTime: end },
  };
}

function keyOf({ path, query }: MockRequest, timeCalls: number): Key {
  if (path === '/fapi/v1/time') return timeCalls ? 'time:end' : 'time:start';
  if (path === '/fapi/v1/exchangeInfo') return 'exchangeInfo';
  if (path === '/fapi/v1/klines')
    return `klines:${query['interval'] === '1d' ? '1D' : query['interval']}` as Key;
  return path === '/fapi/v1/ticker/bookTicker' ? 'bookTicker' : 'ticker24hr';
}

function mock(replies: Partial<Record<Key, Reply>> = {}, data = bodies()) {
  const calls: MockRequest[] = [];
  const keys: Key[] = [];
  const transport: MockTransport = {
    kind: 'mock',
    async request(request) {
      const key = keyOf(request, keys.filter((k) => k.startsWith('time:')).length);
      calls.push(request);
      keys.push(key);
      const reply = Object.hasOwn(replies, key) ? replies[key] : ok(data[key]);
      return typeof reply === 'function' ? reply(request) : reply;
    },
  };
  return { transport, calls, keys };
}

async function capture(
  replies: Partial<Record<Key, Reply>> = {},
  data = bodies(),
  monotonicNow?: () => number,
) {
  const { transport, calls, keys } = mock(replies, data);
  const snapshot = await captureBtcusdtSnapshot(
    monotonicNow ? { transport, monotonicNow } : { transport },
  );
  return { snapshot, calls, keys };
}

const codes = (snapshot: B2Snapshot) =>
  snapshot.diagnostics.map(
    ({ component, code, index }) => `${component}:${code}${index === undefined ? '' : '@' + index}`,
  );
const ALL_KEYS: Key[] = [
  'time:start',
  'exchangeInfo',
  'klines:15m',
  'klines:1h',
  'klines:4h',
  'klines:1D',
  'bookTicker',
  'ticker24hr',
  'time:end',
];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('complete capture', () => {
  it('normalizes exactly 21 closed candles per interval, liquidity and contract identity', async () => {
    const { snapshot, calls, keys } = await capture();
    expect(snapshot.outcome).toBe('complete');
    expect(snapshot.diagnostics).toEqual([]);
    expect(keys).toEqual(ALL_KEYS);
    expect(snapshot).toMatchObject({
      schemaVersion: 'b2-binance-usdm-snapshot-v1',
      provider: 'binance-usdm-futures',
      captureMode: 'mock',
      contract: CONTRACT,
      acquisitionStartServerTime: T0,
      observationServerTime: T1,
      liquidity: {
        bid: '50004.9',
        ask: '50005.0',
        quoteVolume24h: '2500000000.00',
        quoteTime: T1 - 500,
        tickerTime: T1 - 1_000,
      },
    });
    expect(Object.keys(snapshot.candles!)).toEqual(TIMEFRAMES);
    for (const timeframe of TIMEFRAMES) {
      const interval = INTERVALS[timeframe];
      const end = boundary(T0, timeframe);
      expect(calls[ALL_KEYS.indexOf(`klines:${timeframe}`)]!.query).toEqual({
        symbol: 'BTCUSDT',
        interval: timeframe === '1D' ? '1d' : timeframe,
        startTime: String(end - 21 * interval),
        endTime: String(end - 1),
        limit: '21',
      });
      const candles = snapshot.candles![timeframe]!;
      expect(candles).toHaveLength(21);
      expect(candles[0]).toEqual({
        timestamp: end - 21 * interval,
        closeTime: end - 20 * interval - 1,
        open: 50000,
        high: 50010,
        low: 49990,
        close: 50005,
        baseVolume: 12.5,
        quoteVolume: 625000,
      });
      expect(candles.at(-1)!.closeTime).toBe(end - 1);
    }
  });

  it('is deterministic and digests its canonical serialization', async () => {
    const [first, second] = await Promise.all([capture(), capture()]);
    expect(stableSerialize(first.snapshot)).toBe(stableSerialize(second.snapshot));
    const { snapshotSha256, ...content } = first.snapshot;
    expect(snapshotSha256).toBe(await webSha256(stableSerialize(content)));
    expect(snapshotSha256).toBe('a295d0b0d22651648c01ef9f04b7bc79cde9243a5310ffc3f21465936991d5a1');
  });
});

describe('missing and malformed responses', () => {
  const book = bodies().bookTicker as Record<string, unknown>;
  const ticker = bodies().ticker24hr as Record<string, unknown>;
  it.each<[Key, Reply, string, 'failed' | 'partial']>([
    ['time:start', { status: 200 }, 'MISSING_RESPONSE', 'failed'],
    ['time:start', undefined, 'MISSING_RESPONSE', 'failed'],
    ['time:start', { status: 200, body: '{' }, 'MALFORMED_RESPONSE', 'failed'],
    ['time:start', ok({}), 'INVALID_SERVER_TIME', 'failed'],
    ['time:start', ok({ serverTime: T0 + 0.5 }), 'INVALID_SERVER_TIME', 'failed'],
    ['exchangeInfo', undefined, 'MISSING_RESPONSE', 'failed'],
    ['exchangeInfo', ok({ symbols: 'BTCUSDT' }), 'MALFORMED_RESPONSE', 'failed'],
    ['klines:4h', { status: 200, body: '' }, 'MISSING_RESPONSE', 'partial'],
    ['klines:4h', ok({ rows: [] }), 'MALFORMED_RESPONSE', 'partial'],
    ['bookTicker', { status: 200, body: 'nope' }, 'MALFORMED_RESPONSE', 'partial'],
    ['bookTicker', ok({ ...book, time: String(T1) }), 'MALFORMED_RESPONSE', 'partial'],
    ['ticker24hr', ok({ ...ticker, quoteVolume: 2_500_000_000 }), 'MALFORMED_RESPONSE', 'partial'],
    ['ticker24hr', ok({ ...ticker, quoteVolume: '-1' }), 'MALFORMED_RESPONSE', 'partial'],
    ['time:end', ok({ serverTime: String(T1) }), 'INVALID_SERVER_TIME', 'failed'],
  ])('%s %j -> %s (%s)', async (key, reply, code, outcome) => {
    const { snapshot } = await capture({ [key]: reply });
    expect(snapshot.outcome).toBe(outcome);
    expect(codes(snapshot)).toEqual([`${key}:${code}`]);
    if (outcome === 'failed') {
      expect(snapshot.candles).toBeNull();
      expect(snapshot.liquidity).toBeNull();
    } else if (key === 'klines:4h') {
      expect(snapshot.candles!['4h']).toBeNull();
      expect(snapshot.candles!['1h']).toHaveLength(21);
      expect(snapshot.liquidity).not.toBeNull();
    } else {
      expect(snapshot.liquidity).toBeNull();
      expect(TIMEFRAMES.every((t) => snapshot.candles![t]?.length === 21)).toBe(true);
    }
  });
});

describe('contract verification', () => {
  const symbols = (entries: unknown[]) =>
    ok({ ...(bodies().exchangeInfo as object), symbols: entries });
  it.each<[string, Reply, string]>([
    [
      'delivery contract',
      symbols([listing({ contractType: 'CURRENT_QUARTER' })]),
      'CONTRACT_MISMATCH',
    ],
    ['coin margin', symbols([listing({ marginAsset: 'BTC' })]), 'CONTRACT_MISMATCH'],
    ['other quote', symbols([listing({ quoteAsset: 'USDC' })]), 'CONTRACT_MISMATCH'],
    ['other base', symbols([listing({ baseAsset: 'XBT' })]), 'CONTRACT_MISMATCH'],
    ['other pair', symbols([listing({ pair: 'BTCUSD' })]), 'CONTRACT_MISMATCH'],
    ['ambiguous listing', symbols([listing(), listing()]), 'CONTRACT_MISMATCH'],
    ['absent', symbols([listing({ symbol: 'ETHUSDT' })]), 'CONTRACT_NOT_FOUND'],
    ['settling', symbols([listing({ status: 'SETTLING' })]), 'CONTRACT_INACTIVE'],
    ['pending', symbols([listing({ status: 'PENDING_TRADING' })]), 'CONTRACT_INACTIVE'],
    ['missing status', symbols([listing({ status: undefined })]), 'CONTRACT_INACTIVE'],
  ])('%s fails before any market data request', async (_, reply, code) => {
    const { snapshot, keys } = await capture({ exchangeInfo: reply });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual([`exchangeInfo:${code}`]);
    expect(snapshot.contract).toBeNull();
    expect(keys).toEqual(['time:start', 'exchangeInfo']);
  });
});

describe('closed-candle boundaries', () => {
  it('derives requests from the initial server time and excludes the open candle', async () => {
    const start = boundary(T0, '15m') + INTERVALS['15m'] - 1_000; // 00:14:59 UTC
    const { snapshot, calls } = await capture({}, bodies(start, start + 999));
    expect(snapshot.outcome).toBe('complete');
    expect(calls[2]!.query['endTime']).toBe(String(boundary(start, '15m') - 1));
  });

  it('accepts a start exactly on a boundary', async () => {
    const start = boundary(T0, '1D');
    const { snapshot, calls } = await capture({}, bodies(start, start + 1_000));
    expect(snapshot.outcome).toBe('complete');
    expect(calls[5]!.query).toMatchObject({ interval: '1d', endTime: String(start - 1) });
  });

  it('rejects a capture whose 15m boundary changes during acquisition', async () => {
    const start = boundary(T0, '15m') + INTERVALS['15m'] - 500;
    const { snapshot } = await capture({}, bodies(start, start + 500));
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['klines:15m:BOUNDARY_CHANGED']);
    expect(snapshot.candles).toBeNull();
    expect(snapshot.observationServerTime).toBe(start + 500);
  });

  it('reports every boundary crossed at a UTC day rollover', async () => {
    const end = boundary(T0, '1D') + INTERVALS['1D'];
    const { snapshot } = await capture({}, bodies(end - 1, end));
    expect(codes(snapshot)).toEqual(TIMEFRAMES.map((t) => `klines:${t}:BOUNDARY_CHANGED`));
  });

  it('rejects server time that moves backwards', async () => {
    const { snapshot } = await capture({}, bodies(T0, T0 - 1));
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['time:end:SERVER_TIME_REGRESSED']);
  });
});

describe('candle validation without repair', () => {
  const interval = INTERVALS['1h'];
  const end = boundary(T0, '1h');
  const rows = () => series('1h');
  const edit = (change: (candles: Row[]) => void) => {
    const candles = rows();
    change(candles);
    return candles;
  };
  it.each<[string, Row[], string]>([
    ['a missing middle candle', edit((c) => c.splice(10, 1)), 'MISSING_CANDLE@10'],
    ['a short series', edit((c) => c.pop()), 'MISSING_CANDLE@20'],
    ['an empty series', [], 'MISSING_CANDLE@0'],
    ['a duplicate candle', edit((c) => c.splice(6, 0, [...c[5]!])), 'DUPLICATE_CANDLE@6'],
    ['unordered candles', edit((c) => c.splice(7, 2, c[8]!, c[7]!)), 'CANDLE_OUT_OF_ORDER@8'],
    ['the open candle appended', edit((c) => c.push(row(end, interval))), 'FUTURE_CANDLE@21'],
    ['a future candle', edit((c) => c.push(row(end + 5 * interval, interval))), 'FUTURE_CANDLE@21'],
    [
      'a candle before the window',
      edit((c) => c.unshift(row(end - 22 * interval, interval))),
      'UNEXPECTED_CANDLE@0',
    ],
    [
      'a misaligned open',
      edit((c) => (c[3]![0] = (c[3]![0] as number) + 1)),
      'UNEXPECTED_CANDLE@3',
    ],
    [
      'a wrong close time',
      edit((c) => (c[3]![6] = (c[3]![6] as number) - 1)),
      'UNEXPECTED_CANDLE@3',
    ],
    ['a numeric price', edit((c) => (c[2]![4] = 50005)), 'MALFORMED_CANDLE@2'],
    ['a non-decimal price', edit((c) => (c[2]![4] = 'NaN')), 'MALFORMED_CANDLE@2'],
    ['an exponent price', edit((c) => (c[2]![4] = '5e4')), 'MALFORMED_CANDLE@2'],
    ['a negative volume', edit((c) => (c[2]![7] = '-1')), 'MALFORMED_CANDLE@2'],
    ['a short row', edit((c) => c[2]!.pop()), 'MALFORMED_CANDLE@2'],
    ['a string open time', edit((c) => (c[2]![0] = String(c[2]![0]))), 'MALFORMED_CANDLE@2'],
    ['a zero price', edit((c) => (c[4]![3] = '0')), 'NON_POSITIVE_PRICE@4'],
    ['high below low', edit((c) => (c[4]![2] = '49980.0')), 'HIGH_BELOW_LOW@4'],
    ['close outside range', edit((c) => (c[4]![4] = '50020.0')), 'CLOSE_OUTSIDE_RANGE@4'],
  ])('rejects %s', async (_, candles, code) => {
    const { snapshot } = await capture({ 'klines:1h': ok(candles) });
    expect(snapshot.outcome).toBe('partial');
    expect(codes(snapshot)).toContain(`klines:1h:${code}`);
    expect(snapshot.candles!['1h']).toBeNull();
    expect(snapshot.candles!['15m']).toHaveLength(21);
    expect(snapshot.liquidity).not.toBeNull();
  });
});

describe('liquidity timestamps', () => {
  const data = (book: object, ticker: object) => {
    const base = bodies();
    return {
      ...base,
      bookTicker: { ...(base.bookTicker as object), ...book },
      ticker24hr: { ...(base.ticker24hr as object), ...ticker },
    };
  };
  it('accepts ages exactly at the 15 s quote and 60 s ticker limits', async () => {
    const { snapshot } = await capture({}, data({ time: T1 - 15_000 }, { closeTime: T1 - 60_000 }));
    expect(snapshot.outcome).toBe('complete');
    expect(snapshot.liquidity).toMatchObject({ quoteTime: T1 - 15_000, tickerTime: T1 - 60_000 });
  });

  it.each<[string, object, object, string]>([
    ['stale quote', { time: T1 - 15_001 }, {}, 'bookTicker:STALE_QUOTE'],
    ['future quote', { time: T1 + 1 }, {}, 'bookTicker:FUTURE_QUOTE'],
    ['stale ticker', {}, { closeTime: T1 - 60_001 }, 'ticker24hr:STALE_TICKER'],
    ['future ticker', {}, { closeTime: T1 + 1 }, 'ticker24hr:FUTURE_TICKER'],
    ['crossed book', { bidPrice: '50005.1' }, {}, 'bookTicker:CROSSED_BOOK'],
    ['zero bid', { bidPrice: '0' }, {}, 'bookTicker:INVALID_BOOK'],
  ])('withholds liquidity on a %s', async (_, book, ticker, code) => {
    const { snapshot } = await capture({}, data(book, ticker));
    expect(snapshot.outcome).toBe('partial');
    expect(codes(snapshot)).toEqual([code]);
    expect(snapshot.liquidity).toBeNull();
    expect(TIMEFRAMES.every((t) => snapshot.candles![t]?.length === 21)).toBe(true);
  });
});

describe('aggregate deadline', () => {
  const never = () => new Promise<MockResponse>(() => {});
  const later = (key: Key, ms: number) => () =>
    new Promise<MockResponse>((resolve) => setTimeout(() => resolve(ok(bodies()[key])), ms));

  it('fails a non-resolving transport at 10 s and aborts the pending request', async () => {
    vi.useFakeTimers();
    const { transport, calls } = mock({ 'time:start': never });
    let settled = false;
    const pending = captureBtcusdtSnapshot({ transport, monotonicNow: () => Date.now() });
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const snapshot = await pending;
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['time:start:DEADLINE_EXCEEDED']);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal.aborted).toBe(true);
  });

  it('counts time spent in earlier requests toward one aggregate deadline', async () => {
    vi.useFakeTimers();
    const { transport, keys } = mock({
      'time:start': later('time:start', 3_000),
      exchangeInfo: later('exchangeInfo', 3_000),
      'klines:15m': never,
    });
    const pending = captureBtcusdtSnapshot({ transport, monotonicNow: () => Date.now() });
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    const snapshot = await pending;
    expect(codes(snapshot)).toEqual(['klines:15m:DEADLINE_EXCEEDED']);
    expect(keys).toEqual(['time:start', 'exchangeInfo', 'klines:15m']);
  });

  it('fails on monotonic overrun and sends no further request', async () => {
    let clock = 0;
    const { snapshot, keys } = await capture(
      {
        exchangeInfo: async () => {
          clock = DEADLINE_MS;
          return ok(bodies().exchangeInfo);
        },
      },
      bodies(),
      () => clock,
    );
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['exchangeInfo:DEADLINE_EXCEEDED']);
    expect(keys).toEqual(['time:start', 'exchangeInfo']);
  });
});

describe('HTTP status handling without retry or redirect', () => {
  it.each<[number, string]>([
    [301, 'HTTP_REDIRECT'],
    [302, 'HTTP_REDIRECT'],
    [307, 'HTTP_REDIRECT'],
    [400, 'HTTP_4XX'],
    [403, 'HTTP_4XX'],
    [404, 'HTTP_4XX'],
    [418, 'HTTP_418'],
    [429, 'HTTP_429'],
    [500, 'HTTP_5XX'],
    [502, 'HTTP_5XX'],
    [503, 'HTTP_5XX'],
    [504, 'HTTP_5XX'],
    [204, 'HTTP_STATUS_UNEXPECTED'],
    [600, 'HTTP_STATUS_UNEXPECTED'],
  ])('%i stops the capture at the first request that receives it', async (status, code) => {
    const response = { status, body: JSON.stringify({ code: -1, msg: 'mock' }) };
    const { snapshot, keys } = await capture({ 'klines:1h': response });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual([`klines:1h:${code}`]);
    expect(keys).toEqual(ALL_KEYS.slice(0, 4));
    expect(snapshot.candles).toBeNull();
  });

  it('stops after a 418 on the first request', async () => {
    const { snapshot, keys } = await capture({ 'time:start': { status: 418 } });
    expect(codes(snapshot)).toEqual(['time:start:HTTP_418']);
    expect(keys).toEqual(['time:start']);
  });

  it.each<[string, Reply]>([
    ['rejected', () => Promise.reject(new Error('mock'))],
    [
      'thrown',
      () => {
        throw new Error('mock');
      },
    ],
  ])('fails a %s transport operation', async (_, reply) => {
    const { snapshot, keys } = await capture({ bookTicker: reply });
    expect(codes(snapshot)).toEqual(['bookTicker:TRANSPORT_ERROR']);
    expect(keys).toEqual(ALL_KEYS.slice(0, 7));
  });
});

describe('diagnostic precedence', () => {
  const malformed = series('15m');
  malformed[3]![1] = 'x';
  const short = series('4h').slice(0, 20);
  const data = () => {
    const base = bodies();
    return {
      ...base,
      bookTicker: { ...(base.bookTicker as object), time: T1 - 20_000 },
      ticker24hr: { ...(base.ticker24hr as object), closeTime: T1 + 5 },
    };
  };

  it('orders partial diagnostics by code, then component, then index', async () => {
    const replies = { 'klines:4h': ok(short), 'klines:15m': ok(malformed) };
    const [first, second] = await Promise.all([capture(replies, data()), capture(replies, data())]);
    expect(codes(first.snapshot)).toEqual([
      'klines:15m:MALFORMED_CANDLE@3',
      'klines:4h:MISSING_CANDLE@20',
      'ticker24hr:FUTURE_TICKER',
      'bookTicker:STALE_QUOTE',
    ]);
    expect(first.snapshot.snapshotSha256).toBe(second.snapshot.snapshotSha256);
  });

  it('ranks a fatal code ahead of earlier data diagnostics', async () => {
    const { snapshot } = await capture({ 'klines:4h': ok(short), ticker24hr: { status: 429 } });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['ticker24hr:HTTP_429', 'klines:4h:MISSING_CANDLE@20']);
  });
});

describe('mock provenance boundary', () => {
  it('refuses any transport not declared as a mock before a request', async () => {
    const request = vi.fn();
    const live = { kind: 'live', request } as unknown as MockTransport;
    const snapshot = await captureBtcusdtSnapshot({ transport: live });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['transport:LIVE_TRANSPORT_FORBIDDEN']);
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps mock snapshots out of the synthetic-only WS05 engine', async () => {
    const { snapshot } = await capture();
    expect(snapshot.captureMode).toBe('mock');
    expect(snapshot).not.toHaveProperty('source');
    for (const provenance of [
      null,
      {
        source: 'synthetic' as const,
        fixture: 'x',
        generator: 'x',
        sha256: snapshot.snapshotSha256,
      },
    ]) {
      const result = analyzeSnapshot(snapshot, provenance);
      expect(result.outcome).toBe('invalid_input');
      expect(result.diagnostics.map(({ code }) => code)).toEqual(
        expect.arrayContaining(['INVALID_SCHEMA', 'INVALID_SOURCE']),
      );
      expect(result.timeframes).toBeNull();
    }
  });
});

describe('network isolation', () => {
  it('imports no network module and references no network primitive', () => {
    const source = readFileSync(new URL('./binanceAdapter.ts', import.meta.url), 'utf8');
    expect([...source.matchAll(/from '([^']+)'/g)].map((match) => match[1])).toEqual([
      '../../../supabase/functions/_shared/stableSerialize.ts',
      '../../../supabase/functions/_shared/webSha256.ts',
      '../ws05/analysis.ts',
    ]);
    expect(source).not.toMatch(
      /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|node:(http|https|net|tls|dgram|dns)|\brequire\(|import\(/,
    );
  });

  it('opens no socket and calls no global fetch during a full capture', async () => {
    const fetch = vi.fn(() => {
      throw new Error('network');
    });
    vi.stubGlobal('fetch', fetch);
    const connect = vi.spyOn(Socket.prototype, 'connect');
    const { snapshot } = await capture();
    expect(snapshot.outcome).toBe('complete');
    expect(fetch).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('B2.1 review regressions', () => {
  it.each<[number, 'complete' | 'failed']>([
    [DEADLINE_MS, 'complete'],
    [DEADLINE_MS + 1, 'failed'],
    [300_000, 'failed'],
  ])('bounds a %i ms exchange server-time span by the capture budget', async (span, outcome) => {
    const { snapshot } = await capture({}, bodies(T0, T0 + span));
    expect(snapshot.outcome).toBe(outcome);
    expect(codes(snapshot)).toEqual(
      outcome === 'failed' ? ['time:end:SERVER_TIME_SPAN_EXCEEDED'] : [],
    );
    if (outcome === 'failed') expect(snapshot.candles).toBeNull();
  });

  it('fails when no candle interval and no liquidity remain usable', async () => {
    const missing = { status: 200 };
    const { snapshot } = await capture({
      'klines:15m': missing,
      'klines:1h': missing,
      'klines:4h': missing,
      'klines:1D': missing,
      bookTicker: missing,
      ticker24hr: missing,
    });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual([
      'snapshot:NO_USABLE_MARKET_DATA',
      ...['klines:15m', 'klines:1h', 'klines:4h', 'klines:1D', 'bookTicker', 'ticker24hr'].map(
        (component) => `${component}:MISSING_RESPONSE`,
      ),
    ]);
    expect(snapshot.candles).toBeNull();
    expect(snapshot.liquidity).toBeNull();
  });

  it('stays partial while liquidity alone remains usable', async () => {
    const missing = { status: 200 };
    const { snapshot } = await capture({
      'klines:15m': missing,
      'klines:1h': missing,
      'klines:4h': missing,
      'klines:1D': missing,
    });
    expect(snapshot.outcome).toBe('partial');
    expect(snapshot.liquidity).not.toBeNull();
  });

  it.each<[string, 'bookTicker' | 'ticker24hr', Record<string, unknown>, number]>([
    ['another book symbol', 'bookTicker', { symbol: 'ETHUSDT' }, 7],
    ['a missing book symbol', 'bookTicker', { symbol: undefined }, 7],
    ['another ticker symbol', 'ticker24hr', { symbol: 'BTCUSDC' }, 8],
  ])('fails on %s and sends no further request', async (_, key, change, requests) => {
    const { snapshot, keys } = await capture({
      [key]: ok({ ...(bodies()[key] as object), ...change }),
    });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual([`${key}:SYMBOL_MISMATCH`]);
    expect(keys).toEqual(ALL_KEYS.slice(0, requests));
    expect(snapshot.candles).toBeNull();
    expect(snapshot.liquidity).toBeNull();
  });

  it('ranks a fatal symbol mismatch ahead of an earlier data diagnostic', async () => {
    const { snapshot } = await capture({
      'klines:15m': ok({}),
      bookTicker: ok({ ...(bodies().bookTicker as object), symbol: 'ETHUSDT' }),
    });
    expect(codes(snapshot)).toEqual([
      'bookTicker:SYMBOL_MISMATCH',
      'klines:15m:MALFORMED_RESPONSE',
    ]);
  });

  it('ranks a fatal time diagnostic ahead of a higher-ranked data code', async () => {
    const { snapshot } = await capture({
      'klines:4h': { status: 200 },
      'time:end': { status: 200, body: '{' },
    });
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['time:end:MALFORMED_RESPONSE', 'klines:4h:MISSING_RESPONSE']);
  });

  it.each<[string, () => number]>([
    ['NaN', () => Number.NaN],
    ['infinite', () => Number.POSITIVE_INFINITY],
    [
      'throwing',
      () => {
        throw new Error('clock');
      },
    ],
  ])('rejects a %s monotonic clock before any request', async (_, clock) => {
    const { snapshot, keys } = await capture({}, bodies(), clock);
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['time:start:INVALID_MONOTONIC_CLOCK']);
    expect(keys).toEqual([]);
  });

  it.each<[string, number]>([
    ['NaN', Number.NaN],
    ['regressing', 4],
  ])('rejects a %s reading mid-capture and sends no further request', async (_, value) => {
    let now = 5;
    const { snapshot, keys } = await capture(
      {
        'time:start': async () => {
          now = value;
          return ok(bodies()['time:start']);
        },
      },
      bodies(),
      () => now,
    );
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['time:start:INVALID_MONOTONIC_CLOCK']);
    expect(keys).toEqual(['time:start']);
  });

  it('checks the deadline again before accepting the normalized result', async () => {
    let served = false;
    let reads = 0;
    const { snapshot, keys } = await capture(
      {
        'time:end': async () => {
          served = true;
          return ok(bodies()['time:end']);
        },
      },
      bodies(),
      // Within budget for the last response check, past it for the final acceptance check.
      () => (served && ++reads > 1 ? DEADLINE_MS : 0),
    );
    expect(keys).toEqual(ALL_KEYS);
    expect(snapshot.outcome).toBe('failed');
    expect(codes(snapshot)).toEqual(['snapshot:DEADLINE_EXCEEDED']);
    expect(snapshot.candles).toBeNull();
  });

  // Each row is numerically consistent once converted to IEEE-754 and invalid as exact decimals.
  const exact = (change: (row: Row) => void) => {
    const rows = series('1h');
    change(rows[4]!);
    return rows;
  };
  it.each<[string, Row[], string]>([
    [
      'high below low',
      exact((row) => {
        row[1] = row[2] = row[4] = '50010.000000000000000001';
        row[3] = '50010.000000000000000002';
      }),
      'HIGH_BELOW_LOW@4',
    ],
    [
      'close above high',
      exact((row) => {
        row[2] = '50010.0';
        row[4] = '50010.000000000000000001';
      }),
      'CLOSE_OUTSIDE_RANGE@4',
    ],
    [
      'open below low',
      exact((row) => {
        row[3] = '49990.000000000000000001';
        row[1] = '49990.0';
      }),
      'OPEN_OUTSIDE_RANGE@4',
    ],
  ])('rejects %s visible only in exact decimal units', async (_, rows, code) => {
    const prices = rows[4]!.slice(1, 5).map(Number);
    expect(Math.max(prices[0]!, prices[3]!) <= prices[1]! && prices[2]! <= prices[1]!).toBe(true);
    const { snapshot } = await capture({ 'klines:1h': ok(rows) });
    expect(snapshot.outcome).toBe('partial');
    expect(codes(snapshot)).toContain(`klines:1h:${code}`);
    expect(snapshot.candles!['1h']).toBeNull();
  });
});
