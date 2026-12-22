# Track B / B2.2 public Binance USDⓈ-M REST transport

`scripts/track_b/b2/binanceRestTransport.ts` sends the B2.1 requests to Binance's public USDⓈ-M Futures REST API through an injected fetch. It is live-capable, so it declares `kind: 'binance-public-rest'`, never `mock`. The [B2.1 adapter](b2-binance-market-data-adapter.md) accepts only `kind: 'mock'`, so it rejects this transport with `LIVE_TRANSPORT_FORBIDDEN` before any request, and TypeScript rejects passing it as a `MockTransport`. Nothing in the repository constructs it with a real fetch. Live capture needs a separately approved stage.

```sh
vitest run --config scripts/track_b/b2/vitest.config.ts --configLoader runner
tsc -p scripts/track_b/b2/tsconfig.json
eslint scripts/track_b/b2/*.ts
```

## Construction

`createBinancePublicRestTransport({ fetch })` requires a `fetch(url, init) => Promise<Response>`. The platform fetch fits, but there is no default: the module never names `globalThis`, imports nothing but the adapter's types and `SYMBOL`, and returns a frozen object `{ kind, request }`. `request` takes the adapter's `{ path, query, signal }` and returns `{ status, body? }`.

## Requests

Each call checks the request, then sends exactly one GET to `https://fapi.binance.com` with `credentials: 'omit'`, `cache: 'no-store'`, `redirect: 'error'`, `referrerPolicy: 'no-referrer'`, the caller's signal, and no header or body. The URL is built only from the fixed origin, an allowlisted path and the allowlisted parameters, in a fixed order. Each value is read once, so the value that is checked is the value that is sent.

| Path                         | Parameters, exactly                                   | Response cap |
| ---------------------------- | ----------------------------------------------------- | ------------ |
| `/fapi/v1/time`              | none                                                  | 16 KiB       |
| `/fapi/v1/exchangeInfo`      | none                                                  | 8 MiB        |
| `/fapi/v1/klines`            | `symbol`, `interval`, `startTime`, `endTime`, `limit` | 64 KiB       |
| `/fapi/v1/ticker/bookTicker` | `symbol`                                              | 16 KiB       |
| `/fapi/v1/ticker/24hr`       | `symbol`                                              | 16 KiB       |

`symbol` must be `BTCUSDT`. For klines, `interval` must be `15m`, `1h`, `4h` or `1d`, `limit` must be `21`, `startTime` must be canonical decimal milliseconds aligned to the interval, and `endTime` must be `startTime + 21 × interval − 1`. Any aligned 21-candle window passes: the transport cannot know the server time, so the adapter remains responsible for choosing the boundary.

A request is rejected before fetch, with a `RestTransportError`, when:

- it is not exactly `{ path, query, signal }` with a real `AbortSignal`, for example because it adds a header, method, body, URL or credentials mode (`REQUEST_NOT_ALLOWED`);
- its path is not one of the five above, compared exactly (`ENDPOINT_NOT_ALLOWED`);
- its query has a missing, extra, inherited or non-string parameter, or a value outside the rules above, which also excludes `signature`, `timestamp`, `recvWindow` and API keys (`QUERY_NOT_ALLOWED`);
- its signal has already aborted (`ABORTED`).

There are no signed requests, account or order endpoints, API keys, retries or fallback providers.

## Responses

- A rejected fetch is `FETCH_FAILED`, or `ABORTED` if the signal aborted. With `redirect: 'error'`, a real fetch rejects instead of following a redirect.
- A value that is not a `Response` is `FETCH_FAILED`.
- A redirect is `REDIRECT_REJECTED` and is never followed. This covers a 3xx status, `redirected`, an `opaqueredirect` type and a response URL other than the one requested.
- Any status other than 200 is returned as `{ status }`. Its body is cancelled unread, and the adapter classifies the status.
- A 200 body is read as a stream up to the path's cap.
  - A `content-length` over the cap, or more bytes than the cap, stops the read and cancels the body (`RESPONSE_TOO_LARGE`).
  - Invalid UTF-8 or a stream error is `BODY_UNREADABLE`.
  - An abort during the read is `ABORTED`, never a shortened body.

The adapter records any transport error as `TRANSPORT_ERROR`, so `RestTransportError` codes are not part of the B2.1 snapshot.

## Tests

`binanceRestTransport.test.ts` uses only in-memory `Response` objects from an injected `vi.fn` fetch. `offline.setup.ts` runs before every B2 test. It replaces the global fetch with a stub that throws, and makes `Socket.prototype.connect` throw, so any test that tries to reach the network fails. The tests show that:

- the nine requests B2.1 issues pass the allowlist unchanged and produce the expected URLs and options;
- each rejection above happens before fetch;
- redirects and non-200 statuses lead to exactly one fetch and no retry;
- the byte caps hold at exactly the limit and one byte over it;
- an abort can never produce a shortened body;
- the module is statically free of global network primitives.

## Limits

- The 8 MiB `exchangeInfo` cap is a generous bound, not a measured live size.
- The transport has no timeout of its own. The adapter's 10-second deadline aborts it through the signal.
- The transport is not wired into the adapter, the WS05 CLI or any server, and the adapter still forbids it.
