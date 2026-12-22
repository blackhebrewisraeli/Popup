import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  captureBtcusdtSnapshot,
  CONTRACT,
  type MockRequest,
  type MockTransport,
} from './binanceAdapter.ts';
import {
  ALLOWLIST,
  createBinancePublicRestTransport,
  FAPI_ORIGIN,
  RestTransportError,
  TRANSPORT_KIND,
} from './binanceRestTransport.ts';

// Every response is an in-memory Response from an injected fetch: nothing here reaches Binance,
// and offline.setup.ts fails any test that touches the global fetch or opens a socket.
const T0 = 1_893_456_120_000;
const STEPS = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
const klineQuery = (interval: keyof typeof STEPS, time = T0) => {
  const end = Math.floor(time / STEPS[interval]) * STEPS[interval];
  return {
    symbol: 'BTCUSDT',
    interval,
    startTime: String(end - 21 * STEPS[interval]),
    endTime: String(end - 1),
    limit: '21',
  };
};
const shifted = (query: Record<string, string>, by: number) => ({
  ...query,
  startTime: String(Number(query['startTime']) + by),
  endTime: String(Number(query['endTime']) + by),
});
const VALID: Record<string, Record<string, string>> = {
  '/fapi/v1/time': {},
  '/fapi/v1/exchangeInfo': {},
  '/fapi/v1/klines': klineQuery('1h'),
  '/fapi/v1/ticker/bookTicker': { symbol: 'BTCUSDT' },
  '/fapi/v1/ticker/24hr': { symbol: 'BTCUSDT' },
};
const bytes = (text: string) => new TextEncoder().encode(text);

type Reply = (url: string, init: RequestInit) => unknown;
const setup = (reply: Reply = () => new Response('{}')) => {
  const fetch = vi.fn(async (url: string, init: RequestInit) => reply(url, init) as Response);
  return { fetch, transport: createBinancePublicRestTransport({ fetch }) };
};
const request = (path: unknown, query: unknown = {}, signal = new AbortController().signal) =>
  ({ path, query, signal }) as MockRequest;
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: unknown) => (error instanceof RestTransportError ? error.code : String(error)),
  );
const chunks = (parts: Uint8Array[], cancel = vi.fn()) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
    cancel,
  });

