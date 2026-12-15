# Short entry after an upward impulse: early vs confirmed (research, offline)

**Question.** After a sharp upward move and an initial pullback, does waiting for bearish
confirmation improve an intraday Short compared with shorting a return toward the recent high?

Offline research on public Binance USDⓈ-M BTCUSDT perpetual klines and funding. No key, no
account, no order, no UI, no alert, no database write. The observed Invo trades motivated the
question; they are examples only (see Exclusions).

Code: [`postImpulseShort.ts`](../scripts/postImpulseShort.ts) (pure: events, variants, exits,
statistics) and [`postImpulseShortRun.ts`](../scripts/postImpulseShortRun.ts) (fetch, coverage,
dev, freeze, holdout). Data goes to `.zerochart-market-data/post-impulse-short/` (gitignored).

## Report — run of 2026-12-15

> **Post-run note (2026-12-15).** See
> [POST_IMPULSE_SHORT_ENTRY_POST_RUN_NOTE.md](POST_IMPULSE_SHORT_ENTRY_POST_RUN_NOTE.md).
>
> - **Invo dates.** The Invo case-study Shorts were on 2026-11-23, outside the exclusion used
>   here. A labelled post-hoc sensitivity leaves both verdicts unchanged.
> - **WS04.** The WS04 BTCUSDT window is now exposed.
> - **Wording.** The missed-winners metric is relabelled.
>
> The result and verdicts below are as run. The as-run archive is commit `b9de7ea`.

**Conclusion.** Neither confirmation rule shows enough out-of-sample improvement over the early
entry to warrant further validation.

- **B (breakdown) vs A: NOT SUPPORTED.** The holdout paired difference is −0.9 bps per event.
- **C (failed retest) vs A: INCONCLUSIVE** under the pre-registered rule, and not a candidate:
  - its +7.7 bps per event has an interval that includes 0;
  - per executed trade it is worse than A (−25.9 against −18.2 bps);
  - it still loses money;
  - its edge is cost avoidance from trading 23% of events instead of 75%: before fees and
    slippage, C − A is +0.4 bps per event.
- All three variants lose after costs in both periods. In the holdout they are negative even
  before fees and slippage.
- Waiting for confirmation does **not** reduce adverse moves. Where both trade, the confirmed
  entry sells lower and has the larger MAE in 88% (B) and 89% (C) of shared events.

**Data.** BTCUSDT USDⓈ-M perpetual, public `fapi` klines and funding, 660 requests on
2026-12-15. File hashes and every request URL are in `provenance.json` beside the data.

- **5m:** 731,520 bars, 2019-12-31 00:00Z → 2026-12-13 23:55Z.
- **15m:** 243,936 bars, 2019-12-30 00:00Z → 2026-12-13 23:45Z.
- **Funding:** 7,620 records at 8 h with no gap. Rates run from −0.30% to +0.30%.
- **Missing, invalid or duplicate rows:** none.
- **Zero-volume bars:** 31 5m bars with zero volume (O = H = L = C) in six outage clusters
  (2021-03-02, 2022-05-01, 2022-05-28, 2023-09-12, 2024-10-28, 2025-08-29). Amendment 1
  treats them as missing. Two development events and one holdout event became `DATA_GAP`.
- **15m vs 5m:** 3 15m bars differ from their 5m bars (2023-11-10 15:00, 2024-10-28 20:15 and
  20:45). They affect at most a few ATR values.

**Freeze.**

- **Code SHA-256** (`postImpulseShort.ts` + `postImpulseShortRun.ts`): `c91c77cc…3183`.
- **Data SHA-256:** 5m `25f1842b…425e`, 15m `a1f40800…1561`, funding `ac819ebe…1745`.
- **Development result SHA-256:** `aad97e4e…e1a3`.
- **Frozen at** 2026-12-15 01:40Z. The holdout was run once, after the freeze.
- **The 6 × ATR rule stayed.** Development had 865 armed events, at or above the 120 needed, so
  the 5 × ATR fallback was not used.

