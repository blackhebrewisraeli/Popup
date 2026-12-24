# Owner-approved Binance USDⓈ-M Futures execution

**Status: deployed and connected to Telegram, live trading off.** It cannot place an order.

- **Done by 2026-11-27:** both migrations were applied, the function was deployed, and the Telegram
  bot, webhook and owner binding were set up. Approve, a duplicate press and Reject all passed in
  the [Telegram smoke test](#telegram-smoke-test).
- **Still off (stored state checked read-only on 2026-12-24):** no Binance Futures key is configured.
  `FUTURES_LIVE_ENABLED`, `FUTURES_ENTRY_RULE` and `FUTURES_RISK_LIMITS` are unset. The tick is not
  scheduled, and there are no proposals or executions. `ENTRY_RULES` is empty in the code.
- **Never done:** no request has been sent to Binance and no order has been placed.

Live entries stay off until the owner completes [activation](#activation-owner-only). No Futures
entry rule has been approved, so nothing is proposed even after activation until one is.

The `futures-execution` Edge Function proposes one Long on a Binance USDⓈ-M perpetual when an
approved entry rule finds a candidate, sends the owner a private Telegram message with Approve and
Reject, and only on the owner's approval of that exact proposal enters at 5× isolated margin,
confirms the fill and places exchange-side exits. It reports actual order and protection status in
Telegram.

It does not touch the Spot workflow. The read-only `binance-spot-account` function, its key check
and its secrets are unchanged.

## Fixed scope

These are code, not settings:

- Binance USDⓈ-M Futures (`https://fapi.binance.com`), USDT-margined perpetuals.
- Long only, isolated margin, 5× leverage, one-way position mode.
- **44 USDT total experiment budget.** A trade's collateral (notional ÷ 5) never exceeds what is
  left of it after cumulative losses.
- One pending proposal and one open execution at a time.

## Flow

1. **Detect** (scheduled tick, every minute). Runs the rule named by `FUTURES_ENTRY_RULE` from
   `ENTRY_RULES` in [`engine.ts`](../supabase/functions/futures-execution/engine.ts). The registry is
   empty. The Spot liquidity ranking and the daily model score are not entry rules. Synthetic
   candidates exist only in the local tests.
2. **Propose.** Reads the symbol's filters, best ask, mark price and the account's taker fee rate.
   Sizes the order (below), stores an immutable proposal and sends it to the owner's private chat
   with Approve and Reject. The message shows the contract, signal reason, entry price bound,
   size, notional, collateral, stop trigger, estimated loss at the stop in USDT, exit targets,
   cumulative loss so far, the budget and the expiry.
3. **Approve.** Only a press from `TELEGRAM_OWNER_USER_ID` in the private chat
   `TELEGRAM_OWNER_CHAT_ID`, on the message that showed the proposal, with the button's hash
   matching the stored terms, counts. The database decides a proposal once and refuses approval at
   or after expiry by its own clock. Duplicates and late presses are answered and ignored.
4. **Recheck before the entry.** Risk limits unchanged since the proposal. Cumulative loss and
   budget still allow the trade. API key permissions are Futures trading only. Ask within the
   approved limit and within `maxPriceMoveBps` of the reference. One-way mode, single-asset mode,
   trading allowed. Symbol flat with no open orders. Isolated margin and 5× set and read back.
   Auto-add margin off. 5× bracket covers the notional. Available USDT covers the collateral. Any
   value that can't be read refuses the entry.
5. **Enter.** One `LIMIT` `IOC` buy at the entry bound, client order ID `pf-<proposal>`. The state is
   written before the request. An unknown answer (timeout, 5xx, the 503 "Unknown error" variant,
   -1006/-1007) is resolved by querying that ID. If Binance has no such order after its 5 s
   `recvWindow`, it was never placed. The entry is never resent.
6. **Protect the filled quantity.** `STOP_MARKET` with `closePosition=true` on mark price, and one
   `TAKE_PROFIT_MARKET` per target with `reduceOnly=true`, sized from the actual fill. Neither can
   open a short. Each algo ID is queried before any retry.
7. **If the fill can't be protected:** cancel the entry remainder, close with a reduce-only market
   order, confirm the position is flat and no order is left, and alert the owner. Until then the
   execution stays `unresolved` and blocks new proposals and entries, and every tick retries.
8. **Reconcile** (every tick, also after a restart). An entry left unknown is resolved. A missing
   stop is replaced or the position is closed. Once the position is flat, every remaining exit is
   cancelled and verified gone. Then the trade's net result (realized PnL, commissions and funding
   in USDT from Binance income) is recorded once.

## Sizing and the two loss limits

The plan takes the largest quantity on the lot grid such that:

- the loss if the stop fills at its trigger, from the worst entry price, **plus taker fees both
  ways**, stays within `maxLossPerTradeUsdt` and within what is left of `maxCumulativeLossUsdt`;
- the collateral stays within what is left of the 44 USDT budget.

If even the smallest order Binance accepts (`minQty`, `MIN_NOTIONAL`, step size) breaks either, the
trade is **skipped** with the figures in the reason. Funding, slippage and gaps through the stop are
not in the estimate. A real loss can exceed it.

**Cumulative loss** is the sum of losing closed trades' net results. Wins don't offset it. A
closed trade whose result can't be verified stops new proposals. That happens when a commission or
funding entry isn't in USDT (BNB fee payment), or no realized-PnL entry exists yet.

## Dry-run Long/Short plans (local only)

`planOrder` in [`plan.ts`](../supabase/functions/futures-execution/plan.ts) plans one Long or Short
from a candidate that brings its own prices: an entry trigger on mark or last price (`>=` for a
Long, `<=` for a Short), an entry limit, a stop loss and a take profit. Only the tests and the
local plan-file command below call it. The live flow, the engine and the Telegram proposal still use
the Long-only plan above, and nothing from `planOrder` is stored, sent or placed.

- Every price must sit on the tick grid inside the price filter, in side order: Long
  `stop < trigger ≤ limit < take profit`, Short `take profit < limit ≤ trigger < stop`.
- Size, notional and loss come from the entry limit, the worst price the limit can fill at. The
  quantity rounds down to the lot grid, and the smallest order (`minQty`, `MIN_NOTIONAL`) must fit.
- The loss at the stop assumes the stop fills `stopSlippageBps` past its trigger, then on the next
  tick against the trade, plus the taker fee on both fills. It is a planned estimate. Gaps, wider
  slippage and funding can exceed it.
- Risk sizing (default) takes the largest quantity whose loss fits the lesser of
  `maxLossPerTradeUsdt` and what is left of `maxCumulativeLossUsdt`, and whose initial margin plus
  entry fee fits the lesser of the available collateral and what is left of the 44 USDT budget.
  Maximum-collateral sizing fills that collateral room and is refused, with its size and loss, if
  the loss breaks those limits.

Synthetic SOLUSDT Short (5 bps taker fee per fill, 5 bps stop slippage, 2 USDT cap, 43.92 USDT
available): the stop fill is 72.14 × 1.0005 = 72.17607, so 72.18. The loss per unit is
2.18 + (70 + 72.18) × 0.0005 = 2.25109. 2 ÷ 2.25109 rounds down to 0.88 SOL: 61.6 USDT notional,
12.32 USDT collateral, 1.9809592 USDT planned loss. Maximum-collateral sizing would take 3.12 SOL
with a 7.0234008 USDT loss, so it is refused.

### Evaluate one plan from a local file

```bash
mkdir -p .zerochart-plans/futures
cp docs/futures-plan.example.json .zerochart-plans/futures/sol-short.json
npx tsx scripts/futuresPlanFile.ts sol-short.json
```

[`futuresPlanFile.ts`](../scripts/futuresPlanFile.ts) reads one JSON file and runs `planOrder`'s
risk sizing on it. It is offline: no network, key, account, order, database or Telegram. It reads
only regular `.json` files in `.zerochart-plans/futures/`, which is gitignored, so the owner's
figures stay out of the repository and no other file on the machine is read. Name the file alone or
by its path into that directory. Start from
[`futures-plan.example.json`](futures-plan.example.json) and change the values. The file has
exactly five groups: `candidate` (symbol, side, entry trigger and its price type, entry limit, stop
loss, take profit), `rules` (the contract filters), `limits` (per-trade and cumulative loss caps),
`account` (cumulative loss so far, available collateral) and `assumptions` (taker fee rate per fill,
stop slippage in bps). Prices, quantities and amounts must be decimal strings (`"70.05"`): a JSON
number is refused because parsing can round it. The contract rules are the file's own inputs. They
are not checked against Binance's current rules.

A planned trade prints the dry-run plan (quantity, notional, initial margin, entry fee reserve,
modeled stop fill, loss at the stop). Then it names every limit the next lot step would break,
each checked against its own cap with the same exact decimals and lot grid as the sizing. A limit
that is broken but not the tightest is listed too. A planned trade always has a positive quantity:
lot filters a real contract never sets to 0 (tick, step, minQty, maxQty, market maxQty, minimum
notional) are refused as invalid input. It is never below the smallest valid order: the first lot
step that meets both `minQty` and `MIN_NOTIONAL`. That order is checked against the same loss and
collateral caps that size the plan, with the loss compared exactly, so a loss over the cap by even
1e-18 is exit 1. Only the dry run does this. The live planner's sizing is unchanged.

- Exit 0: planned.
- Exit 1: the input is valid, but no quantity fits. The planner's reason is shown, for example
  that the smallest valid order breaks a limit, or that the cumulative loss allowance is used up.
- Exit 2: invalid input. Every problem is listed: a file outside the plan directory, JSON, missing
  or unknown keys, values out of bounds, prices off the tick grid or out of side order.

`--json` (`npx tsx scripts/futuresPlanFile.ts --json sol-short.json`) prints one result object on
stdout instead of the text, with the same exit codes. Invalid input goes to stdout too, so a caller
reads one stream. `version` is 1 and changes only when a field changes meaning or is removed.
`status` is `planned`, `does_not_fit` or `invalid_input`. A planned result has `plan` (planOrder's
plan as is, with the contract rules) and `nextLotStep` (`quantity` and `blockedBy`, every limit
that quantity breaks). The other two have `reasons`. Every price, quantity and amount is an exact
decimal string, never a JSON number.

Callers branch on `status` and the exit code, which always agree (`planned` 0, `does_not_fit` 1,
`invalid_input` 2). `reasons` and `blockedBy` are explanations for a person to read: show them, but
do not parse or match their wording, which can change without a new `version`.

The example is the synthetic SOLUSDT Short with 10 USDT available, so collateral binds. 0.71 SOL
needs 9.94 USDT margin plus a 0.02485 USDT entry fee reserve, 9.96485 USDT in total. 0.72 SOL would
need 10.08 + 0.0252 = 10.1052 USDT, above the 10 USDT available.

### Evaluate several plans in one run

```bash
npx tsx scripts/futuresPlanBatch.ts sol-short.json sol-long.json sol-tight.json
```

[`futuresPlanBatch.ts`](../scripts/futuresPlanBatch.ts) takes an explicit list of plan files in
`.zerochart-plans/futures/` and evaluates them one after another, offline, exactly as the
single-file command does. It prints one JSON report on stdout:
`{ "version": 1, "results": [...] }`. `results` holds one entry per name given, in the order given,
and each entry is the result `futuresPlanFile.ts --json <file>` prints for that file, with its own
`version`, `status` and `source`. A file outside the plan directory, an unreadable file, invalid
JSON or a plan that does not fit becomes that file's `invalid_input` or `does_not_fit` result, and
the files after it are still evaluated. Naming a file twice evaluates it twice. Each plan is
evaluated independently against its own inputs: the batch does not reserve collateral across plans
or enforce a combined loss limit, so plans that each fit can exceed the limits together. The report's
`version` changes only when a report field changes meaning or is removed.

The batch exit codes describe the whole run, not one plan:

- Batch exit 0: every result is `planned`.
- Batch exit 1: the report is complete, but at least one result is `does_not_fit` or
  `invalid_input`. Read each result's `status` to see which.
- Batch exit 2: no file was named. The usage goes to stderr, and there is no report.

#### Shared inputs and entries in one batch file (`--entries`)

```bash
cp docs/futures-batch.example.json .zerochart-plans/futures/batch.json
npx tsx scripts/futuresPlanBatch.ts --entries batch.json
```

The opt-in `--entries` mode reads one batch file from the same directory instead of a list of
plan files. The filename-list mode above and its exit codes are unchanged.

- **Shape:** the file has `version` (1), the shared `limits`, `account` and `assumptions` (the
  same groups and rules as in a plan file), and `entries`. `entries` is an ordered, non-empty list
  of `{ "id", "candidate", "rules" }`. Start from
  [`futures-batch.example.json`](futures-batch.example.json): a SOLUSDT Short and an ETHUSDT Long
  against 10 USDT of shared collateral.
- **IDs:** every entry needs an `id`: unique, stable, 1 to 64 letters, digits, `.`, `_`, `:` or
  `-`, starting with a letter or digit.
- **Entries:** each entry plus the shared groups goes through the single-plan validation and
  planner, as one plan file holding both would. Its result is that plan's `--json` result with
  the entry's `id` first, in entry order, with decimals as exact strings.
- **No overrides:** an entry may hold only `id`, `candidate` and `rules`. A shared group inside an
  entry is refused, never applied, and an account or limit field inside `candidate` or `rules` is
  an unknown key.

Errors come at two levels.

- **Batch-level errors** stop the run before any entry is planned. Stdout holds one error,
  `{ "version": 1, "status": "invalid_batch_input", "source", "reasons" }`, listing every problem
  at once, and the batch exit is 2. They cover:
  - a batch file outside the plan directory, unreadable, or not valid JSON;
  - a missing or wrong `version`, or an unknown top-level key;
  - a missing or invalid shared group or value, checked once, exactly as in a plan file;
  - a missing or empty `entries` list, or an entry that is not an object;
  - an entry `id` that is missing, malformed or already used by an earlier entry.

  IDs are checked before anything runs because each result is matched to its entry by ID. An
  entry without a usable ID could not be reported, and a duplicate would make two results
  ambiguous. So one bad ID refuses the whole file rather than one entry.

- **Per-entry errors** belong to one entry. That entry gets its own result with its `id`, and the
  entries before and after it are still planned. A missing or invalid `candidate` or `rules`, an
  unknown key, a shared group inside the entry, or prices the planner refuses (off the tick grid
  or out of side order) give `invalid_input`. A valid entry that no quantity fits gives
  `does_not_fit`.

The entries are independent alternatives against the same account snapshot. The batch does not
rank them, allocate collateral across them, call an API or submit orders. Changing the shared
collateral re-sizes every entry. In the example, 10 USDT gives 0.71 SOL and 0.016 ETH (collateral
binds). At 43.92 USDT, the 2 USDT loss cap binds instead: 0.88 SOL and 0.03 ETH. Those sizes are
alternatives, not one combined position.

Batch exit codes with `--entries`:

- Batch exit 0: every entry's result is `planned`.
- Batch exit 1: the report is complete, but at least one entry's result is `does_not_fit` or
  `invalid_input`.
- Batch exit 2: nothing planned and no report. Either a batch-level error is on stdout, or
  `--entries` was not followed by exactly one file name (or was not the first argument), and the
  usage went to stderr.

## Owner risk limits — `FUTURES_RISK_LIMITS`

One JSON secret with exactly these keys. It has no defaults. If it is unset, malformed, has an
unknown key or a value out of bounds, nothing is proposed or approved. Changing it invalidates any
pending proposal.

| Key                     | Meaning                                                      | Allowed               |
| ----------------------- | ------------------------------------------------------------ | --------------------- |
| `symbols`               | USDT perpetuals the rule may propose                         | 1–5 symbols           |
| `maxLossPerTradeUsdt`   | Cap on one trade's estimated loss at the stop, fees included | > 0, ≤ cumulative cap |
| `maxCumulativeLossUsdt` | Cap on the experiment's cumulative loss                      | > 0, ≤ 44             |
| `stopDistancePercent`   | Stop trigger below the reference ask                         | 0.1–20                |
| `takeProfitR`           | Targets as multiples of the stop distance, ascending         | 1–3 values            |
| `entrySlippageBps`      | Entry bound above the reference ask                          | integer 0–100         |
| `maxPriceMoveBps`       | On approval, how far the ask may have moved                  | integer 1–500         |
| `proposalTtlSeconds`    | Proposal expiry                                              | integer 60–1800       |

Decimals are strings: `{"symbols":["<SYMBOL>"],"maxLossPerTradeUsdt":"<owner>","maxCumulativeLossUsdt":"<owner>","stopDistancePercent":"<owner>","takeProfitR":["<owner>"],"entrySlippageBps":<owner>,"maxPriceMoveBps":<owner>,"proposalTtlSeconds":<owner>}`

## Secrets and switches

| Name                                  | Purpose                                                              |
| ------------------------------------- | -------------------------------------------------------------------- |
| `FUTURES_LIVE_ENABLED`                | Exactly `true` activates proposals and approvals. Unset by default.  |
| `FUTURES_ENTRY_RULE`                  | ID of an approved rule in `ENTRY_RULES`. Unset: nothing is detected. |
| `FUTURES_RISK_LIMITS`                 | The owner limits above.                                              |
| `BINANCE_FUTURES_API_KEY` / `_SECRET` | Dedicated Futures key. Refused if equal to `BINANCE_SPOT_API_KEY`.   |
| `TELEGRAM_BOT_TOKEN`                  | Bot that sends proposals.                                            |
| `TELEGRAM_WEBHOOK_SECRET`             | `secret_token` given to `setWebhook` (A–Z, a–z, 0–9, `_`, `-`).      |
| `TELEGRAM_OWNER_USER_ID` / `_CHAT_ID` | The owner and their private chat with the bot.                       |

Turning `FUTURES_LIVE_ENABLED` off stops proposals and approvals. Reconciliation of an open
position continues. Storage uses the project's secret key against `futures_proposals`,
`futures_executions` and `futures_events`. No browser role can read or write them. The function
answers only in `eu-west-1`, where this project's functions have reached Binance before.

## Activation (owner only)

Each step is the owner's to take, in order. Never paste a key, secret or token into chat, an issue
or a PR.

The list covers a full setup, so it also works for a rebuild. In the current project, steps 1, 4
and 7 and the Telegram secrets in step 5 were done by 2026-11-27. Steps 2 and 3, the Binance
secrets in step 5, and steps 8 to 12 remain. The function was deployed that day (step 6), but
`plan.ts` has changed since, so deploy again from current `main` before activating.

1. **Merge, then apply the migration** from a checkout of `origin/main`:
   `supabase db push --dry-run`, then `supabase db push` ([release](RELEASE.md)). Vercel production
   builds stay blocked until the migration is applied.
2. **Binance account.** Confirm Futures is available to you and enabled on the account. Set
   one-way position mode and single-asset mode. Keep auto-add margin off for the symbols. Pay fees
   in USDT, not BNB, or results stay unverified.
3. **Binance API key.** Create a dedicated key with reading and **Enable Futures** only: no
   withdrawals, internal or universal transfers, Spot & Margin, Margin, Options or Portfolio Margin.
   The function refuses any other key. See owner decisions on IP restriction.
4. **Telegram.** Create a bot with @BotFather, start a private chat with it, and note your numeric
   user ID. In a private chat the chat ID equals it.
5. **Secrets** (leave `FUTURES_LIVE_ENABLED`, `FUTURES_ENTRY_RULE` and `FUTURES_RISK_LIMITS` unset
   for now): `supabase secrets set --project-ref <ref> BINANCE_FUTURES_API_KEY=… BINANCE_FUTURES_API_SECRET=… TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… TELEGRAM_OWNER_USER_ID=… TELEGRAM_OWNER_CHAT_ID=…`
6. **Deploy:** `supabase functions deploy futures-execution --project-ref <ref>`.
7. **Webhook and smoke test.** Follow the [Telegram smoke test](#telegram-smoke-test). It
   registers the webhook (`url=https://<ref>.supabase.co/functions/v1/futures-execution?forceFunctionRegion=eu-west-1`,
   your `secret_token`, `allowed_updates=["callback_query"]`, `drop_pending_updates=true`) and
   checks the owner binding before anything can trade.
8. **Schedule the tick** (SQL editor), like the other scheduled functions:

   ```sql
   select cron.schedule('futures-execution-tick', '* * * * *', $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
         || '/functions/v1/futures-execution',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'x-region', 'eu-west-1',
         'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'secret_key')
       ),
       timeout_milliseconds := 150000
     );
   $$);
   ```

9. **Check it is inert:** the tick answers `"rule":"no entry rule configured"` and
   `futures_events` stays empty.
10. **Approve an entry rule** through a reviewed PR that adds it to `ENTRY_RULES`, then set
    `FUTURES_ENTRY_RULE` to its ID.
11. **Set `FUTURES_RISK_LIMITS`** with your values.
12. **Activate:** `FUTURES_LIVE_ENABLED=true`. To stop, unset it. If you need to stop everything,
    also delete the key on Binance and unschedule the tick.

## Telegram smoke test

Checks the bot, the webhook, the owner binding and one-time decisions without Binance. A TEST
message has its own table (`futures_telegram_tests`): it never creates a proposal or an execution,
and the function builds no Binance client for it. It needs only `TELEGRAM_BOT_TOKEN`,
`TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_OWNER_USER_ID` and `TELEGRAM_OWNER_CHAT_ID`. Keep
`FUTURES_LIVE_ENABLED` unset. No Binance key is needed.

1. **Find your numeric IDs** before the webhook exists (`getUpdates` stops working once one is
   set). After pressing Start in the bot's private chat, run this in your own terminal. `read -rs`
   keeps the token off the screen and out of shell history:

   ```bash
   read -rs TELEGRAM_BOT_TOKEN && curl -s "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates" | python3 -c 'import json,sys; [print("user", m["from"]["id"], "chat", m["chat"]["id"], m["chat"]["type"], m.get("text")) for m in (u.get("message") for u in json.load(sys.stdin)["result"]) if m]'; unset TELEGRAM_BOT_TOKEN
   ```

   It prints a line like `user 123456789 chat 123456789 private /start`. In a private chat both
   numbers are the same positive integer. If nothing prints, send the bot any message and run it
   again (Telegram keeps updates for 24 hours).

2. **Enter the secrets** in the Supabase Dashboard › Edge Functions › Secrets
   (`https://supabase.com/dashboard/project/<ref>/functions/secrets`): `TELEGRAM_BOT_TOKEN` (from
   @BotFather), `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_OWNER_USER_ID` and `TELEGRAM_OWNER_CHAT_ID`
   (the two numbers above). Make the webhook secret with `openssl rand -hex 32` (Telegram allows
   1–256 of A–Z, a–z, 0–9, `_`, `-`). Saving needs no redeploy. Never paste these into chat.
3. **Deploy** the function once: `supabase functions deploy futures-execution --project-ref <ref>`.
4. **Register the webhook** from the SQL editor, with the project's Vault secrets as the
   scheduled functions use:

   ```sql
   select net.http_post(
     url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
       || '/functions/v1/futures-execution',
     headers := jsonb_build_object(
       'Content-Type', 'application/json',
       'x-region', 'eu-west-1',
       'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'secret_key')
     ),
     body := '{"action":"telegram_setup"}'::jsonb
   );
   ```

   Then `select status_code, content from net._http_response order by id desc limit 1;` should
   show `200` and `{"webhookSet":true,"bot":"@PopupFuturesBot","webhookUrlMatches":true,"pendingUpdates":0,"lastError":null}`.
   The answer contains no token or secret.

5. **Send a TEST**: run the same statement with `{"action":"telegram_test"}`. The response is
   `{"sent":true,"test":"<8 characters>","expiresAt":"…"}`. The private chat receives
   **TEST — Telegram smoke test for the Popup Futures bot** with ✅ Approve (TEST) and ✖ Reject
   (TEST). It expires after 10 minutes, and only one TEST is pending at a time.
6. **Press the buttons:**
   - ✅ Approve (TEST): Telegram shows **TEST approved — no order placed.** and the message gains
     **TEST APPROVED by the owner at hh:mm:ss UTC.** The buttons stay.
   - Either button again: **TEST already approved — nothing was done.**
   - To exercise Reject, send another TEST and press ✖ Reject (TEST): **TEST rejected — no order
     placed.**

If your own press answers **Not authorized.**, `TELEGRAM_OWNER_USER_ID` or
`TELEGRAM_OWNER_CHAT_ID` doesn't match your account (repeat step 1, after removing the webhook
with `deleteWebhook`). `"sent":false` with "Telegram refused the message" means the token or chat
ID is wrong, or Start wasn't pressed. No answer at all means the webhook isn't reaching the
function: rerun step 4 and read `lastError`. Each TEST leaves one row in
`futures_telegram_tests` and `telegram_test_*` rows in `futures_events`. A press from anyone else
can't be shown from your own private chat, because only you see its buttons. The automated tests
cover it (`Not authorized.` for another user, a group or another private chat).

## Owner inputs still missing

- **An approved Futures entry rule.** The Spot liquidity ranking and the daily model score are not
  Futures signals. A rule needs: the signal and its data source, timeframe and bar-close timing,
  symbol universe, a stop placement from the setup's invalidation (today a fixed percent below the
  ask), exit logic (today R multiples of the stop distance), a cooldown or de-duplication after a
  rejected or expired proposal, and any daily proposal limit or maximum holding time.
