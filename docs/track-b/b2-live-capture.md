# Track B / B2.3 live-capable BTCUSDT capture

Status: prepared and tested offline only. **It has never run against Binance.** No live request, server deployment or scheduling has been made or authorised by this change.

B2.3 drives the unchanged B2.1 capture sequence through the B2.2 public REST transport, behind a one-shot command that is disabled by default. The B2.1 mock entry point, its schema `b2-binance-usdm-snapshot-v1` and its digest are untouched, and it still refuses this transport with `LIVE_TRANSPORT_FORBIDDEN`. WS05 stays synthetic-only: it rejects a live snapshot with `INVALID_SCHEMA` and `INVALID_SOURCE`.

## Modules

| File                    | Role                                                                                                                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `binanceAdapter.ts`     | `runCapture` is the B2.1 sequence, unchanged: nine requests, interval-boundary checks, the 10 s deadline, server-time bracketing, no retries. `captureBtcusdtSnapshot` (mock) and B2.3 each call it with the one transport kind they accept. |
| `binanceLiveCapture.ts` | `captureBtcusdtLiveSnapshot` accepts only the B2.2 transport, a declared data origin and complete provenance. It records request metadata and classifies access. It never names `fetch`.                                                     |
| `liveCli.ts`            | The one-shot command. It is the only file that names the platform `fetch`, and only when no fetch was injected.                                                                                                                              |

## Live snapshot, `b2-binance-usdm-live-snapshot-v1`

The fields of a B2.1 capture (`outcome`, `contract`, `acquisitionStartServerTime`, `observationServerTime`, `candles`, `liquidity`, `diagnostics`), plus:

- `captureMode: 'live'` and `dataOrigin`. The origin is `simulated` whenever a fetch was injected, as in every test, and `binance-usdm-public-rest` only when the CLI used the platform fetch. Simulated responses are never labelled as market data;
- `provenance`: release commit, manifest SHA-256, SHA-256 of `popup-track-b:<machine-id>` (the raw machine id is not stored), authorization nonce, Node version and start time. Every field is format-checked, and the capture refuses before any request if one is missing, malformed or extra;
- `requests`: one bounded record per request sent: sequence, path, interval, status, transport error code, duration, body length in characters, `X-MBX-USED-WEIGHT-1M` and `Retry-After` as plain counts, and `usedWeightReliable`. The bookTicker weight is recorded but marked unreliable, and `maxReliableUsedWeight1m` leaves it out;
- `diagnostics`: at most 64, fatal ones first, with `diagnosticsOmitted` counting the rest;
- `access`: `open`, `restricted` (403 or 451) or `rate-limited` (418 or 429, with `Retry-After` when it was a plain count);
- `snapshotSha256` over the stable serialization of everything else.

Because the B2.1 sequence fails on the first non-200 status, a restricted or rate-limited response is always the last request made.

## One-shot command

```text
liveCli.ts                                   refused DISABLED, exit 2, sends nothing
liveCli.ts --once --release <dir> --state <dir> --authorization <file>
liveCli.ts --verify <snapshot file>          checks a stored snapshot against its digest
```

Any other argument list is a usage error, exit 64. `--once` refuses with exit 2 and sends nothing unless every check below passes, in this order:

1. **Account.** It refuses to run as root or as an account it cannot identify (`ACCOUNT_REFUSED`), since root could issue its own authorization.
2. **Release.** `<dir>/MANIFEST.sha256` lists, sorted, every file in the release, each with its SHA-256, and nothing else is present. No path may leave the release or resolve through a symlink. `RELEASE_COMMIT` is listed and holds a full commit id, and the running `liveCli.ts` is itself a listed file. Otherwise `RELEASE_UNVERIFIED`.
3. **Host.** `/etc/machine-id` holds 32 hex characters (`HOST_UNREADABLE`).
4. **Block and cooldown.** A `blocked.json` in the state folder refuses every run (`BLOCKED`) until the owner removes it. A `cooldown.json` whose `until` has not passed refuses (`COOLDOWN`). Unreadable state refuses (`STATE_UNREADABLE`).
5. **Authorization.** A regular file, not a symlink, owned by the pinned issuer (root on the host), in a real folder that root owns, with neither file nor folder writable by group or others (`AUTHORIZATION_NOT_OWNER_CONTROLLED`). It holds exactly `version: 1`, `purpose: "b2.3-one-shot-capture"`, a 32-hex `nonce`, this release's `releaseCommit` and `manifestSha256`, this host's `machineId`, and a `notBefore`/`notAfter` UTC window of at most 24 hours that contains now.
6. **Single use.** The command creates `<state>/authorizations/<nonce>.used` with an exclusive create before the first request. Of two runs with the same authorization, simultaneous or not, exactly one proceeds (`AUTHORIZATION_USED`). The authorization is spent even if the capture then fails: there is no retry.

Then it captures once, at most nine requests. A block or cooldown from that capture is recorded first, as below, so no later failure can lose it. It then writes `<state>/snapshots/<origin>-<start>-<nonce>.json`, mode 0440. The file is written to a temporary name, synced, then hard-linked into place, so a snapshot is never partial and never replaced. It is read back and its digest checked. Nothing is ever deleted.

After a 403 or 451 it writes `blocked.json`. After a 429 it writes `cooldown.json` for the longer of `Retry-After` and one hour, and after a 418 for the longer of `Retry-After` and 24 hours.

Exit codes: 0 for a complete, verified snapshot; 1 for a snapshot written but partial, failed or unverified, or a digest mismatch under `--verify`; 2 for refused; 64 for usage. Output is one JSON line on stdout.

## Tests

`binanceLiveCapture.test.ts` runs every case with an injected fetch serving invented responses, under the B2 application-level network guard. It is also part of the macOS `sandbox-exec` run described in `b2-public-rest-transport.md`. One test runs the CLI with no injected fetch and shows that the platform fetch is reached exactly once, by the guard, which refuses it. Targeted mutants of every guard above are killed.

## Limits

- Nothing here has run against Binance, on the server, or under Node 24. The runtime has been loaded under Node 25 and 26 only.
- The authorization proves the owner's intent only as far as root on the host does: anyone with root can issue one. A signature checked against a key shipped in the release would not depend on the host; it is not implemented.
- `blocked.json` is never cleared automatically. The owner decides whether and when to remove it.
- The bookTicker weight is treated as unreliable, as the B2.3 brief requires. Why it is unreliable has not been investigated here.
