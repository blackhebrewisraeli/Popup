# Post-impulse Short entry — post-run note (2026-12-15)

This note was written after the single holdout run of rule `post-impulse-short-entry` 1.0.0
([report](POST_IMPULSE_SHORT_ENTRY.md)).

**What it does not change**

- The pre-registered result and verdicts stand: B (breakdown) NOT SUPPORTED, C (failed retest)
  INCONCLUSIVE.
- The as-run archive is commit `b9de7ea`. The frozen code hash, the data hashes and the archived
  development and holdout results are in [post-impulse-short-entry/](post-impulse-short-entry/),
  unchanged.
- Everything below marked POST-HOC was computed after the holdout outcomes were known. It is a
  sensitivity check, not a result.

## 1. Invo case-study Shorts on 2026-11-23

**What was excluded, and what was missed**

- **Original exclusion.** The pre-registration excluded 2026-11-28 → 2026-12-11. That window came
  from the only Invo material available then: two screenshots dated 2026-11-29 → 12-09, which look
  like Longs.
- **Owner correction after the run.** The two BTC Invo case-study Shorts were on 2026-11-23.
  2026-11-23 is outside the original exclusion, so events around that date were part of the as-run
  holdout.

**How the overlap was checked**

- **Trade window.** Only the trade date is known; there are no entry or exit times. The check uses
  two windows:
  - **UTC day:** 2026-11-23 00:00 → 11-24 00:00 UTC.
  - **UTC day ± 1 day:** 2026-11-22 00:00 → 11-25 00:00 UTC. This covers the local date 2026-11-23
    in any time zone, and matches the one-day margin of the original exclusion.
- **Overlap rule.** The frozen exclusion test (`periodOf`): an event overlaps a window when it is
  detected before the window ends and its horizon end (arm + 181 5m bars, about 15 h) is after the
  window starts.

**Affected holdout events.** All four are in the archived `holdout.result.json`. None had a C
entry. Times are UTC; net is at primary costs with a 6 h hold.

| Detected         | Armed       | Horizon end      | Windows      | Entries (net)                     |
| ---------------- | ----------- | ---------------- | ------------ | --------------------------------- |
| 2026-11-21 13:45 | 11-21 14:35 | 2026-11-22 05:40 | ± 1 day only | B 11-21 15:20 → 21:20, −87.4 bps  |
| 2026-11-22 10:00 | 11-22 10:50 | 2026-11-23 01:55 | both (¹)     | A 11-22 12:10 → 18:10, +80.1 bps  |
| 2026-11-23 14:00 | 11-23 14:25 | 2026-11-24 05:30 | both         | A 11-23 14:30 → 20:30, +463.3 bps |
| 2026-11-23 14:45 | 11-23 15:10 | 2026-11-24 06:15 | both         | B 11-23 16:05 → 22:05, +188.5 bps |

(¹) Only its unused horizon tail, 00:00–01:55 on 11-23, falls on the case-study date.

### POST-HOC sensitivity: holdout without the overlapping events

The same frozen rules, simulator, month-cluster bootstrap (10,000 draws, seed 20261215) and
decision function were used. The script first rebuilds the full 613-event holdout and checks that
it is identical to the archived output; it is.

All figures are in bps. Intervals are 95% unless marked 97.5% (the decision bound).

| Primary costs, 6 h hold    | As run (613)              | Without UTC-day overlaps (610) | Without ± 1-day overlaps (609) |
| -------------------------- | ------------------------- | ------------------------------ | ------------------------------ |
| A per event                | −13.7 [−24.3, −3.0]       | −14.7 [−25.1, −4.0]            | −14.7 [−25.1, −4.0]            |
| B per event                | −14.6 [−22.8, −6.3]       | −15.0 [−23.3, −6.7]            | −14.9 [−23.2, −6.6]            |
| C per event                | −6.0 [−11.6, −0.9]        | −6.1 [−11.6, −0.9]             | −6.1 [−11.7, −0.9]             |
| A / B / C per trade        | −18.2 / −23.9 / −25.9     | −19.5 / −24.5 / −25.9          | −19.5 / −24.3 / −25.9          |
| B − A per event; 97.5% low | −0.9 [−11.9, 10.3]; −13.5 | −0.3 [−11.2, 10.6]; −12.8      | −0.2 [−11.0, 10.8]; −12.6      |
| C − A per event; 97.5% low | +7.7 [−3.0, 18.3]; −4.7   | +8.6 [−2.0, 18.9]; −3.4        | +8.7 [−2.0, 19.0]; −3.4        |
| Decision, B vs A           | NOT SUPPORTED             | NOT SUPPORTED                  | NOT SUPPORTED                  |
| Decision, C vs A           | INCONCLUSIVE              | INCONCLUSIVE                   | INCONCLUSIVE                   |

**Reading the sensitivity**

- **What dropping the events removes.** It takes out A's best trade of the period (+463.3 bps) and
  a +80.1 bps A trade, so A gets worse and C − A rises by about 1 bp.
- **Decision criteria.** The ones that failed still fail:
  - the 97.5% lower bound of C − A is below 0;
  - C per trade is worse than A;
  - C loses per event.
- **Verdicts.** Neither verdict changes under either window.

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
- **The wider BTCUSDT range is also seen.** PR #248 had already exposed 2026-08-30 → 11-30. This
  study and its post-hoc check also cover data up to 2026-12-14 00:00 UTC. Unseen BTCUSDT
  intraday data therefore starts at 2026-12-14 00:00 UTC.
- **Next pre-registration.** A new BTCUSDT pre-registration needs either a forward window or
  another instrument, and must list this exposure.
- **Not changed.**
  - WS04's private, hash-locked package (outside the repo) was not edited.
  - H1's STOP stands.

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
- It then prints the metric check, the overlapping events and both POST-HOC slices.
- It imports the frozen modules unchanged.