describe('identity and the B2.1 boundary', () => {
  it('is frozen, never claims to be a mock and needs an injected fetch', () => {
    const { transport } = setup();
    expect(transport.kind).toBe(TRANSPORT_KIND);
    expect(transport.kind).not.toBe('mock');
    expect(Object.isFrozen(transport)).toBe(true);
    expect(() => createBinancePublicRestTransport({} as never)).toThrow(TypeError);
  });

  it('is refused by the mock-only adapter before any request', async () => {
    const { fetch, transport } = setup();
    // @ts-expect-error a live-capable transport is not a MockTransport
    const snapshot = await captureBtcusdtSnapshot({ transport });
    expect(snapshot.outcome).toBe('failed');
    expect(snapshot.diagnostics).toEqual([
      { code: 'LIVE_TRANSPORT_FORBIDDEN', component: 'transport' },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('allowlist', () => {
  it('sends every request B2.1 issues as an unsigned GET to the official host', async () => {
    const issued: MockRequest[] = [];
    const recorder: MockTransport = {
      kind: 'mock',
      async request(sent) {
        issued.push(sent);
        if (sent.path === '/fapi/v1/time')
          return { status: 200, body: JSON.stringify({ serverTime: T0 }) };
        if (sent.path === '/fapi/v1/exchangeInfo')
          return { status: 200, body: JSON.stringify({ symbols: [CONTRACT] }) };
        return { status: 200 };
      },
    };
    await captureBtcusdtSnapshot({ transport: recorder });
    expect(issued).toHaveLength(9);

    const { fetch, transport } = setup();
    const replayed = issued.map((sent) => ({ ...sent, signal: new AbortController().signal }));
    for (const sent of replayed)
      await expect(transport.request(sent)).resolves.toEqual({ status: 200, body: '{}' });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${FAPI_ORIGIN}/fapi/v1/time`,
      `${FAPI_ORIGIN}/fapi/v1/exchangeInfo`,
      ...(['15m', '1h', '4h', '1d'] as const).map(
        (interval) => `${FAPI_ORIGIN}/fapi/v1/klines?${new URLSearchParams(klineQuery(interval))}`,
      ),
      `${FAPI_ORIGIN}/fapi/v1/ticker/bookTicker?symbol=BTCUSDT`,
      `${FAPI_ORIGIN}/fapi/v1/ticker/24hr?symbol=BTCUSDT`,
      `${FAPI_ORIGIN}/fapi/v1/time`,
    ]);
    for (const [index, [url, init]] of fetch.mock.calls.entries()) {
      expect(url.startsWith('https://fapi.binance.com/fapi/v1/')).toBe(true);
      const { signal, ...rest } = init;
      expect(rest).toStrictEqual({
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      expect(signal).toBe(replayed[index]!.signal);
    }
  });

  it.each<unknown>([
    '/fapi/v1/order',
    '/fapi/v2/account',
    '/fapi/v1/listenKey',
    '/fapi/v1/premiumIndex',
    '/api/v3/time',
    '/fapi/v1/time/',
    '/FAPI/V1/TIME',
    '/fapi/v1/../v2/account',
    '//evil.example/fapi/v1/time',
    'https://evil.example/fapi/v1/time',
    'http://fapi.binance.com/fapi/v1/time',
    '/fapi/v1/time?signature=x',
    'constructor',
    '__proto__',
    '',
    42,
  ])('refuses the destination %j before fetch', async (path) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(request(path)))).toBe('ENDPOINT_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });

  const hour = klineQuery('1h');
  const { limit: _limit, ...noLimit } = hour;
  it.each<[string, unknown]>([
    ['/fapi/v1/time', { symbol: 'BTCUSDT' }],
    ['/fapi/v1/exchangeInfo', { symbol: 'BTCUSDT' }],
    ['/fapi/v1/ticker/bookTicker', {}],
    ['/fapi/v1/ticker/bookTicker', { symbol: 'ETHUSDT' }],
    ['/fapi/v1/ticker/bookTicker', { symbol: 'btcusdt' }],
    ['/fapi/v1/ticker/24hr', { symbol: 'BTCUSDT', signature: 'x' }],
    ['/fapi/v1/ticker/24hr', { symbol: 'BTCUSDT', timestamp: String(T0), recvWindow: '5000' }],
    ['/fapi/v1/ticker/24hr', { symbol: 'BTCUSDT', apiKey: 'key' }],
    ['/fapi/v1/ticker/24hr', { symbol: 42 }],
    ['/fapi/v1/ticker/24hr', Object.create({ symbol: 'BTCUSDT' })],
    ['/fapi/v1/ticker/24hr', JSON.parse('{"symbol":"BTCUSDT","__proto__":{"a":"b"}}')],
    ['/fapi/v1/ticker/24hr', null],
    ['/fapi/v1/ticker/24hr', ['BTCUSDT']],
    ['/fapi/v1/klines', { ...hour, symbol: 'ETHUSDT' }],
    ['/fapi/v1/klines', { ...hour, interval: '1m' }],
    ['/fapi/v1/klines', { ...klineQuery('1d'), interval: '1D' }],
    ['/fapi/v1/klines', { ...hour, limit: '20' }],
    ['/fapi/v1/klines', { ...hour, limit: '1500' }],
    ['/fapi/v1/klines', shifted(hour, 1)],
    ['/fapi/v1/klines', { ...hour, endTime: String(Number(hour.endTime) + 1) }],
    ['/fapi/v1/klines', { ...hour, startTime: `0${hour.startTime}` }],
    ['/fapi/v1/klines', { ...hour, startTime: '1.8933804e12' }],
    ['/fapi/v1/klines', { ...hour, timeZone: '0' }],
    ['/fapi/v1/klines', noLimit],
  ])('refuses %s with query %j before fetch', async (path, query) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(request(path, query)))).toBe('QUERY_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts any aligned 21-candle window, since it cannot know the server time', async () => {
    const { transport } = setup();
    const query = shifted(klineQuery('4h'), -STEPS['4h']);
    await expect(transport.request(request('/fapi/v1/klines', query))).resolves.toEqual({
      status: 200,
      body: '{}',
    });
  });

  const base = { path: '/fapi/v1/time', query: {}, signal: new AbortController().signal };
  it.each<[string, unknown]>([
    ['a string', 'GET /fapi/v1/time'],
    ['an API key header', { ...base, headers: { 'X-MBX-APIKEY': 'key' } }],
    ['a method', { ...base, method: 'POST' }],
    ['a body', { ...base, body: '{}' }],
    ['a full URL', { ...base, url: 'https://evil.example/' }],
    ['credentials', { ...base, credentials: 'include' }],
    ['no signal', { path: base.path, query: base.query }],
    ['a fake signal', { ...base, signal: { aborted: false } }],
  ])('refuses a request with %s before fetch', async (_, sent) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(sent as MockRequest))).toBe('REQUEST_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('responses', () => {
  it.each([204, 400, 403, 404, 418, 429, 500, 503])(
    'returns status %i without its body and without a retry',
    async (status) => {
      const { fetch, transport } = setup(
        () => new Response(status === 204 ? null : '{"code":-1}', { status }),
      );
      await expect(transport.request(request('/fapi/v1/time'))).resolves.toStrictEqual({
        status,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  const reported = (property: 'redirected' | 'url' | 'type', value: unknown) => () =>
    Object.defineProperty(new Response('{}'), property, { value });
  it.each<[string, Reply]>([
    ...[301, 302, 303, 307, 308].map((status): [string, Reply] => [
      `status ${status}`,
      () => new Response(null, { status, headers: { location: 'https://evil.example/' } }),
    ]),
    ['a followed redirect', reported('redirected', true)],
    ['a response from another URL', reported('url', 'https://evil.example/fapi/v1/time')],
    ['an opaque redirect', reported('type', 'opaqueredirect')],
  ])('rejects %s without following it', async (_, reply) => {
    const { fetch, transport } = setup(reply);
    expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe('REDIRECT_REJECTED');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('accepts a response that reports the URL it asked for', async () => {
    const { transport } = setup(reported('url', `${FAPI_ORIGIN}/fapi/v1/time`));
    await expect(transport.request(request('/fapi/v1/time'))).resolves.toEqual({
      status: 200,
      body: '{}',
    });
  });

  it.each<[string, Reply]>([
    [
      'a rejected fetch',
      () => {
        throw new TypeError('fetch failed: redirect mode is set to error');
      },
    ],
    ['a value that is not a Response', () => ({ status: 200, body: '{}' })],
  ])('fails on %s without a retry', async (_, reply) => {
    const { fetch, transport } = setup(reply);
    expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe('FETCH_FAILED');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('bounded reading', () => {
  it.each([...ALLOWLIST].map(([path, rule]) => [path, rule.maxBytes] as const))(
    'reads %s up to exactly %i bytes and no further',
    async (path, maxBytes) => {
      const at = setup(() => new Response('x'.repeat(maxBytes)));
      const sent = request(path, VALID[path]);
      expect((await at.transport.request(sent)).body).toHaveLength(maxBytes);
      const over = setup(() => new Response('x'.repeat(maxBytes + 1)));
      expect(await outcome(over.transport.request(sent))).toBe('RESPONSE_TOO_LARGE');
    },
  );

  it('rejects a declared length over the cap without reading the body', async () => {
    const cancel = vi.fn();
    const { transport } = setup(
      () =>
        new Response(chunks([bytes('{}')], cancel), {
          headers: { 'content-length': String(16 * 1024 + 1) },
        }),
    );
    expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe('RESPONSE_TOO_LARGE');
    expect(cancel).toHaveBeenCalled();
  });

  it('stops an endless body at the cap and cancels it', async () => {
    let pulls = 0;
    const cancel = vi.fn();
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(4 * 1024));
      },
      cancel,
    });
    const { transport } = setup(() => new Response(endless));
    expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe('RESPONSE_TOO_LARGE');
    expect(cancel).toHaveBeenCalled();
    expect(pulls).toBeLessThan(8);
  });

  it('decodes a character split across chunks', async () => {
    const text = bytes('{"note":"€"}');
    const { transport } = setup(() => new Response(chunks([text.slice(0, 10), text.slice(10)])));
    await expect(transport.request(request('/fapi/v1/time'))).resolves.toEqual({
      status: 200,
      body: '{"note":"€"}',
    });
  });

  it.each<[string, () => ReadableStream<Uint8Array>]>([
    ['invalid UTF-8', () => chunks([new Uint8Array([0x7b, 0xff, 0x7d])])],
    [
      'a stream error',
      () =>
        new ReadableStream({
          pull(controller) {
            controller.error(new Error('connection reset'));
          },
        }),
    ],
  ])('rejects a body with %s', async (_, body) => {
    const { transport } = setup(() => new Response(body()));
    expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe('BODY_UNREADABLE');
  });
});

describe('cancellation', () => {
  it('does not call fetch once the signal has aborted', async () => {
    const { fetch, transport } = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)))).toBe(
      'ABORTED',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('aborts a pending fetch', async () => {
    const { transport } = setup(
      (_, init) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
        ),
    );
    const controller = new AbortController();
    const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
    controller.abort();
    expect(await pending).toBe('ABORTED');
  });

  it('never returns a body cut short by an abort', async () => {
    let pulls = 0;
    const cancel = vi.fn();
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes('{"serverTime":'));
      },
      pull() {
        pulls += 1;
        return new Promise<void>(() => undefined);
      },
      cancel,
    });
    const { transport } = setup(() => new Response(stalled));
    const controller = new AbortController();
    const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
    await vi.waitFor(() => expect(pulls).toBeGreaterThan(0));
    controller.abort();
    expect(await pending).toBe('ABORTED');
    expect(cancel).toHaveBeenCalled();
  });
});

describe('offline', () => {
  it('imports only the adapter contract and names no global network primitive', () => {
    const source = readFileSync(new URL('./binanceRestTransport.ts', import.meta.url), 'utf8');
    expect([...source.matchAll(/from '([^']+)'/g)].map((match) => match[1])).toEqual([
      './binanceAdapter.ts',
    ]);
    expect(source).not.toMatch(
      /globalThis|XMLHttpRequest|WebSocket|EventSource|node:|\brequire\(|import\(/,
    );
  });

  it('runs with the global fetch and sockets disabled, reaching neither', async () => {
    expect(() => globalThis.fetch(`${FAPI_ORIGIN}/fapi/v1/time`)).toThrow(/offline/);
    expect(() => new Socket().connect(443, 'fapi.binance.com')).toThrow(/offline/);
    vi.mocked(globalThis.fetch).mockClear();
    vi.mocked(Socket.prototype.connect).mockClear();
    const { fetch, transport } = setup();
    for (const [path, query] of Object.entries(VALID))
      await transport.request(request(path, query));
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(Socket.prototype.connect).not.toHaveBeenCalled();
  });
});
