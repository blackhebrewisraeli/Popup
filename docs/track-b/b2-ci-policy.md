# Track B CI policy

Every pull request into `main`, and every push to `main`, runs the same CI, whatever the branch name. Track B's tests are one step of it, `Test Track B offline`, in the job `Lint, typecheck, build & test`. They always run, because they take about a minute and a path filter could miss a shared file.

## What runs

- **Lint and typecheck.** The application's `npm run lint` and `npm run typecheck` cover `scripts/track_b/**`.
- **Node 22 container.** `tsc` on the WS05, B2, B3 and B4 projects, then all their tests, each under its own `vitest.config.ts`. A new `*.test.ts` file in any of these folders is picked up without a workflow change. A new Track B folder needs adding to the step.
- **Coverage.** The Node 22 runs write one lcov file per project, which the step copies out of the container's folder for the SonarQube Cloud scan. The scan runs later, outside the containers.
- **Node 24 container**, the server's Node line. All B2, B3 and B4 tests again. Then `liveCli.ts` runs with plain Node and must refuse with `DISABLED` and exit 2.

## What must stay

- **Offline.** The tests run in containers with `--network=none`, and each container first asserts that its only interface is `lo`. Only the `npm ci` container has a network, and it runs no package script.
- **No secrets.** The containers get a copy of the committed files (`git archive`) and no job environment. They have no Git metadata, so the one test that needs it, the reproducible release build, is skipped in CI. Run it locally before a release.
- **The root `vitest.config.ts` exclusion of `scripts/track_b/**`.** The root config uses jsdom and lacks B2's network guard (`offline.setup.ts`), which B3 and B4 also use. Before the exclusion, three B2 tests reached the real `fetch` from the application's test step.
- **`exec` on `/tmp`.** Docker mounts `--tmpfs` as `noexec` by default. The `deploy` tests run stand-in programs from `/tmp`, and 40 of them failed without it.
- **A step in a required job.** The ruleset on `main` requires only `Lint, typecheck, build & test` and `Database migrations and SQL tests`. A separate Track B job could fail without blocking a merge.

To check a change to the step, run its `run` text locally with Docker, with `RUNNER_TEMP` set to a scratch folder. A run without Docker missed both the `noexec` problem and a Linux-only bug in `release.sh`.

`vercel.json` still turns off Vercel's Git deployments for `codex/track-b-*` branches, because Track B is not part of the application. It has no effect on CI.

## History

Until PR #270, pull requests from `codex/track-b-*` branches took a separate path pinned to one base and one reviewed commit. It existed to publish PR #266 and refused every later one. The Git history of this file describes it.
