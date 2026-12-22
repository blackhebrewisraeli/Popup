# Track B / Offline intraday market analysis

Run from the isolated checkout using the existing Node, tsx and Vitest toolchain.

```sh
tsx scripts/track_b/ws05/cli.ts --input synthetic-flat.json
tsx scripts/track_b/ws05/cli.ts --input synthetic-flat.json --json
tsx scripts/track_b/ws05/cli.ts --input synthetic-partial.json --json
vitest run --config scripts/track_b/ws05/vitest.config.ts --configLoader runner
tsc -p scripts/track_b/ws05/tsconfig.json
eslint scripts/track_b/ws05/*.ts
```

The human-readable mode prints the same canonical record as indented JSON under a heading. JSON mode emits one deterministic, sorted-key JSON record and a newline. Observation time comes exclusively from the snapshot; the CLI never consults the clock or fetches market data.

## Synthetic inventory

The fixtures are invented arithmetic series, using an artificial SYNTHUSDT USDⓈ-M cryptocurrency perpetual contract. Both use T = 1893456120000 UTC milliseconds. For each included interval Δ, candle i (0 through 20) opens at floor(T / Δ) × Δ − (21 − i) × Δ and closes at its open plus Δ − 1. All OHLC values are 2000, 2002, 1998 and 2000 respectively, with base volume 10 and quote volume 20000. The invented bid and ask are 1999 and 2001, ticker quote volume 20000000, and the quote and ticker timestamps are T − 15000 and T − 60000.

- `synthetic-flat.json` includes all four intervals. Generator identifier `b1.3-constant-ohlc-and-volume-v1`. SHA-256 `2d53fb7ea32e04dd6140b834b342baf5274474c2e2100ff7ad36b15a5bd7fb25`.
- `synthetic-partial.json` includes only 15m. Generator identifier `b1.3-constant-15m-only-v1`. SHA-256 `a08bd8b9e6008d2431888d67793a3998636c046a7b447dd76682c03658357dc0`.

Only the exact inventory basenames under the fixture directory are accepted. Canonical paths, regular-file identity, link count, pinned byte length and the byte-level SHA-256 are verified before parsing. The file is opened with no-follow and nonblocking flags. Descriptor and path identity are checked before and after a bounded read of the pinned byte length plus at most one byte. Short or growing files, changed metadata, and digest mismatches are rejected. These checks limit reads and detect common mutations without guaranteeing immunity to every concurrent filesystem race. A source label alone cannot authorize a fixture. Adding a fixture requires review of its independent synthetic generation and a pinned digest in the inventory.

## Observations and quality

The schema is `ws05-snapshot-v1` and the analysis is `b1.5-v1`. The snapshot contains a UTC millisecond observation time, source and contract identity, liquidity prices and 24h quote volume as decimal strings, quote/ticker timestamps, and timestamped OHLC with numeric base and quote volumes by timeframe. All required prices and volumes must be finite, with positive prices and nonnegative volumes. OHLC must be internally consistent.

The entire supplied series is validated in original order. The engine uses exactly the latest 21 contiguous closed candles and excludes a valid current open candle. The last closed candle must be the interval immediately preceding the observation boundary. No candle is synthesized or reordered. Older supplied candles undergo the same structural and cadence checks.

Trend compares 20 times the latest close with the exact sum of the latest 20 closes and compares that sum with the exact preceding 20-close sum. Both use integer units derived from the canonical decimal text of each validated number, so exact equality is neutral without a tolerance. The numeric JSON schema still uses JavaScript numbers; precision already lost during JSON number parsing cannot be recovered. Aggregate trend is mixed when available classifications disagree. Missing and unusable intervals are reported separately.

Wilder ATR(14) starts with the first candle's high minus low and seeds the average at index 13 using the first 14 true ranges. Wilder smoothing continues through indices 19 and 20 within the same 21-candle window. Each ATR is normalized using its corresponding close. A longer initialization history can produce different ATR values. RVOL divides the latest quote volume by the mean of the preceding 20 quote volumes. The reference sum and numerator are computed as exact integers in common decimal units. A truly zero reference sum yields null and `ZERO_RVOL_REFERENCE` while retaining valid trend and volatility. Positive ratios outside the binary64 magnitude range yield `RVOL_OUT_OF_RANGE` and invalid input. This avoids overflow in the reference sum and underflow of a positive reference mean.

