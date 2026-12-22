import { stableSerialize } from '../../../supabase/functions/_shared/stableSerialize.ts';
import { webSha256 } from '../../../supabase/functions/_shared/webSha256.ts';
import { INTERVALS, PARAMETERS } from '../ws05/analysis.ts';

// B2.1 offline adapter for Binance USDⓈ-M Futures public market data, BTCUSDT only. Every request
// goes through an injected transport that must declare itself a mock; this module implements no
// real transport and opens no sockets. The `kind: 'mock'` discriminator is a trusted dependency
// contract that stops accidental wiring of a live transport; it is not an OS-level network security
// boundary, because any injected code could still reach the network. Its snapshot is a separate contract that the synthetic-only
// WS05 engine rejects: another schema version and no `source: 'synthetic'`.

export const B2_SCHEMA_VERSION = 'b2-binance-usdm-snapshot-v1';
export const PROVIDER = 'binance-usdm-futures';
export const SYMBOL = 'BTCUSDT';
export const DEADLINE_MS = 10_000;
export const CONTRACT = {
  symbol: SYMBOL,
  pair: SYMBOL,
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
  market: 'USD-M',
  contractType: 'PERPETUAL',
  assetClass: 'CRYPTO',
  status: 'TRADING',
} as const;

type Timeframe = keyof typeof INTERVALS;
const TIMEFRAMES = Object.keys(INTERVALS) as Timeframe[];
// WS05 timeframe key -> Binance interval parameter; Binance `1d` becomes WS05 `1D`.
const BINANCE_INTERVAL: Record<Timeframe, string> = {
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d',
};
const WINDOW = PARAMETERS.window;

export type Endpoint =
  | '/fapi/v1/time'
  | '/fapi/v1/exchangeInfo'
  | '/fapi/v1/klines'
  | '/fapi/v1/ticker/bookTicker'
  | '/fapi/v1/ticker/24hr';
export type MockRequest = { path: Endpoint; query: Record<string, string>; signal: AbortSignal };
export type MockResponse = { status: number; body?: string };
/** The only transport B2.1 accepts. A live transport needs a separately approved stage. */
export type MockTransport = {
  kind: 'mock';
  request(request: MockRequest): Promise<MockResponse | undefined>;
};

type Component =
  | 'transport'
  | 'time:start'
  | 'exchangeInfo'
  | `klines:${Timeframe}`
  | 'bookTicker'
  | 'ticker24hr'
  | 'time:end'
  | 'snapshot';
const COMPONENTS: Component[] = [
  'transport',
  'time:start',
  'exchangeInfo',
  ...TIMEFRAMES.map((timeframe) => `klines:${timeframe}` as const),
  'bookTicker',
  'ticker24hr',
  'time:end',
  'snapshot',
];

/**
 * Diagnostic precedence. Fatal diagnostics come first: every code up to NO_USABLE_MARKET_DATA, and
 * any diagnostic on time or exchangeInfo. Within each group diagnostics are sorted by this code
 * order, then component in acquisition order, then index, so the first one is the primary reason.
 * Fatal diagnostics fail the capture; the rest make it partial.
 */
