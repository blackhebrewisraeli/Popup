# Track B / B2.3 live-capable BTCUSDT capture

Status: deployed on the host, and run live once. On 2026-12-23, with the owner's written approval, it made one capture there, sending its nine requests to `https://fapi.binance.com`, and passed (`b2-deployment-runbook.md`, step 8, "First run"). Nothing is scheduled, and the recommendation is to keep it that way (Scheduling, below). Every further capture needs its own written approval.

B2.3 drives the unchanged B2.1 capture sequence through the B2.2 public REST transport, behind a one-shot command that is disabled by default. The B2.1 mock entry point, its schema `b2-binance-usdm-snapshot-v1` and its digest are untouched, and it still refuses this transport with `LIVE_TRANSPORT_FORBIDDEN`. WS05 stays synthetic-only: it rejects a live snapshot with `INVALID_SCHEMA` and `INVALID_SOURCE`.

## Modules

| File                    | Role                                                                                                                                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `binanceAdapter.ts`     | `runCapture` is the B2.1 sequence, unchanged: nine requests, interval-boundary checks, the 10 s deadline, server-time bracketing, no retries. `captureBtcusdtSnapshot` (mock) and B2.3 each call it with the one transport kind they accept.                              |
| `binanceLiveCapture.ts` | `captureBtcusdtLiveSnapshot` builds the B2.2 transport itself and takes complete provenance. It decides the data origin itself, records request metadata and classifies access. It is the only file that names the platform `fetch`, and only when no fetch was injected. |
| `liveCli.ts`            | The one-shot command and its `--check` and `--verify` modes. It passes a fetch only when a test injected one.                                                                                                                                                             |

## Live snapshot, `b2-binance-usdm-live-snapshot-v1`

The fields of a B2.1 capture (`outcome`, `contract`, `acquisitionStartServerTime`, `observationServerTime`, `candles`, `liquidity`, `diagnostics`), plus:

- `captureMode: 'live'`, `dataOrigin` and `attestation: 'none'`. See Provenance below;
- `provenance`: release commit, manifest SHA-256, SHA-256 of `popup-track-b:<machine-id>` (the raw machine id is not stored), authorization nonce, Node version and start time. Every field is format-checked, and the capture refuses before any request if one is missing, malformed or extra;
- `requests`: one bounded record per request sent: sequence, path, interval, status, transport error code, duration, body length in characters, `X-MBX-USED-WEIGHT-1M` and `Retry-After` as plain counts, `retryAfterUnparsed` when a `Retry-After` was sent in any other form, and `usedWeightReliable`. The bookTicker weight is recorded but marked unreliable, and `maxReliableUsedWeight1m` leaves it out;
- `diagnostics`: at most 64, fatal ones first, with `diagnosticsOmitted` counting the rest;
- `access`: `open`, `restricted` (403 or 451) or `rate-limited` (418 or 429, with `retryAfterSeconds` and `retryAfterUnparsed`);
- `snapshotSha256` over the stable serialization of everything else.

Because the B2.1 sequence fails on the first non-200 status, a restricted or rate-limited response is always the last request made.

## Provenance

- **The origin cannot be chosen by the caller.** `captureBtcusdtLiveSnapshot` labels its data `simulated` whenever a fetch is passed in, as in every test, and `binance-usdm-public-rest` only when it uses the platform fetch itself. It ignores any origin a caller tries to pass. The CLI passes a fetch only when a test injected one through code, and the units pass none. So simulated responses cannot come out of a supported entry point labelled as market data. This label records which code path ran; it does not prove the answers came from Binance.
- **The digest is integrity, not attestation.** `snapshotSha256` lets anyone check that a snapshot is unchanged since it was written, but anyone can also compute it for any content they like. `attestation: 'none'` states that nothing signs the snapshot or binds it to Binance or to this host: a relabelled snapshot with a recomputed digest passes `--verify` (a test shows this). `liveSnapshotIntact` refuses any snapshot that claims another attestation. Authentic source attestation would need a signature, for example over Binance's TLS session or by a host key, and is not implemented.
- `--verify` therefore reports `{"result":"integrity-ok","attestation":"none"}` or `{"result":"integrity-mismatch"}`, never "verified".

## One-shot command