**Event cohort.**

| Period                              | Armed | No pullback | Retraced | Data gap |
| ----------------------------------- | ----: | ----------: | -------: | -------: |
| Development 2020-01-01 → 2023-12-31 |   865 |          49 |       25 |        2 |
| Holdout 2024-01-01 → 2026-12-13     |   613 |          42 |       24 |        1 |
| Excluded (Invo dates)               |     9 |           — |        1 |        — |

No events were embargoed. In the holdout, C's 613 events ended as:

- invalidated before any breakdown: 212;
- retest cancelled by a reclaim: 182;
- signal: 143;
- no retest within 12 bars: 50;
- no breakdown: 26.

### Results — primary (6 h hold, 5 + 2 bps per fill, signed funding)

The tables are in bps of notional. Each interval is the 95% month-cluster bootstrap. Total and
maximum drawdown (DD) are sums of per-trade returns on equal notional, in %. MAE is over the
6 h hold.

**Holdout (613 events)**

| Variant     | Trades | Rate | Per event           | Per trade            | Median | Win | Total | Max DD | MAE p50 / p90 |
| ----------- | -----: | ---: | ------------------- | -------------------- | -----: | --: | ----: | -----: | ------------- |
| A early     |    462 |  75% | −13.7 [−24.3, −3.0] | −18.2 [−32.2, −4.0]  |   −5.8 | 47% | −84.3 |  107.5 | 76 / 264      |
| B breakdown |    375 |  61% | −14.6 [−22.8, −6.3] | −23.9 [−37.0, −10.6] |  −27.2 | 38% | −89.7 |   92.0 | 75 / 230      |
| C retest    |    143 |  23% | −6.0 [−11.6, −0.9]  | −25.9 [−50.5, −3.8]  |  −36.5 | 38% | −37.0 |   40.5 | 72 / 248      |

**Development (865 events)**

| Variant     | Trades | Rate | Per event           | Per trade           | Median | Win |  Total | Max DD | MAE p50 / p90 |
| ----------- | -----: | ---: | ------------------- | ------------------- | -----: | --: | -----: | -----: | ------------- |
| A early     |    613 |  71% | −14.6 [−24.5, −4.2] | −20.6 [−34.5, −6.1] |   −7.9 | 47% | −126.5 |  128.1 | 104 / 322     |
| B breakdown |    496 |  57% | −13.0 [−23.3, −2.4] | −22.7 [−41.1, −4.1] |  −23.6 | 40% | −112.4 |  113.4 | 80 / 284      |
| C retest    |    232 |  27% | −1.1 [−8.7, 6.9]    | −4.2 [−33.2, 26.4]  |  −15.9 | 42% |   −9.8 |   36.2 | 72 / 256      |

Funding added about +0.5 bps per trade in the holdout and +1 bps in development. The Shorts
mostly received it.

**Paired differences, holdout** (development per event in the last column)

| Pair  | Per event [95%] · 97.5% low | Both traded: n · per trade  | MAE where both traded                        | Development per event |
| ----- | --------------------------- | --------------------------- | -------------------------------------------- | --------------------- |
| B − A | −0.9 [−11.9, 10.3] · −13.5  | 227 · −88.1 [−101.4, −74.6] | B higher by 55 bps (median); lower in 28/227 | +1.6 [−9.0, 12.4]     |
| C − A | +7.7 [−3.0, 18.3] · −4.7    | 97 · −87.8 [−109.7, −68.3]  | C higher by 53 bps; lower in 11/97           | +13.5 [3.4, 23.7]     |
| C − B | +8.6 [2.4, 15.3] · 1.5      | 143 · +0.1 [−4.5, 4.8]      | equal (median +0.1)                          | +11.9 [6.8, 16.8]     |

**Adverse moves and missed opportunities (holdout).**

