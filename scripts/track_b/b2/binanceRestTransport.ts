import { SYMBOL, type MockRequest, type MockResponse } from './binanceAdapter.ts';

// B2.2 public REST transport for Binance USDⓈ-M Futures. Each call sends one unsigned GET, through
// an injected fetch, to an exact allowlist of the public endpoints and parameters that the B2.1
// adapter requests. It never retries, follows a redirect, sends a credential or header, or falls
// back to another provider. It reads at most a fixed number of bytes per endpoint, and every call
// settles once its caller aborts or REQUEST_TIMEOUT_MS passes, whatever the fetch does. Because it
// can reach the network, it is not a MockTransport: the B2.1 adapter rejects it with
// LIVE_TRANSPORT_FORBIDDEN. Live capture needs a separately approved stage.

export const FAPI_ORIGIN = 'https://fapi.binance.com';
export const TRANSPORT_KIND = 'binance-public-rest';
/** No call outlives this, including the body read. */
export const REQUEST_TIMEOUT_MS = 10_000;
const KLINE_LIMIT = 21;
const MILLISECONDS = /^[1-9]\d{0,15}$/;

type Query = Record<string, string>;
type Rule = Readonly<{
  keys: readonly string[];
  maxBytes: number;
  valid: (query: Query) => boolean;
}>;

// Frozen, prototype-free tables that no other module can reach: nothing can change them at
// runtime, and an inherited name such as `constructor` matches nothing.
const table = <T>(entries: Record<string, T>): Readonly<Record<string, T>> =>
  Object.freeze(Object.assign(Object.create(null) as Record<string, T>, entries));
const rule = (keys: string[], maxBytes: number, valid: (query: Query) => boolean): Rule =>
  Object.freeze({ keys: Object.freeze(keys), maxBytes, valid });

const KLINE_STEP_MS = table({
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
});
const btcusdt = (query: Query) => query['symbol'] === SYMBOL;
// Exactly the 21 closed candles B2.1 asks for. Both times must be canonical safe integers, so
// their difference is exact and no rounded sum can pass for the window's end.
const klines = ({ symbol, interval = '', startTime = '', endTime = '', limit }: Query) => {
  const step = KLINE_STEP_MS[interval];
  const [start, end] = [Number(startTime), Number(endTime)];
  return (
    symbol === SYMBOL &&
    step !== undefined &&
    limit === String(KLINE_LIMIT) &&
    MILLISECONDS.test(startTime) &&
    MILLISECONDS.test(endTime) &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start % step === 0 &&
    end - start === KLINE_LIMIT * step - 1
  );
};

/** Path -> parameter names in URL order, response byte cap and value check. Nothing else is sent. */
const RULES = table({
  '/fapi/v1/time': rule([], 16 * 1024, () => true),
  // ponytail: the exchangeInfo cap is a generous bound, not a measured live size.
  '/fapi/v1/exchangeInfo': rule([], 8 * 1024 * 1024, () => true),
  '/fapi/v1/klines': rule(
    ['symbol', 'interval', 'startTime', 'endTime', 'limit'],
    64 * 1024,
    klines,
  ),
  '/fapi/v1/ticker/bookTicker': rule(['symbol'], 16 * 1024, btcusdt),
  '/fapi/v1/ticker/24hr': rule(['symbol'], 16 * 1024, btcusdt),
});
const REQUEST_KEYS = Object.freeze(['path', 'query', 'signal']);

// Unsigned, cookie-free, uncached and never redirected. No header is set, so no API key is sent.
const REQUEST_INIT = Object.freeze({
  method: 'GET',
  credentials: 'omit',
  cache: 'no-store',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const satisfies RequestInit);

export type RestTransportErrorCode =
  | 'REQUEST_NOT_ALLOWED'
  | 'ENDPOINT_NOT_ALLOWED'
  | 'QUERY_NOT_ALLOWED'
  | 'URL_NOT_ALLOWED'
  | 'ABORTED'
  | 'TIMEOUT'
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

/**
 * A copy of exactly the own, enumerable data properties `keys` of a plain object, or null. Any other
 * own key, symbol or non-enumerable ones included, a missing, inherited or non-enumerable required
 * key, and a getter all fail. Each value is read once, so what is checked is what is sent.
 */
function exactly(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  // With the count equal, every expected key being an own property means there is no other key.
  if (Reflect.ownKeys(value).length !== keys.length) return null;
  const copy = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return null;
    copy[key] = descriptor.value;
  }
  return copy;
}

