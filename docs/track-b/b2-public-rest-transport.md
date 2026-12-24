# Track B / B2.2 public Binance USDⓈ-M REST transport

`scripts/track_b/b2/binanceRestTransport.ts` sends the B2.1 requests to Binance's public USDⓈ-M Futures REST API through an injected fetch. It is live-capable, so it declares `kind: 'binance-public-rest'`, never `mock`. The [B2.1 adapter](b2-binance-market-data-adapter.md) accepts only `kind: 'mock'`, so it rejects this transport with `LIVE_TRANSPORT_FORBIDDEN` before any request, and TypeScript rejects passing it as a `MockTransport`. Nothing in the repository constructs it with a real fetch. Live capture needs a separately approved stage.

```sh
vitest run --config scripts/track_b/b2/vitest.config.ts --configLoader runner
tsc -p scripts/track_b/b2/tsconfig.json
eslint scripts/track_b/b2/*.ts
```

## Construction

`createBinancePublicRestTransport({ fetch })` requires a `fetch(url, init) => Promise<Response>`. The platform fetch fits, but there is no default: the module never names `globalThis`, imports nothing but the adapter's types and `SYMBOL`, and returns a frozen object `{ kind, request }`. `request` takes the adapter's `{ path, query, signal }` and returns `{ status, body? }`.

The endpoint rules live in frozen, prototype-free tables inside the module. The module exports only strings, the number `REQUEST_TIMEOUT_MS`, the error class and the factory, so no caller can reach or change a rule at runtime.

## Requests

Each call checks the request, then sends exactly one GET to `https://fapi.binance.com` with `credentials: 'omit'`, `cache: 'no-store'`, `redirect: 'error'`, `referrerPolicy: 'no-referrer'`, the transport's own abort signal, and no header or body. The URL is built only from the fixed origin, an allowlisted path and the allowlisted parameters, in a fixed order.

| Path                         | Parameters, exactly                                   | Response cap |
| ---------------------------- | ----------------------------------------------------- | ------------ |
| `/fapi/v1/time`              | none                                                  | 16 KiB       |
| `/fapi/v1/exchangeInfo`      | none                                                  | 8 MiB        |
| `/fapi/v1/klines`            | `symbol`, `interval`, `startTime`, `endTime`, `limit` | 64 KiB       |
| `/fapi/v1/ticker/bookTicker` | `symbol`                                              | 16 KiB       |
| `/fapi/v1/ticker/24hr`       | `symbol`                                              | 16 KiB       |

`symbol` must be `BTCUSDT`. For klines:

- `interval` must be `15m`, `1h`, `4h` or `1d`, and `limit` must be `21`;
- `startTime` and `endTime` must both be canonical decimal milliseconds and safe integers;
- `startTime` must be aligned to the interval, and `endTime − startTime` must be exactly `21 × interval − 1`. Because both times are safe integers, that difference is computed exactly.

Any aligned 21-candle window passes: the transport cannot know the server time, so the adapter remains responsible for choosing the boundary.

The request and its query must each be a plain object, with prototype `Object.prototype` or `null`, holding exactly the expected own, enumerable data properties. Each value is copied once from its property descriptor, so the value that is checked is the value that is sent. A request is rejected before fetch, with a `RestTransportError`, when:

- it is not exactly `{ path, query, signal }` with a real `AbortSignal` (`REQUEST_NOT_ALLOWED`). This covers an added header, method, body, URL or credentials mode, a hidden (non-enumerable) or symbol key, a getter, a class instance, and keys that only match when joined with commas;
- its path is not one of the five above, compared exactly (`ENDPOINT_NOT_ALLOWED`);
- its query has a missing, extra, hidden, inherited, getter or non-string parameter, or a value outside the rules above (`QUERY_NOT_ALLOWED`). This also excludes `signature`, `timestamp`, `recvWindow` and API keys;
- the URL about to be fetched does not have exactly the official origin and the allowlisted path, or carries a user name, password or fragment (`URL_NOT_ALLOWED`). This is the last check before fetch, made on the URL object itself;
- the caller's signal has already aborted (`ABORTED`).

There are no signed requests, account or order endpoints, API keys, retries or fallback providers.

## Completion and cancellation

Every call settles within `REQUEST_TIMEOUT_MS` (10 s) of being made, body included, whatever the injected fetch does. The transport passes its own signal to the fetch and raises it when the caller aborts (`ABORTED`) or when the timeout passes (`TIMEOUT`). The call races the fetch against that signal, so:

- a fetch that ignores the signal and never settles still leaves the call settled on the abort or the timeout;
- a response that arrives after the abort is never used, whatever its status or body. Its body is cancelled unread;
- an abort that lands after the fetch settled, but before the response is used, also ends the call as `ABORTED`.
- an abort that lands while the body read completes is checked once more before the call returns, so it also ends the call as `ABORTED` or `TIMEOUT`.

The timeout is not a retry: no call ever sends a second request.

## Responses

- A rejected fetch is `FETCH_FAILED`. With `redirect: 'error'`, a real fetch rejects instead of following a redirect.
- A value that is not a `Response` is `FETCH_FAILED`.
- A redirect is `REDIRECT_REJECTED` and is never followed. This covers a 3xx status, `redirected`, an `opaqueredirect` type and a response URL other than the one requested.
- Any status other than 200 is returned as `{ status }`. Its body is cancelled unread, and the adapter classifies the status.
- Every returned response also carries `usedWeight1m` when Binance sent `X-MBX-USED-WEIGHT-1M` as a plain count of at most nine digits. `Retry-After` gives `retryAfterSeconds` when it is a count of seconds, read as 999,999,999 beyond nine digits. In any other form, such as an HTTP date, it gives `retryAfterUnparsed: true` instead, so that B2.3 can wait conservatively rather than not at all. The adapter ignores all three, and B2.3 records them.
- A 200 body is read as a stream up to the path's cap.
  - A `content-length` over the cap, or more bytes than the cap, ends the read (`RESPONSE_TOO_LARGE`).
  - Invalid UTF-8, including a character cut off at the end, or a stream error is `BODY_UNREADABLE`.
  - An abort or timeout during the read is `ABORTED` or `TIMEOUT`, never a shortened body. This also applies when the fetch errors the body stream on abort, as Node's fetch does.
- Every way out of a read cancels whatever is left unread and releases the reader lock. The source's own cancel is never awaited, so a slow cancel cannot hold a call open.

The adapter records any transport error as `TRANSPORT_ERROR`, so `RestTransportError` codes are not part of the B2.1 snapshot.

## Network isolation in tests

There are two separate layers:

- **Application-level guard, always on.** `offline.setup.ts` runs before every B2 test. In-process stubs make the global `fetch` and `WebSocket`, `dns.lookup`, `dns.promises.lookup`, UDP sends and TCP/TLS `Socket.prototype.connect` throw. This catches JavaScript in the test process that tries to reach the network. It is not OS isolation: native code, a child process, or a module that captured those functions earlier could bypass it. Transport tests use only in-memory `Response` objects from an injected `vi.fn` fetch.
- **OS-level isolation, opt-in.** On macOS, the whole run can execute under `sandbox-exec` with outbound IP and the system DNS socket denied. Setting `B2_OS_NETWORK_DENIED=1` enables one extra test. It removes the application-level guard and connects to `192.0.2.1`, a documentation-only address that is never routed. It passes only if the OS refuses the connection with `EPERM`, so even a sandbox that fails contacts no one.

```sh
P='(version 1)(allow default)(deny network-outbound (remote ip))(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))'
B2_OS_NETWORK_DENIED=1 sandbox-exec -p "$P" ./node_modules/.bin/vitest run --configLoader runner --config scripts/track_b/b2/vitest.config.ts
```

Linux equivalents for B2.3 are `unshare --net` (or `systemd-run -p PrivateNetwork=yes`) for tests, and `IPAddressDeny=`/`IPAddressAllow=` for the service.

## Limits

- The 8 MiB `exchangeInfo` cap is a generous bound. The one live capture so far received 1,222,824 characters, about 1.17 MiB.
- `REQUEST_TIMEOUT_MS` equals the adapter's whole 10-second capture budget. Under live capture, the adapter's deadline would normally end a slow call first.
- The opt-in OS-level check is macOS-only, and CI does not run it. CI runs the B2 tests on every pull request into `main` and every push to `main`, in containers without a network (`b2-ci-policy.md`).
- The B2.1 mock entry point still forbids this transport. Only the B2.3 live capture (`docs/track-b/b2-live-capture.md`) drives it. It has driven one live capture so far (`b2-deployment-runbook.md`, step 8).