- All `FUTURES_RISK_LIMITS` values.
- The Binance Futures API key and secret.

The Telegram bot, webhook secret and owner IDs are no longer missing: they were configured on
2026-11-27.

## Owner decisions before activation

- **Eligibility.** Whether Binance USDⓈ-M Futures and API trading are permitted for your
  jurisdiction and account. The function checks only that the account can trade.
- **IP restriction.** Supabase Edge Functions have no fixed egress IP, so the key can't be
  IP-restricted from here. Accept that, or run the function where you can whitelist an IP.
- **Cumulative loss definition.** Gross losses (default here, stricter) or net of wins.
- **Fees in BNB.** Keep USDT fees, or accept that results stay unverified and block new entries.
- **Manual trading on the same symbols.** Results assume no other trading on the symbol while an
  execution is open. Preflight requires it flat with no orders at entry, but manual trades after
  that would enter the recorded result.

## Verification

Automated, local mocks only ([`futuresFlow.test.ts`](../src/test/futuresFlow.test.ts),
[`futuresPlan.test.ts`](../src/test/futuresPlan.test.ts), SQL
[`futures_execution.test.sql`](../supabase/tests/futures_execution.test.sql)): approval,
rejection, expiry, duplicate approval, non-owner and group-chat presses, a button not matching the
stored hash, live off by default, rule and limits required, synthetic Telegram commands ignored,
price and limit changes, account settings and key permissions, the smallest-order skip, partial
fills, unknown and never-accepted entry answers, failed stop placement with a verified close, an
unresolved close that blocks entries until a later tick resolves it, restart reconciliation,
sibling exits cancelled after the stop fires, a replaced stop, a finished stop with a long left,
result recording and the cumulative loss limit. Dry-run Long/Short plans: the SOLUSDT Short above,
refused maximum-collateral sizing, a Long, inverted Short exits, tick and lot grids, the
minimum-notional skip and a remaining cumulative allowance below the per-trade cap. The signing test reproduces Binance's documented
HMAC example. The SQL test checks immutability, single decisions, expiry by the database clock, one
open execution, final states and grants.

