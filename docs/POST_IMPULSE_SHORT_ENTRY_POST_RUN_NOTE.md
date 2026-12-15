# Post-impulse Short entry — post-run note (2026-12-15)

This note was written after the single holdout run of rule `post-impulse-short-entry` 1.0.0
([report](POST_IMPULSE_SHORT_ENTRY.md)). It was updated the same day with the exact holding
windows from the Invo cards.

**What it does not change**

- The pre-registered result and verdicts stand: B (breakdown) NOT SUPPORTED, C (failed retest)
  INCONCLUSIVE.
- The as-run archive is commit `b9de7ea`. The frozen code hash, the data hashes and the archived
  development and holdout results are in [post-impulse-short-entry/](post-impulse-short-entry/),
  unchanged.
- Everything below marked POST-HOC was computed after the holdout outcomes were known. It is a
  sensitivity check, reported apart from the original holdout. It is not a result.

## 1. Invo case-study Shorts on 2026-11-23

**What was excluded, and what was missed**

- **Original exclusion.** The pre-registration excluded 2026-11-28 → 2026-12-11. That window came
  from the only Invo material available then: two screenshots dated 2026-11-29 → 12-09, which look
  like Longs.
- **Owner correction after the run.** The two BTC Invo case-study Shorts were on 2026-11-23.
  2026-11-23 is outside the original exclusion, so events around that date were part of the as-run
  holdout.

**The two holding windows.** These come from the Invo cards. The cards show Asia/Jerusalem time
(UTC+2 on that date) to the minute; the times below are converted to UTC.

