import { SYMBOL, type MockRequest, type MockResponse } from './binanceAdapter.ts';

// B2.2 public REST transport for Binance USDⓈ-M Futures. Each call sends one unsigned GET, through
// an injected fetch, to an exact allowlist of the public endpoints and parameters that the B2.1
// adapter requests. It never retries, follows a redirect, sends a credential or header, or falls
// back to another provider, and it reads at most a fixed number of bytes per endpoint. Because it
// can reach the network, it is not a MockTransport: the B2.1 adapter rejects it with
// LIVE_TRANSPORT_FORBIDDEN. Live capture needs a separately approved stage.

export const FAPI_ORIGIN = 'https://fapi.binance.com';
export const TRANSPORT_KIND = 'binance-public-rest';
const KLINE_LIMIT = 21;
const KLINE_STEP_MS = new Map([
  ['15m', 900_000],
  ['1h', 3_600_000],
  ['4h', 14_400_000],
  ['1d', 86_400_000],
]);
const MILLISECONDS = /^[1-9]\d{0,15}$/;

type Query = Record<string, string>;
type Rule = { keys: string[]; maxBytes: number; valid: (query: Query) => boolean };
const none = () => true;
const btcusdt = (query: Query) => query['symbol'] === SYMBOL;
// Exactly the 21 closed candles B2.1 asks for: an aligned start and the end that matches it.
const klines = ({ symbol, interval = '', startTime = '', endTime, limit }: Query) => {
  const step = KLINE_STEP_MS.get(interval);
  if (symbol !== SYMBOL || !step || limit !== String(KLINE_LIMIT)) return false;
  const start = Number(startTime);
  return (
    MILLISECONDS.test(startTime) &&
    Number.isSafeInteger(start) &&
    start % step === 0 &&
    endTime === String(start + KLINE_LIMIT * step - 1)
  );
};

/** Path -> parameter names in URL order, response byte cap and value check. Nothing else is sent. */
export const ALLOWLIST: ReadonlyMap<string, Rule> = new Map([
  ['/fapi/v1/time', { keys: [], maxBytes: 16 * 1024, valid: none }],
  // ponytail: the exchangeInfo cap is a generous bound, not a measured live size.
  ['/fapi/v1/exchangeInfo', { keys: [], maxBytes: 8 * 1024 * 1024, valid: none }],
  [
    '/fapi/v1/klines',
    {
      keys: ['symbol', 'interval', 'startTime', 'endTime', 'limit'],
      maxBytes: 64 * 1024,
      valid: klines,
    },
  ],
  ['/fapi/v1/ticker/bookTicker', { keys: ['symbol'], maxBytes: 16 * 1024, valid: btcusdt }],
  ['/fapi/v1/ticker/24hr', { keys: ['symbol'], maxBytes: 16 * 1024, valid: btcusdt }],
]);

// Unsigned, cookie-free, uncached and never redirected. No header is set, so no API key is sent.
const REQUEST_INIT = {
  method: 'GET',
  credentials: 'omit',
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const satisfies RequestInit;

export type RestTransportErrorCode =
  | 'REQUEST_NOT_ALLOWED'
  | 'ENDPOINT_NOT_ALLOWED'
  | 'QUERY_NOT_ALLOWED'
  | 'ABORTED'
  | 'FETCH_FAILED'
  | 'REDIRECT_REJECTED'
  | 'RESPONSE_TOO_LARGE'
  | 'BODY_UNREADABLE';

export class RestTransportError extends Error {
  readonly code: RestTransportErrorCode;
  constructor(code: RestTransportErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = 'RestTransportError';
    this.code = code;
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const sameKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).sort().join() === [...keys].sort().join();

/** Checks one request against the allowlist and returns the only URL it may reach. */
function allow(request: unknown) {
  if (!record(request) || !sameKeys(request, ['path', 'query', 'signal']))
    throw new RestTransportError('REQUEST_NOT_ALLOWED');
  const { path, query, signal } = request;
  if (!(signal instanceof AbortSignal)) throw new RestTransportError('REQUEST_NOT_ALLOWED');
  const rule = typeof path === 'string' ? ALLOWLIST.get(path) : undefined;
  if (!rule) throw new RestTransportError('ENDPOINT_NOT_ALLOWED');
  if (!record(query) || !sameKeys(query, rule.keys))
    throw new RestTransportError('QUERY_NOT_ALLOWED');
  // Read each value once, so what is checked is what is sent.
  const values = rule.keys.map((key) => [key, query[key]] as const);
  const params = Object.fromEntries(values) as Query;
  if (!values.every(([, value]) => typeof value === 'string') || !rule.valid(params))
    throw new RestTransportError('QUERY_NOT_ALLOWED');
  const url = new URL(path as string, FAPI_ORIGIN);
  for (const [key, value] of values) url.searchParams.set(key, value as string);
  return { url: url.href, signal, maxBytes: rule.maxBytes };
}

const discard = (response: Response) => void response.body?.cancel().catch(() => undefined);

/** The whole body as strict UTF-8, or an error once it passes `maxBytes` or the signal aborts. */
async function readBounded(response: Response, maxBytes: number, signal: AbortSignal) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    discard(response);
    throw new RestTransportError('RESPONSE_TOO_LARGE');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const stop = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', stop, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      // A read cancelled by an abort ends as `done`: never return that truncated body.
      if (signal.aborted) throw new RestTransportError('ABORTED');
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) {
        stop();
        throw new RestTransportError('RESPONSE_TOO_LARGE');
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof RestTransportError) throw error;
    throw new RestTransportError(signal.aborted ? 'ABORTED' : 'BODY_UNREADABLE', { cause: error });
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** What the transport calls: the platform fetch fits, and so does an in-memory test double. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type PublicRestTransport = Readonly<{
  kind: typeof TRANSPORT_KIND;
  request(request: MockRequest): Promise<MockResponse>;
}>;

/**
 * The fetch is required: this module never reaches the global one. Statuses other than 200 are
 * returned without their body for the adapter to classify; every rejection throws a
 * RestTransportError, which the adapter would record as TRANSPORT_ERROR.
 */
export function createBinancePublicRestTransport({ fetch }: { fetch: Fetch }): PublicRestTransport {
  if (typeof fetch !== 'function') throw new TypeError('An injected fetch is required.');
  return Object.freeze({
    kind: TRANSPORT_KIND,
    async request(request: MockRequest): Promise<MockResponse> {
      const { url, signal, maxBytes } = allow(request);
      if (signal.aborted) throw new RestTransportError('ABORTED');
      let response: unknown;
      try {
        response = await fetch(url, { ...REQUEST_INIT, signal });
      } catch (cause) {
        throw new RestTransportError(signal.aborted ? 'ABORTED' : 'FETCH_FAILED', { cause });
      }
      if (!(response instanceof Response)) throw new RestTransportError('FETCH_FAILED');
      const { status, redirected, type, url: from } = response;
      if (
        redirected ||
        type === 'opaqueredirect' ||
        (status >= 300 && status < 400) ||
        (from && from !== url)
      ) {
        discard(response);
        throw new RestTransportError('REDIRECT_REJECTED');
      }
      if (status !== 200) {
        discard(response);
        return { status };
      }
      return { status, body: await readBounded(response, maxBytes, signal) };
    },
  });
}
