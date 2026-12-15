# Product

<!-- impeccable:product-schema 1 -->

Product record for Popup. It separates what the application does today from what the product
owner has approved for the future and from what still needs an engineering feasibility
assessment. Visual design (palette, type scale, components) belongs in [DESIGN.md](DESIGN.md); the
brand and logo specification is [docs/branding/BRAND.md](docs/branding/BRAND.md).

- **Original product decisions:** 2026-11-29, against main at `2d0cf54`.
- **Implementation reviewed:** `b56488ac3c5a7c6eab50c8da920bfa573efcc1ec`. See
  [Product status](docs/PRODUCT_STATUS.md) for dated operational evidence and the
  [design closeout](docs/design/implementation-plan.md#initiative-closeout--2026-12-12)
  for implementation and acceptance details.
- **Labels:** _Implemented_ describes capabilities present at the reviewed commit. _Proposed_
  items require approval. _Engineering track_ items require a separate feasibility assessment
  and approval.

## Platform

web

## Users

In the current phase, one user: the configured owner, in a private trial. The owner is a
self-directed trader who reviews liquid Binance Spot pairs, decides alone whether to act, places
any trade by hand at Binance, and keeps a dated record of the decision and its evidence. Access is
restricted to that owner; any other sign-in sees no workspace. No other audience is confirmed, and
future audiences are not yet defined.

## Product Purpose

**Current product.** Popup is a private, owner-only Binance Spot research workspace. It helps the
owner review a dated shortlist of liquid Binance Spot pairs, read transparent model evidence on
closed daily candles, and record manual decisions (to enter or to stay out) with the evidence they
rested on. Success is a review the owner can trust and reproduce: every figure traceable to its
source and time, and every decision recorded before its outcome is known. The web workspace places
no orders and gives no investment advice.

**Long-term direction.** Popup is intended to grow into a broader financial technology product for
market research, asset discovery, financial analysis and decision support. The current limits (one
owner, a private trial, Binance Spot only) describe this phase, not the product's permanent
identity. This record implies and approves no future capability, including any trading
capability; each needs its own owner decision.

## Positioning

Verification before display. A daily batch is shown only after the browser re-derives it from its
stored inputs and its SHA-256 matches. A batch that fails is refused and never replaced by an
older one. Saved scans are reproduced before a decision can be recorded against them. Decisions
are recorded before outcomes. The product says plainly what it does not know: an indeterminate
reconciliation shows no figures, and a model score has no established investment performance.

## Operating Context

Primary tasks, in the order the owner works:

1. **Check the stored shortlist** (Research → Daily candidates). Confirm the batch date, collection
   time, coverage and freshness, then review pairs ordered by rolling 24-hour quote volume.
2. **Inspect a pair's chart.** Open the exact Binance Spot symbol's intraday chart on TradingView
   (external, new tab).
3. **Read model context** (Research → Model Evidence). Read Long and model Risk status, their
   reasons and thresholds, and the calculation evidence for each evaluated pair.
4. **Review a saved scan.** Open a saved TradingView crypto snapshot file. It is reproduced in the
   browser, then used to plan a hypothetical Spot scenario.
5. **Record a decision.** From a reproduced saved scan, record a Manual Spot experiment or a
   reason to stay out.
6. **Maintain the record** (Journal). Link Binance Spot fills to experiments, state exit rules,
   add dated observations, close records, read balances and executions, and run the manual
   quantity reconciliation.

Usage scenarios:

- **Daily review at a desk.** Desktop browser, with a check of shortlist freshness before review.
- **Away from the desk.** Checking the shortlist, alerts or a record on a phone. Must keep working
  at phone widths, at lower density.
- **Retrospective review.** Re-reading a recorded decision with the evidence copied at recording
  time.

Surrounding tools: Binance (where trades are placed by hand), TradingView (charts, owner-initiated
local snapshot workflow, received alerts), Supabase (auth, storage, collection infrastructure), Vercel
(hosting at popup-signals.vercel.app), GitHub Pages (the product overview page in `docs/site/`).

## Capabilities and Constraints

### Implemented capabilities

| Area                        | Capability                                                                                                                                                                                                                                                                                                                                                                                     | Evidence in code                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Access                      | Email/password plus Google and GitHub sign-in. The workspace renders only after a server-side owner check. Sign-out after 15 minutes of inactivity.                                                                                                                                                                                                                                            | `AuthModal.tsx`, `Workspace.tsx`, `useSessionTimeout.ts`                                                     |
| Navigation                  | Two places: Research (`/`) and Journal (`/account`).                                                                                                                                                                                                                                                                                                                                           | `src/routes/`                                                                                                |
| Research › Daily candidates | Latest batch under policy `binance-spot-usdt-liquidity-v1`, verified in the browser before display. Shows the top 50 eligible USDT pairs by rolling 24-hour quote volume, with classification labels and a chart link. Shows freshness and attempt status, plus batch details and exclusions. Never falls back to an older batch.                                                              | `DailyCandidates.tsx`, `supabase/functions/_shared/dailyDiscovery.ts`                                        |
| Research › Model Evidence   | Model 1.0.0 on closed daily Binance candles for the configured crypto universe, run in the browser. Long setup holds at score ≥ 78 plus a momentum condition. Model Risk is flagged at ATR ≥ 4% of price or score ≤ 28. Secondary to the daily list: it explains, it never recommends. Filters, compare and arrow-key row navigation.                                                          | `MarketScanSummary.tsx`, `ScanReview.tsx`, `canonicalModel.ts`                                               |
| Research › Evidence         | One selected pair across both places. Daily facts first (rank, quote volume with its exact value, window end, collection time, policy), then Model Evidence from this session's check. Beside the list from 1024px; below, a modal sheet and a dock that keeps the pair one step away. USDT and BTC are separate quote markets; BTC is a future capability and shows no data.                  | `ResearchEvidence.tsx`, `Workspace.tsx`                                                                      |
| Research › Saved scan       | Open a local TradingView crypto snapshot file (up to 4 MB), checked in the browser. Nothing is uploaded. Plan a hypothetical Spot scenario from it.                                                                                                                                                                                                                                            | `SavedScanFile.tsx`, `SpotScenario.tsx`                                                                      |
| Decisions                   | Record a Manual Spot experiment or a no-entry decision, only from a reproduced saved scan.                                                                                                                                                                                                                                                                                                     | `RecordSpotExperiment.tsx`, `RecordSpotNoEntry.tsx`                                                          |
| Journal                     | Experiments with copied evidence, rules, observations, linked fills and closing. No-entry history. Balances and the five most recent received TradingView alerts (live when available). Executions for one pair: last 24 hours or a custom UTC range of up to 24 hours, 100 fills per page. Manual quantity reconciliation, which stays Indeterminate while commission coverage is unverified. | `SpotExperiments.tsx`, `ExperimentEntries.tsx`, `BinanceSpotExecutions.tsx`, `BinanceSpotReconciliation.tsx` |
| Theme                       | System, Light and Dark. System follows the device and is the default when no choice is stored; a stored Light or Dark choice is kept. The header button cycles the choice.                                                                                                                                                                                                                     | `__root.tsx`, `ThemeToggle.tsx`                                                                              |
| Responsive                  | Layouts adapt down to phone width. The evidence panel becomes a sheet below 1024 px.                                                                                                                                                                                                                                                                                                           | `styles.css`, `ScanReview.tsx`                                                                               |

Outside the web workspace, the repository also contains research CLIs, scheduled collectors and
an owner-approved Binance USDⓈ-M Futures execution Edge Function. Per
[FUTURES_EXECUTION.md](docs/FUTURES_EXECUTION.md), live entries are off, no entry rule is
approved, and every order would need the owner's per-proposal Telegram approval. See the
[operating status](docs/PRODUCT_STATUS.md#operating-status) for the dated deployment evidence.
The web workspace has no Futures interface and places no orders.

### Implemented presentation decisions

- **Research and Journal.** Research holds Daily candidates, Model Evidence and saved-scan review.
  Journal holds manual decision records, fills, balances, reconciliation and received alerts.
- **Candidates and scores.** The USDT shortlist uses rolling 24-hour quote volume and the existing
  `binance-spot-usdt-liquidity-v1` policy. Scores and calculations appear in Model Evidence.
  The BTC destination identifies a future capability and shows an unavailable state. The
  [model-diagnostic CLI](docs/MODEL_DIAGNOSTIC.md) retains its original name.
- **Time.** Owner-facing displays show local time with an explicit offset and English formatting.
  The UTC equivalent and source precision are available in technical details. Existing time
  inputs remain UTC. See the [timestamp decision](docs/design/implementation-plan.md#timestamp-precision-decision).
- **Design.** The desktop-first, mobile-adaptive web interface uses the Platinum & Sapphire
  palette, R3 Dynamic artwork, self-hosted Geist and Geist Mono, and persistent System, Light
  and Dark preferences. Acceptance was closed with the qualifications recorded in the
  [design closeout](docs/design/implementation-plan.md#initiative-closeout--2026-12-12).

### Market-data engineering track (future, separate workstream)

The items below require separate engineering and implementation approval. Preserve the existing
USDT policy and avoid comparing raw quote volume across quote currencies.

- **Candidate count and universe.** The 50-member limit is part of the current policy's identity
  (its SHA-256). A change needs a new, separately approved policy ID and an operational
  assessment.
- **BTC-quoted markets.** The current policy and the TradingView crypto universe
  (`crypto-usdt-v1`) are USDT-only. BTC markets need their own policy and their own view, ordered
  within BTC and never mixed with USDT volumes.
- **Candidate presentation.** Asset names, prices and 24-hour changes were identified as desired
  additions to the existing asset-first list.
- **Price and 24-hour price change.** The daily collector reads Binance's 24-hour MINI ticker but
  stores only quote volume and window times. Price and change are discarded today.
- **Asset name metadata.** Binance exchange metadata gives base-asset codes, not names. A name
  source and its licence must be identified.
- **Collector and evidence schema changes.** Any added field changes the stored evidence, so it
  needs a new schema or policy version. Existing batches keep verifying under their recorded
  identity.
- **Verification and operational feasibility.** Request weight, payload size, verification time
  in the browser, and storage.

### Standing boundaries (changed only by explicit owner decision)

- The web workspace places no orders. The owner trades by hand at Binance.
- No investment advice, recommendations, performance claims or return promises.
- Design and brand work never change scoring, thresholds, ordering, session windows or execution
  logic.
- `supabase/migrations` is the only schema source.

### Current-phase constraints (not permanent limits on the product)

- One configured owner, in a private trial, researching Binance Spot.
- No public rollout, multi-user accounts, automated trading or new data providers in this phase.
- Installable web app (PWA) infrastructure is deferred.

## Financial Safety and Data Integrity

These hold for every future phase.

- **Read-only Binance Spot connection.** Only a key verified as read-only is accepted. Balances
  and executions are displayed exactly as Binance reports them and never become a Popup ledger.
- **Verification before display.** Daily batches and saved scans are verified or reproduced
  before they are shown or recorded against. A failure is shown as a failure. Nothing stands in
  its place: no older batch, no sample data, no estimate.
- **Provenance on every figure.** Source, time, coverage and freshness stay visible or one step
  away. Live, saved, historical, stale and synthetic data stay distinguishable. Invented values
  are never presented as market data.
- **Decisions before outcomes.** Records copy the evidence as shown at recording time.
  No-entry decisions are stored with a client-generated ID, so a retried submission cannot record
  twice (`src/lib/spotNoEntry.ts`; journal entry of 2026-11-27). This record makes no such claim
  for other record types.
- **Honest uncertainty.** An Indeterminate reconciliation shows no figures. A model score is not
  a probability of profit, and research has not established positive net returns for the tested
  rules.
- **Separation of concerns.** Brand and interface work never touches strategies, scanners,
  ranking, execution, risk management, the database or external integrations.

## Brand Commitments

- Name **Popup**; wordmark **`popup.`**, lowercase.
- Approved identity: Platinum & Sapphire, the Shifted Monogram concept, Geist and Geist Mono. Specified
  in [docs/branding/BRAND.md](docs/branding/BRAND.md). The final logo artwork (R3 Dynamic) was
  approved on 2026-12-01 (BRAND.md v1.3).
- Voice: precise, plain and factual. Copy names what the product does and does not do.
- Robinhood (financial clarity) and Raycast (interaction precision) set quality expectations, not
  visual templates.
- Copy never implies that the web workspace places trades, gives advice or predicts profit. It
  keeps the workspace distinct from the repository's Futures execution infrastructure.

## Evidence on Hand

- Real product surfaces in code (above). Synthetic fixtures for rendering: the collector's
  fake-Binance ZCT pairs (`src/test/dailyDiscoveryFixtures.ts`), clearly labelled when shown.
- Brand assets: the approved logo masters and icons are in `docs/branding/logo/` and
  `docs/branding/icons/`, with served copies in `public/` and `docs/site/`; the in-app logo is
  drawn from them in `src/components/Brand.tsx`. The README banner and GitHub social preview
  (`docs/branding/popup-banner.svg`, `docs/branding/popup-social-preview.svg` and `.png`) use
  the approved brand copy in BRAND.md §1.
- Not on hand, and not to be invented: customers, testimonials, performance results, pricing,
  external users, or a calibrated model.

## Product Principles

1. **Measurable before modelled.** Market facts lead; model output is secondary and explained.
2. **Verify, then show.** Never display what cannot be traced or reproduced.
3. **The owner decides.** The web workspace informs and records; it never places orders or
   advises.
4. **One place per job.** Research supports review. Journal holds decisions, activity and balances.
5. **Precision over decoration.** Clarity of state, time and source over visual effect.

## Accessibility & Inclusion

Target WCAG 2.2 AA in both themes:

- Text contrast of at least 4.5:1, and at least 3:1 for non-text indicators.
- Visible, consistent keyboard focus, with full keyboard operation.
- No financial state conveyed by colour alone.
- Respect for reduced-motion preferences, including JavaScript-driven animation.
- Correct heading structure per route.
- Targets of at least 24 px everywhere, and at least 44 px for primary actions on phones.

Stage 4 added the Research route heading. See the
[closeout](docs/design/implementation-plan.md#initiative-closeout--2026-12-12) for performed checks
and the remaining physical-device, native-browser and assistive-technology checks deferred by the owner.

## Open Decisions

- **Proposed local time inputs.** Show the time zone and the UTC equivalent before submission.
  Reject daylight-saving gaps and require an explicit offset for ambiguous local times. The
  proposal requires separate implementation approval.
- Scope and scheduling of the separate market-data engineering track.
