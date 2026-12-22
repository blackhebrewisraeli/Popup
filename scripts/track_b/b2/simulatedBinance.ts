import { vi } from 'vitest';
import { INTERVALS } from '../ws05/analysis.ts';
import type { Fetch } from './binanceRestTransport.ts';

// Test-only. Simulated responses served through an injected fetch: the WS05 synthetic epoch
// (2030-01-01T00:02:00Z) and round prices. Nothing here is market data, and no release ships it.
export const T0 = 1_893_456_120_000;
const STEP = {
  '15m': INTERVALS['15m'],
  '1h': INTERVALS['1h'],
  '4h': INTERVALS['4h'],
  '1d': INTERVALS['1D'],
};
type Interval = keyof typeof STEP;

const row = (open: number, step: number) => [
  open,
  '50000.0',
  '50010.0',
  '49990.0',
  '50005.0',
  '12.5',
  open + step - 1,
  '625000.0',
  100,
  '6.0',
  '300000.0',
  '0',
];
const series = (interval: Interval) => {
  const step = STEP[interval];
  const boundary = Math.floor(T0 / step) * step;
  return Array.from({ length: 21 }, (_, i) => row(boundary - (21 - i) * step, step));
};
const listing = {
  symbol: 'BTCUSDT',
  pair: 'BTCUSDT',
  contractType: 'PERPETUAL',
  status: 'TRADING',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  marginAsset: 'USDT',
};

export type Served = { status?: number; body?: unknown; headers?: Record<string, string> };
export type Route = 'time' | 'exchangeInfo' | Interval | 'bookTicker' | 'ticker24hr';

function routeOf(url: URL, timeCalls: number): Route | 'time:end' {
  if (url.pathname === '/fapi/v1/time') return timeCalls ? 'time:end' : 'time';
  if (url.pathname === '/fapi/v1/exchangeInfo') return 'exchangeInfo';
  if (url.pathname === '/fapi/v1/klines') return url.searchParams.get('interval') as Interval;
  return url.pathname.endsWith('bookTicker') ? 'bookTicker' : 'ticker24hr';
}

function body(route: Route | 'time:end'): unknown {
  switch (route) {
    case 'time':
      return { serverTime: T0 };
    case 'time:end':
      return { serverTime: T0 + 1_000 };
    case 'exchangeInfo':
      return { timezone: 'UTC', serverTime: T0, symbols: [listing] };
    case 'bookTicker':
      return {
        symbol: 'BTCUSDT',
        bidPrice: '50004.9',
        bidQty: '1.000',
        askPrice: '50005.0',
        askQty: '1.000',
        time: T0 + 500,
        lastUpdateId: 1,
      };
    case 'ticker24hr':
      return {
        symbol: 'BTCUSDT',
        lastPrice: '50005.0',
        quoteVolume: '2500000000.00',
        openTime: T0 - 86_400_000 + 1_000,
        closeTime: T0,
      };
    default:
      return series(route);
  }
}

/** A fetch serving the nine simulated responses; `override` replaces any one of them. */
export function simulated(override: Partial<Record<Route | 'time:end', Served>> = {}) {
  let timeCalls = 0;
  let weight = 0;
  return vi.fn<Fetch>(async (url) => {
    const route = routeOf(new URL(url), timeCalls);
    if (route === 'time' || route === 'time:end') timeCalls += 1;
    weight += route === 'bookTicker' ? 40 : 1;
    const served = override[route] ?? {};
    return new Response(JSON.stringify(served.body ?? body(route)), {
      status: served.status ?? 200,
      headers: { 'x-mbx-used-weight-1m': String(weight), ...served.headers },
    });
  });
}

/** A monotonic clock that advances one millisecond per reading. */
export const clock = () => {
  let t = 0;
  return () => (t += 1);
};
