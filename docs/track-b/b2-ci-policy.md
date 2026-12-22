# Track B / B2 CI isolation policy

Status: **published in PR #266 and pinned.** The base is `8d344e5bab2a4845568922c04f929d244f23c083`, PR #265's squash merge. The accepted commit is `1c5fd219764d4ff9581994998b723332129f7575`. Its hosted runs found one problem in this policy and one bug in `release.sh`, both described below.

This extends the reviewed WS05 policy (commit `633a820`, PR #265) to the B2 work in the same isolated job. It changes only `.github/workflows/ci.yml` and `vercel.json`, plus this file. PR #265 is unaffected: a pull request runs the workflow from its own branch, which does not contain this change.

## What it does

- **Which PRs.** A pull request into `main`, from a branch in this repository whose name matches `codex/track-b-[^/]*`, takes the Track B path. Every other pull request, and every push to `main`, runs exactly the same steps as before. Those steps are byte-for-byte unchanged and still gated on `TRACK_B_PR != 'true'`. Under the old policy, a Track B branch other than `codex/track-b-ws05` got the full application CI. Now it gets the isolated path, and refuses unless pinned.
- **Never in the application tests.** The root `vitest.config.ts` excludes `scripts/track_b/**`. Those tests need the node environment and, for B2, the offline network guard in `offline.setup.ts`, which only their own configs load. Before this exclusion, the application CI on `main` (from #265) and on other PRs ran them in jsdom without the guard. Three B2 tests then reached the real `fetch`, which very likely sent unauthenticated requests to `https://fapi.binance.com/fapi/v1/time` from GitHub-hosted runners.
- **Required checks.** Both jobs keep their names: `Lint, typecheck, build & test` and `Database migrations and SQL tests`. Both still run and report on a Track B PR. Each runs the scope verification, and the build job also runs the acceptance.
- **Exact inputs.** The sparse checkout and the scratch copy take only `TRACK_B_FILES`: the WS05 files as before, the fourteen B2 files (five sources, six test files, the offline setup, `tsconfig.json` and `vitest.config.ts`), the four deployment files the B2 tests read (`release-files.txt`, the two units and `release.sh`), root tooling config, and `vercel.json`. Symlinks and anything outside the checkout are refused. Docs, `build-release.sh`, other source and research data are never present. The tests read nothing else.
- **Network.** Locked dependencies are installed in a container with lifecycle scripts disabled. That step is the only one with a network. All tests then run in containers with `--network=none`, a read-only root, all capabilities dropped and no host mounts other than the scratch copy. Each container first asserts that its only interface is `lo`. `/tmp` is a tmpfs mounted `exec`, because Docker mounts `--tmpfs` with `noexec` unless told otherwise. The `deploy` tests run their stand-ins and a fake Node binary from `os.tmpdir()`. The scratch copy at `/work` is executable already, so this adds no new place that code can run from.
- **No secrets.** The Track B path never references a secret. The acceptance container asserts that `GITHUB_TOKEN`, `SONAR_TOKEN`, `VITE_SUPABASE_URL` and `VERCEL_ENV` are absent, and that neither `.git` nor `.env` exists.
- **Exact tests.** On Node 22: the two WS05 test files, `tsc` and `eslint` as before. Then the six B2 test files (`binanceAdapter`, `binanceRestTransport`, `binanceLiveCapture`, `liveCli`, `release`, `deploy`), `tsc` on the B2 project, and `eslint` on the thirteen B2 TypeScript files. `deploy` runs `release.sh` with the image's own `bash`, `perl`, GNU `tar` and `xz`, against a temporary root and with stand-ins for `systemctl`, `setpriv` and `gpg`. One `deploy` test also runs the image's real `gpg` against signing keys it makes for itself. On Node 24 LTS: the same six B2 test files again. Then `liveCli.ts` is run with plain Node and no npm package, and must refuse with `DISABLED` and exit 2.
- **Scope verification.** The PR's base must equal `TRACK_B_BASE_SHA`. The merge commit's parents must be that base and the PR head. `TRACK_B_ACCEPTED_SHA` must be an ancestor of the head. The only changes from the accepted commit to the merge must be `M .github/workflows/ci.yml`, `A docs/track-b/b2-ci-policy.md` and `M vercel.json`. `vercel.json` must be a regular file with the pinned SHA-256. Values that are not 40-hex commit ids refuse with "No Track B publication is pinned".
- **Vercel.** `vercel.json` sets `"codex/track-b-*": false` under `git.deploymentEnabled`. That is minimatch, where `*` does not cross `/`, the same set as the CI pattern. Git-triggered deployments are off for every Track B branch that carries this file, `codex/track-b-ws05` included. Branches without it, `main` among them, are unaffected.

## Pins

B2 was published after PR #265 merged, as `b2-publication-plan.md` describes. The B2 commits were rebased onto the new `main`. The base pin is that `main`, and the accepted pin is the last B2 commit. Every change to the three policy files is in one commit after it. The checkout fetches depth 4, one more than that layout needs, so one later policy-only fix can go on top without rebuilding the branch.

The first published layout (accepted `53b038d`) was rebuilt once, because its hosted run found a bug in `release.sh`. A fix there changes the accepted content, so it went in below the policy commit as `1c5fd21`, and the accepted pin moved to it.

## Offline verification

Run locally on macOS with no network, no Docker and no GitHub:

- The workflow parses, both job names are unchanged, and every step outside the four Track B steps is identical to `633a820`'s.
- The path-selection script, run with simulated GitHub variables, chose the Track B path only for same-repository PRs into `main` from `codex/track-b-*` branches. It did not for a push, a fork, another base, another branch name, or a name with a further `/`.
- The scope script, run on a local clone against a simulated PR merge commit, refused while unpinned. It passed with pins for a rehearsal of the publication layout, built in a throwaway clone with the policy changes as the last commit. It refused for an extra changed file, a different base, and a changed `vercel.json`.
- The copy loop and every acceptance command ran on a scratch copy holding only `TRACK_B_FILES`, under the macOS network sandbox. Locally installed dependencies stood in for `npm ci`. Node 25 stood in for the Node 22 and 24 images, and the `lo`-only interface assertion was skipped because it applies to the containers.

The offline check had no Docker, so it could not catch what the hosted runs of PR #266 found:

- **`/tmp` was `noexec`.** Docker mounts `--tmpfs` that way unless told otherwise, so forty `deploy` tests could not run their stand-ins. Where the image had a real `gpg` or `tar`, bash ran that instead. Where it had none, as with `systemctl`, it failed with exit 126. Fixed in this policy: `/tmp` is mounted `exec`.
- **A real `release.sh` bug.** Linux shows every symlink as mode `0777`. `node_ready`'s "writable by others" test therefore matched the `npm`, `npx` and `corepack` links in every Node tarball. `node-install` would have refused the genuine Node release on the Ubuntu host. Fixed in `1c5fd21`, with a test that a regular file others can write is still refused.

After both fixes, the acceptance step taken from this workflow ran on macOS with real Docker, on the `node:22-bookworm` and `node:24-bookworm` images. WS05 passed 93/93. B2 passed 372 with 2 skipped on each image: the opt-in network probe, and the reproducible-build test, which needs `.git`. The real-`gpg` test ran and passed. Not verified: Vercel's reading of the pattern.