/** Checks one request against the allowlist and returns the only URL it may reach. */
function allow(request: unknown) {
  const sent = exactly(request, REQUEST_KEYS);
  const signal = sent?.['signal'];
  if (!sent || !(signal instanceof AbortSignal))
    throw new RestTransportError('REQUEST_NOT_ALLOWED');
  const path = sent['path'];
  const rule = typeof path === 'string' ? RULES[path] : undefined;
  if (typeof path !== 'string' || !rule) throw new RestTransportError('ENDPOINT_NOT_ALLOWED');
  const params = exactly(sent['query'], rule.keys);
  if (!params || !rule.keys.every((key) => typeof params[key] === 'string'))
    throw new RestTransportError('QUERY_NOT_ALLOWED');
  if (!rule.valid(params as Query)) throw new RestTransportError('QUERY_NOT_ALLOWED');
  const url = new URL(path, FAPI_ORIGIN);
  for (const key of rule.keys) url.searchParams.set(key, params[key] as string);
  // The last check reads the URL that will be fetched: the official host and the allowlisted path.
  if (
    url.origin !== FAPI_ORIGIN ||
    url.pathname !== path ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new RestTransportError('URL_NOT_ALLOWED');
  return { url: url.href, signal, maxBytes: rule.maxBytes };
}

// The source's own cancel is never awaited, so it cannot hold a call open.
const discard = (response: Response) => void response.body?.cancel().catch(() => undefined);

// Request metadata the caller may record. Only plain decimal counts are kept: anything else, such as
// an HTTP-date Retry-After, is dropped and treated as missing.
const COUNT = /^\d{1,9}$/;
/** Retry-After beyond nine digits still asks to wait at least this long. */
const LONGEST_RETRY_AFTER = 999_999_999;
function headerMeta(
  headers: Headers,
): Pick<RestResponse, 'usedWeight1m' | 'retryAfterSeconds' | 'retryAfterUnparsed'> {
  const weight = headers.get('x-mbx-used-weight-1m');
  const retry = headers.get('retry-after');
  // Only a count of seconds is understood. An HTTP date, or anything else, is reported as present
  // but unparsed, so that the caller can wait conservatively instead of not at all.
  let retryAfter = {};
  if (retry !== null && /^\d+$/.test(retry))
    retryAfter = { retryAfterSeconds: COUNT.test(retry) ? Number(retry) : LONGEST_RETRY_AFTER };
  else if (retry !== null) retryAfter = { retryAfterUnparsed: true };
  return {
    ...(weight !== null && COUNT.test(weight) ? { usedWeight1m: Number(weight) } : {}),
    ...retryAfter,
  };
}

/**
 * The whole body as strict UTF-8 within `maxBytes`. Every way out cancels what is left unread and
 * releases the reader.
 */
async function readBounded(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  stopped: () => RestTransportError,
) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    discard(response);
    throw new RestTransportError('RESPONSE_TOO_LARGE');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let finished = false;
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      // A read ended by the abort's cancel reports `done`: never return that shortened body.
      if (signal.aborted) throw stopped();
      if (done) {
        finished = true;
        return text + decoder.decode();
      }
      size += value.byteLength;
      if (size > maxBytes) throw new RestTransportError('RESPONSE_TOO_LARGE');
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (error instanceof RestTransportError) throw error;
    throw signal.aborted ? stopped() : new RestTransportError('BODY_UNREADABLE', { cause: error });
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!finished) cancel();
    reader.releaseLock();
  }
}

/** What the transport calls: the platform fetch fits, and so does an in-memory test double. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The adapter's response, plus Binance's used-weight and Retry-After counts when present. */
export type RestResponse = MockResponse & {
  usedWeight1m?: number;
  retryAfterSeconds?: number;
  /** A Retry-After header was sent, but not as a count of seconds. */
  retryAfterUnparsed?: true;
};

export type PublicRestTransport = Readonly<{
  kind: typeof TRANSPORT_KIND;
  request(request: MockRequest): Promise<RestResponse>;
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
    async request(request: MockRequest): Promise<RestResponse> {
      const { url, signal: caller, maxBytes } = allow(request);
      if (caller.aborted) throw new RestTransportError('ABORTED');
      // One signal covers the fetch and the body read: the caller's abort or the timeout raises it.
      const controller = new AbortController();
      const { signal } = controller;
      let reason: 'ABORTED' | 'TIMEOUT' = 'ABORTED';
      const halt = (code: typeof reason) => {
        if (signal.aborted) return;
        reason = code;
        controller.abort();
      };
      const stopped = () => new RestTransportError(reason);
      const onAbort = () => halt('ABORTED');
      caller.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => halt('TIMEOUT'), REQUEST_TIMEOUT_MS);
      const halted = new Promise<never>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(stopped()), { once: true }),
      );
      try {
        // A fetch that ignores the signal cannot hold the call: the race ends on the abort, and a
        // response that only arrives afterwards has its body cancelled unread.
        const pending = (async () => fetch(url, { ...REQUEST_INIT, signal }))();
        pending.then(
          (late) => {
            if (signal.aborted && late instanceof Response) discard(late);
          },
          () => undefined,
        );
        let response: unknown;
        try {
          response = await Promise.race([pending, halted]);
        } catch (cause) {
          // The abort always settles the race first, so any other rejection is the fetch's own.
          if (cause instanceof RestTransportError) throw cause;
          throw new RestTransportError('FETCH_FAILED', { cause });
        }
        if (!(response instanceof Response)) throw new RestTransportError('FETCH_FAILED');
        if (signal.aborted) {
          discard(response);
          throw stopped();
        }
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
          return { status, ...headerMeta(response.headers) };
        }
        const body = await readBounded(response, maxBytes, signal, stopped);
        // An abort that lands while the read completes still wins: never return after it.
        if (signal.aborted) throw stopped();
        return { status, body, ...headerMeta(response.headers) };
      } finally {
        clearTimeout(timer);
        caller.removeEventListener('abort', onAbort);
      }
    },
  });
}
