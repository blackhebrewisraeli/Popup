# Short entry after a failed retest (research, offline)

**Hypothesis.** Waiting for a failed retest after a confirmed downside breakout improves net results
compared with entering right after the same breakout confirmation.

This compares two entry timings for the same Shorts on saved Binance USDⓈ-M perpetual klines. It
sends no request and no order, reads no key or account, and writes nothing to the database or
Telegram. Candidate discovery, the dashboard, the batch CLI, TradingView alerts, Telegram and live
execution are out of scope. The published breakout baseline,
[`two-close-directional-breakout-15m` 1.0.0](PERP_BREAKOUT_SCAN.md), is unchanged: it now only
exports `parseCandle` (with an interval argument) and `economicsRefusal`.

Code: [`perpShortRetest.ts`](../scripts/perpShortRetest.ts) is pure (rule, arms, exits, summary,
coverage). [`perpShortRetestRun.ts`](../scripts/perpShortRetestRun.ts) is the command.

## Status: blocked by data

The saved data can't run this comparison. The only saved perpetual data is the breakout scan
snapshot of 2026-11-28 01:33Z. Converted to this command's format, `freeze` exits 1 with:

- **No 5m candles** for any of its 73 contracts.
- **15m candles for one decision boundary only.** Every contract, the five reference contracts
  included, has exactly 98 closed 15m candles, 2026-11-27 01:00Z → 2026-11-28 01:30Z. That is the
  warm-up for one boundary (01:30Z), which had no Short setup. Nothing after 01:30Z exists for an
  exit.
- **No contract set was supplied** for this run.

To run, the data file needs, for an explicitly supplied list of contracts:

1. Each contract's exchangeInfo entry (its filters) and the costs per fill.
2. 15m klines for each contract and for BTCUSDT, ETHUSDT, SOLUSDT, BNBUSDT and XRPUSDT, from 24.5 h
   before the first setup time to 6 h 35 min after the last.
3. 5m klines for each contract over the setup times plus 6 h 35 min.
4. At least 21 days of setup times common to all of them: 14 days of development and 7 of
   evaluation.

The other three saved sets in `.zerochart-market-data/` are Binance Spot 1h klines
(`api.binance.com/api/v3`), not USDⓈ-M perpetuals.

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

[`perpShortRetest.test.ts`](../scripts/perpShortRetest.test.ts) uses SYNTHETIC fixtures only (22
tests).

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