Wilder ATR uses floating point. Numeric indicators are rounded to six decimal places for display after classification or range checks. Spread and the 24-hour volume filter use 18-place fixed-point decimal arithmetic and exact inclusive threshold comparisons. Timestamp age tolerances are inclusive. These observations contain descriptive market measures and operational liquidity eligibility.

## Outcomes

Precedence is evaluated from the top down.

| Outcome | Exit | Condition |
|---|---:|---|
| invalid_input | 2 | Invalid authorization, schema, contract, timestamp, malformed fields, structurally invalid candles, future data, crossed book nonfinite calculations or out-of-range RVOL |
| insufficient_data | 1 | No timeframe has a usable trend |
| partial | 1 | At least one usable timeframe, with missing/stale observations or undefined RVOL |
| no_candidates | 0 | Complete valid snapshot, liquidity below the required threshold or spread above the limit |
| ok | 0 | Complete valid snapshot meeting the liquidity thresholds |

Stale quotes and tickers make eligibility unavailable. Missing candle intervals, stale windows and short histories make their timeframe unavailable. The CLI retains valid observations and structured diagnostics even when another timeframe is unusable. Unauthorized fixtures have null provenance. Malformed envelopes withhold observations.

The pure analysis module is separate from the fixture authorization boundary. Tests supply independently generated synthetic data directly; production CLI calls obtain provenance solely from the pinned inventory.

## B1.5 corrective implementation and handoff

Destructive fixture tests use isolated scratch copies of the runtime and approved fixture files. Both original fixtures are verified byte-for-byte and by their pinned digests before and after tests, including deliberate failure paths. The B1.5 corrections cover the SMA equality misclassification, subnormal and extreme RVOL, and bounded descriptor reads during concurrent fixture changes. Independent re-acceptance can review those corrections, the finite-window calculations, exact thresholds and replay evidence. Any future extension to new fixtures or independent adapters should receive explicit scope and source approval before activation.

## B1.6 independent re-acceptance and deferred display rounding

The independent review closed all four B1.4 findings and returned **CONDITIONAL PASS — NON-BLOCKING FINDINGS**. The accepted implementation version is `b1.5-v1`. Verification passed 93/93 targeted tests, 107 independent trend and RVOL cases, 14 filesystem probes, targeted typecheck and lint, and network-restricted replay. The replay SHA-256 is `953e521275ef82abe2c054b3feb7dd1603f8bbea7875ff05824f0b921b5c9365`.

The remaining P3 finding concerns an unusually precise RVOL near a binary64 rounding midpoint. For an independently invented 21-candle series, set the preceding 20 quote volumes to these eight numbers followed by twelve zeros, and set the latest quote volume to 1.

```json
[39999999, 0.9999999975, 7.491079069e-11, 3.04810426e-21, 2.717750795e-31, 9.53201552e-41, 8.951020579e-51, 2.6943e-61]
```

With those canonical decimal values, the exact RVOL is approximately `5.000000000000000303136151163369005e-7`. An independent rational-to-binary64 conversion followed by six-decimal display rounding yields `0.000001`. The current implementation truncates its intermediate decimal quotient before Number conversion and displays numeric `0` for this constructed midpoint case. Trend, liquidity eligibility, observation quality and the CLI exit status are unaffected.

**Disposition.** The owner accepted this finding for PR review as non-blocking. Correcting the last displayed decimal unit at such midpoints is explicitly deferred. This PR preparation preserves the reviewed analysis implementation, the canonical JavaScript number parsing limitation and the qualified descriptor-read and filesystem-race guarantees documented above.

## Synthetic JSON example

Full output from the flat fixture in JSON mode, formatted for inspection.

