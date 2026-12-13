# Popup product status

Popup is a private workspace for reviewing Binance Spot USDT pairs and recording the owner's
manual decisions. The configured owner has two places to work.

| Place    | What you can do                                                                                                                                                                                                                                             |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Research | Check the stored liquidity shortlist's date, freshness and coverage. Open the exact pair's intraday chart on TradingView. Use Model Evidence for context from closed daily candles, or open a saved TradingView crypto scan to inspect reproduced evidence. |
| Journal  | Read Binance Spot balances and executions, reconcile holdings where history allows, and review recorded trades and decisions to stay out.                                                                                                                   |

The daily batch orders eligible pairs by rolling 24-hour quote volume. The daily model uses
closed 1D candles. In a successfully reproduced saved crypto scan, the owner can record a
no-entry decision or a manual Spot experiment for an eligible pair. The owner places any actual
trade by hand at Binance and can link its fills, state exit rules, add observations, and close the
journal entry. The Binance connection has read-only credentials.

The former generic Markets directory, simulated trading and portfolio views, tracked holdings,
and public portfolio pages have been removed from the application. Existing database records,
schema migration history, saved scans and historical research are retained.

Prior research has not established a reproducible net trading edge. The intraday chart supports
manual review, and a model score has no calibrated interpretation as probability of profit.
See the [offline failed-retest comparison](PERP_SHORT_RETEST.md) for one evaluated hypothesis.

## Operating status

**Verified on 2026-12-13.** GitHub `main` and the current Vercel production deployment were at
`b56488ac3c5a7c6eab50c8da920bfa573efcc1ec` ([CI #712](https://github.com/blackhebrewisraeli/Popup/actions/runs/49032010234)).

- **Daily Discovery is paused.** Its Supabase collector is deployed, its pg_cron jobs are inactive,
  and the [GitHub workflow](https://github.com/blackhebrewisraeli/Popup/actions/workflows/daily-discovery.yml)
  is manually disabled. The latest stored batch remains available for review with its freshness state.
  The price-feed jobs continued running after the pause.
- **New live Futures entries are disabled.** The Edge Function is deployed and `FUTURES_LIVE_ENABLED` was
  absent from the Edge secrets list. The web workspace places no orders. The [Futures runbook](FUTURES_EXECUTION.md)
  covers the separate Telegram approval path and the local Long/Short planner.
- **UI/UX redesign is closed with qualification.** The [closeout](design/implementation-plan.md#initiative-closeout--2026-12-12)
  records acceptance of desktop production review and identifies deferred physical-device, native
  browser and assistive-technology checks.

## References

- [Daily candidates and market scanner](MARKET_SCANNER.md)
- [Manual Spot experiments](MANUAL_SPOT_EXPERIMENTS.md)
- [Binance Spot account and executions](BINANCE_SPOT_ACCOUNT.md)
- [Scanner research](SCANNER_RESEARCH.md)