| Invo card                                                                                                                     | Result | Held (UTC)               |
| ----------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------ |
| [BTC Short 1](https://app.invoapp.com/portfolio/cbea808f93e1442d8307dca5e028c445/investment/5878f097494443738383338a92e6fc71) | Loss   | 2026-11-23 03:17 → 13:57 |
| [BTC Short 2](https://app.invoapp.com/portfolio/cbea808f93e1442d8307dca5e028c445/investment/3f3569b78e484e138cde768fcc5ae91b) | Win    | 2026-11-23 14:17 → 14:52 |

**How the overlap was checked**

- **Windows.** Three windows are checked against the archived holdout output:
  - **Exact holding windows:** the two windows above.
  - **UTC day:** 2026-11-23 00:00 → 11-24 00:00 UTC. This window was used before the exact times
    were known, and is kept.
  - **UTC day ± 1 day:** 2026-11-22 00:00 → 11-25 00:00 UTC. It covers the local date 2026-11-23
    in any time zone and matches the one-day margin of the original exclusion. It is also kept.
- **Overlap rule.** The frozen exclusion test (`periodOf`): an event overlaps a window when it is
  detected before the window ends and its horizon end (arm + 181 5m bars, about 15 h) is after the
  window starts.
- **Wider check.** For the exact windows I also checked everything each event reads: the 2 h
  impulse lookback and the ATR lookback, which starts about 26 h before detection. This adds no
  events.
- **Limitation.** The holding windows cover only the time each position was open. Chart context
  viewed before entry or after exit is not included. The UTC-day and ± 1-day windows are wider
  proxies, but they do not bound that viewing either.

**Holdout events near 2026-11-23.** All four are in the archived `holdout.result.json`. The ID is
the zero-based position in its `events[]`, which lists the 613 armed holdout events; events that
never armed take no trades and are not listed. Times are UTC. Net is at primary costs with a 6 h
hold. None of the four had a C entry.

| ID   | Detected         | Armed       | Horizon end      | Overlaps                | Entries (net)                     |
| ---- | ---------------- | ----------- | ---------------- | ----------------------- | --------------------------------- |
| #605 | 2026-11-21 13:45 | 11-21 14:35 | 2026-11-22 05:40 | ± 1 day only            | B 11-21 15:20 → 21:20, −87.4 bps  |
| #606 | 2026-11-22 10:00 | 11-22 10:50 | 2026-11-23 01:55 | UTC day (¹), ± 1 day    | A 11-22 12:10 → 18:10, +80.1 bps  |
| #607 | 2026-11-23 14:00 | 11-23 14:25 | 2026-11-24 05:30 | **exact**, day, ± 1 day | A 11-23 14:30 → 20:30, +463.3 bps |
| #608 | 2026-11-23 14:45 | 11-23 15:10 | 2026-11-24 06:15 | **exact**, day, ± 1 day | B 11-23 16:05 → 22:05, +188.5 bps |

(¹) Only its unused horizon tail, 00:00–01:55 on 11-23, falls on the case-study date.

**Exact-window result: #607 and #608 overlap; #605 and #606 do not.**

- **#607.**
  - It overlaps the winning Short (14:17–14:52) under the frozen rule.
  - It was detected at 14:00 and armed at 14:25. Its A entry was open from 14:30, alongside that
    Short.
  - Its impulse lookback (12:00–14:00) also covers the last hour of the losing Short.
- **#608.**
  - It overlaps the winning Short from its detection at 14:45 until 14:52.
  - Its B entry came at 16:05, after the card's Short had closed.
  - Its impulse lookback (12:45–14:45) covers the end of the losing Short and most of the winning
    one.
- **No event overlaps the losing Short** (03:17–13:57) under the frozen rule. #606's horizon ended
  at 01:55, and #607 was detected only at 14:00.
- **The same two events** overlap under every rule tried: the frozen rule, the impulse lookback and
  all data read.
- **Independent check.** The match was made in Python directly on the archived JSON. The post-hoc
  script, which runs on the frozen modules, gives the same IDs.

### POST-HOC sensitivity: holdout without the overlapping events

**Method.** The same frozen rules, simulator, month-cluster bootstrap (10,000 draws, seed 20261215)
and decision function were used. The script first rebuilds the full 613-event holdout and checks
that it is identical to the archived output; it is.

**Reading the table**

- The first column is the original pre-registered holdout. The other three are POST-HOC
  exclusions; none of them replaces it.
- All figures are in bps. Intervals are 95% unless marked 97.5%, which is the decision bound.

| Primary costs, 6 h hold    | ORIGINAL holdout (613)    | POST-HOC: without exact-window overlaps (611) | POST-HOC: without UTC-day overlaps (610) | POST-HOC: without ± 1-day overlaps (609) |
| -------------------------- | ------------------------- | --------------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| Events removed             | —                         | #607, #608                                    | #606, #607, #608                         | #605 – #608                              |
| A per event                | −13.7 [−24.3, −3.0]       | −14.5 [−25.0, −3.8]                           | −14.7 [−25.1, −4.0]                      | −14.7 [−25.1, −4.0]                      |
| B per event                | −14.6 [−22.8, −6.3]       | −15.0 [−23.3, −6.7]                           | −15.0 [−23.3, −6.7]                      | −14.9 [−23.2, −6.6]                      |
| C per event                | −6.0 [−11.6, −0.9]        | −6.1 [−11.6, −0.9]                            | −6.1 [−11.6, −0.9]                       | −6.1 [−11.7, −0.9]                       |
| A / B / C per trade        | −18.2 / −23.9 / −25.9     | −19.3 / −24.5 / −25.9                         | −19.5 / −24.5 / −25.9                    | −19.5 / −24.3 / −25.9                    |
| B − A per event; 97.5% low | −0.9 [−11.9, 10.3]; −13.5 | −0.4 [−11.3, 10.5]; −12.9                     | −0.3 [−11.2, 10.6]; −12.8                | −0.2 [−11.0, 10.8]; −12.6                |
| C − A per event; 97.5% low | +7.7 [−3.0, 18.3]; −4.7   | +8.5 [−2.2, 18.9]; −3.5                       | +8.6 [−2.0, 18.9]; −3.4                  | +8.7 [−2.0, 19.0]; −3.4                  |
| Decision, B vs A           | NOT SUPPORTED             | NOT SUPPORTED                                 | NOT SUPPORTED                            | NOT SUPPORTED                            |
| Decision, C vs A           | INCONCLUSIVE              | INCONCLUSIVE                                  | INCONCLUSIVE                             | INCONCLUSIVE                             |

**Reading the sensitivity**

- **What dropping #607 and #608 removes.** A's best trade of the period (+463.3 bps) and a
  +188.5 bps B trade. A gets worse, and C − A rises by 0.8 bp.
- **Decision criteria.** The ones that failed still fail:
  - the 97.5% lower bound of C − A is below 0;
  - C per trade is worse than A;
  - C loses per event.
- **Verdicts.** Neither verdict changes under any of the three post-hoc exclusions.

## 2. WS04 BTCUSDT evaluation window: EXPOSED

**What WS04 sealed.** WS04 kept BTCUSDT USDⓈ-M 2024-01-02 → 2026-08-28 as the unseen evaluation
period for its hypothesis H1. H1 closed with STOP at its development gate on 2026-12-14, so H1 never
used that window.

**How this study exposed it**

- The holdout (2024-01-01 → 2026-12-13) used BTCUSDT 5m and 15m klines and funding over the whole
  WS04 window.
- Event-level outcomes for post-impulse Short entries were observed on 2026-12-15, in commit
  `b9de7ea`.
- The 2020–2023 development period overlaps WS04's development data, which was already open.

**What this means for later work**

- **Status: EXPOSED as of 2026-12-15.** No later BTCUSDT intraday study may treat 2024-01-02 →
  2026-08-28 as unseen out-of-sample data.
- **2026-12-14 00:00 UTC is where this study's data ends.** It marks the start of the period
  outside this study's holdout. It does not guarantee that later BTCUSDT data is unseen: charts
  inspected for other work, including the separate wallet pilot, may already cover it.
- **Before designating a new confirmatory window**, add every BTCUSDT chart window inspected to
  develop hypotheses to the log below, including any from the wallet pilot. The confirmatory window
  must avoid the logged ranges, or the pre-registration must say how it accounts for them.
- **Not changed.**
  - WS04's private, hash-locked package (outside the repo) was not edited.
  - H1's STOP stands.

**BTCUSDT exposure log (known as of 2026-12-15)**

| Range (UTC)                         | What was seen                                                                                                              | Source                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 2020-01 → 2023-12                   | WS04 development data and gate results                                                                                     | WS04 private package (H1 STOP)                              |
| 2026-08-30 → 2026-11-30             | Short-retest study data and outcomes                                                                                       | PR #248                                                     |
| 2019-12-30 → 2026-12-14 00:00       | This study: development 2020–2023 and holdout 2024-01-01 → 2026-12-13, outcomes                                            | `b9de7ea`, this note                                        |
| 2026-11-23 03:17 → 14:52            | Invo BTC Short cards (holding windows only)                                                                                | This note, section 1                                        |
| 2026-11-29 → 2026-12-09             | Invo screenshots used for the original exclusion                                                                           | [Report](POST_IMPULSE_SHORT_ENTRY.md)                       |
| Not recorded                        | PR #239's historical test range                                                                                            | Open item                                                   |
| 2026-11-27 10:45 → 15:45            | Hyperliquid BTC perpetual (not Binance), 15m bars: wallet pilot W1 charts and tallies, inspected for hypothesis generation | Wallet pilot snapshot `20261215T021505Z` (data outside Git) |
| 2026-12-14 22:08 → 2026-12-15 02:15 | Hyperliquid BTC perpetual (not Binance), 1m bars: wallet pilot W2 charts and tallies, inspected for hypothesis generation  | Wallet pilot snapshot `20261215T021505Z` (data outside Git) |

The two wallet pilot rows come from another venue, but BTC perpetual prices across venues are
exposed to shared market moves, even though prices and fills differ. When planning independent
confirmation on Binance BTCUSDT of any hypothesis drawn from the wallet pilot, treat both windows as
seen: the confirmation window must exclude them, or its pre-registration must say how it accounts
for them.

## 3. Missed-winners metric: units corrected

**What the report said.** Under "Adverse moves and missed opportunities", the report said C's
skipped events "held +133.1% of A's winners", and B's "held +62.3% of A's winning trades". The
units were wrong.

**What the number is.** Checked against the frozen code and the archive, it is
`pairStats.missedByX.yPositive`:

- the sum of A's positive per-trade net returns, over events where A traded and the other rule did
  not;
- each return is a fraction of that trade's own notional, summed and not compounded, then shown
  ×100.

It is therefore in percentage points of summed per-trade return. It is not a share of A's winners.

**Recomputed from the trades (holdout, primary costs).** A had 462 trades. 217 of them were
winners, whose returns sum to +192.1 points.

| Events where A traded and X did not | Events | A summed net | A winners there (share of 217) | Their summed positive return (share of +192.1) |
| ----------------------------------- | -----: | -----------: | ------------------------------ | ---------------------------------------------- |
| X = B                               |    235 |   −126.9 pts | 86 (39.6%)                     | +62.3 pts (32.4%)                              |
| X = C                               |    365 |   −107.9 pts | 165 (76.0%)                    | +133.1 pts (69.3%)                             |

**Where the fix was made.** The report's prose is corrected in place, with a pointer here. The
archived JSON is unchanged: its field `yPositive` was right, only the label in the report was
wrong.

## Reproduce

```bash
npx tsx scripts/postImpulseShortPostHoc.ts
```

**What the script does**

- It needs the raw data in `.zerochart-market-data/post-impulse-short/`, whose SHA-256s are in
  [SHA256SUMS](post-impulse-short-entry/SHA256SUMS).
- It prints `IDENTICAL` only if it reproduces the archived holdout exactly, and exits otherwise.
- It then prints the metric check, the overlapping events with their IDs and the three POST-HOC
  slices.
- It imports the frozen modules unchanged.
