# Track B / B4 historical dataset tool

B4 acquires and validates one fixed set of public Binance USD-M archive files: BTCUSDT, ETHUSDT and SOLUSDT, May 2025 to November 2026. It is a local tool, separate from B1, B2 and B3, and it contains no strategy, target, stop or trading code.

Status: **built and tested on invented data only. No market file has been downloaded, no terms have been accepted, and acquisition is blocked** until the owner completes every precondition below.

The governing text is the B4.1.2 specification, revision 5, which the owner keeps outside this repository. Its digest is `SPEC_SHA256` in `scripts/track_b/b4/plan.ts`, and owner records bind it.

## What it can and cannot show

- The data is **development evidence**. None of it is untouched confirmation data, and the three symbols were hand-picked.
- Passing means fit for development research. It does not show statistical independence, representativeness or a trading edge.

## Commands

`node scripts/track_b/b4/cli.ts <command>`, on macOS, from an exported copy (see [Verifying the tool](#verifying-the-tool)). A command takes no option. Every output is one line of JSON with fixed codes, digests and counts.

| Command          | Network   | What it does                                                                                 |
| ---------------- | --------- | -------------------------------------------------------------------------------------------- |
| `plan`           | none      | Prints the pinned digests, file count and bytes                                              |
| `fetch`          | GET only  | Downloads the terms text, 399 sidecars, then 399 ZIPs; resumes after a stop between requests |
| `recover`        | none      | Clears a lock whose process is gone                                                          |
| `seal`           | blocked   | Rechecks every file and writes the content and acquisition manifests                         |
| `validate`       | blocked   | Writes the full report and the closed summary                                                |
| `accept`         | blocked   | Checks and stores the owner's decision                                                       |
| `check-upstream` | HEAD only | Compares archive metadata, under its own authorization                                       |

Exit codes: 0 done, 1 unexpected failure, 2 refused. `validate` exits 0 for a dataset that fails its gates; read `validation`.

`state` is derived from all stored records. A rejection shows first, then any failed validation. `ACCEPTED` needs every validation under the current specification to have passed and to have its own acceptance, so a new, distinct validation always needs a new one. Repeating an identical validation changes nothing. Records that contradict each other are refused (`INCONSISTENT_RECORDS`). `failedValidations` counts every failed report in the vault, those of earlier specifications included.

## Modules

| File                                          | Role                                                                |
| --------------------------------------------- | ------------------------------------------------------------------- |
| `plan.ts`                                     | Fixed values, the pinned plan and its URLs                          |
| `control.ts`                                  | Canonical JSON, durable writes, owner records, lock, nonces, ledger |
| `acquire.ts`                                  | The only module that sends requests, through an injected `fetch`    |
| `archive.ts`                                  | Sidecars, strict ZIP reading, the content store, sealing            |
| `validate.ts`                                 | Row checks, aggregation, the reports                                |
| `eligibility.ts`                              | Predicates, fixed denominators, gates and warnings                  |
| `cli.ts`                                      | Commands, the macOS checks and the sandbox                          |
| `labels.ts`                                   | The label contract, for tests only                                  |
| `synthetic.ts`, `rehearsal.ts`, `manifest.ts` | Test support, the full rehearsal, the manifest writer               |

B1 is called unchanged: `analyzeMarket(T, candles, null)`, once for each timeframe and boundary, with exactly 21 candles. Only `timeframes` is read. No bid, ask or volume is invented.

## Gates

| Gate | Rule                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------- |
| G1   | All 399 files acquired and intact                                                                     |
| G2   | At least 99% of expected rows, per symbol and candle series (18 gates)                                |
| G3   | At least 95% of 52,560 decisions, per symbol, for `J_720`, `JM_720` and `JK_720` separately (9 gates) |

G3 allows 2,628 ineligible decisions: 2,628 passes and 2,629 fails. All 28 gates must pass. Nothing is averaged. A month below 90% raises `MONTHLY_COVERAGE_WARNING`, which changes no gate, denominator or exclusion, and which the owner's acceptance must count.

One missing 1m candle costs 2,065 to 2,160 decisions, because it stays in the daily feature window for three weeks. **Two that are more than about three weeks apart fail G3.**

## Trust model

The lock, nonces, ledger, checkpoints and digests protect against accidents: crashes, repeated or simultaneous runs, stale copies, wrong files and changed downloads.

They do not protect against an owner, administrator or same-user process that deliberately replaces all local state. Someone who restores matching old copies of both the control folder and the vault resets the budget, and nothing here detects it. Owner records are **unsigned statements**: a digest binds their text, not their author.

- **Flushing.** On macOS, Node's `fs.fsync` calls `fcntl(F_FULLFSYNC)` for files and folders; a test observes the calls. No power-loss test was done, and a flush through the encrypted image to the disk is not verified.
- **After a kill during a request**, nobody knows what the server answered or delivered. The authorization ends with `UNRECONCILED`, and the download needs a new one. A stop between requests resumes.
- **The byte cap** counts body bytes that Node hands to the tool. One chunk can pass a limit before the tool can stop; it is charged in full and ends the authorization. Headers, TLS, retransmission and data Node buffered are neither measured nor limited.
- **Body length.** Over HTTP/1.1, Node ends a body at its declared length and discards later bytes, so the exact-length check covers what the server declares and what Node delivers. Likewise Node normally discards a body on a HEAD response.
- **Terms text.** It is fetched once per authorization, not again on a resume. The tool cannot check the other two documents.
- **An interrupted `check-upstream` is not resumed.** It needs a new authorization.
- **Inner commands** (`seal-inner` and three more) run only as the sandboxed child of the matching command. They check the tool, records, vault and their parent's lock themselves, and refuse a direct start. Reports, manifests and stored objects are opened only there, once the download is done.
- **Other accounts.** macOS mounts an image with ownership ignored by default, so every local account passes as the owner. The tool refuses such a mount. Reading the vault from a second account has not been tested, because that needs one.
- **The sandbox** limits this tool only. While the vault is mounted, any program of the same account can read it.

## Verifying the tool

`TOOL-MANIFEST.sha256` lists every file a command can load, imports outside the folder included, and nothing else. Export exactly those files and the manifest, never the whole repository:

```sh
commit=<reviewed commit>
target=~/popup-restricted/b4-tool/$commit
manifest=scripts/track_b/b4/TOOL-MANIFEST.sha256
mkdir -p "$target"
git show "$commit:$manifest" | cut -c67- | xargs git archive "$commit" "$manifest" | tar -x -C "$target"
chmod -R a-w "$target"
(cd "$target" && shasum -a 256 "$manifest" && shasum -a 256 -c "$manifest")
```

Compare the first digest with the reviewed one. Run the tool with `env -i <absolute path of the reviewed node> "$target/scripts/track_b/b4/cli.ts" <command>`. It checks the folder, the Node binary and the empty environment again, as a second line of defence only.

After a reviewed change to any listed file, `node scripts/track_b/b4/manifest.ts` rewrites the manifest. A test fails until then, also when `src/lib/indicators.ts` or `src/lib/candleValidation.ts` changes for another reason.

## Owner preconditions

Each is an owner action. The tool only reads the records, and refuses to send a request while any is missing.

1. Approval of the specification and of the reviewed commit.
2. A separate macOS account that runs no AI tools and holds `~/popup-restricted`.
3. FileVault on, and an encrypted image, mode 0600, attached with `hdiutil attach -owners on` at `/Volumes/PopupB4`, mount point mode 0700. From another account, `ls /Volumes/PopupB4` must fail.
4. Backup, cloud-sync and Time Machine exclusion, checked.
5. The Dataset Terms, the Binance Terms of Use and CC BY-NC-SA 4.0, read and accepted.
6. A download authorization of at most 72 hours, bound to all of the above.

## Tests

```sh
node_modules/.bin/tsc -p scripts/track_b/b4/tsconfig.json
node_modules/.bin/vitest run --config scripts/track_b/b4/vitest.config.ts --configLoader runner
node scripts/track_b/b4/rehearsal.ts <empty folder>   # macOS, about 8 minutes, needs 1 GB
```

Test names carry the specification's numbers, T01 to T43. Every price, volume and rate is invented in code. The rehearsal builds 399 invented files of exactly the planned sizes and runs every command on a real encrypted image, with three `SIGKILL`s: two between requests, which resume, and one during a body, which must not. It contacts nothing.