- **MAE.** Without pairing, the median MAE is about the same for all three: A 76, B 75, C 72 bps.
  B's tail is slightly lower (p90 230 against 264). Where both trade, the confirmed entry sells
  later and lower. The rebound toward the broken level then gives it the larger MAE. Confirmation
  shifts the entry; it does not avoid the adverse move.
  Units in the next two bullets: a "summed net return" adds each trade's net return in % of that
  trade's own notional (equal notional, not compounded). A's 217 winning holdout trades sum to
  +192.1 percentage points.

- **Missed by B.** B skipped 235 of A's 462 trades. A's summed net return on them was −126.9
  percentage points, so skipping them helped. They included 86 of A's 217 winning trades, whose
  positive returns sum to +62.3 points: 32.4% of A's summed winning return.
- **Missed by C.** C skipped 365 (79%). A's summed net return on them was −107.9 points. They
  included 165 of A's 217 winning trades, whose positive returns sum to +133.1 points: 69.3% of
  A's summed winning return.
- Wording corrected after the run. The run first wrote "+133.1% of A's winners". See the
  [post-run note](POST_IMPULSE_SHORT_ENTRY_POST_RUN_NOTE.md).
- **Shared events.** Where both traded, the confirmed entry gave up about 88 bps per trade
  against A.

**Cost sensitivity (holdout, per event, bps)**

| Fee + slip per fill |     A |     B |    C | B − A              | C − A              |
| ------------------- | ----: | ----: | ---: | ------------------ | ------------------ |
| 0 + 0               |  −3.2 |  −6.1 | −2.8 | −2.9 [−13.7, 8.0]  | +0.4 [−10.3, 10.9] |
| 5 + 2 (primary)     | −13.7 | −14.6 | −6.0 | −0.9 [−11.9, 10.3] | +7.7 [−3.0, 18.3]  |
| 5 + 5               | −18.3 | −18.3 | −7.4 | −0.0 [−11.1, 11.3] | +10.8 [0.0, 21.5]  |
| 5 + 10              | −25.8 | −24.4 | −9.8 | +1.4 [−10.0, 13.0] | +16.1 [5.1, 26.8]  |

C − A rises with costs and disappears at zero cost: it is the saving from fewer round trips.

**Common stop sensitivity (2 × ATR, else 6 h; holdout).**

| Variant | Per event (bps) | Per trade (bps) | Stops hit |
| ------- | --------------: | --------------: | --------- |
| A       |           −14.4 |           −19.0 | 287/462   |
| B       |           −14.4 |           −23.5 | 241/375   |
| C       |            −5.4 |           −23.3 | 94/143    |

- **B − A:** −0.1 [−8.9, 8.6] per event.
- **C − A:** +8.9 [1.0, 16.4] per event, with a 97.5% low of +0.1.
- C still trades less, not better. Its per-trade result is worse than A's and it still loses.

**By holdout year (primary, per event, bps)**

| Year | Events |     A |     B |     C | B − A | C − A |
| ---- | -----: | ----: | ----: | ----: | ----: | ----: |
| 2024 |    228 | −31.2 | −21.5 | −13.0 |  +9.7 | +18.2 |
| 2025 |    194 | −12.0 |  −2.0 |  −1.5 | +10.0 | +10.6 |
| 2026 |    191 |  +5.3 | −19.3 |  −2.4 | −24.6 |  −7.7 |

The confirmation "edge" reverses in 2026. That year includes #248's September–November window.

**Pre-registered decision (holdout).**

- **B vs A: NOT SUPPORTED.**
  - Paired per event: −0.9 bps.
  - B per trade is below A's.
  - B per event is below 0.
  - Only the development criterion was met.
- **C vs A: INCONCLUSIVE.**
  - The 97.5% low is −4.7 bps.
  - C per trade (−25.9) is below A's (−18.2).
  - C per event (−6.0) is below 0.
  - Only the development criterion was met.

**Independent check.** A separate plain Python re-implementation was written from this text and
reads the raw CSVs. It reproduced:

- all 865 development and 613 holdout events: detection and arming times, H, PL, and every
  signal time;
- each variant's primary total, to six decimals in both periods.

