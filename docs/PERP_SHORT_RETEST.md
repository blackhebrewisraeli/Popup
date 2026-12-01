# Short entry after a failed retest (research, offline)

**Hypothesis.** Waiting for a failed retest after a confirmed downside breakout improves net results
compared with entering right after the same breakout confirmation.

This compares two entry timings for the same Shorts on saved Binance USDⓈ-M perpetual klines. The
comparison is offline. Only the fetcher sends requests, to public market-data endpoints with no
key. Nothing reads an account, places an order, or writes to the database or Telegram. Candidate
discovery, the dashboard, the batch CLI, TradingView alerts, Telegram and live execution are out
of scope. The published breakout baseline,
[`two-close-directional-breakout-15m` 1.0.0](PERP_BREAKOUT_SCAN.md), is unchanged: it now only
exports `parseCandle` (with an interval argument) and `economicsRefusal`.

Code:

- [`perpShortRetest.ts`](../scripts/perpShortRetest.ts) is pure: the rule, both arms, exits, the
  summary and coverage.
- [`perpShortRetestRun.ts`](../scripts/perpShortRetestRun.ts) is the freeze and run command.
- [`perpShortRetestFetch.ts`](../scripts/perpShortRetestFetch.ts) saves the data.

## Run of 2026-12-01: BTCUSDT, ETHUSDT, SOLUSDT

The owner fixed the candidates and the setup window: 2026-09-01 00:00 to 2026-11-30 00:00 UTC, end
exclusive. The reference basket is unchanged. The rule, both arms, the levels, the hold and the
split are as frozen below. No contract or date was changed after any result.

**Data and provenance.** The data is saved in `.zerochart-market-data/perp-short-retest/`, which is
gitignored. Its SHA-256 is `28e74d15…0bfa`.

- **Source:** 84 public requests to `GET https://fapi.binance.com/fapi/v1/klines`, 12:18:05–12:18:40Z
  on 2026-12-01, each recorded with its URL, time and row count in the provenance file.
- **15m klines:** 8,764 each for the 3 candidates and BNBUSDT and XRPUSDT, 2026-08-30 23:30Z →
  2026-11-30 06:30Z.
- **5m klines:** 25,996 each for the 3 candidates, 2026-09-01 00:00Z → 2026-11-30 06:20Z.
- **Gaps:** none. No interval is missing and no row is invalid.
- **Contract filters:** `GET /fapi/v1/exchangeInfo` at 2026-12-01 12:18:40Z. This is the
  **current snapshot, not the filters in force during the window**. The tick sizes are BTC 0.10,
  ETH 0.01 and SOL 0.01.
- **Costs:** 5 bps taker fee and 5 bps adverse slippage per fill, the breakout scan's defaults. This
  is not an account fee rate, and funding is not modeled.

**Freeze.** The protocol was written before the run.

- The setup window is 2026-09-01 00:00Z → 2026-11-29 23:45Z, the requested window exactly.
- Evaluation starts at 2026-10-30 23:45Z. Development setups end by 2026-10-30 17:00Z, so the 6 h
  35 min horizon finishes before evaluation starts.
- 0 setups were embargoed. No boundary was skipped.

**Results.** The arms differ only in when they enter. Net results are after modeled costs, as total
return on equal notional and as total R, where each trade is divided by its own risk at the fill.

| Period · arm            | Setups | Signals | No signal             | Filled | Skipped | No-fill | Stop / target / time | Net total         | Per filled trade |
| ----------------------- | -----: | ------: | --------------------- | -----: | ------: | ------: | -------------------- | ----------------- | ---------------- |
| Development · reference |     78 |      77 | 1 no bound            |     24 |       0 |      53 | 17 / 0 / 7           | −14.41% / −18.42R | −0.60% / −0.77R  |
| Development · retest    |     78 |      17 | 47 exp, 13 inv, 1 nb  |      9 |       1 |       7 | 7 / 0 / 2            | −4.95% / −7.33R   | −0.55% / −0.81R  |
| Evaluation · reference  |     50 |      50 | none                  |     16 |       1 |      33 | 7 / 1 / 8            | −6.89% / −1.66R   | −0.43% / −0.10R  |
| Evaluation · retest     |     50 |      14 | 32 expired, 4 invalid |      6 |       1 |       7 | 5 / 0 / 1            | −2.34% / −4.04R   | −0.39% / −0.67R  |

In the "No signal" column, "exp" is expired, "inv" is invalidated, and "nb" / "no bound" means no
entry price below the stop meets 1.5. **Ambiguous and unresolved exits: 0** in both arms and both
periods.

**Paired comparison over shared setups.** A setup an arm didn't fill counts zero for that arm.

- **Development (78 setups):**
  - fills: both 8, reference only 16, retest only 1, neither 53;
  - retest − reference: +9.46% / +11.09R.
- **Evaluation (50 setups):**
  - fills: both 3, reference only 13, retest only 3, neither 31;
  - retest − reference: **+4.54% on equal notional, −2.38R**;
  - the reference arm made −5.53% / −0.11R on the 13 setups the retest missed.
