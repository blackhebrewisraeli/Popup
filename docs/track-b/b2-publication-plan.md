# Track B / B2 publication plan

Status: **executed on 2026-12-22; kept as a record.** Do not run these steps again. The steps below are the plan as written beforehand.

- PR #265 was squash-merged as `8d344e5`, which became the base `N`. PR #266 published B2 and was squash-merged as `2d24a34`.
- The first replay ended at `53b038d`. The hosted CI runs then found a bug in `release.sh`, so the accepted commit `A` became `1c5fd21`, followed by the one policy commit `54aa9a4`.
- The last remediation round was reviewed only by Claude, its author, so step 5 was not fully independent.
- PR #270 later removed the isolated CI path and its pins (`b2-ci-policy.md`).
- The `codex/track-b-*` branches named here were deleted on 2026-12-24. The tag `track-b-b2-1c5fd21` keeps the accepted commit, which is the release installed on the host.

## Why the history is rewritten

The local B2 branch `codex/track-b-b2-1-binance-adapter` sits on `633a820`. Its CI policy commit (`5ee54c5`) is in the middle, and later fixes also change `ci.yml`. The isolated Track B CI path accepts a pull request only when all of these hold:

- the PR's base equals `TRACK_B_BASE_SHA`;
- `TRACK_B_ACCEPTED_SHA` is an ancestor of the PR head;
- the only changes from the accepted commit to the PR merge are `M .github/workflows/ci.yml`, `A docs/track-b/b2-ci-policy.md` and `M vercel.json`.

So the published branch must start from the new `main` and end with exactly one policy commit, whose parent is the accepted commit. The local branch is left as it is, as the review record.

## Steps

### 1. Owner: record the new base

```bash
git fetch origin main
N=$(git rev-parse origin/main)
git diff --stat 633a820 "$N" -- .github/workflows/ci.yml vercel.json scripts/track_b/ws05
```

The diff must be empty: #265's CI, `vercel.json` and WS05 content reached `main` unchanged, whether it was squashed or merged. If it is not empty, stop: the policy commit was written against `633a820`'s `ci.yml` and must be redone and reviewed again.

### 2. Reviewer: replay the B2 content onto the new base, without the policy files

```bash
OLD=codex/track-b-b2-1-binance-adapter
git switch -c codex/track-b-b2 "$N"
for c in $(git rev-list --reverse 633a820.."$OLD"); do
  git cherry-pick --no-commit "$c" || true      # a conflict in a policy file is undone just below
  git checkout "$N" -- .github/workflows/ci.yml vercel.json
  git rm -q --cached --ignore-unmatch docs/track-b/b2-ci-policy.md
  rm -f docs/track-b/b2-ci-policy.md
  if [ -n "$(git diff --name-only --diff-filter=U)" ]; then echo "conflict outside the policy files in $c: stop"; break; fi
  if git diff --cached --quiet; then git cherry-pick --quit; else git commit -q -C "$c"; fi
done
git status --porcelain                          # empty
A=$(git rev-parse HEAD)
```

Git reports conflicts for the commits that changed `ci.yml` or the policy doc after `5ee54c5`. The loop resolves those by taking the new base's `ci.yml` and `vercel.json` and leaving the policy doc out. Any other conflict stops it. `5ee54c5` and the policy-doc commit become empty and are dropped. Every other commit keeps its message and author. The branch name matches `codex/track-b-[^/]*`, which the CI path and `vercel.json` require. Check that no content was lost:

```bash
git diff --stat "$OLD" "$A" -- . ':!.github/workflows/ci.yml' ':!vercel.json' ':!docs/track-b/b2-ci-policy.md'   # empty
```

### 3. Reviewer: one policy commit, last

```bash
git checkout "$OLD" -- .github/workflows/ci.yml vercel.json docs/track-b/b2-ci-policy.md
sed -i.bak -e "s/^  TRACK_B_BASE_SHA: UNRESOLVED\$/  TRACK_B_BASE_SHA: $N/" \
  -e "s/^  TRACK_B_ACCEPTED_SHA: UNRESOLVED\$/  TRACK_B_ACCEPTED_SHA: $A/" .github/workflows/ci.yml
rm .github/workflows/ci.yml.bak
grep -n "TRACK_B_BASE_SHA: $N\|TRACK_B_ACCEPTED_SHA: $A" .github/workflows/ci.yml   # two lines
git add -A && git diff --cached --name-status "$A"   # exactly: M ci.yml, A b2-ci-policy.md, M vercel.json
git commit -m "ci(track-b): isolate and pin the B2 publication"
shasum -a 256 vercel.json   # b5bb7ef6c1e97f5ecb350cfacdd0874ddedbc58b5d8abe05bb9c94c1f4ae7d04, as ci.yml pins
```

### 4. Reviewer: re-run the evidence on `A` and on the policy commit

- B2 and WS05 tests, plain and under the macOS network sandbox with `B2_OS_NETWORK_DENIED=1`; `tsc`, `eslint`, `prettier --check`.
- The WS05 replay, `npx tsx scripts/track_b/ws05/cli.ts --input synthetic-flat.json --json | shasum -a 256`, must stay `953e521275ef82abe2c054b3feb7dd1603f8bbea7875ff05824f0b921b5c9365`. The B2 mock digest pinned in `binanceAdapter.test.ts` must stay `a295d0b0d22651648c01ef9f04b7bc79cde9243a5310ffc3f21465936991d5a1`.
- `deploy/track-b/build-release.sh "$A" <folder>` twice. The two runs must print the same manifest and `release.sh` digests. These, with `A`, are the values the deployment runbook approves.
- The offline CI check: the path selection, then the scope script on a simulated merge of the policy commit into `N`. The scope script must refuse while unpinned, for an extra changed file, for another base and for a changed `vercel.json`. Then the two container scripts on a scratch copy of `TRACK_B_FILES`.

### 5. Independent review

Of `A` and of the policy commit: the policy commit's diff must be only the three files, with both pins full commit ids.

### 6. Owner: publish

Only the owner pushes, opens the pull request into `main` and merges. On the pull request: both required checks take the Track B path and pass, and Vercel builds no preview for the branch.

## Rehearsal

Steps 2 and 3 were rehearsed in a throwaway local clone. There, `N` was a squash of #265 onto `23d97e9`, because #265 is not merged yet. The replay kept every content file. The only remaining difference from the local branch was the two pins. The policy commit's diff was exactly the three files, and `vercel.json` had the pinned hash. The offline CI check passed all 25 of its checks against it, the container scripts included. The containers were simulated with sandboxed shells, not Docker. The rehearsal pushed nothing and left the local branch untouched.