export const CODES = [
  'LIVE_TRANSPORT_FORBIDDEN',
  'INVALID_MONOTONIC_CLOCK',
  'DEADLINE_EXCEEDED',
  'HTTP_418',
  'HTTP_429',
  'HTTP_REDIRECT',
  'HTTP_4XX',
  'HTTP_5XX',
  'HTTP_STATUS_UNEXPECTED',
  'TRANSPORT_ERROR',
  'SERVER_TIME_REGRESSED',
  'SERVER_TIME_SPAN_EXCEEDED',
  'BOUNDARY_CHANGED',
  'CONTRACT_NOT_FOUND',
  'CONTRACT_MISMATCH',
  'CONTRACT_INACTIVE',
  'SYMBOL_MISMATCH',
  'NO_USABLE_MARKET_DATA',
  'MISSING_RESPONSE',
  'MALFORMED_RESPONSE',
  'INVALID_SERVER_TIME',
  'FUTURE_CANDLE',
  'DUPLICATE_CANDLE',
  'CANDLE_OUT_OF_ORDER',
  'UNEXPECTED_CANDLE',
  'MALFORMED_CANDLE',
  'NON_POSITIVE_PRICE',
  'HIGH_BELOW_LOW',
  'OPEN_OUTSIDE_RANGE',
  'CLOSE_OUTSIDE_RANGE',
  'MISSING_CANDLE',
  'FUTURE_QUOTE',
  'FUTURE_TICKER',
  'INVALID_BOOK',
  'CROSSED_BOOK',
  'STALE_QUOTE',
  'STALE_TICKER',
] as const;
const LAST_FATAL_CODE = CODES.indexOf('NO_USABLE_MARKET_DATA');
type Code = (typeof CODES)[number];
type Diagnostic = { code: Code; component: Component; index?: number };
type Candle = {
  timestamp: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  baseVolume: number;
  quoteVolume: number;
};
type Liquidity = {
  bid: string;
  ask: string;
  quoteVolume24h: string;
  quoteTime: number;
  tickerTime: number;
};
type Note = (code: Code, index?: number) => void;

const FAILED = Symbol('failed');
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
// Same plausible UTC millisecond range and decimal-string convention as WS05.
const timestamp = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 100_000_000_000 &&
  value <= 10_000_000_000_000;
const DECIMAL = /^\d{1,20}(\.\d{1,18})?$/;
const decimal = (value: unknown): value is string =>
  typeof value === 'string' && DECIMAL.test(value);
const units = (value: string) => {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole!) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'));
};

function contractIssue(body: unknown): Code | null {
  if (!record(body) || !Array.isArray(body['symbols'])) return 'MALFORMED_RESPONSE';
  const matches = body['symbols'].filter((entry) => record(entry) && entry['symbol'] === SYMBOL);
  if (matches.length !== 1) return matches.length ? 'CONTRACT_MISMATCH' : 'CONTRACT_NOT_FOUND';
  const entry = matches[0] as Record<string, unknown>;
  for (const field of ['pair', 'baseAsset', 'quoteAsset', 'marginAsset', 'contractType'] as const) {
    if (entry[field] !== CONTRACT[field]) return 'CONTRACT_MISMATCH';
  }
  return entry['status'] === CONTRACT.status ? null : 'CONTRACT_INACTIVE';
}

// Binance kline row: [openTime, open, high, low, close, volume, closeTime, quoteVolume, trades,
// takerBuyBase, takerBuyQuote, ignore]. Prices and volumes are decimal strings. Price relationships
// are checked on exact decimal units before Number conversion can merge distinct values.
function kline(row: unknown): { candle: Candle; issues: Code[] } | null {
  if (!Array.isArray(row) || row.length !== 12) return null;
  const [open, o, h, l, c, base, closeTime, quote] = row as unknown[];
  if (!timestamp(open) || !timestamp(closeTime)) return null;
  const values = [o, h, l, c, base, quote];
  if (!values.every(decimal)) return null;
  const [exactOpen, exactHigh, exactLow, exactClose] = values.slice(0, 4).map(units) as bigint[];
  const issues: Code[] = [];
  if ([exactOpen!, exactHigh!, exactLow!, exactClose!].some((price) => price <= 0n))
    issues.push('NON_POSITIVE_PRICE');
  if (exactHigh! < exactLow!) issues.push('HIGH_BELOW_LOW');
  if (exactOpen! < exactLow! || exactOpen! > exactHigh!) issues.push('OPEN_OUTSIDE_RANGE');
  if (exactClose! < exactLow! || exactClose! > exactHigh!) issues.push('CLOSE_OUTSIDE_RANGE');
  const [openPrice, high, low, close, baseVolume, quoteVolume] = values.map(Number) as number[];
  return {
    candle: {
      timestamp: open,
      closeTime,
      open: openPrice!,
      high: high!,
      low: low!,
      close: close!,
      baseVolume: baseVolume!,
      quoteVolume: quoteVolume!,
    },
    issues,
  };
}