- **After a stop exit:** price later reached the target on 2 of 5 retest stops in evaluation (and
  2 of 7 in development). On the reference arm, it did on 0 of 7 in evaluation and 1 of 17 in
  development. This is recorded apart and is not counted in the results.

**Verdict.** The hypothesis is not supported.

- Both arms lost after costs in both periods.
- In evaluation, the retest arm's smaller equal-notional loss comes from taking 6 trades instead of
  16, not from better trades. Per filled trade in R it did worse (−0.67R against −0.10R), and the
  paired R difference is negative.
- The samples are small: 6 retest fills in evaluation.

**Feasibility at 37 USDT (separate).** All 127 setups with an entry bound can be planned at 5×
isolated with maximum-collateral sizing. Across them:

- median notional 183.34 USDT;
- median estimated loss at the stop 1.60 USDT.

This uses the current filters, not historical ones.

**Independent check.** A separate plain-number script re-read the raw candles and compared them
with all 128 setups (the two closes below the 96-candle range low) and all 55 filled trades. It
covered the entry quote, the retest trigger, the earlier candles, the exit kind and the net return,
and found 0 mismatches.

**Earlier blocker.** Before this data, the only saved perpetual data was the breakout scan
snapshot of 2026-11-28 01:33Z: 98 × 15m candles per contract and no 5m. `freeze` refused it.

## Rule `short-failed-retest-5m` 1.0.0 (frozen)

The two arms share the same setups, levels, entry bound, fill proxy, costs and hold. Only the signal
time differs.

**Setups.** These are the baseline's own Short setups. At each 15m boundary, `marketDirection` must be
DOWN and `breakoutSetup` must find two closes below the 96-candle range low. Both run unchanged on
the 98 closed 15m candles ending at that boundary.

- The setup time is the confirmation close.
- Only the supplied contracts are evaluated. The baseline's liquidity screen (24h volume, spread) is
  not applied, because historical book quotes aren't saved.
- After a setup, the same contract starts no new setup for 6 h 35 min, the latest exit either arm
  can have. This rule doesn't depend on either arm.

**Levels, frozen at the setup and the same in both arms.**

- The stop and target are the baseline's, from the first breakout candle. For the economics they are
  rounded onto the tick grid the way the baseline rounds a Short (both up). Raw values are
  recorded too.
- **entry_min** is the lowest tick price at which the baseline's economics give a net reward:risk
  of at least 1.5:
  - the entry fills at the quote less the slippage, and each exit at its level plus the slippage;
  - every fill pays the taker fee;
  - funding is not included.

  A sell limit at entry_min fills only at or above it. If no price below the stop qualifies, the
  setup has no signal in either arm.

**Signals.**

- **Reference arm.** The signal is at the confirmation close.
- **Retest arm.** It looks at up to 6 closed 5m candles from the confirmation close, in order:
  - a close at or above the broken level **invalidates** the setup;
  - a high that reaches the level with a close below it **signals** a Short at that candle's close;
  - after 6 candles with neither, the setup **expires**.

  Invalidated and expired setups are recorded, and so is a missing 5m candle.

Each signal emits the symbol, side, setup time, signal time, entry_min, stop, target and
`expires_at`. A setup that gives no signal emits the reason instead.

**Entry attempt.** It happens once the signal is known, at signal + 5 min, the end of the baseline's
quote window and the `expires_at` time. The bid proxy is the close of the 5m candle that opened at the
signal.

- At or beyond the stop or the target: **skipped**, matching the baseline's barrier check.
- Below entry_min, or no candle: **no-fill**.
- Otherwise: **filled** at the proxy.

The baseline's historical test placed its fill proxy at +3 min. 5m candles can't show +3 min, so both
arms use +5 min.

**Exits.** These walk 5m candles from the fill for at most 6 hours. Fills slip against the trade and
each pays the taker fee.

| Exit           | When                                            | Fill price                      |
| -------------- | ----------------------------------------------- | ------------------------------- |
| Stop (gap)     | A candle opens at or above the stop             | That open                       |
| Stop           | High reaches the stop                           | The stop                        |
| Target         | Low reaches the target (also on a gap below it) | The target, never better        |
| **Ambiguous**  | One candle opened between them reaches both     | None: both resolutions reported |
| Time           | Neither within 6 h                              | Close at fill + 6 h             |
| **Unresolved** | A missing candle                                | None                            |

5m data can't show which level an ambiguous candle reached first. Its stop-first and target-first
results are reported apart from the net. After a stop exit, the time the price later reached the
target within the hold is recorded separately. It is never the outcome. A partial fill scales its
result by the filled fraction. The saved-candle backtest only fills whole; executor records can
carry a fraction.

**Results.** Each trade is measured two ways:

- net return on equal notional;
- net R, the result divided by its own risk at the fill, from the baseline's economics (−1 R at the
  stop).

**Split.** This is fixed from coverage alone, before any result:

- **Development:** setups in the first two thirds of the common setup window, whose 6 h 35 min
  horizon ends before the evaluation start.