```text
liveCli.ts                       refused DISABLED, exit 2, sends nothing
liveCli.ts --once                one capture, if every check below passes
liveCli.ts --check               checks 1 to 5 only: reads no authorization, writes nothing, sends nothing
liveCli.ts --verify <snapshot>   integrity only: checks a stored snapshot against its own digest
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
7. **Lock, then ledger, both durable before the first request.** The command creates `capture-pending.json` with an exclusive create, writes and syncs it, then syncs the state folder. Of two simultaneous runs, the second refuses with `CAPTURE_UNRESOLVED`. Holding the lock, it checks again for a block or an unexpired cooldown, and reads the authorization again. That catches a block or cooldown another capture recorded, and an authorization revoked, expired or replaced (`AUTHORIZATION_CHANGED`) since the first checks. Nothing is spent or sent yet, so a refusal here releases the lock. It then creates `authorizations/<nonce>.used` the same way. The ledger folder itself is synced into the state folder when it is first created. If the marker is already there, it releases the lock and refuses with `AUTHORIZATION_USED`. Any other failure keeps the lock and refuses with `STATE_UNWRITABLE`, because the authorization may already be spent.

It then captures once, with at most nine requests. Next it records a block or cooldown, if any. Then it writes `snapshots/<origin>-<start>-<nonce>.json`, mode 0440: written to a temporary name, synced, hard-linked into place, never partial, never replaced. Finally it reads the snapshot back and checks its digest. **Only then does it remove `capture-pending.json`.** If anything fails or is interrupted after the lock, the lock stays: a crash, a `SIGTERM` or `SIGKILL` from systemd, out-of-memory, a failed write, or a snapshot that does not verify. Every later run then refuses with `CAPTURE_UNRESOLVED` until the operator reconciles it. Nothing is ever deleted by the command, except its own lock after a complete record.

After a 403 or 451 it writes `blocked.json`. After a 418 or 429 it writes `cooldown.json` with `until`, the status, and `retryAfter` as the count of seconds, `absent` or `unparsed`:

| Status | `Retry-After` a count of seconds | Absent | Present in any other form (an HTTP date, a negative or malformed value) |
| ------ | -------------------------------- | ------ | ----------------------------------------------------------------------- |
| 429    | the longer of it and 1 hour      | 1 hour | 24 hours                                                                |
| 418    | the longer of it and 24 hours    | 3 days | 3 days                                                                  |

Binance's 418 bans grow from minutes to three days, so a 418 without a usable count waits the longest. A count of more than nine digits is read as 999,999,999 seconds.

Exit codes: 0 for a complete, verified snapshot, and for `--check` when ready. 1 for a snapshot written but partial, failed or unverified, which then also reports `"reconcile": "capture-pending.json"`, or for `integrity-mismatch` under `--verify`. 2 for refused. 64 for usage. A crash after the lock exits non-zero with no result line. Output is one JSON line on stdout.

## Threat model

- **Root is fully trusted.** Root issues authorizations, owns the release, Node, the units and the authorization folder, and can do anything the checks prevent. Nothing here defends against root.
- **The service account is trusted to run only the released command.** It owns the state folder, so it can rewrite its ledger, lock, block and cooldown. These records defend against mistakes, replay, concurrency and interruption, not against code running as the service account. The release is root-owned and read-only to it, and the unit runs it with no capabilities and no new privileges.
- **Everyone else is untrusted.** Another local account cannot run a capture, because the account check refuses. It cannot redirect one, because no location is an argument. It cannot plant or replace state, because of the ownership, mode, symlink and ancestor checks. It cannot issue an authorization, because the file and its folder must be root's.
- **The network is untrusted.** Responses are bounded, validated and never followed. See `b2-public-rest-transport.md`.
- **Replay** of an authorization is stopped by the ledger in the one fixed state folder. A different state folder can no longer be named.
- **Persistence failures fail closed.** The lock is written before the ledger and released only after everything is recorded, so a failed or partial write leaves a refusal behind, never a silent permission.

## Reconciling an unresolved capture

`capture-pending.json` holds the nonce, the start time and the release. Only the owner resolves it, with `release.sh reconcile <nonce>`, after reading the run's journal. That command refuses while the capture unit is running, or for a nonce other than the lock's. It revokes any authorization still issued, keeps every block and cooldown, records a block when none exists, records the authorization as spent, and moves the lock into `authorizations/` as `<nonce>.reconciled`. It removes nothing from the state folder. No restriction is lifted automatically: the owner removes the recorded block by hand once the journal shows the run was not restricted. The runbook gives the steps.

## Scheduling

Recommendation, which the owner accepts by merging the PR that adds this section: B2 stays installed and idle, with no schedule. One capture is a small snapshot, its closed candles can be downloaded later anyway, and no research question currently needs it.

Reopening this takes a written question that needs data nothing else collects, how often to capture, and a stop date. The owner then approves the timer and each authorization separately.

## Tests

`binanceLiveCapture.test.ts` and `liveCli.test.ts` run every case with an injected fetch serving invented responses, under the B2 application-level network guard. The CLI tests use a stand-in host in a temporary folder. They cover replay, a second state folder, simultaneous runs, a capture still running, an interrupted run, and failed writes of the lock, ledger and snapshot. `deploy.test.ts` runs the installed release, issued authorization included, through `--check` and one simulated capture. All of them are also part of the macOS `sandbox-exec` run described in `b2-public-rest-transport.md`. Tests that run the capture and the CLI with no injected fetch show that the platform fetch is reached exactly once, by the guard, which refuses it, and that the data are then labelled `binance-usdm-public-rest`. Targeted mutants of the guards above are killed; the survivors are listed in the review evidence.

## Limits

- One live capture has run, on the server under Node 24.24.0 (`b2-deployment-runbook.md`, step 8). Offline, the tests and the built CLI also run under 25 and 26.
- A snapshot carries no attestation: its digest shows integrity only (Provenance).
- The authorization proves the owner's intent only as far as root on the host does: anyone with root can issue one. A signature checked against a key shipped in the release would not depend on the host; it is not implemented.
- `blocked.json` is never cleared automatically. The owner decides whether and when to remove it.
- The bookTicker weight is treated as unreliable, as the B2.3 brief requires. Why it is unreliable has not been investigated here.
