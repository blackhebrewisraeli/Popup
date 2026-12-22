import dgram from 'node:dgram';
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import { connect, Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import {
  captureBtcusdtSnapshot,
  CONTRACT,
  type MockRequest,
  type MockTransport,
} from './binanceAdapter.ts';
import * as transportModule from './binanceRestTransport.ts';
import {
  createBinancePublicRestTransport,
  FAPI_ORIGIN,
  RestTransportError,
  TRANSPORT_KIND,
} from './binanceRestTransport.ts';

// Every response is an in-memory Response from an injected fetch: nothing here reaches Binance.
// offline.setup.ts is the application-level guard; the OS-level check runs only in a sandbox.
const T0 = 1_893_456_120_000;
const TIMEOUT_MS = 10_000;
const STEPS = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 } as const;
const CAPS: Record<string, number> = {
  '/fapi/v1/time': 16 * 1024,
  '/fapi/v1/exchangeInfo': 8 * 1024 * 1024,
  '/fapi/v1/klines': 64 * 1024,
  '/fapi/v1/ticker/bookTicker': 16 * 1024,
  '/fapi/v1/ticker/24hr': 16 * 1024,
};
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
const never = () => new Promise<never>(() => undefined);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
const chunks = (parts: Uint8Array[], cancel: () => void = vi.fn()) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
    cancel,
  });
// One chunk now, then nothing until the stream is cancelled.
const stalled = (cancel: () => void = vi.fn()) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes('{"serverTime":'));
    },
    pull: never,
    cancel,
  });
const deepFrozen = (value: unknown): boolean =>
  typeof value !== 'object' || value === null
    ? true
    : !(value instanceof Map || value instanceof Set) &&
      Object.isFrozen(value) &&
      Reflect.ownKeys(value).every((key) =>
        deepFrozen((value as Record<PropertyKey, unknown>)[key]),
      );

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
    for (const sent of issued)
      await expect(
        transport.request({ ...sent, signal: new AbortController().signal }),
      ).resolves.toEqual({ status: 200, body: '{}' });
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
    for (const [url, init] of fetch.mock.calls) {
      expect(url.startsWith('https://fapi.binance.com/fapi/v1/')).toBe(true);
      const { signal, ...rest } = init;
      expect(rest).toStrictEqual({
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      expect(signal).toBeInstanceOf(AbortSignal);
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
    'toString',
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
    ['/fapi/v1/klines', { ...hour, interval: 'constructor' }],
    ['/fapi/v1/klines', { ...hour, limit: '20' }],
    ['/fapi/v1/klines', { ...hour, limit: '1500' }],
    ['/fapi/v1/klines', shifted(hour, 1)],
    ['/fapi/v1/klines', { ...hour, endTime: String(Number(hour.endTime) + 1) }],
    ['/fapi/v1/klines', { ...hour, startTime: `0${hour.startTime}` }],
    ['/fapi/v1/klines', { ...hour, endTime: `0${hour.endTime}` }],
    ['/fapi/v1/klines', { ...hour, startTime: '1.8933804e12' }],
    ['/fapi/v1/klines', { ...hour, timeZone: '0' }],
    ['/fapi/v1/klines', { 'endTime,interval': '1', 'limit,startTime,symbol': '2' }],
    ['/fapi/v1/klines', noLimit],
  ])('refuses %s with query %j before fetch', async (path, query) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(request(path, query)))).toBe('QUERY_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts any aligned 21-candle window and a prototype-free query', async () => {
    const { transport } = setup();
    const query = shifted(klineQuery('4h'), -STEPS['4h']);
    await expect(transport.request(request('/fapi/v1/klines', query))).resolves.toEqual({
      status: 200,
      body: '{}',
    });
    const bare = Object.assign(Object.create(null) as object, { symbol: 'BTCUSDT' });
    await expect(transport.request(request('/fapi/v1/ticker/24hr', bare))).resolves.toEqual({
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
  it.each(Object.entries(CAPS))(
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

  it('passes the abort to a pending fetch', async () => {
    const { fetch, transport } = setup(
      (_, init) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
        ),
    );
    const controller = new AbortController();
    const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
    controller.abort();
    expect(await pending).toBe('ABORTED');
    expect(fetch.mock.calls[0]![1].signal!.aborted).toBe(true);
  });

  it("reports the abort when the fetch errors the body stream on abort, as Node's fetch does", async () => {
    let response!: Response;
    const { transport } = setup((_, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes('{'));
          init.signal!.addEventListener('abort', () =>
            controller.error(new DOMException('aborted', 'AbortError')),
          );
        },
        pull: never,
      });
      return (response = new Response(body));
    });
    const controller = new AbortController();
    const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
    await sleep(5);
    controller.abort();
    expect(await pending).toBe('ABORTED');
    expect(response.body!.locked).toBe(false);
  });

  it('never returns a body cut short by an abort', async () => {
    const cancel = vi.fn();
    let response!: Response;
    const { transport } = setup(() => (response = new Response(stalled(cancel))));
    const controller = new AbortController();
    const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
    await sleep(5);
    controller.abort();
    expect(await pending).toBe('ABORTED');
    expect(cancel).toHaveBeenCalled();
    expect(response.body!.locked).toBe(false);
  });
});