There were 0 mismatches.

### Limitations

- **Scope.** One contract and one fixed definition of impulse, zone, retest window and hold. The
  parameters were set before the data, not optimised. Other definitions are untested, for
  example a deeper zone, a longer retest window or a structural stop above H. Trying them on
  this holdout would no longer be out-of-sample.
- **Frequency.** The impulse threshold is relative: 6 × the ATR of the prior 24 h. That gives
  about 200 events a year. A stricter, rarer impulse might behave differently.
- **Execution.** Each entry fills at the next 5m open with fixed slippage. There is no order
  book or queue.
- **Limit fill not modelled.** A as a resting limit at the zone was not modelled. It would fill
  earlier, at the zone price, but the rules require next-bar execution.
- **Price source.** Klines are last-trade prices, not mark prices. Funding uses the 5m open as a
  mark proxy.
- **Fee rate.** 5 bps is the VIP 0 taker rate, not the account's.
- **Intrabar.** Only the order of signals within a bar is assumed (A, B, C, then invalidation).
  The exits cannot be ambiguous, because there is no target.
- **Overlap.** Trades of consecutive events can overlap. Drawdown is therefore a sum of trades,
  not a capital curve.
- **Uncertainty.** The bootstrap treats calendar months as independent.
- **Prior exposure.**
  - The holdout opens the WS04 window that was sealed for H1 (2024-01-02 → 2026-08-28).
  - The holdout overlaps #248's BTCUSDT window (2026-09 → 11).
  - 9 armed events on the Invo dates were excluded.

### Reproduction

Use the frozen data in `.zerochart-market-data/post-impulse-short/`. `holdout` refuses unless the
code, the parameters and the three data hashes match `protocol.json`.

```bash
npx tsx scripts/postImpulseShortRun.ts holdout
```

From an empty data directory, the full sequence is:

```bash
npx tsx scripts/postImpulseShortRun.ts fetch
npx tsx scripts/postImpulseShortRun.ts coverage
npx tsx scripts/postImpulseShortRun.ts dev
npx tsx scripts/postImpulseShortRun.ts freeze
npx tsx scripts/postImpulseShortRun.ts holdout
```

Compare the data SHA-256 values with those above. Binance can revise history, for example the
three inconsistent 15m bars.

To run the synthetic self-check (6 tests):

```bash
npx vitest run scripts/postImpulseShort.test.ts
```

## Pre-registration — rule `post-impulse-short-entry` 1.0.0

Written 2026-12-15, before any kline of the study window was fetched. Times are UTC. A candle is
known at its close (open + interval). "5m bar k" closes at `open_k + 5 min`.

### Data

- `GET /fapi/v1/klines` BTCUSDT 15m (from 2019-12-30) and 5m (from 2019-12-31), both through
  2026-12-14 00:00Z (exclusive); `GET /fapi/v1/fundingRate` BTCUSDT over the same span.
- Row validity is #239/#248's `parseCandle` (close time = open + interval − 1, OHLC consistent).
- Coverage reports expected vs received rows, missing open times, duplicates, invalid rows, and
  every 15m bar whose OHLC differs from its three 5m bars.
- Any missing 5m bar between an event's impulse window start and its horizon end marks the event
  `DATA_GAP`; it is counted and excluded from every variant. A 15m check whose ATR or impulse
  window has a missing bar detects nothing.
- **Amendment 1** (2026-12-15, after the coverage check, before any study run): a bar with zero
  volume counts as missing. The coverage check found 31 such 5m bars (and 6 15m bars), all
  O = H = L = C, in six clusters that match exchange outages; they are not tradable prices. The
  freeze hash covers the loader as well as the rule.

### Event cohort (shared by A, B and C)

Built from market structure only. No variant's trigger decides whether an event exists.

1. **Volatility unit.** At a 15m close, `ATR` = mean true range of the 96 15m bars that end just
   before the 8-bar impulse window (bars j−103 … j−8). True range uses the previous close.