/** Exactly the WINDOW closed candles before `boundary`, as delivered, or null with diagnostics. */
function klines(body: unknown, interval: number, boundary: number, note: Note): Candle[] | null {
  if (body === undefined) return null;
  if (!Array.isArray(body)) {
    note('MALFORMED_RESPONSE');
    return null;
  }
  const first = boundary - WINDOW * interval;
  const candles: Candle[] = [];
  const seen = new Set<number>();
  let previous = -Infinity;
  let rejected = false;
  const reject = (code: Code, index: number) => {
    note(code, index);
    rejected = true;
  };
  for (const [index, row] of body.entries()) {
    const parsed = kline(row);
    if (!parsed) {
      reject('MALFORMED_CANDLE', index);
      continue;
    }
    const { candle, issues } = parsed;
    const { timestamp: open, closeTime } = candle;
    if (open >= boundary || closeTime >= boundary) reject('FUTURE_CANDLE', index);
    else if (open < first || open % interval !== 0 || closeTime !== open + interval - 1)
      reject('UNEXPECTED_CANDLE', index);
    if (seen.has(open)) reject('DUPLICATE_CANDLE', index);
    else if (open < previous) reject('CANDLE_OUT_OF_ORDER', index);
    seen.add(open);
    previous = open;
    for (const issue of issues) reject(issue, index);
    candles.push(candle);
  }
  if (rejected) return null;
  // Every row is now an aligned closed candle in strictly ascending order: any shortfall is a gap.
  const gap = Array.from({ length: WINDOW }, (_, i) => first + i * interval).findIndex(
    (open, i) => candles[i]?.timestamp !== open,
  );
  if (gap !== -1) {
    note('MISSING_CANDLE', gap);
    return null;
  }
  return candles;
}

// Both symbols were verified on receipt; a mismatch there is fatal.
function liquidity(
  book: unknown,
  ticker: unknown,
  observation: number,
  note: (code: Code, component: Component) => void,
): Liquidity | null {
  let usable = book !== undefined && ticker !== undefined;
  const bad = (code: Code, component: Component) => {
    note(code, component);
    usable = false;
  };
  const age = (time: number, limit: number, component: Component, kind: 'QUOTE' | 'TICKER') => {
    if (time > observation) bad(`FUTURE_${kind}`, component);
    else if (observation - time > limit) bad(`STALE_${kind}`, component);
  };
  if (book !== undefined) {
    if (!record(book) || !timestamp(book['time'])) bad('MALFORMED_RESPONSE', 'bookTicker');
    else {
      const { bidPrice, askPrice } = book;
      if (!decimal(bidPrice) || !decimal(askPrice) || !units(bidPrice) || !units(askPrice))
        bad('INVALID_BOOK', 'bookTicker');
      else if (units(askPrice) < units(bidPrice)) bad('CROSSED_BOOK', 'bookTicker');
      age(book['time'], PARAMETERS.maxQuoteAgeMs, 'bookTicker', 'QUOTE');
    }
  }
  if (ticker !== undefined) {
    if (!record(ticker) || !timestamp(ticker['closeTime']) || !decimal(ticker['quoteVolume']))
      bad('MALFORMED_RESPONSE', 'ticker24hr');
    else age(ticker['closeTime'], PARAMETERS.maxTickerAgeMs, 'ticker24hr', 'TICKER');
  }
  if (!usable) return null;
  const quote = book as Record<string, string | number>;
  const day = ticker as Record<string, string | number>;
  return {
    bid: quote['bidPrice'] as string,
    ask: quote['askPrice'] as string,
    quoteVolume24h: day['quoteVolume'] as string,
    quoteTime: quote['time'] as number,
    tickerTime: day['closeTime'] as number,
  };
}

/**
 * One sequential BTCUSDT capture bracketed by exchange server time: time, exchangeInfo, klines for
 * 15m/1h/4h/1d, bookTicker, 24h ticker, time. No retries, redirects or fallback providers.
 */
