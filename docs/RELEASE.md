# Releasing a change that touches the database

A merge to `main` deploys the frontend to production within about a minute (Vercel's Git integration). Database migrations reach production only when someone runs `supabase db push`. On 2026-10-23 the frontend from PR #75 went live before its migration: Confirm called a six-argument `execute_paper_portfolio` that production didn't have, and returned PGRST202 for about four minutes.

Production builds now refuse to go live against a database that can't serve them.

## The gate

`npm run build` runs [`scripts/check-db-contract.ts`](../scripts/check-db-contract.ts) before `vite build`. On a Vercel production build (`VERCEL_ENV=production`), the script calls the production database's `release_contract()` with the publishable key. The build fails unless:

- every migration in the commit's `supabase/migrations/` is recorded as applied, and
- every RPC listed in [`src/lib/dbContract.ts`](../src/lib/dbContract.ts) resolves to exactly one function for each argument set the frontend sends, and is executable by exactly the roles listed.

A failed build means the deployment never becomes production: Vercel keeps serving the previous one. The failure names each gap, for example:

```text
Release blocked: the database at https://<ref>.supabase.co can't serve this frontend yet.
  - migration 20261023090000 is not applied
  - execute_paper_portfolio(request_id, risk_profile, budget, holdings, dry_run, expected): no function accepts these arguments (PGRST202)
```

The check is read-only. It holds no service-role key, and `release_contract()` answers only about the versions and function names it is sent. If the database can't be reached, the build fails: a release that can't be checked doesn't ship. Preview builds run the same check and only warn, because a PR's migrations aren't applied until just before it merges. CI and local builds skip it.

`DB_CONTRACT` is typed against `src/integrations/supabase/types.ts`, so an argument the typed client can send but the contract leaves out fails `npm run typecheck`. [`src/test/dbContract.test.ts`](../src/test/dbContract.test.ts) fails when a `.rpc()` call in `src/` names a function the contract doesn't list. When you add or change an RPC call, update `types.ts` and `DB_CONTRACT` in the same PR.

### What blocks production activation

| Path                                                                             | Gated?                                                                                               |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Push or merge to `main` (Vercel Git integration)                                 | Yes: production build                                                                                |
| Redeploy in the dashboard, `vercel redeploy`, `vercel deploy --prod`             | Yes: production build                                                                                |
| Promote a preview to production                                                  | Yes: Vercel rebuilds it with production variables                                                    |
| Instant Rollback, or promoting an earlier production deployment                  | No: nothing is rebuilt. It is safe only because migrations are backward compatible (below)           |
| `vercel deploy --prebuilt --prod`                                                | Only if the local `vercel build --prod` ran with `VERCEL_ENV=production`. Not verified; don't use it |
| A custom Build Command in Vercel project settings that skips `npm run build`     | No. The project uses the framework default (`npm run build`); keep it                                |
| GitHub CI (`Lint, typecheck, build & test`, `Database migrations and SQL tests`) | No. The `main` ruleset requires them to merge, but Vercel deploys `main` whatever CI reports         |
| Edge Functions (`supabase functions deploy`)                                     | No. They deploy separately and aren't part of the contract                                           |

## Release order: expand, then contract

1. **Expand.** Write the migration so the frontend in production keeps working: add functions, arguments with defaults, nullable columns. Don't remove or rename anything the live frontend uses. CI's upgrade check applies it on top of `main`'s schema with production-shaped rows.
2. **Apply and verify before merging.** Once the PR is approved, push its migrations from a checkout of the PR's final head commit:

   ```bash
   supabase db push --dry-run
   supabase db push
   ```

   Then check that production accepts this commit's frontend, from the same checkout:

   ```bash
   VERCEL_ENV=production VITE_SUPABASE_URL=https://tldvgvlswananoxafocw.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key> node scripts/check-db-contract.ts
   ```

   Don't add commits to the PR after this. To change an applied migration, write a new one.

3. **Release the frontend.** Merge. The production build passes the gate and goes live. In the Vercel build log, the line `Database contract: … has all N migrations and every RPC this frontend calls.` confirms it was checked.
4. **Contract, in a later release.** Remove the old compatibility (a default, an overload, a column) only after a release has shipped a frontend that no longer uses it, and after open tabs on the old bundle have had time to reload. That frontend's `DB_CONTRACT` must no longer need the removed piece, or the gate blocks it. A contract migration also means earlier deployments can no longer be rolled back to (see Rollback).

Migrations without frontend changes follow the same order. The gate only reads the database, so pushing first is always safe for the frontend currently in production.

## Delayed migrations

If a PR merges before its migrations are applied, its production build fails with `Release blocked`, and production stays on the previous deployment, which still works because step 1 kept the database backward compatible. To finish the release:

1. Push the migrations from a checkout of `origin/main` (`git switch --detach origin/main`). `db push` sends only the files in its checkout.
2. Redeploy the failed production deployment (Vercel dashboard → the failed deployment → Redeploy, or `vercel redeploy <deployment-url>`).

Don't bypass the gate to ship around a missing migration. A frontend that the database can't serve is the outage the gate prevents.

## Rollback

- **Frontend:** use Vercel Instant Rollback (`vercel rollback <deployment>`). The earlier frontend runs against the current database, which works as long as no contract step has removed something it uses. Before you roll back past a contract migration, run the check above from the rollback target's commit (commits from this one onward have `check-db-contract.ts`).
- **Database:** migrations are forward-only. Undo one with a new migration that restores what the frontend needs, then release it as usual. Never edit or delete rows in `supabase_migrations.schema_migrations` in production.
- **Both:** roll the frontend back first, then fix the database forward.

## `execute_paper_portfolio(expected)`: drift protection is conditional

`expected` (20261023090000) carries the orders a preview showed. A booking that sends it either books those orders, with every price and quantity within 0.5%, or books nothing (PT409). It defaults to null so that a frontend released before that migration kept working. A null `expected` skips the check.

Callers as of `e5c97f5`, all in [`src/hooks/useProposalExecution.ts`](https://github.com/blackhebrewisraeli/Popup/blob/e5c97f5922ff5d3346de7031fb39aede3625bb55/src/hooks/useProposalExecution.ts) (removed in [#234](https://github.com/blackhebrewisraeli/Popup/pull/234)):

| Caller                              | `dry_run` | `expected`           |
| ----------------------------------- | --------- | -------------------- |
| Preview (the effect)                | true      | not sent             |
| `recover()` after a reload          | true      | not sent             |
| `reconcile()` after a lost response | true      | not sent             |
| `confirm()`                         | false     | the previewed orders |

The production bundle (`RoboAdvisor-*.js`, deployment `dpl_qTSFevwQucgUfXXNKkoyKmmZ4xdK`) sends `expected` on its only booking call. A dry run ignores it. The SQL tests call the function directly, with and without it.

So drift protection holds for the shipped UI, but the server does not require it. A booking without `expected`, from a tab still running a pre-#75 bundle or from a direct RPC call by a signed-in user, books at the current server price, however far that has moved. Only the caller's own paper account is affected.

Proposed transition (not done yet; it's a contract step):

1. Done in #75: the server accepts `expected`, and Confirm always sends it.
2. Wait until no booking arrives without it. To make that measurable, a small migration could add `'previewed': expected is not null` to each receipt. Then `select count(*) from paper_order_batches where receipt ->> 'previewed' = 'false'` must stay at 0 for a chosen period.
3. Contract migration: right after the replay lookup, refuse `not dry_run and expected is null` with `check_violation` and a message asking the user to preview again. The replay lookup runs first, so a request ID that already committed still returns its receipt without `expected`, and retries and recovery keep working. Keep the argument's `default null`: previews and recoveries never send it, and `DB_CONTRACT` marks it `sometimes`, so the gate blocks any release that drops the default.

## `dismiss_tactical_signal` (20261028120000)

Dismissal evidence ([DECISION_JOURNAL.md](./DECISION_JOURNAL.md#dismissal-evidence)). The migration only expands: a new table, the RPC and two triggers. It changes no existing grant, policy, function or row, and it backfills nothing.

**Order: database, then frontend.**

1. From a checkout of the PR's final head, `supabase db push --dry-run`, then `supabase db push`. It should list only `20261028120000`.
2. From the same checkout, run the contract check above. It must report every migration applied, `dismiss_tactical_signal(signal_id, reason)` included. Until then the gate blocks this frontend, which calls the RPC.
3. Merge. The production build passes the gate and the new Action Center goes live.

**Between steps 1 and 3**, production still runs the older frontend, which dismisses with a direct `UPDATE` of `trading_signals.status`. The new trigger records each of those dismissals (time, owner as actor, no reason) in the same statement, so none goes unrecorded. Such dismissals show **No reason provided**. An update that matches no row, because another tab resolved the signal first, records nothing, and the old frontend shows no success message for it. No feature flag or other temporary mechanism is needed. Tabs that keep the old bundle open after step 3 behave the same way until they reload.

**Contract step, in a later release.** Revoke the direct path once no old bundle is in use:

```sql
revoke update (status) on public.trading_signals from authenticated;
drop policy "Users can resolve their own pending signals" on public.trading_signals;
```

Keep the recording trigger: it still guards every other path. A dismissal record doesn't say whether the RPC or a direct update wrote it, so old-bundle use can't be measured from it. Wait at least one release after step 3. After the contract step, a stale bundle's Dismiss fails with `42501` and an error toast instead of dismissing. Instant Rollback to a frontend released before `20261028120000` is no longer possible after it.

**Rollback.**

- Frontend: Instant Rollback to an earlier deployment is safe until the contract step. The older bundle's dismissals keep being recorded, without reasons.
- Database: forward-only. Never drop `trading_signal_dismissals` or delete its rows. They are the only record of those dismissals. To withdraw the RPC, revoke its `EXECUTE` in a new migration (and roll the frontend back first, since the gate requires the function). Recorded rows stay readable in the journal.

## Manual Spot experiments (20261114120000)

Storage for [manual Spot experiments](./MANUAL_SPOT_EXPERIMENTS.md). The migration only expands:

- It adds four tables (`binance_spot_owner`, `spot_experiments`, `spot_experiment_entries`,
  `spot_experiment_fills`), one function (`is_binance_spot_owner()`), and their indexes,
  policies and grants.
- It changes no existing table, policy, grant, function or row, and backfills nothing.

At release no frontend used it, and `DB_CONTRACT` was unchanged. The gate still requires every
migration in the commit to be applied, so the database goes first.

**Order: database, then merge.**

1. From a checkout of the PR's final head, run `supabase db push --dry-run`. It should list only
   `20261114120000`. Then run `supabase db push`.
2. From the same checkout, run the contract check above. It must report every migration applied.
3. Merge. The production build passes the gate. Nothing in the app changes.

**What happened (2026-11-13, UTC).** #171 was merged first, so its first production build failed at
the gate. The migration was then pushed from the merge commit, and the failed deployment was
redeployed, as in [Delayed migrations](#delayed-migrations). The retry passed the gate and went
live. The [release record](./MANUAL_SPOT_EXPERIMENTS.md#production-release-2026-11-13) has the
checks.

Until the configuration below is set, no signed-in user can read or add an experiment, the owner
included. The service role can read but never write.

**Recording UI.** The frontend now reads and inserts experiments and calls
`is_binance_spot_owner()`. `DB_CONTRACT` requires that function, executable by `authenticated` only.
Production already has it, so no database step comes before the merge.

**Owner configuration (a separate step).** Until it is set, the recording UI says recording is
unavailable and Account shows no experiments. In the SQL editor, name the owner: the same Popup user ID the `binance-spot-account` function has in
`BINANCE_SPOT_OWNER_USER_ID`. Keep that ID out of the repository.

```sql
insert into public.binance_spot_owner (user_id) values ('<owner user ID>');
```

To revoke all access, run `delete from public.binance_spot_owner;`. To name another owner, update
the row. The previous owner's experiments stay stored but become invisible.

**Rollback.**

- Frontend: Instant Rollback to a deployment from before the recording UI is safe. It never reads
  the tables, and recorded rows stay.
- Database: forward-only. Never drop the tables or delete their rows to undo this. To withdraw
  access, revoke the `authenticated` grants in a new migration. The stored evidence stays.

## Manual Spot scenario snapshot (20261117120000)

An optional [scenario snapshot](./MANUAL_SPOT_EXPERIMENTS.md#scenario-snapshot) on new Manual Spot
experiments. The migration only expands:

- It adds one nullable column, `spot_experiments.scenario_snapshot`, its shape check
  (`spot_experiments_scenario_snapshot_shape`) and an `INSERT` grant on that column to
  `authenticated`.
- It changes no other column, policy, grant, function or row, and backfills nothing: existing
  experiments read as **No scenario recorded**.

The frontend reads the column in Account and sends it when the owner includes a scenario, so it
can't run against a database without it. `DB_CONTRACT` is unchanged (no RPC); the gate's migration
check blocks the frontend until the migration is applied.

**Order: database, then frontend.**

1. From a checkout of the PR's final head, run `supabase db push --dry-run`. It should list only
   `20261117120000`. Then run `supabase db push`.
2. From the same checkout, run the contract check above. It must report all 32 migrations applied.
3. Merge. The production build passes the gate.

**What happened (2026-11-17, UTC).** In this order, as the session that ran it reported:
`supabase db push` from the PR's final head `9c024db` applied `20261117120000` alone at about
00:00Z, the contract check then reported all 32 migrations, and read-only checks found the
constraint, policy and privilege definitions equal to a fresh local build and the existing
experiment, entries and fill unchanged. #187 was then merged as `49b0903` (00:11:38Z).

Checked afterwards, read-only, by a later session: GitHub records #187 merged as `49b0903` from
head `9c024db`; Vercel's production deployment of `49b0903` was created at 00:11:41Z and is
`READY`, so it passed the gate; and the contract check run from a clean checkout of `49b0903`
reports that production has all 32 migrations and every RPC this frontend calls. That later
session did not repeat the definition or row comparisons.

**Between steps 1 and 3**, production runs the older frontend. Its inserts leave the column out
and get a null snapshot; its Account read names its columns and never asks for this one. Nothing
needs a flag.

**Rollback.**

- Frontend: Instant Rollback to a deployment from before this change is safe. It neither reads nor
  writes the column, and stored snapshots stay.
- Database: forward-only. Never drop the column or clear snapshots to undo this. To stop new
  snapshots, revoke the column's `INSERT` grant in a new migration, after rolling the frontend
  back, since a frontend that sends one would then be refused.

## Daily discovery (20261119120000)

Storage for [daily discovery](./MARKET_SCANNER.md#daily-discovery-binance-spot-unattended). The
migration only expands:

- It adds two tables (`discovery_batches`, `discovery_attempts`), one index, their policies and
  grants, one trigger function (`refuse_discovery_change()`) and four triggers that refuse
  `UPDATE`, `DELETE` and `TRUNCATE` on them.
- It adds one check function, `discovery_evidence_consistent()`, executable by `authenticated`
  only, because the batch check runs with the inserting role's privileges. Missing fields, JSON
  null, wrong types and unreadable times make it false, so the check fails closed.
- Reads go through the existing `is_binance_spot_owner()`; writes need `app_metadata.role` =
  `discovery_automation`. It changes no existing table, policy, grant, function or row, and
  backfills nothing.

The frontend reads both tables under Research › Daily candidates, so it can't run against a database
without them. `DB_CONTRACT` is unchanged (no new RPC); the gate's migration check blocks the
frontend until the migration is applied.

**Order: database, then merge, then (separately) activation.**

1. From a checkout of the PR's final head, run `supabase db push --dry-run`. It should list only
   `20261119120000`. Then run `supabase db push`.
2. From the same checkout, run the contract check above. It must report all 33 migrations applied.
3. Merge. The production build passes the gate. Until a batch exists, the owner's board reads
   **No batch to show**; everyone else reads that it is owner-only.
4. Activation is a separate owner decision, after the merge:
   [MARKET_SCANNER.md › Activation](./MARKET_SCANNER.md#activation). The workflow collects nothing
   while `DAILY_DISCOVERY_ENABLED` is unset.

**What happened (2026-11-19, UTC).** As the session that ran it reported, `supabase db push` from
the PR's final head `ff7a55d` applied `20261119120000` alone at 19:54Z, and the contract check then
reported all 33 migrations. #200 was merged as `9c00896` at 20:08:17Z. Checked afterwards,
read-only: Vercel's production deployment of `9c00896` (created 20:08:19Z) is `READY` on the
production alias, so it passed the gate; the contract check from a clean checkout of `9c00896`
reports all 33 migrations and every RPC; both discovery tables are empty. Activation stopped at the
Binance preflight ([MARKET_SCANNER.md › Activation](./MARKET_SCANNER.md#activation)).

**Between steps 1 and 3**, production runs the older frontend, which never reads these tables.

**Rollback.**

- Frontend: Instant Rollback to a deployment from before this change is safe. It never reads the
  tables, and stored batches stay.
- Collection: on the Edge path (live since 2026-11-20), unset the function secret
  `DISCOVERY_EDGE_ENABLED`, and invocations answer 503; `cron.unschedule` the three
  `daily-discovery-*` jobs to stop the schedule. On the GitHub path, unset `DAILY_DISCOVERY_ENABLED`.
  Nothing else changes.
- Database: forward-only. Never drop the tables or delete their rows to undo this (the triggers
  refuse it). To withdraw access, revoke the `authenticated` grants in a new migration, after
  rolling the frontend back.

## Futures execution (20261128120000)

Storage for [owner-approved Futures execution](./FUTURES_EXECUTION.md). The migration only expands:

- It adds three tables (`futures_proposals`, `futures_executions`, `futures_events`), their indexes,
  two trigger functions (`futures_guard_proposal()`, `futures_guard_execution()`) and their
  triggers.
- Only `service_role` gets column-level grants. No browser role can read or write the tables. It
  changes no existing table, policy, grant, function or row, and backfills nothing.

No frontend reads the tables and `DB_CONTRACT` is unchanged. The gate still requires every
migration in the commit to be applied, so the database goes first.

**Order: database, then merge. Activation is a separate owner decision.**

1. From a checkout of the PR's final head, run `supabase db push --dry-run`. It should list only
   `20261128120000`. Then run `supabase db push`.
2. From the same checkout, run the contract check above. It must report all 35 migrations applied.
3. Merge. The production build passes the gate. Nothing in the app changes, and nothing trades:
   the `futures-execution` function is not deployed by a merge, and live entries stay off until
   the [activation steps](./FUTURES_EXECUTION.md#activation-owner-only) are complete.

**Between steps 1 and 3**, production runs the older frontend, which never reads these tables.

**Rollback.**

- Frontend: Instant Rollback to a deployment from before this change is safe. It never reads the
  tables.
- Trading: unset `FUTURES_LIVE_ENABLED` to stop proposals and approvals. Reconciliation of an open
  position continues. To stop everything, also delete the Futures key on Binance and unschedule
  `futures-execution-tick`.
- Database: forward-only. Never drop the tables or delete their rows: they are the record of every
  proposal, decision and order outcome. To withdraw access, revoke the `service_role` grants in a
  new migration.

## Futures Telegram smoke test (20261128130000)

Storage for the [Telegram smoke test](./FUTURES_EXECUTION.md#telegram-smoke-test). The migration
only expands: one table (`futures_telegram_tests`), its index, one trigger function
(`futures_guard_telegram_test()`) and its trigger, and column-level grants to `service_role` only.
It changes no existing table, policy, grant, function or row. No frontend reads it and
`DB_CONTRACT` is unchanged.

**Order: database, then merge, then (separately) deploy and the smoke test.**

1. From a checkout of the PR's final head, run `supabase db push --dry-run`. It should list only
   `20261128130000`. Then run `supabase db push`.
2. From the same checkout, run the contract check above. It must report all 36 migrations applied.
3. Merge. The production build passes the gate. Nothing in the app changes and nothing trades.
4. The smoke test's deploy, secrets and webhook are owner steps in
   [FUTURES_EXECUTION.md › Telegram smoke test](./FUTURES_EXECUTION.md#telegram-smoke-test).
   `FUTURES_LIVE_ENABLED` stays unset.

**Rollback.** Frontend: Instant Rollback is safe; it never reads the table. Telegram: call
`deleteWebhook` for the bot, or unset `TELEGRAM_WEBHOOK_SECRET` (every webhook call then answers
401). Database: forward-only; never delete TEST rows.