2. **Upward impulse** (checked at every 15m close while idle). Over the 24 5m bars of the last
   2 h (= the last eight 15m bars): `L` = lowest low (earliest bar on ties), `H` = highest high at
   or after L's bar (latest bar on ties). It qualifies when all hold:
   - `H − L ≥ 6 × ATR`;
   - `(H − L) / L ≥ 1.0%`;
   - the detection close `≥ L + 0.5 × (H − L)` (the impulse is not already half retraced).
3. **Pullback and its confirmed low** (5m bars after H's bar, replayed from H up to detection and
   live afterwards):
   - a 5m high above `H` makes it the new `H` and restarts the pullback;
   - a 5m low below `L` discards the candidate (`RETRACED`);
   - `PL` = lowest low since H's bar; a later low equal to PL moves PL to that bar;
   - PL is **confirmed** at the close of the third 5m bar after PL's bar (three strictly higher
     lows, no new high) when `H − PL ≥ 0.25 × (H − L)`. The level is usable only from that close.
   - The event **arms** at `T_e` = the first 5m close at or after detection where the pullback is
     confirmed. Not armed within 4 h of detection → discarded (`NO_PULLBACK`).
4. **High zone** `Z_A = H − 0.25 × (H − PL)` (price has recovered ¾ of the pullback).
5. **Setup expiry** `T_exp = T_e + 8 h` for A's zone touch and B's breakdown. C's retest window is
   anchored on the breakdown (below) and may run past `T_exp`.
6. **Invalidation.** A 5m close above `H` ends the event: no later A or B signal and C stops.
7. **Overlap.** While an event is a candidate or armed, no new impulse is detected. An armed event
   blocks until its invalidation or `T_e + 9 h`, whichever is first (both independent of the
   variants). Trades of consecutive events may still overlap in time; each is kept.

### Variants (one entry at most per variant per event)

Bars are scanned in order from the 5m bar that opens at `T_e`. Within one bar the checks run
A, then B, then C, then invalidation.

- **A — early.** Signal at the close of the first bar whose high ≥ `Z_A`, by `T_exp`.
- **B — breakdown.** Signal at the close of the first bar that closes below `PL`, by `T_exp`
  (the **breakdown bar**).