describe('application-level network guard', () => {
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
    const { fetch, transport } = setup();
    for (const [path, query] of Object.entries(VALID))
      await transport.request(request(path, query));
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(Socket.prototype.connect).not.toHaveBeenCalled();
  });
});

describe('B2.2 review regressions', () => {
  describe('1. immutable rules and a checked final URL', () => {
    it('exports no mutable object', () => {
      expect(Object.keys(transportModule).sort()).toEqual([
        'FAPI_ORIGIN',
        'REQUEST_TIMEOUT_MS',
        'RestTransportError',
        'TRANSPORT_KIND',
        'createBinancePublicRestTransport',
      ]);
      const objects = Object.entries(transportModule).filter(
        ([, value]) => typeof value === 'object' && value !== null,
      );
      for (const [name, value] of objects) expect([name, deepFrozen(value)]).toEqual([name, true]);
    });

    it.each<[string, 'origin' | 'pathname' | 'username' | 'password' | 'hash', string]>([
      ['another origin', 'origin', 'https://evil.example'],
      ['another path', 'pathname', '/fapi/v1/order'],
      ['a user name', 'username', 'user'],
      ['a password', 'password', 'secret'],
      ['a fragment', 'hash', '#x'],
    ])('refuses a final URL with %s before fetch', async (_, part, value) => {
      const spy = vi.spyOn(URL.prototype, part, 'get').mockReturnValue(value);
      const { fetch, transport } = setup();
      const result = await outcome(transport.request(request('/fapi/v1/time')));
      spy.mockRestore();
      expect(result).toBe('URL_NOT_ALLOWED');
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('2. exact own-property validation', () => {
    const signal = new AbortController().signal;
    class Shaped {
      path = '/fapi/v1/time';
      query = {};
      signal = signal;
    }
    const hidden = (value: object, key: PropertyKey, extra: unknown) =>
      Object.defineProperty({ ...value }, key, { value: extra, enumerable: false });
    it.each<[string, unknown]>([
      ['comma-joined keys', { 'path,query': '/fapi/v1/time', signal }],
      ['a hidden header', hidden({ path: '/fapi/v1/time', query: {}, signal }, 'headers', {})],
      ['a symbol key', { path: '/fapi/v1/time', query: {}, signal, [Symbol('extra')]: 1 }],
      ['a class instance', new Shaped()],
      [
        'a getter path',
        {
          get path() {
            return '/fapi/v1/time';
          },
          query: {},
          signal,
        },
      ],
    ])('refuses a request with %s', async (_, sent) => {
      const { fetch, transport } = setup();
      expect(await outcome(transport.request(sent as MockRequest))).toBe('REQUEST_NOT_ALLOWED');
      expect(fetch).not.toHaveBeenCalled();
    });

    let reads = 0;
    const flipping = {
      get symbol() {
        reads += 1;
        return reads === 1 ? 'BTCUSDT' : 'ETHUSDT';
      },
    };
    const day = STEPS['1d'];
    const lastStart = Math.floor(Number.MAX_SAFE_INTEGER / day) * day;
    it.each<[string, string, unknown]>([
      [
        'a hidden signature',
        '/fapi/v1/ticker/24hr',
        hidden({ symbol: 'BTCUSDT' }, 'signature', 'x'),
      ],
      ['a getter value', '/fapi/v1/ticker/24hr', flipping],
      [
        'an end past the safe integers',
        '/fapi/v1/klines',
        {
          symbol: 'BTCUSDT',
          interval: '1d',
          startTime: String(lastStart),
          endTime: String(lastStart + 21 * day - 1),
          limit: '21',
        },
      ],
    ])('refuses a query with %s', async (_, path, query) => {
      const { fetch, transport } = setup();
      expect(await outcome(transport.request(request(path, query)))).toBe('QUERY_NOT_ALLOWED');
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('3. cancellation on every response path', () => {
    it.each<[string, (cancel: () => void) => Response]>([
      ['a 200 body', (cancel) => new Response(chunks([bytes('{}')], cancel))],
      ['a 503', (cancel) => new Response(chunks([bytes('{}')], cancel), { status: 503 })],
      ['a 302', (cancel) => new Response(chunks([bytes('{}')], cancel), { status: 302 })],
    ])('settles on the abort when %s arrives later, then cancels it', async (_, late) => {
      let settle!: (response: Response) => void;
      const { transport } = setup(() => new Promise((resolve) => (settle = resolve)));
      const controller = new AbortController();
      const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
      controller.abort();
      const cancel = vi.fn();
      settle(late(cancel));
      expect(await pending).toBe('ABORTED');
      await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    });

    it('does not use a response once an abort lands after the fetch settled', async () => {
      const controller = new AbortController();
      const cancel = vi.fn();
      const target = new Response(chunks([bytes('{}')], cancel), { status: 503 });
      // The transport's instanceof check reads the prototype: abort exactly then.
      const settled = new Proxy(target, {
        getPrototypeOf(response) {
          controller.abort();
          return Reflect.getPrototypeOf(response);
        },
        get(response, key) {
          const value: unknown = Reflect.get(response, key, response);
          return typeof value === 'function' ? value.bind(response) : value;
        },
      });
      const { transport } = setup(() => settled);
      expect(
        await outcome(transport.request(request('/fapi/v1/time', {}, controller.signal))),
      ).toBe('ABORTED');
      expect(cancel).toHaveBeenCalled();
    });

    it('does not return an empty body that arrives after the abort', async () => {
      let settle!: (response: Response) => void;
      const { transport } = setup(() => new Promise((resolve) => (settle = resolve)));
      const controller = new AbortController();
      const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
      controller.abort();
      settle(new Response(null));
      expect(await pending).toBe('ABORTED');
    });

    it('settles on the abort even when the fetch never does', async () => {
      const { transport } = setup(never);
      const controller = new AbortController();
      const pending = outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)));
      controller.abort();
      expect(await Promise.race([pending, sleep(50).then(() => 'still pending')])).toBe('ABORTED');
    });

    it('times out a fetch that never settles at exactly the request timeout', async () => {
      vi.useFakeTimers();
      const { fetch, transport } = setup(never);
      let settled = false;
      const pending = outcome(transport.request(request('/fapi/v1/time'))).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toBe('TIMEOUT');
      expect(fetch.mock.calls[0]![1].signal!.aborted).toBe(true);
    });

    it('times out a body that stops arriving and cancels it', async () => {
      vi.useFakeTimers();
      const cancel = vi.fn();
      let response!: Response;
      const { transport } = setup(() => (response = new Response(stalled(cancel))));
      const pending = outcome(transport.request(request('/fapi/v1/time')));
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
      expect(await pending).toBe('TIMEOUT');
      expect(cancel).toHaveBeenCalled();
      expect(response.body!.locked).toBe(false);
    });
  });

  describe('4. released readers and cancelled leftovers', () => {
    const tail = (first: Uint8Array, cancel: () => void) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(first);
        },
        pull(controller) {
          controller.enqueue(bytes('"more"'));
        },
        cancel,
      });
    it.each<[string, string, (cancel: () => void) => ReadableStream<Uint8Array>, boolean]>([
      [
        'invalid UTF-8 with more to come',
        'BODY_UNREADABLE',
        (c) => tail(new Uint8Array([0xff]), c),
        true,
      ],
      [
        'a cut multi-byte character',
        'BODY_UNREADABLE',
        (c) => chunks([new Uint8Array([0xe2, 0x82])], c),
        false,
      ],
      [
        'an oversized body',
        'RESPONSE_TOO_LARGE',
        (c) => tail(new Uint8Array(16 * 1024 + 1), c),
        true,
      ],
      [
        'a stream error',
        'BODY_UNREADABLE',
        () => new ReadableStream({ pull: (controller) => controller.error(new Error('reset')) }),
        false,
      ],
    ])('handles %s: %s, cancelled and unlocked', async (_, code, body, cancels) => {
      const cancel = vi.fn();
      let response!: Response;
      const { transport } = setup(() => (response = new Response(body(cancel))));
      expect(await outcome(transport.request(request('/fapi/v1/time')))).toBe(code);
      if (cancels) expect(cancel).toHaveBeenCalled();
      expect(response.body!.locked).toBe(false);
    });

    it('releases the reader after a complete body', async () => {
      let response!: Response;
      const { transport } = setup(() => (response = new Response('{}')));
      await expect(transport.request(request('/fapi/v1/time'))).resolves.toEqual({
        status: 200,
        body: '{}',
      });
      expect(response.body!.locked).toBe(false);
    });
  });

  describe('5. application-level guard and OS-level isolation', () => {
    it('the application-level guard blocks fetch, WebSocket, DNS, UDP and TCP', async () => {
      expect(() => globalThis.fetch(`${FAPI_ORIGIN}/fapi/v1/time`)).toThrow(/offline/);
      expect(() => new WebSocket('wss://fstream.binance.com/ws')).toThrow(/offline/);
      expect(() => dns.lookup('fapi.binance.com', () => undefined)).toThrow(/offline/);
      expect(() => dns.promises.lookup('fapi.binance.com')).toThrow(/offline/);
      const udp = dgram.createSocket('udp4');
      expect(() => udp.send('x', 9, '192.0.2.1')).toThrow(/offline/);
      udp.close();
      expect(() => new Socket().connect(443, 'fapi.binance.com')).toThrow(/offline/);
    });

    // Opt-in: run only inside an OS sandbox that denies outbound IP (see the B2.2 contract). It
    // bypasses the application-level guard and connects to 192.0.2.1, a documentation-only address
    // that is never routed, so even a failed sandbox contacts no one.
    it.runIf(process.env['B2_OS_NETWORK_DENIED'] === '1')(
      'the OS refuses an outbound connection with the application guard removed',
      async () => {
        vi.mocked(Socket.prototype.connect).mockRestore();
        const code = await new Promise<string>((resolve) => {
          const socket = connect({ host: '192.0.2.1', port: 9 });
          const timer = setTimeout(() => {
            socket.destroy();
            resolve('no OS denial within 2 s');
          }, 2_000);
          socket.on('connect', () => resolve('connected'));
          socket.on('error', (error: NodeJS.ErrnoException) => {
            clearTimeout(timer);
            resolve(error.code ?? 'unknown');
          });
        });
        expect(code).toBe('EPERM');
      },
    );
  });
});

describe('B2.2 residual findings', () => {
  const unlisted = (value: Record<string, unknown>, key: string) =>
    Object.defineProperty({ ...value }, key, { value: value[key], enumerable: false });

  it.each<[string, unknown]>([
    [
      'path',
      unlisted({ path: '/fapi/v1/time', query: {}, signal: new AbortController().signal }, 'path'),
    ],
    [
      'query',
      unlisted({ path: '/fapi/v1/time', query: {}, signal: new AbortController().signal }, 'query'),
    ],
  ])('refuses a request whose required %s is not enumerable', async (_, sent) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(sent as MockRequest))).toBe('REQUEST_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ['/fapi/v1/ticker/bookTicker', unlisted({ symbol: 'BTCUSDT' }, 'symbol')],
    ['/fapi/v1/klines', unlisted(klineQuery('1h'), 'limit')],
  ])('refuses %s when a required parameter is not enumerable', async (path, query) => {
    const { fetch, transport } = setup();
    expect(await outcome(transport.request(request(path, query)))).toBe('QUERY_NOT_ALLOWED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not return a body when the abort lands while the read completes', async () => {
    const controller = new AbortController();
    // The final flush of the decoder runs after the last read: abort exactly then.
    class AbortingDecoder extends TextDecoder {
      override decode(...args: Parameters<TextDecoder['decode']>) {
        if (args.length === 0) controller.abort();
        return super.decode(...args);
      }
    }
    vi.stubGlobal('TextDecoder', AbortingDecoder);
    const { transport } = setup(() => new Response('{"serverTime":1}'));
    expect(await outcome(transport.request(request('/fapi/v1/time', {}, controller.signal)))).toBe(
      'ABORTED',
    );
  });
});
