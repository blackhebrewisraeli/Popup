# Track B / B2.1 offline Binance USDⓈ-M market data adapter

`scripts/track_b/b2/binanceAdapter.ts` captures BTCUSDT public market data through an injected transport. B2.1 accepts only a transport declaring `kind: 'mock'`; any other transport fails with `LIVE_TRANSPORT_FORBIDDEN` before a request. The module implements no real transport, imports no network module and is not wired into the WS05 CLI or engine.

The `kind: 'mock'` discriminator is a trusted dependency contract. It stops a live transport from being wired in by mistake, but it is not an OS-level network security boundary: any code injected as a transport runs with the process's own network access, so callers must only inject transports they control.

```sh
vitest run --config scripts/track_b/b2/vitest.config.ts --configLoader runner scripts/track_b/b2/binanceAdapter.test.ts
tsc -p scripts/track_b/b2/tsconfig.json
eslint scripts/track_b/b2/*.ts
```

## Acquisition

One sequential capture of nine requests: `/fapi/v1/time`, `/fapi/v1/exchangeInfo`, `/fapi/v1/klines` for 15m, 1h, 4h and 1d, `/fapi/v1/ticker/bookTicker`, `/fapi/v1/ticker/24hr`, `/fapi/v1/time`.

- The first server time S0 is the acquisition start. For each interval Δ the boundary is floor(S0 / Δ) × Δ, and the kline request is `startTime = boundary − 21Δ`, `endTime = boundary − 1`, `limit = 21`: exactly 21 closed candles, never the open one. Binance `1d` is stored as WS05 `1D`.
- The final server time S1 is the observation time. S1 < S0 fails with `SERVER_TIME_REGRESSED`, a span S1 − S0 above the 10-second capture budget fails with `SERVER_TIME_SPAN_EXCEEDED`, and any interval whose boundary differs between S0 and S1 fails with `BOUNDARY_CHANGED`.
- `exchangeInfo` must list exactly one BTCUSDT entry with pair BTCUSDT, base BTC, quote and margin USDT, contract type PERPETUAL (`CONTRACT_NOT_FOUND`, `CONTRACT_MISMATCH`) and status TRADING (`CONTRACT_INACTIVE`). Its `serverTime` is ignored because it can lag the exchange clock.
- A 10-second aggregate deadline is measured from the start with an injectable monotonic clock and enforced by a timer that also ends pending transport operations; the shared abort signal is raised when the capture ends. The deadline is checked before and after every request and once more before the normalized result is accepted. Overrun fails with `DEADLINE_EXCEEDED`. A clock reading that is not finite, throws or decreases fails with `INVALID_MONOTONIC_CLOCK`.
- A bookTicker or 24h ticker response naming any symbol other than BTCUSDT, or none, fails with `SYMBOL_MISMATCH` before the next request.
- Each request is sent once. Status 418, 429, 3xx, other 4xx, 5xx, any non-200 status and transport errors stop the capture immediately. There are no retries, redirects or fallback providers.

## Validation

Candles must be 12-field Binance rows with integer timestamps and decimal-string prices and volumes (`MALFORMED_CANDLE`). Rows are checked in delivered order: open or later candles (`FUTURE_CANDLE`), rows outside the window, misaligned or with a wrong close time (`UNEXPECTED_CANDLE`), duplicates (`DUPLICATE_CANDLE`), descending opens (`CANDLE_OUT_OF_ORDER`) and the WS05 price relationships (`NON_POSITIVE_PRICE`, `HIGH_BELOW_LOW`, `OPEN_OUTSIDE_RANGE`, `CLOSE_OUTSIDE_RANGE`). Prices are compared as exact 18-place decimal units before conversion to JavaScript numbers, so distinct decimal strings that round to the same binary64 value cannot hide a violation. A clean series that does not fill all 21 slots reports the first empty slot (`MISSING_CANDLE`). A rejected interval is `null`; nothing is sorted, interpolated or filled.

Liquidity uses the WS05 limits: quote age (S1 − bookTicker `time`) at most 15 000 ms, ticker age (S1 − 24h ticker `closeTime`) at most 60 000 ms, both inclusive. Later timestamps are `FUTURE_QUOTE` / `FUTURE_TICKER`. Non-positive or malformed book prices, crossed books and a malformed quote volume are also rejected. Rejected liquidity is `null`.

## Snapshot contract `b2-binance-usdm-snapshot-v1`

Fields: `schemaVersion`, `provider` (`binance-usdm-futures`), `captureMode` (`mock`), `outcome`, `contract`, `acquisitionStartServerTime`, `observationServerTime`, `candles` (WS05 candle shape keyed `15m`, `1h`, `4h`, `1D`), `liquidity` (WS05 shape: `bid`, `ask`, `quoteVolume24h`, `quoteTime`, `tickerTime`), `diagnostics` and `snapshotSha256`, the SHA-256 of the `stableSerialize` text of every other field.

| Outcome  | Condition                                                                                                                                                                                                                                    | Market data                                              |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| failed   | Forbidden transport, invalid monotonic clock, deadline, HTTP or transport error; any diagnostic on time or exchangeInfo; server-time regression, span or boundary change; symbol mismatch; no usable candle interval and no usable liquidity | Withheld                                                 |
| partial  | Any other diagnostic                                                                                                                                                                                                                         | Valid intervals and liquidity kept, rejected ones `null` |
| complete | No diagnostic                                                                                                                                                                                                                                | All four intervals and liquidity                         |

Diagnostics are `{ code, component, index? }`. Fatal diagnostics come first: every code in `CODES` up to `NO_USABLE_MARKET_DATA`, and any diagnostic on time or exchangeInfo. Each group is sorted by the fixed code order, then by component in acquisition order, then by index, so the first diagnostic is the primary reason.

The snapshot has its own schema version, `captureMode: 'mock'` and no `source` field. The WS05 engine therefore returns `invalid_input` with `INVALID_SCHEMA` and `INVALID_SOURCE` for it, and the synthetic-only provenance boundary is unchanged. Live capture and engine integration require separately approved stages.
