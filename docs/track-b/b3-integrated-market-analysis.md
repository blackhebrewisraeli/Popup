# Track B / B3 integrated offline market analysis

B3 turns one stored B2 snapshot into one market-state report, using WS05's existing calculations. It is a local, read-only command. It makes no request, is part of no release or unit, and changes nothing about B2, which stays installed and idle.

Status: implemented, and accepted offline on 2026-12-26 on the one stored real snapshot (PASS; see [Acceptance](#acceptance-on-the-owner-held-snapshot)). It is not deployed or scheduled.

```text
B2 stored snapshot -> verifySnapshot -> analyzeMarket (WS05) -> buildReport -> one line of JSON
```

## Usage

```sh
node scripts/track_b/b3/cli.ts --input <snapshot file> --expect-sha256 <64 lowercase hex digits>
```

Both arguments are required, in that order. It runs under plain Node 22.18 or later with no npm package. Output is one line of canonical JSON (sorted keys) on stdout, and the same input always gives the same bytes. The command writes no file and never reads the clock.

| Exit | `outcome`       | Meaning                                                                        |
| ---: | --------------- | ------------------------------------------------------------------------------ |
|    0 | `ok`            | Complete analysis; liquidity within WS05's limits                              |
|    0 | `no_candidates` | Complete analysis; spread above, or 24h volume below, WS05's limits            |
|    1 | `partial`       | Analysis with an undefined RVOL, because its 20 reference volumes are all zero |
|    2 | `rejected`      | The snapshot was refused; `reason` holds one code                              |
|   64 | `rejected`      | `INVALID_ARGUMENTS`                                                            |

`ok` and `no_candidates` are WS05's names. They describe liquidity only. A rejection never includes the path, any content or a system error message.

## Modules

| File                      | Role                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `ws05/analysis.ts`        | `analyzeMarket` is WS05's calculation core, now callable without WS05's synthetic-only checks |
| `b3/snapshot.ts`          | Reads the file and verifies the snapshot                                                      |
| `b3/report.ts`            | Builds the report from a verified snapshot                                                    |
| `b3/cli.ts`               | The command                                                                                   |
| `b3/simulatedSnapshot.ts` | Test-only: snapshots written by B2's own capture code from invented responses                 |

**The core stays in `ws05/analysis.ts`.** B2's release already ships that file, so `release-files.txt` is unchanged and B2 gains no dependency. The file's content did change, so a release built from this commit has a different manifest from the installed `1c5fd21`. The installed release is unaffected. Any later B2 release needs its usual verification.

**`analyzeSnapshot` still accepts synthetic snapshots only.** It refuses a B2 live snapshot with `INVALID_SCHEMA` and `INVALID_SOURCE`, and B3 never relabels real data to pass it.

**The B3 runtime imports nothing from `b2/`**, whose modules can capture. It restates the constants it depends on, and a test compares them with B2's exports. Another test pins the full list of files the command loads. Node built-ins are limited to `node:fs` and `node:url`.

## Input contract

Schema `b2-binance-usdm-live-snapshot-v1`, BTCUSDT USD-M perpetual, complete captures only. The first check that fails gives the reason:

1. **File.** `INPUT_UNREADABLE` (missing, a symlink, or no permission), `INPUT_NOT_REGULAR_FILE`, `INPUT_TOO_LARGE` (over 256 KiB; a complete snapshot is under 64 KiB), `MALFORMED_JSON` (also for invalid UTF-8).
2. **Schema.** `UNSUPPORTED_SCHEMA`, then `MALFORMED_STRUCTURE` if nested too deeply.
3. **Integrity.** `SNAPSHOT_DIGEST_MISMATCH` if the content does not match its own digest, then `EXPECTED_DIGEST_MISMATCH` if that is not the digest the caller gave.
4. **Structure and source.** `MALFORMED_STRUCTURE` (missing or extra fields), `UNSUPPORTED_PROVIDER`, `UNSUPPORTED_CAPTURE_MODE`, `UNSUPPORTED_ATTESTATION`, `INVALID_DATA_ORIGIN`, `INVALID_PROVENANCE`.
5. **Capture.** `ACCESS_NOT_OPEN`, `CAPTURE_NOT_COMPLETE`, `CAPTURE_DIAGNOSTICS_PRESENT`, `INVALID_REQUEST_SEQUENCE`, `REQUEST_NOT_SUCCESSFUL`, `INCONSISTENT_REQUEST_RECORD`. All nine requests must be there, in order, each with status 200. `Retry-After` is covered below.
6. **Contract.** `UNSUPPORTED_CONTRACT`.
7. **Times.** `INCONSISTENT_TIMESTAMPS`: the capture ran backwards, spanned more than 10 s, crossed an interval boundary, or started more than 5 minutes from the host's own clock.
8. **Candles.** `INVALID_TIMEFRAMES`, `INVALID_CANDLE_COUNT`, `MALFORMED_CANDLE`, `CANDLES_NOT_CONTIGUOUS`, `INVALID_CANDLE_PRICE`, `INVALID_CANDLE_VOLUME`. Each interval holds exactly the 21 closed candles before the observation, so a missing, duplicated, open, future or stale candle fails.
9. **Liquidity.** `INVALID_LIQUIDITY` for its structure, then WS05's own codes, such as `CROSSED_BOOK` or `STALE_QUOTE`. Ages are measured from the observation time.
10. **Calculation.** `CALCULATION_OUT_OF_RANGE` if valid data overflows a calculation.

`INTERNAL_ERROR` (exit 2) would be a bug in B3.

Two limits are B3's own, not B2's: the 5-minute clock tolerance and the 256 KiB size.

**`Retry-After` on a successful request is accepted.** B2 records the header on any response and still calls the capture complete, so B3 does too. It checks only that the record is one B2 can write: absent, a whole number of seconds from 0 to 999,999,999, or present but unparsed, and never both of the last two. The report does not mention the header; the snapshot keeps it. A 418 or 429 is still refused, with or without the header (`ACCESS_NOT_OPEN`).

A symlink is refused only as the final path component. If a file changes while it is read, the digest checks refuse any change to its content.

## Origin and attestation

The report copies the snapshot's `dataOrigin` and derives `simulated` from it, always beside `attestation: "none"`. Both are what the snapshot claims, not something B3 verified, so `simulated: false` means "labelled as real". There is no default and no option to set it. B2's capture code labels every injected response `simulated`, so its test data cannot come out labelled real.

**The digest covers content, not bytes.** `snapshotSha256` is taken over the canonical serialization of the parsed snapshot. A file with other whitespace or key order, or with a repeated JSON key whose last value is the original, has the same digest and is accepted, because it parses to the same content. To check that two files are byte-for-byte identical, hash the files themselves, for example with `shasum -a 256`; that value differs from `snapshotSha256`.

**Integrity is not authentication.** `attestation: "none"` means nothing signs the snapshot. Anyone can edit one, relabel it and recompute its digest. The defence is `--expect-sha256`: take the digest from a separate record made at capture time, never from the snapshot file itself. A match then shows that the content is the recorded content. It does not prove that Binance produced the data.

## Report, `b3-market-analysis-v1`

- `schemaVersion`, `analysisVersion` (`b3.0-v1`), `engineVersion` (WS05's `b1.5-v1`), `analysisMode: "offline-replay"`.
- `input`: schema, digest, provider, `dataOrigin`, `simulated`, `attestation`, the capture's start on the exchange clock, and provenance. The authorization nonce and host id hash are left out and named in `provenanceWithheld`.
- `observationTime`: the snapshot's `observationServerTime`. Every age and boundary uses it.
- `contract` and `parameters`.
- `timeframes`: WS05's full record for `15m`, `1h`, `4h` and `1D`, with trend, normalized ATR and its predecessor, volatility direction, RVOL and diagnostics.
- `trendSummary`: the trend of each timeframe, and `overall`, which is `mixed` when they differ.
- `liquidity`: status, eligibility, spread, 24h volume, ages and diagnostics.
- `outcome` and `exitCode`.

## Numerical compatibility

B3 computes no indicator. `analyzeMarket` holds the code that was inside `analyzeSnapshot`, with the same parameters, so everything in `intraday-market-analysis.md` applies, including the deferred RVOL rounding finding. A test gives the same invented data to both entry points and requires equal results. The WS05 replay digest `953e521275ef82abe2c054b3feb7dd1603f8bbea7875ff05824f0b921b5c9365` and the B2 mock digest are unchanged.

## This is not a trading edge

The report describes the state of one market at one past moment: direction against a moving average, range, relative volume and whether the book was liquid. None of these has been shown to predict returns here. The report has no signal, recommendation, entry, target, leverage or probability, and must not be read as one. Any claim of an edge needs its own pre-registered study.

## Tests

```sh
npx vitest run --config scripts/track_b/b3/vitest.config.ts --configLoader runner
npx tsc -p scripts/track_b/b3/tsconfig.json
```

All data are invented. The tests run under B2's application-level network guard, and in CI also in containers with no network, on Node 22 and 24 (`b2-ci-policy.md`).

## Acceptance on the owner-held snapshot

The procedure, which needs the owner's approval each time. It is offline and needs no server access.

1. On the reviewed commit, take the snapshot's `snapshotSha256` from the record made at capture time (`b2-deployment-runbook.md`, step 8, "First run"), not from the file.
2. Work on a copy outside the repository. The snapshot and its report must not be committed.
3. Run the command above with the network off, twice, and compare the two outputs byte for byte.
4. Expect exit 0, `dataOrigin: "binance-usdm-public-rest"`, `simulated: false`, `attestation: "none"`, the recorded digest, and an `observationTime` on 2026-12-23.
5. Recompute at least one timeframe's trend, ATR and RVOL independently from the snapshot's candles and compare.
6. Run once with one digit of the expected digest changed, and expect `EXPECTED_DIGEST_MISMATCH` with exit 2.

If the snapshot is rejected, record the reason code and stop. Do not edit the snapshot or loosen a check to make it pass.

### Result, 2026-12-26: PASS

Approved by the owner. Run on the owner's Mac from a clean export of commit `94af62d582f96d2d66f8e66359d78f82b007accb`, with plain Node 24.24.0, on a read-only copy of the first live capture's snapshot. The macOS sandbox blocked all networking, and a test connection was refused with `EPERM` before the analysis started.

| Check                                                                | Result                                                      |
| -------------------------------------------------------------------- | ----------------------------------------------------------- |
| Two runs against the digest recorded in the runbook                  | Both exit 0, byte-identical output                          |
| One digit of the expected digest changed                             | `EXPECTED_DIGEST_MISMATCH`, exit 2                          |
| Snapshot digest recomputed by a separate implementation              | Match                                                       |
| Trend, ATR, preceding ATR, volatility direction and RVOL, recomputed | Match on all four timeframes, to all six decimals           |
| Trend summary, spread, ages, liquidity eligibility and outcome       | Match                                                       |
| Origin and attestation                                               | `binance-usdm-public-rest`, `simulated: false`, `none`      |
| Authorization nonce and host id hash                                 | Absent from the report                                      |
| Original snapshot and evidence                                       | Unchanged: contents, permissions, sizes, modification times |

**Method.** The recomputation was a separate Python script using exact fractions, with no code shared with B3 or WS05. As a control, twelve altered reports, each with one ATR, RVOL or trend value changed (the numbers by 0.000001), all failed it.

**Limits of this result.** It covers one snapshot at one moment and says nothing about a trading edge. The digest match shows the recorded content, not that Binance produced it. The same author wrote B3 and the script, so both could share a misreading of the WS05 definitions. The network block was the macOS sandbox, not a container.

The snapshot, the reports and their values stay with the owner and are not published here.

## Limitations

- One symbol, one snapshot, complete captures only. There is no history or comparison between snapshots.
- ATR is seeded inside the 21-candle window, so it can differ from charting tools that use more history.
- The committed tests never build a report labelled as real market data. The tests cover that label only as a unit; the acceptance above exercised the full path once.
- Prices are JavaScript numbers, as B2 stores them.

## Rollback

Nothing is deployed, so reverting the B3 commits is enough. That removes `scripts/track_b/b3/` and its CI entries and restores `ws05/analysis.ts`. No data, server or configuration needs undoing.