export async function captureBtcusdtSnapshot({
  transport,
  monotonicNow = () => performance.now(),
}: {
  transport: MockTransport;
  monotonicNow?: () => number;
}) {
  const snapshot = {
    schemaVersion: B2_SCHEMA_VERSION,
    provider: PROVIDER,
    captureMode: 'mock' as const,
    ...(await runCapture(transport, monotonicNow, 'mock')),
  };
  return { ...snapshot, snapshotSha256: await webSha256(stableSerialize(snapshot)) };
}

/** A transport the capture sequence can drive: the B2.1 mock, or B2.2's for live capture only. */
export type CaptureTransport = {
  kind: string;
  request(request: MockRequest): Promise<MockResponse | undefined>;
};

/**
 * Internal: the capture sequence over one transport, which must be of `expectedKind`. Only
 * captureBtcusdtSnapshot and binanceLiveCapture.ts call it; each adds its own header and digest.
 */
export async function runCapture(
  transport: CaptureTransport,
  monotonicNow: () => number,
  expectedKind: 'mock' | 'binance-public-rest',
) {
  const diagnostics: Diagnostic[] = [];
  const snapshot = {
    outcome: 'complete' as 'complete' | 'partial' | 'failed',
    contract: null as typeof CONTRACT | null,
    acquisitionStartServerTime: null as number | null,
    observationServerTime: null as number | null,
    candles: null as Record<Timeframe, Candle[] | null> | null,
    liquidity: null as Liquidity | null,
    diagnostics,
  };
  const note = (code: Code, component: Component, index?: number) => {
    diagnostics.push(index === undefined ? { code, component } : { code, component, index });
  };
  const fail = (code: Code, component: Component): never => {
    note(code, component);
    throw FAILED;
  };
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (transport?.kind !== expectedKind) fail('LIVE_TRANSPORT_FORBIDDEN', 'transport');
    // Every monotonic reading must be finite and non-decreasing, or the deadline cannot be trusted.
    let last = -Infinity;
    const read = (component: Component) => {
      let now = Number.NaN;
      try {
        now = monotonicNow();
      } catch {
        // An unreadable clock is an invalid clock.
      }
      if (!Number.isFinite(now) || now < last) fail('INVALID_MONOTONIC_CLOCK', component);
      last = now;
      return now;
    };
    const started = read('time:start');
    // The timer bounds pending transport operations; the monotonic check bounds the aggregate.
    let timedOut = false;
    const expired = new Promise<typeof FAILED>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve(FAILED);
      }, DEADLINE_MS);
    });
    const overdue = (component: Component) => read(component) - started >= DEADLINE_MS || timedOut;
    // Returns the parsed body, or undefined once a missing or malformed body has been noted.
    const get = async (
      component: Component,
      path: Endpoint,
      query: Record<string, string> = {},
    ) => {
      if (overdue(component)) fail('DEADLINE_EXCEEDED', component);
      let response: MockResponse | undefined | typeof FAILED;
      try {
        response = await Promise.race([
          Promise.resolve().then(() =>
            transport.request({ path, query, signal: controller.signal }),
          ),
          expired,
        ]);
      } catch {
        return fail('TRANSPORT_ERROR', component);
      }
      if (response === FAILED || overdue(component)) fail('DEADLINE_EXCEEDED', component);
      if (!record(response) || !Number.isSafeInteger(response['status'])) {
        note('MISSING_RESPONSE', component);
        return undefined;
      }
      const { status, body } = response as MockResponse;
      if (status === 418) fail('HTTP_418', component);
      if (status === 429) fail('HTTP_429', component);
      if (status >= 300 && status < 400) fail('HTTP_REDIRECT', component);
      if (status >= 400 && status < 500) fail('HTTP_4XX', component);
      if (status >= 500 && status < 600) fail('HTTP_5XX', component);
      if (status !== 200) fail('HTTP_STATUS_UNEXPECTED', component);
      if (typeof body !== 'string' || body === '') {
        note('MISSING_RESPONSE', component);
        return undefined;
      }
      try {
        return JSON.parse(body) as unknown;
      } catch {
        note('MALFORMED_RESPONSE', component);
        return undefined;
      }
    };
    const serverTime = (component: Component, body: unknown) => {
      if (body === undefined) throw FAILED;
      const time = record(body) ? body['serverTime'] : undefined;
      return timestamp(time) ? time : fail('INVALID_SERVER_TIME', component);
    };

    const start = serverTime('time:start', await get('time:start', '/fapi/v1/time'));
    snapshot.acquisitionStartServerTime = start;
    // exchangeInfo.serverTime is not used: it can lag the exchange clock by hours.
    const exchange = await get('exchangeInfo', '/fapi/v1/exchangeInfo');
    if (exchange === undefined) throw FAILED;
    const issue = contractIssue(exchange);
    if (issue) fail(issue, 'exchangeInfo');
    snapshot.contract = { ...CONTRACT };

    const boundary = (time: number, timeframe: Timeframe) =>
      Math.floor(time / INTERVALS[timeframe]) * INTERVALS[timeframe];
    const candles = {} as Record<Timeframe, Candle[] | null>;
    for (const timeframe of TIMEFRAMES) {
      const component = `klines:${timeframe}` as const;
      const interval = INTERVALS[timeframe];
      const end = boundary(start, timeframe);
      const body = await get(component, '/fapi/v1/klines', {
        symbol: SYMBOL,
        interval: BINANCE_INTERVAL[timeframe],
        startTime: String(end - WINDOW * interval),
        endTime: String(end - 1),
        limit: String(WINDOW),
      });
      candles[timeframe] = klines(body, interval, end, (code, index) =>
        note(code, component, index),
      );
    }
    // A response naming another symbol is an integrity failure, not missing data.
    const identified = (component: 'bookTicker' | 'ticker24hr', body: unknown) =>
      record(body) && body['symbol'] !== SYMBOL ? fail('SYMBOL_MISMATCH', component) : body;
    const book = identified(
      'bookTicker',
      await get('bookTicker', '/fapi/v1/ticker/bookTicker', { symbol: SYMBOL }),
    );
    const ticker = identified(
      'ticker24hr',
      await get('ticker24hr', '/fapi/v1/ticker/24hr', { symbol: SYMBOL }),
    );
    const observation = serverTime('time:end', await get('time:end', '/fapi/v1/time'));
    snapshot.observationServerTime = observation;
    if (observation < start) fail('SERVER_TIME_REGRESSED', 'time:end');
    // The exchange clock may not span more than the approved capture budget either.
    if (observation - start > DEADLINE_MS) fail('SERVER_TIME_SPAN_EXCEEDED', 'time:end');
    const changed = TIMEFRAMES.filter((t) => boundary(observation, t) !== boundary(start, t));
    for (const timeframe of changed) note('BOUNDARY_CHANGED', `klines:${timeframe}`);
    if (changed.length) throw FAILED;

    const market = liquidity(book, ticker, observation, note);
    if (market === null && TIMEFRAMES.every((timeframe) => candles[timeframe] === null))
      fail('NO_USABLE_MARKET_DATA', 'snapshot');
    if (overdue('snapshot')) fail('DEADLINE_EXCEEDED', 'snapshot');
    snapshot.candles = candles;
    snapshot.liquidity = market;
    snapshot.outcome = diagnostics.length ? 'partial' : 'complete';
  } catch (error) {
    if (error !== FAILED) throw error;
    snapshot.outcome = 'failed';
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  const rank = ({ code, component, index }: Diagnostic) => {
    const fatal =
      CODES.indexOf(code) <= LAST_FATAL_CODE ||
      component.startsWith('time:') ||
      component === 'exchangeInfo';
    return [fatal ? 0 : 1, CODES.indexOf(code), COMPONENTS.indexOf(component), index ?? -1];
  };
  diagnostics.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]! || x[3]! - y[3]!;
  });
  return snapshot;
}

export type B2Snapshot = Awaited<ReturnType<typeof captureBtcusdtSnapshot>>;
