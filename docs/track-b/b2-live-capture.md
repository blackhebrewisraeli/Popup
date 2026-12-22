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
liveCli.ts                       refused DISABLED, exit 2, sends nothing
liveCli.ts --once                one capture, if every check below passes
liveCli.ts --check               checks 1 to 5 only: reads no authorization, writes nothing, sends nothing
liveCli.ts --verify <snapshot>   checks a stored snapshot against its own digest
```

Any other argument list is a usage error, exit 64. **No location can be given on the command line.** Production always uses these fixed locations and accounts, which neither arguments nor the environment can change:

|                 |                                                                                     |
| --------------- | ----------------------------------------------------------------------------------- |
| Release         | `/opt/popup-track-b/current`, and the running `liveCli.ts` must be one of its files |
| State           | `/var/lib/popup-track-b`                                                            |
| Authorization   | `/etc/popup-track-b/authorization.json`                                             |
| Host id         | `/etc/machine-id`                                                                   |
| Service account | `popup-track-b`; the issuer is root (uid 0)                                         |

Offline tests substitute a stand-in host through `runLiveCli({ host })`, which only code can pass. The systemd units are the only supported production entry points.

`--once` refuses with exit 2 and sends nothing unless every check passes, in this order:

1. **Account** (`ACCOUNT_REFUSED`). The process runs as the service account: a known, non-root account named `popup-track-b`.
2. **Release** (`RELEASE_UNVERIFIED`). `MANIFEST.sha256` lists, sorted, every file in the release, each with its SHA-256, and nothing else is present. No path may leave the release or resolve through a symlink. `RELEASE_COMMIT` holds a full commit id, and the running `liveCli.ts` is itself a listed file.
3. **Host** (`HOST_UNREADABLE`). The machine id is 32 hex characters.
4. **State** (`STATE_UNTRUSTED`, `STATE_UNREADABLE`). The state folder is a real folder, reached through no symlink, owned by the service account, mode 0700 or stricter. Every folder above it is owned by root or the service account and writable by nobody else; a root-owned sticky folder such as `/tmp` is the one exception. `authorizations/` and `snapshots/`, where present, are real private folders owned by the service account. Every state file is read without following a symlink, and anything that cannot be read refuses.
5. **Unresolved capture, block, cooldown** (`CAPTURE_UNRESOLVED`, `BLOCKED`, `COOLDOWN`). `capture-pending.json` means a capture is running or did not finish. `blocked.json` refuses until the owner removes it. `cooldown.json` refuses until its `until` has passed.
6. **Authorization** (`AUTHORIZATION_*`). The folder is a real folder, owned by root, writable by nobody else, with the same rule for the folders above it. The file is a regular file, not a symlink, owned by root and writable by nobody else. It holds exactly `version: 1`, `purpose: "b2.3-one-shot-capture"`, a 32-hex `nonce`, this release's `releaseCommit` and `manifestSha256`, this host's `machineId`, and a `notBefore`/`notAfter` UTC window of at most 24 hours that contains now. Its nonce must not already be in the ledger (`AUTHORIZATION_USED`).
7. **Lock, then ledger, both durable before the first request.** The command creates `capture-pending.json` with an exclusive create, writes and syncs it, then syncs the state folder. Of two simultaneous runs, the second refuses with `CAPTURE_UNRESOLVED`. It then creates `authorizations/<nonce>.used` the same way. The ledger folder itself is synced into the state folder when it is first created. If the marker is already there, it releases the lock and refuses with `AUTHORIZATION_USED`. Any other failure keeps the lock and refuses with `STATE_UNWRITABLE`, because the authorization may already be spent.

It then captures once, with at most nine requests. Next it records a block or cooldown, if any. Then it writes `snapshots/<origin>-<start>-<nonce>.json`, mode 0440: written to a temporary name, synced, hard-linked into place, never partial, never replaced. Finally it reads the snapshot back and checks its digest. **Only then does it remove `capture-pending.json`.** If anything fails or is interrupted after the lock, the lock stays: a crash, a `SIGTERM` or `SIGKILL` from systemd, out-of-memory, a failed write, or a snapshot that does not verify. Every later run then refuses with `CAPTURE_UNRESOLVED` until the operator reconciles it. Nothing is ever deleted by the command, except its own lock after a complete record.

After a 403 or 451 it writes `blocked.json`. After a 429 it writes `cooldown.json` for the longer of `Retry-After` and one hour, and after a 418 for the longer of `Retry-After` and 24 hours.

Exit codes: 0 for a complete, verified snapshot, and for `--check` when ready. 1 for a snapshot written but partial, failed or unverified, which then also reports `"reconcile": "capture-pending.json"`, or for a digest mismatch under `--verify`. 2 for refused. 64 for usage. A crash after the lock exits non-zero with no result line. Output is one JSON line on stdout.

## Threat model

- **Root is fully trusted.** Root issues authorizations, owns the release, Node, the units and the authorization folder, and can do anything the checks prevent. Nothing here defends against root.
- **The service account is trusted to run only the released command.** It owns the state folder, so it can rewrite its ledger, lock, block and cooldown. These records defend against mistakes, replay, concurrency and interruption, not against code running as the service account. The release is root-owned and read-only to it, and the unit runs it with no capabilities and no new privileges.
- **Everyone else is untrusted.** Another local account cannot run a capture, because the account check refuses. It cannot redirect one, because no location is an argument. It cannot plant or replace state, because of the ownership, mode, symlink and ancestor checks. It cannot issue an authorization, because the file and its folder must be root's.
- **The network is untrusted.** Responses are bounded, validated and never followed. See `b2-public-rest-transport.md`.
- **Replay** of an authorization is stopped by the ledger in the one fixed state folder. A different state folder can no longer be named.
- **Persistence failures fail closed.** The lock is written before the ledger and released only after everything is recorded, so a failed or partial write leaves a refusal behind, never a silent permission.

## Reconciling an unresolved capture

`capture-pending.json` holds the nonce, the start time and the release. The operator, as root:

1. Read the unit's journal for that run, and look in `snapshots/` for a file ending in that nonce.
2. If the run reached Binance, its access result decides what comes next, even when no snapshot exists. When unsure, treat the host as rate-limited or blocked: write `cooldown.json` or `blocked.json` by hand.
3. Only then remove `capture-pending.json`. The authorization stays spent.

The runbook gives the commands.

## Tests

`binanceLiveCapture.test.ts` and `liveCli.test.ts` run every case with an injected fetch serving invented responses, under the B2 application-level network guard. The CLI tests use a stand-in host in a temporary folder. They cover replay, a second state folder, simultaneous runs, a capture still running, an interrupted run, and failed writes of the lock, ledger and snapshot. It is also part of the macOS `sandbox-exec` run described in `b2-public-rest-transport.md`. One test runs the CLI with no injected fetch and shows that the platform fetch is reached exactly once, by the guard, which refuses it. Targeted mutants of every guard above are killed.

## Limits

- Nothing here has run against Binance, on the server, or under Node 24. The runtime has been loaded under Node 25 and 26 only.
- The authorization proves the owner's intent only as far as root on the host does: anyone with root can issue one. A signature checked against a key shipped in the release would not depend on the host; it is not implemented.
- `blocked.json` is never cleared automatically. The owner decides whether and when to remove it.
- The bookTicker weight is treated as unreliable, as the B2.3 brief requires. Why it is unreliable has not been investigated here.