Verified live on 2026-11-27, Telegram only: the deployed function sent two TEST messages. The first
was approved at 05:59 UTC, and a second press on it was recorded as a duplicate. The second was
rejected at 06:01 UTC. The rows are in `futures_telegram_tests` and `futures_events`. The webhook's
registration has not been rechecked since.

Not verified: any request to live Binance, or a real proposal in Telegram. In particular,
`fapi.binance.com` reachability from `eu-west-1`, live `algoStatus` values, whether Binance accepts
the close-all stop beside the reduce-only targets, and how soon income entries appear after a close.

## Binance and Telegram references (read 2026-11-27)

- [USDⓈ-M general info](https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info):
  base URL, signing, `recvWindow`, HTTP 503 variants.
- [Error codes](https://developers.binance.com/docs/derivatives/usds-margined-futures/error-code),
  [change log](https://developers.binance.com/docs/derivatives/change-log): conditional orders on
  `POST /fapi/v1/algoOrder` since 2025-12-09.
- [Trade](https://developers.binance.com/docs/derivatives/usds-margined-futures/trade/rest-api),
  [account](https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api)
  and [filters](https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/common-definition).
- [API key permissions](https://developers.binance.com/docs/wallet/account/api-key-permission).
- [Telegram Bot API](https://core.telegram.org/bots/api): `setWebhook` `secret_token`,
  `callback_data` 1–64 bytes, `answerCallbackQuery`.
- [Supabase regional invocation](https://supabase.com/docs/guides/functions/regional-invocation)
  (`forceFunctionRegion`) and
  [background tasks](https://supabase.com/docs/guides/functions/background-tasks)
  (`EdgeRuntime.waitUntil`).