- **C — failed retest** (#248's mechanics on the broken pullback low). Over the 12 bars after the
  breakdown bar: a close ≥ `PL` cancels C (reclaim); a bar with high ≥ `PL` and close < `PL` is
  the signal. No breakdown, cancellation, or 12 bars with neither → no C entry.

### Execution, exits, costs — identical for A, B and C

- **Entry** at the open of the 5m bar after the signal bar (the next tradable bar), selling at
  `open × (1 − slip)`. Never earlier.
- **Primary exit: fixed 6 h hold.** Buy back at the open of the bar at entry + 6 h,
  `× (1 + slip)`.
- **Sensitivity exit: common volatility stop.** Stop = entry open + `2 × ATR` (the event's ATR,
  so every variant of an event has the same stop distance), else the 6 h exit. The first bar from
  the entry bar whose high reaches the stop exits at `max(stop, bar open) × (1 + slip)`.
  No target exists, so no bar can hit two exits; the only intrabar ordering is the fixed
  A → B → C → invalidation order above, and a zone touch on a bar that closes above H still
  counts for A (a resting order there would have filled).
- **Costs.** Primary: taker fee 5 bps and slippage 2 bps per fill (the WS04 BTCUSDT
  convention). Sensitivity: gross (0/0), 5/5 (#248) and 5/10.
- **Funding.** Signed per record with `entry < S ≤ exit` (record time floored to the minute); a
  Short receives `rate × P_S / entry fill`, `P_S` = the 5m open at S. For a stop exit, exit time
  is the stop bar's open.
- **Net** per trade, as a fraction of entry notional:
  `(E − X)/E − fee × (1 + X/E) + funding`, with E and X the slipped fills.
- **MAE / MFE** over the held bars (entry bar to the bar before exit) from the unslipped entry
  open: `MAE = max high / entry − 1`, `MFE = 1 − min low / entry`.

### Periods

- **Development:** detection ≥ 2020-01-01 and horizon end (`T_e + 15 h 05 min`, the latest
  possible exit) < 2024-01-01.
- **Embargoed:** detected before 2024-01-01 with a horizon end at or after it.
- **Holdout:** detection ≥ 2024-01-01 and horizon end ≤ 2026-12-14 00:00Z.
- **Exclusions from the holdout:** events whose [detection, horizon end] overlaps
  2026-11-28 00:00Z → 2026-12-11 00:00Z. The only Invo material found (two screenshots in
  `~/Downloads`, trader "RAO") shows positions opened 2026-11-29 and 2026-12-05 with changes
  through 2026-12-09, local time; one day either side covers the time zone. Nothing from those
  trades (leverage, size, take-profit, exits) is a strategy input.
- This holdout overlaps the WS04 window sealed for H1 (2024-01-02 → 2026-08-28). H1 is closed;
  the window is used here under this pre-registration only. BTCUSDT 2026-09-01 → 11-30 was seen by
  #248 (a different setup); the holdout is also reported by year.

### Development use

Development runs once the code passes its synthetic self-check. Its outcomes are reported but no
parameter is changed because of them. The one pre-declared change: if development has fewer than
120 armed events (excluding `DATA_GAP`), `6 × ATR` becomes `5 × ATR`, decided on the count alone.
A code defect against this text may be fixed and is logged. Then `freeze` records the rule,
code hash, data hashes and development result, and the holdout runs once.

### Reporting

Per variant and period: events, triggers, trigger rate; mean net per eligible event (non-entry = 0) and per executed trade, median, win rate, total; maximum drawdown of the cumulative per-trade
net in entry order; MAE/MFE quartiles. Paired differences B − A, C − A, C − B per event over all
events and over events where both traded. Missed opportunities: A's result on events where the
confirmation variant did not trade. Cost and stop sensitivity, and holdout by year.

Uncertainty: 95% bootstrap intervals resampling calendar months of `T_e` (10,000 draws,
seed 20261215).

### Decision rule (holdout, primary costs, 6 h hold)

For each confirmation variant X ∈ {B, C} against A:

- **INCONCLUSIVE (thin)** if A or X has fewer than 30 holdout trades.
- **WARRANTS FURTHER VALIDATION** if all hold:
  1. paired per-event mean `X − A` > 0 with the Bonferroni-adjusted 97.5% interval (two
     comparisons) above 0;
  2. X's mean per trade > A's (the gain is not only from trading less);
  3. X's mean per event > 0 (X is profitable after costs);
  4. the development paired per-event mean `X − A` > 0.
- **NOT SUPPORTED** if the paired per-event mean `X − A` ≤ 0.
- **INCONCLUSIVE** otherwise.

### Differences from #248 (`short-failed-retest-5m`)

|                         | #248                                                    | This study                                      |
| ----------------------- | ------------------------------------------------------- | ----------------------------------------------- |
| Setup                   | two 15m closes below the 96-bar range low, basket DOWN  | upward impulse, confirmed pullback low          |
| Contracts               | BTC, ETH, SOL; 2026-09 → 11                             | BTCUSDT; 2020 → 2026-12                         |
| Retest level · window   | range low · 6 × 5m                                      | pullback low · 12 × 5m                          |
| Retest trigger / cancel | high ≥ level, close < level / close ≥ level             | same                                            |
| Entry                   | signal + 5 min at the 5m close, bounded by an R:R floor | next 5m open, no bound                          |
| Exits                   | stop, target, 6 h time; ambiguous bars reported apart   | 6 h fixed; 2 × ATR stop as sensitivity          |
| Costs                   | 5 + 5 bps, no funding                                   | 5 + 2 bps, signed funding; 5 + 5 as sensitivity |

Reused: the fetcher's paged `klines`, `parseCandle`, the next-bar execution and horizon-based
embargo, and the freeze-then-run discipline.