- **Embargoed:** setups too close to the split to finish before it. They are in neither period.
- **Evaluation:** the remaining setups.

The window needs at least 14 development and 7 evaluation days.

## Commands

Save the data from public endpoints. No key is needed, and the command doesn't overwrite an
existing file:

```bash
npx tsx scripts/perpShortRetestFetch.ts --contracts BTCUSDT,ETHUSDT,SOLUSDT --from 2026-09-01 --to 2026-11-30
```

It writes two files: `<from>_<to>_<contracts>.json` and `<from>_<to>_<contracts>.provenance.json`.
The provenance file holds every request URL and time, row counts, gaps, the exchangeInfo time and
note, the costs and note, and the file's SHA-256.

The fetcher requests:

- 15m klines from 98 candles before `--from`;
- 5m klines from `--from`;
- both through the last setup's latest exit, 6 h 35 min after `--to` − 15 min.

The data is one JSON file in `.zerochart-market-data/perp-short-retest/`, which is gitignored. It
holds:

- `schema` `popup.perp-short-retest.data`, version 1;
- `contracts`, the exchangeInfo entries of the supplied contracts;
- `costs`, with `takerFeeBps` and `slippageBps` as decimal strings;
- `klines15m` and `klines5m`, raw `GET /fapi/v1/klines` rows by symbol.

```bash
npx tsx scripts/perpShortRetestRun.ts freeze <file>.json
```

```bash
npx tsx scripts/perpShortRetestRun.ts run <file>.json
```

**`freeze`** checks coverage. If the data can't support the comparison, it prints exactly what is
missing and exits 1. Otherwise it writes `<file>.protocol.json` and never overwrites it. The protocol
holds:

- the contracts, the coverage of every series, the setup window and the split;
- the costs, the fixed assumptions and the data's SHA-256.

**`run`** refuses with exit 1 unless that protocol still matches the data and the code's
assumptions. It then prints, per period and arm:

- setups, signals and why the others gave none;
- entries attempted, fills, skipped entries and no-fills;
- stop, target and time exits, ambiguous and unresolved exits;
- net results after costs, in total and per filled trade, with ambiguous exits shown apart.

Then it gives the paired comparison over every shared setup (a setup an arm didn't fill counts zero
for it):

- both arms' totals and the retest − reference difference;
- the reference arm's result on the setups the retest missed;
- the difference with ambiguous exits resolved each way.

The full per-setup record goes to `<file>.result.json`.

**Feasibility, separate from the comparison.** For each non-embargoed setup, `planOrder` dry-runs a
Short with 37 USDT of illustrative collateral:

- 5× isolated, maximum-collateral sizing;
- entry limit at entry_min, the frozen stop and target, the supplied contract rules and costs;
- stop slippage equal to the slippage, loss capped at 37 USDT.

It reports how many setups are plannable, the median loss at the stop and notional, and the skip
reasons.

## Verification

[`perpShortRetest.test.ts`](../scripts/perpShortRetest.test.ts) uses SYNTHETIC fixtures only (24
tests). The fetcher test uses a fake HTTP layer, and no request leaves a test.

- **Fixture levels.** One ALTUSDT breakout gives level 9.9, stop 9.961, target 9.629 and
  entry_min 9.848. The economics give 1.502 at entry_min and 1.484 one tick below.
- **Retest trigger.** A high reaching exactly the level fires the signal.
- **Invalidation.** A close at the level invalidates the setup.
- **Expiry.** The setup expires after six candles, even if the seventh would have triggered.
- **Missing data.** A missing 5m candle is recorded as data missing.
- **Entry attempts:**
  - fill at or above entry_min;
  - no-fill below it;
  - no-fill without a candle;
  - skip at the stop.
- **Exits:**
  - target: R equals the baseline economics;
  - stop: exactly −1 R;
  - stop on a gap: below −1 R;
  - time exit at +6 h;
  - an ambiguous candle, with both resolutions;
  - a missing candle leaves the trade unresolved.
- **Partial fill.** A Short filled at 0.4 stops out at −0.4 R. The later target touch is recorded
  apart and is not the outcome.
- **End to end:**
  - the reference fills at 9.85 and the retest at 9.88, both at the target;
  - the difference is +0.755 R (2.296 − 1.541);
  - an invalidated retest counts zero against the reference's result;
  - an UP basket gives no setup;
  - 37 USDT feasibility gives 18 units, 177.264 USDT notional and a 2.302326 USDT loss at the stop.
- **Coverage blockers:**
  - no contracts;
  - no 5m candles;
  - a missing reference contract;
  - too little time;
  - the split dates on 23 days of data.
- **The command:**
  - run before freeze is refused;
  - freeze writes the protocol and won't overwrite it;
  - run writes the result;
  - changed data is refused;
  - blocked data exits 1;
  - a path outside the directory is refused.
- **The fetcher:**
  - the requested ranges for this run's window;
  - paging through 1,500-row answers;
  - a recorded gap;
  - exchangeInfo filtered to the contracts;
  - fetched data covering exactly the requested setup window;
  - a symbol that isn't a USDT symbol is refused.