```json
{
    "analysisVersion": "b1.5-v1",
    "contract": {
        "assetClass": "CRYPTO",
        "baseAsset": "SYNTH",
        "contractType": "PERPETUAL",
        "marginAsset": "USDT",
        "market": "USD-M",
        "quoteAsset": "USDT",
        "symbol": "SYNTHUSDT"
    },
    "dataQuality": "valid",
    "diagnostics": [],
    "exitCode": 0,
    "liquidity": {
        "diagnostics": [],
        "eligible": true,
        "quoteAgeMs": 15000,
        "quoteVolume24h": "20000000",
        "spreadBps": 10,
        "status": "valid",
        "tickerAgeMs": 60000
    },
    "observationTime": 1893456120000,
    "outcome": "ok",
    "parameters": {
        "atr": 14,
        "intervalsMs": {
            "15m": 900000,
            "1D": 86400000,
            "1h": 3600000,
            "4h": 14400000
        },
        "maxQuoteAgeMs": 15000,
        "maxSpreadBps": 10,
        "maxTickerAgeMs": 60000,
        "minQuoteVolume24h": "20000000",
        "rvolReference": 20,
        "sma": 20,
        "window": 21
    },
    "provenance": {
        "fixture": "synthetic-flat.json",
        "generator": "b1.3-constant-ohlc-and-volume-v1",
        "sha256": "2d53fb7ea32e04dd6140b834b342baf5274474c2e2100ff7ad36b15a5bd7fb25",
        "source": "synthetic"
    },
    "schemaVersion": "ws05-snapshot-v1",
    "snapshotSha256": "2d53fb7ea32e04dd6140b834b342baf5274474c2e2100ff7ad36b15a5bd7fb25",
    "timeframes": {
        "15m": {
            "boundary": 1893456000000,
            "closedCount": 21,
            "diagnostics": [],
            "excludedOpenCount": 0,
            "expectedLastClose": 1893455999999,
            "expectedLastOpen": 1893455100000,
            "firstOpen": 1893437100000,
            "inputCount": 21,
            "lastClose": 1893455999999,
            "lastOpen": 1893455100000,
            "normalizedAtr": 0.2,
            "precedingNormalizedAtr": 0.2,
            "rvol": 1,
            "status": "valid",
            "trend": "neutral",
            "volatilityDirection": "unchanged",
            "windowCount": 21
        },
        "1D": {
            "boundary": 1893456000000,
            "closedCount": 21,
            "diagnostics": [],
            "excludedOpenCount": 0,
            "expectedLastClose": 1893455999999,
            "expectedLastOpen": 1893369600000,
            "firstOpen": 1891641600000,
            "inputCount": 21,
            "lastClose": 1893455999999,
            "lastOpen": 1893369600000,
            "normalizedAtr": 0.2,
            "precedingNormalizedAtr": 0.2,
            "rvol": 1,
            "status": "valid",
            "trend": "neutral",
            "volatilityDirection": "unchanged",
            "windowCount": 21
        },
        "1h": {
            "boundary": 1893456000000,
            "closedCount": 21,
            "diagnostics": [],
            "excludedOpenCount": 0,
            "expectedLastClose": 1893455999999,
            "expectedLastOpen": 1893452400000,
            "firstOpen": 1893380400000,
            "inputCount": 21,
            "lastClose": 1893455999999,
            "lastOpen": 1893452400000,
            "normalizedAtr": 0.2,
            "precedingNormalizedAtr": 0.2,
            "rvol": 1,
            "status": "valid",
            "trend": "neutral",
            "volatilityDirection": "unchanged",
            "windowCount": 21
        },
        "4h": {
            "boundary": 1893456000000,
            "closedCount": 21,
            "diagnostics": [],
            "excludedOpenCount": 0,
            "expectedLastClose": 1893455999999,
            "expectedLastOpen": 1893441600000,
            "firstOpen": 1893153600000,
            "inputCount": 21,
            "lastClose": 1893455999999,
            "lastOpen": 1893441600000,
            "normalizedAtr": 0.2,
            "precedingNormalizedAtr": 0.2,
            "rvol": 1,
            "status": "valid",
            "trend": "neutral",
            "volatilityDirection": "unchanged",
            "windowCount": 21
        }
    },
    "trend": "neutral",
    "unavailableTimeframes": []
}

```
