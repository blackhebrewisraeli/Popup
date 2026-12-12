# Staged implementation plan

Part of the approved [design system](../../DESIGN.md). Each stage requires a separate owner
authorization. Stage 0 comes first: the approved design document is tracked before any production
redesign code changes. Each stage is independently reviewable and reversible. No stage changes
financial logic, market-data policy, authentication, authorization, database schema, or brand
artwork.

## Stage 0 — Approval, tracked DESIGN.md, baselines

1. Owner approves or revises this review package. **Done 2026-12-09:** the independent reviewer
   accepted revision 0.10.2 (archive r4) and the owner authorized adoption.
2. Commit the approved proposal as [DESIGN.md](../../DESIGN.md), with [tokens.css](tokens.css) and
   the [token reference](token-reference.md) beside it, in a documentation-only PR. This happens
   **before** Stage 1 and does not wait for implementation evidence. Later verification findings
   amend it in their own reviewed PRs. **Done in the adoption PR** (branch
   `docs/design-system-adoption`), together with the
   [timestamp precision decision](#timestamp-precision-decision).
3. Capture current Light/Dark desktop/mobile screenshots with synthetic fixtures and blocked
   non-local network requests. **Done 2026-12-10,** before the first Stage 1 code change; kept
   outside the repository in the owner's Stage 1 review archive.
4. Record accessibility and behavioural baselines for Research, Journal, authentication, dialogs,
   tables, and theme changes. **Done 2026-12-10,** with the screenshots.

Gate: owner approval, tracked `DESIGN.md` merged, clean baseline, exact scope, and no unresolved
semantic-token ambiguity.

## Stage 1 — Tokens and self-hosted typography

- Add semantic OKLCH tokens without changing component behavior. Port the review archive's
  `token-audit.mjs` so CI fails on an undocumented token, a raw colour in component styles, or a
  merged role alias.
- Add verified Geist/Geist Mono WOFF2 assets and OFL record. Production loads neither family today
  and the review prototype rendered only fallbacks, so measure line lengths, table widths and the
  320px layouts again with the real fonts.
- Replace remote font loading only after font fallback, layout shift, and bundle checks.
- Add System/Light/Dark preference while preserving state.
- Build automated contrast checks for declared pairings (token audit) and for rendered pairings
  (port the review archive's `rendered-contrast.js`).

Gate: both themes render without semantic drift; current financial meanings remain unchanged;
browser-rendered contrast and font loading verified.

Stage 1 kept these baseline findings unchanged; each belongs to the stage named:

| Finding (present before Stage 1)                                         | Stage                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Sign-in dialog neither traps focus nor returns it                        | 3: AuthModal moves to the shared focus contract                    |
| Research has no `h1`                                                     | 4                                                                  |
| A very long ticker overlaps the Setup column                             | 5: candidate rows and table overflow                               |
| Long balances wrap inside their cells, and "Action" breaks at 320px      | 6: Journal tables (Stage 5 moves the account card off Research)    |
| Phone layout shift of about 0.24–0.30 as data arrives                    | 3: loading states; Stage 5 removes the Spot card; re-measured in 7 |
| Radius, spacing, line-height and letter-spacing literals; button shadows | 2                                                                  |
| Overshooting sheet curves and the segmented thumb's slide                | 7                                                                  |

## Stage 2 — Canonical controls

- Consolidate Button/IconButton, Input, Select, Textarea, Search, Badge, Alert, and Status.
- Keep public APIs narrow and typed.
- Migrate raw consumers in small behavior-preserving batches.
- Repair Segmented semantics by choosing true tabs or grouped buttons per use.
- Add one RecordedTime component for every time outside technical details: a native
  `<details>`/`<summary>` whose summary is the optional label ("Recorded", "Last read") plus the local
  time with its zone and a "UTC" marker; it opens the UTC equivalent at the exact source precision
  and the original source value as text (see the
  [timestamp precision decision](#timestamp-precision-decision)), and for Binance fills Binance's
  own millisecond value. No `title` tooltip. It must never sit inside a `<p>` or `<span>`. Technical
  details (the evidence panel) keep UTC as visible text instead, at the same precision.

Gate: component tests, keyboard tests, reduced motion, 200% zoom, desktop/mobile specimens, and no
raw competing implementation left for migrated roles. RecordedTime opens by Enter, Space, click and
tap, keeps focus, and takes 44px under the touch rule. Its tests show a microsecond source value
with all six fractional digits, a millisecond value with three, a whole-second value with none, and
the original source value as text in each case.

**Implemented 2026-12-10 on `design/stage-2-canonical-controls`:**

- `Button`/`IconButton`, fields (`Input`, `Select`, `Textarea`, `SearchField`), `Badge`, `Status`,
  `Alert`, true tabs, grouped pressed buttons, and `RecordedTime` now form the canonical control
  layer. Ordinary consumers use it, including root error actions, auth, Research controls, Journal
  reads and forms, theme/sign-out actions, alerts, and timestamp disclosures. The old sliding
  `Segmented` implementation and its runtime custom property were removed.
- `RecordedTime` keeps the source fraction unchanged while converting the whole second to UTC,
  handles `Z` and positive/negative offsets across date boundaries, preserves second, millisecond
  and microsecond precision, and exposes the original selectable source. Its native disclosure is
  never nested in phrasing content.
- Provenance is explicit, never inferred from the value's type. A numeric time must name its origin:
  `binance` labels the integer as "Binance milliseconds" (execution history, linked fills), and a
  Popup-derived time shows "Derived by Popup" with its derivation (the reconciliation window bounds,
  "opening read minus the 60 s guard" and "closing read plus the 60 s guard", and the rate-limit
  resume time from this browser's clock plus Retry-After). A number without provenance does not
  type-check. A visible label appears only where the surrounding text does not already name the
  time, so "Last successful read", "Opening read" and the "Received" column no longer repeat it.
- `Button` renders a native button or, with `asChild`, slots onto exactly one child through Radix
  Slot. `loading` and `disabled` are typed for the native button only; a slotted child (the root
  error page's router `Link`) owns those semantics. A loading button keeps its label and focus,
  exposes busy/disabled state, and cancels activation, so a loading submit button submits nothing by
  click or Enter. Regression tests render `asChild` and drive the root error page's Try again and
  Go home actions.
- Visible change: a collapsed no-entry record now shows only its pair. Its recorded time moved into
  the expanded record as a `RecordedTime` disclosure, because a disclosure inside a `<summary>` is
  nested interactive content. Expanding the record shows the time with its exact UTC source.
- The production checks used only labeled synthetic fixtures with non-local page requests aborted.
  Chromium captured 52 representative scenes and 96 width/theme sweeps at 320–2560px with zero
  overflow, clipping, undersized canonical controls, rendered text/non-text contrast failures, or
  harness accessibility findings. Reflow equivalents for 100%, 200%, and 400%, mouse/coarse
  pointer contexts, and reduced motion also passed. Keyboard runs retained visible focus and the
  tab/group semantics have direct tests.
- Evidence limits. The 100%, 200% and 400% results are effective-viewport reflow equivalents in
  headless Chromium at a 1440px reference, not browser zoom, text-only resizing, another engine or
  a real device. The archived "before" captures and baseline report come from the frozen
  pre-Stage-1 interface (DM Sans, Coral), so before/after images compare Stages 1 and 2 together
  and do not isolate Stage 2's visual change. The archive (SHA-256 `d3122e5f…878a3`) predates the
  `asChild`, provenance and label fixes above; those were verified by component tests, not by
  regenerating the package.
- Financial presentation. Display strings differ between the baseline and Stage 2, so they are not
  byte-identical. Comparing all 1,698 recorded financial strings in the 52 archived scenes (2,474
  numeric tokens): 966 identical; 600 differ only in letter case (the old CSS uppercased "Open
  chart"); 56 only in timestamp format; 76 only in labels (72 "Received" labels, removed by the fix
  above, and 4 added "Balances unavailable." alert titles). No numeric value, sign, unit, decimal
  precision, row count or row order changed. All 128 reformatted timestamps show the same instant;
  the balance read and alert received times now show minutes rather than seconds in the summary,
  with the exact source in the disclosure. The read-only marker is unchanged in all 52 scenes. No
  financial calculation, data policy, authorization or execution module changed, and the write-path
  tests still assert a single insert per confirmed save.
- Verification: 1,473 application tests (91 files) and 1,084 script tests (47 files) pass (2,557
  total), along with typecheck, full lint, formatting, design-token audit, and production build in
  a clean checkout. The script tests that open loopback/IPC sockets ran outside the managed sandbox
  after the sandbox correctly refused those sockets.

Strict deferrals remain: native checkboxes and the hidden native file input are not competing text
fields; selectable scan/evidence row buttons keep their specialized behavior for Stage 5; auth
focus containment/return and overlay architecture remain Stage 3; the full shell layout remains
Stage 4; remaining Research and Journal timestamp/layout redesign work remains Stages 5 and 6.

## Stage 3 — Shared overlays and state patterns

- Unify Dialog, Sheet, Popover, and Tooltip behavior using existing dependencies.
- Move AuthModal to the shared focus/reduced-motion contract.
- Preserve the evidence sheet's proven focus containment and return.
- Consolidate loading, empty, stale, error, verification-failure, and unavailable presentations.

Gate: focus trap/return, Escape, outside-interaction policy, scroll lock, screen-reader labeling,
and async status announcements pass.

**Implemented 2026-12-10 on `design/stage-3-overlays-states` (local, awaiting owner review):**

- One modal primitive, `ModalDialog` (`src/components/ui/modal-dialog.tsx`), on the native
  `<dialog>` opened with `showModal()`; no dependency added. Each use must name the dialog
  (`label` or `labelledBy`, enforced by its type) and state `dismissOnOutside`. It focuses the
  requested control (otherwise the first tabbable one), wraps Tab, and handles Escape. The browser's
  own close request is turned into the same dismissal. Focus returns to the opener if it is still
  connected and focusable. The scroll lock is reference-counted, and only the innermost of nested
  dialogs responds. A scrim press dismisses only if the press both starts and ends on the scrim,
  and never while anything inside is `aria-busy`. Dismissal only closes; it never submits, confirms
  or records. Visuals follow §2.6/§5: 6px overlay radius, elevated surface, overlay shadow, no
  border, scrim, no z-index, 200 ms entrance, instant exit, no animation under reduced motion.
- AuthModal and the narrow-screen evidence sheet use it. framer-motion, `closeOnBackdrop`, the
  bespoke overlay CSS and the sheet's own Tab handling are gone. The sign-in dialog is named by its
  "Sign in" heading (was "Popup account"). A failed sign-in is an alert both fields reference.
  Authentication calls, session handling and owner checks are unchanged. The sheet keeps its
  selection, search, tab, scroll position, return-to-row focus and its content, and gains a
  description (its place in the scan).
- Popover and Tooltip: no consumer exists, so nothing was built. Four hover-only `title` values that
  hold information found nowhere else are deferred to the stages that own their surfaces: exact
  quote volume (5), "Applied weight" (5), why Compare is disabled (5), and the full file SHA-256
  (5 and 6).
- States: `Alert` gains `id` and `announce` (`role=note` for a standing notice). `LoadingState`
  (a polite `<output>`, never busy itself) and `TableSkeleton` (static, `aria-hidden` rows at table
  row height) are new. They replace the error banners, Daily notices, `spot-failed` and
  reload-failed paragraphs, busy outputs and the pulse skeleton, with every message's words
  unchanged. Verification failures stay assertive alerts and are never shown as empty states.
  Stale and partial notices stay `role=note`. The balances readout is no longer a live region: on
  main it was re-announced on every automatic minute read. Its failures are still alerts.
- Two defects found only in the browser were fixed, each with a test that fails without the fix:
  (1) in development React runs the effect twice, and the first close event arrived after the
  dialog had reopened, closing it again at once; (2) the base `dialog` reset for non-modal panels
  removed the browser's modal centering, which `.overlay` now restores.
- Evidence (synthetic fixtures; non-local requests intercepted or aborted; Chromium 151.0.7922.34,
  Playwright 1.66.0-alpha, headless; Node 26.12.1, not CI's 22, which is not installed). Baseline:
  merged Stage 2 `main` `c855054`, captured before any Stage 3 change.
  - Sign-in dialog in both themes:
    - Before: Tab and Shift+Tab left the dialog; Escape, scrim and Close left focus on `body`; a
      drag out of a field closed it; reduced motion was ignored; the exit took 252–272 ms; with a
      long error the box sat at y=−44 at 320×568 and y=−122 at 667×375.
    - After: Tab and Shift+Tab stay inside with a visible ring; Escape, scrim and Close return focus
      to Sign in; a drag out keeps it open; the background is inert and the page does not scroll.
      A busy sign-in sends one token request and ignores the scrim. Switching themes while it is
      open keeps it open and keeps focus.
    - It fits, scrolls inside and clips nothing at 320, 375, 390, 480, 768, 1024, 1440, 1920 and
      2560, at 667×375, 568×320 and 844×390 landscape, and with fine and coarse pointers.
    - 200% text (a 32px root size, not browser zoom) at 1440 and 390: no clipping or overflow.
  - Evidence sheet: checked at 320, 375, 390, 768 and 667×375 in both themes with the same
    contract. Crossing 1024px still hands the selection to the panel. At 320 the page is 327px
    wide with or without the sheet, as on `main`; the signed-in header causes this (Stage 4).
  - Announcements, over 70 s simulated idle in 7 scenes: unprompted balance announcements went
    from 2 per scene to 0, and duplicates from 1 to 0. The refused batch and the rate-limit error
    are still announced as alerts. There are no busy live regions (main had one busy `div` named
    by `aria-label`).
  - Phone layout shift (median of 3; synthetic data arrives once):

    | View                  | Before | After  |
    | --------------------- | ------ | ------ |
    | Research 390×844      | 0.3227 | 0.0635 |
    | Research 375×667      | 0.3144 | 0.0518 |
    | Research 320×568      | 0.3060 | 0.0417 |
    | Research 1440×900     | 0.0544 | 0.0483 |
    | Journal 390×844       | 0.1000 | 0.1000 |
    | Journal 375×667       | 0.0994 | 0.0994 |
    | Journal 320×568       | 0.0856 | 0.0856 |
    | Model scan (390/1440) | 0      | 0      |

    These are layout-shift totals for one fixture timing on one engine, not field CLS. Most of what
    remains on Research is the Spot card growing (0.04–0.05; Stage 5 moves it). Journal is
    unchanged because its balances card stays hidden until access is known, so no space can be
    reserved without showing a placeholder to non-owners (Stages 6 and 7). Loading states do not
    remove all layout shift.

  - Screens harness: 52 scenes (13 views, 2 themes, 2 viewports) show no overflow, rendered contrast
    failures or undersized controls, before or after. Every table row (936) and definition-list
    entry (686) is identical to `main`; the balance readout text is identical in all three dated
    scenarios. The completed width sweep covers 96 captures (Research, Model scan, Journal and
    signed out; 12 widths from 320 to 2560; both themes). Ninety have no document overflow; the six
    signed-in 320px captures have the same 7px header overflow already present on `main`, with no
    clipping or undersized controls, and are deferred to Stage 4. System theme changes live,
    explicit choices synchronize across tabs without losing the route, tab, search or selection,
    and the three first-paint checks show no flash. Root error page: Try again and Go home recover
    in both themes.
- Not done: real screen readers (all announcement evidence is automated), Firefox, WebKit, real
  Safari, real devices, browser zoom, forced colours, and SonarCloud (it runs only on a PR). The
  native "Keep me signed in" checkbox is still 15×15, but its whole 44px label row toggles it.
- Sonar S6819, the two findings kept from Stage 2: the balances readout no longer has the role,
  because it should not be live, not to satisfy Sonar. `Alert` keeps `div role=alert|status|note`
  because it holds blocks and actions, and `<output>` takes phrasing content only; this exemption is
  written beside it. The Workspace loading lines are now `<output>`, which is phrasing only.
- Verification on Node 26.12.1 and npm 11.20.0: typecheck and the production build pass; 139 test
  files / 2,576 tests pass; the standalone design-token audit passes 15 tests. Full source lint
  passes for every existing tracked JavaScript/TypeScript file plus the three new Stage 3 files.
  The repository-wide `eslint .` entry point additionally traverses preserved, non-product
  `.agents/skills/impeccable` and `.claude/scratch` artifacts and reports their existing Prettier
  findings; those artifacts were neither reformatted nor changed. Prettier was run on every Stage 3
  implementation, test and documentation file. The build retains its pre-existing Vite
  `vite-tsconfig-paths` migration notice and large-chunk warning.

## Stage 4 — App shell and responsive templates

- Implement horizontal desktop/tablet navigation and mobile bottom navigation (portrait phones only).
- On short viewports (480–767px wide and ≤ 500px tall, i.e. landscape phones) put the destinations in
  the 56px header and keep it in view (`position: sticky`), with `scroll-padding-top` so keyboard
  focus is never hidden beneath it. The layout follows the viewport's shape, never scrolling.
- On rotation keep route, filters, selection and the evidence dock; hand a focused destination to its
  twin in the other bar. The dock sits on the bottom edge where there is no bottom bar.
- Apply the touch rule by pointer as well as width (`(width < 768px), (pointer: coarse)`), so header
  links, brand, theme and sign-out are 44 × 44px on touch tablets and touch laptops.
- Implement System/Light/Dark menu, safe areas (bottom, sides, and the top inset in standalone
  display mode), adaptive gutters, and bounded workspaces.
- Add the missing Research `h1`.
- Preserve route, owner check, sign-out, and workspace state behavior.

Gate: full shell matrix at 320–2560px, rotation both ways on real phones, touch targets on a real
touch tablet at 768px and wider, real safe-area insets, 200% zoom, 400% reflow, keyboard/touch, and
theme changes with no state loss.

### Stage 4 implementation result — 2026-12-11

- `AppShell` renders both destination placements so CSS alone changes the shell at its approved
  breakpoints: header navigation at 768px and wider, bottom navigation on portrait phones, and a
  sticky 56px header for 480–767px viewports no taller than 500px. A media-query listener transfers
  focus between the matching Research or Journal link when the active placement changes. Route,
  tab, search and evidence state stay mounted.
- The theme control is a non-modal, keyboard-operated `menu` with System, Light and Dark
  `menuitemradio` choices. It supports arrow, Home/End, Escape, Tab and outside-pointer dismissal;
  choosing an option or pressing Escape returns focus. `next-themes` remains responsible for the
  persisted choice, live System changes and cross-tab synchronization.
- Shell spacing now uses the approved adaptive gutter and bounded Research (1600px), Journal
  (1440px), and authentication (400px) widths. Touch/coarse-pointer controls reach 44px, standalone
  top and side/bottom safe areas are represented, the document has a skip link, and Research has a
  visible `h1`. The pre-existing signed-in 320px document width of 327px is now exactly 320px with
  the theme menu closed or open; no clipping or `overflow-x` suppression was introduced.
- Synthetic Chromium verification blocked every non-local request. The 52-scene desktop/mobile
  set and the 96-capture sweep (four views, 12 widths from 320 to 2560, both themes) have no document
  overflow, clipping, rendered-contrast failures or undersized controls. Focus transfers in both
  rotation directions while route, Model Scan tab and filter remain unchanged. Emulated
  coarse-pointer widths from 768 to 1440, reduced viewport reflow, keyboard focus, theme persistence,
  cross-tab synchronization and no-flash first paint pass. A safe-area check used an explicit CSS
  inset override and is supporting evidence only.
- Stage 3's exact layout-shift timing was rerun. Research improved at 390/375/320px from
  0.0635/0.0518/0.0417 to 0.0573/0.0379/0.0212; desktop changed from 0.0483 to 0.0500. Journal remains
  deferred to Stages 6–7 and measured 0.1042/0.1055/0.0923 on phones and 0.0378 on desktop. Model
  Scan remains 0.
- Node 26.12.1 checks: 140 test files / 2,579 tests, typecheck, tracked-source lint, the standalone
  design-token audit (129 documented tokens and 136 contrast pairs), formatting and production build
  pass. The build retains its existing Vite plugin migration notice and large-chunk warning.
- The real-device portions of the gate remain open: real phone/tablet rotation, touch and safe areas;
  Firefox, WebKit and real Safari; real browser zoom; forced colours; and screen readers. The completed
  Chromium emulation and 200% text-size checks do not close those items.

## Stage 5 — Research redesign

- Remove account-summary duplication by moving account information to Journal.
- Apply asset-first candidate rows and measurable-before-modelled hierarchy.
- Implement Master–Detail evidence behavior, the narrow-width sheet and the evidence dock.
- Apply the time display rule (local time with zone label; UTC through RecordedTime, or as text in
  technical details) to the batch "Collected" and model "Calculated" times, without changing stored
  timestamps or the UTC time input.
- Keep USDT/BTC market views separate; do not implement unavailable future market data.
- Rename the user-facing secondary area to Model Evidence when approved for the route change.

Gate: all verification/provenance states, selection retention, table overflow, and synthetic fixture
screens pass. No algorithm, policy, ordering, or evidence calculation changes.

### Stage 5 implementation result — 2026-12-11

- Research no longer shows account information. Binance Spot balances were already in the Journal;
  the five most recent received TradingView alerts now sit beside them (`ReceivedAlerts.tsx`, words
  unchanged), behind the same owner check and Realtime subscription. Research reads neither.
- Daily rows are asset-first: rank, the pair as base/quote with the exchange symbol under it, 24h
  quote volume (whole units), classification and chart link. Values, order and eligibility are
  unchanged. The secondary place is now **Model Evidence** (internal value `scan`, tab and panel ids,
  routes and saved-scan behaviour unchanged); a lede states it explains and never recommends.
- One selection, keyed by Binance symbol, is shared by Daily candidates and live Model Evidence rows.
  From 1024px the evidence sits beside the list (sticky, own scroll; focus stays on the row; Escape in
  the panel or Close returns to the row). Below 1024px it is a modal sheet (bottom below 768px, side
  from 768px); closing it leaves a dock above the bottom navigation (on the bottom edge where there is
  none) that reopens the sheet or clears the selection. Crossing 1024px never opens a modal and never
  drops focus to the body. Evidence is measurable first (rank of N, quote volume with its exact value
  one step away, 24h window end, collection time, policy), then Model Evidence from this session's
  check only; opening evidence starts no read or scan. Saved scan files keep their own review.
- USDT and BTC are separate quote markets; the BTC view states it is a future capability and shows
  no data. The batch "Collected" time and the model "Calculated" time use `RecordedTime`; the
  evidence panel shows local time with exact UTC (and Binance milliseconds or derivation) as text.
- The remaining Research hover-only values are now in view: exact quote volume (evidence), applied
  factor weight, the compare-disabled reason (`aria-describedby`) and the saved file's full SHA-256.
  Daily and model rows use one tab stop with Up/Down/Home/End; the candidates table is a named,
  focusable scroll region only while it overflows.
- Synthetic Chromium 151 (headless) verification against merged main `282e24f` blocked every
  non-local request. Financial comparison: 50/50 daily rows identical in order, volume and
  classification; all 50 exact values equal the stored strings; 8/8 Model Evidence rows and every
  modelled figure identical (the panel adds the five provenance rows the narrow sheet already
  showed). Sweep of 14 sizes from 320×568 to 2560×1440 in both themes: no document overflow, the
  expected panel, bottom sheet or side sheet at each width, dock clear of the bottom navigation,
  44px touch targets, no rendered-contrast failure. Keyboard, touch, rotation, 1024px crossing,
  theme change (selection, panel and, for System changes, scroll kept) and Model Evidence filters
  pass.
- Layout shift on load, median of three, same harness for both builds: Research 390/375/320/1440
  from 0.0765/0.0600/0.0239/0.0507 on main to 0 at every size; Model Evidence stays 0.
- Node 26.12.1 checks: 141 test files / 2,587 tests, typecheck, lint, Prettier, the design-token
  audit and the production build pass (existing large-chunk warning kept).
- Still open: real devices, Firefox, WebKit and real Safari, browser zoom, forced colours and screen
  readers (Stage 7). The Journal alerts table header wraps at 390px exactly as it did on Research
  (Stage 6). Daily search and classification filters were not added.
- Review correction: the evidence now follows the board's own state order. It shares the board's
  reads without starting one when it opens, and shows no daily figures after a failed re-read, an
  access check failure or for a non-owner. Model Evidence says when it is re-scanning, when the
  latest check or universe refresh failed (keeping the earlier check and its Calculated time, as the
  page does) and when nothing could be read. DESIGN.md §3.3 now says Model Evidence.

## Stage 6 — Journal redesign

- Apply content-first sectioning to balances, executions, experiments, no-entry, and reconciliation.
- Standardize scroll-contained execution/comparison tables.
- Use RecordedTime for execution times (local to the second; UTC to the millisecond and Binance's
  value), observations, no-entry records, experiment record times, balance read times and stale
  notices. Decided at adoption: the disclosure shows the stored value's full precision, microseconds
  included, and the stored value itself as text
  ([timestamp precision decision](#timestamp-precision-decision)).
- Preserve historical evidence, read-only boundaries, linked-fill behavior, and indeterminate
  reconciliation with hidden figures.

Gate: long records, missing data, stale balances, table keyboard scrolling, and mobile access to all
actions pass. No Journal time offers UTC only by hover; every one opens by keyboard, pointer and touch.

### Stage 6 implementation result — 2026-12-12

- The Journal is one page, "Spot journal", with a one-line lede and stacked `h2` sections: Manual
  Spot experiments, No-entry decisions (owner only, as before), Received TradingView alerts, then
  Balances | Quantity reconciliation (side by side from 1024px) and Executions. Sections have a
  border only; records inside them are separated by rules, never boxed, and no section is nested in
  another. Headings no longer skip levels (record subheadings are `h3`). Read-only status uses the
  canonical `Status`; the old Journal-only chips, card and filter-control overrides are removed.
- Order: decision records first, Binance account data last. The prototype put Balances first; the
  balance read answers last, so every section below it moved when it arrived. Placing the records
  first keeps access checks, queries and visibility unchanged. The experiments list also holds two
  skeleton rows while it loads. The owner approved this order on 2026-12-12 as a deliberate
  deviation from the prototype; DESIGN.md §3.4 names the sections but fixes no order.
- All four Journal tables (balances, received alerts, execution history, conflicting evidence) sit
  in `ScrollRegion`. When, and only when, a table overflows, its region is focusable, named
  "… (scrolls sideways)" and followed by a "Scroll sideways to see every column." hint
  (`ScrollRegion` gained an optional `hint`; Research passes none and is unchanged). Cells do not
  wrap; quantities, prices, quote quantities and commissions are right-aligned tabular figures;
  identifiers and times stay left-aligned. This fixes the wrapped Action and Received headers and
  the wrapped long balances, and removes the 435–505px page overflow at 320–390px with records open.
  Record summaries reach 44px on touch.
- Times: `RecordedTime` now covers execution trade times (to the second, Binance milliseconds),
  copied-from read times, linked times, stated and recorded times of decisions, rules,
  observations and closes, no-entry records, scenario and provenance times, link-panel read times,
  balance read times and stale notices. Record summaries name the record by local time and zone
  (`LocalTime`, because a disclosure cannot sit inside a `summary`); the exact UTC is the record's
  first fact. Save confirmations use `TechnicalTime` (local, exact UTC and source as text). UTC
  text that echoes a UTC input, a requested window, or an experiment name in a select option now
  comes from `exactUtcText`, keeping microseconds. The reconciliation eligibility time shows seconds
  and a zone. The saved-scan SHA-256 is shown in full instead of truncated with a `title`.
- Unchanged: financial values, calculations, ordering, linked-fill review and single write,
  confirmation wording, owner checks, query policies, read-only boundaries, the indeterminate
  reconciliation gate with hidden figures, stored timestamps and UTC inputs.
- Synthetic Chromium headless verification against merged main `b9bbd80`, every non-local request
  blocked:
  - Financial: 541 values compared before and after, current and long records. Numbers, signs,
    units, precision, order and instants are identical. The only change is two experiment summaries
    whose UTC moved into the record. No write in either build.
  - Sweep: 13 widths from 320 to 2560 in both themes (26 runs). No document overflow, wrapped
    header or figure, unfocusable overflowing table, stray hint, clipped or off-page control,
    heading skip, nested panel, `title` attribute or rendered-contrast failure. After one fix,
    every touch target is 44px or larger.
  - Flows: Tab reaches the overflowing execution table and the arrows scroll it, with a 2px focus
    ring. A trade-time disclosure opens by Enter, Space, click and tap. Linking a fill writes once
    after three Confirm presses. Reconciliation stays "Indeterminate — commission coverage
    unverified" with no figures.
  - States: non-owner, hidden, not configured, rate-limited, empty, stale and the read errors each
    say what they are, with no zero for an unknown value.
  - Mobile access: all 95 Journal controls at 320px can be reached clear of the bottom navigation,
    and `#spot-experiments` lands below the header.
  - Times: 21 recorded times with current records and 51 with long records. All have a zone,
    microseconds are kept, Binance milliseconds are shown, the source text is selectable, and no
    `title` attribute is used.
- Layout shift on load, median of three, same harness for both builds, at 390/375/320/1440:
  - Data arriving at once: from 0.589/0.645/0.502/0.331 on main to 0.072/0.038/0/0.045.
  - Staggered arrival: from 0.484/0.306/0.149/0.298 to 0.072/0.038/0.001/0.034.
  - What remains is the owner-only No-entry section and the experiments list arriving after the
    alerts. It is not hidden or pre-rendered before the owner check.
- Research regression: the Stage 5 financial and flow checks give identical results on this code.
- Node 26.12.1 checks: 141 test files / 2,593 tests, typecheck, lint, Prettier, the design-token
  audit and the production build pass.
- Still open:
  - Real devices, Firefox, WebKit and real Safari, browser zoom, forced colours and screen readers
    (Stage 7).
  - Clean-checkout Node 22 verification in CI.
- Review addendum (2026-12-12): the private synthetic reconciliation fixture placed its fills
  outside the short reconciliation window, so the evidence read as malformed. It now places valid
  fills inside the guarded interval. The consistent, one-satoshi-short and one-satoshi-over cases
  each reach only the D3 reason ("No other reason blocks this evidence"); a fill within 60 s of a
  read adds its own reason. All four stay "Indeterminate — commission coverage unverified" and show
  no figure. No production calculation, coverage rule or policy changed. For all three linkable
  trades, the linked-fill review shows the Binance execution record exactly: pair, side, trade and
  order IDs, quantity, price, quote quantity, commission and asset, trade time in UTC with Binance
  milliseconds, the retrieval time, and the requested window. Three Confirm presses produce one
  write, equal to that record.

## Stage 7 — Motion, performance, and hardening

- Apply the restrained motion timings and JavaScript reduced-motion behavior.
- Remove decorative glows, blur, persistent `will-change`, and obsolete styles.
- Profile only after representative real rendering; report measurements, not assumptions.
- Sweep errors, localization pressure, long values, browser chrome, and safe areas.

Gate: responsive/accessibility matrix completed with explicit browser versions and unavailable
checks. Lint, typecheck, build, unit/integration tests, and database tests pass.

### Stage 7 implementation result — 2026-12-12

- Motion: every remaining transition uses the approved tokens. Toasts use the 200 ms overlay
  duration and ease-out curve (sonner's default was 400 ms with ease). The daily-candidate chevron
  uses the disclosure duration and ease-out. The not-found page's "Go home" link is the canonical
  `Button`, replacing an off-token Tailwind transition. Overlays already used a 200 ms entrance and
  an instant exit. The global reduced-motion rule and sonner's own rule remove every transition
  and animation. The app has no `will-change`, `backdrop-filter`, blur, glow, spring or smooth
  scrolling, and JavaScript runs no animation (`requestAnimationFrame` only moves focus). The
  overshooting sheet curve and segmented-thumb slide deferred from Stage 2 no longer exist.
- Removed after zero-consumer checks across source, scripts, tests, build and tooling:
  `framer-motion` and `tw-animate-css` (package and lockfile entries only, nothing added or
  upgraded), `AssetIcon.tsx`, `usePriceFlash.ts`, and their price-flash keyframes and asset-icon
  rules (0.18 s transitions, grayscale filters). After owner approval, `@radix-ui/react-dialog`
  went too (22 lockfile entries removed, none added; `@types/react-dom` changes from devOptional
  to dev). The component-state matrix now describes the native `ModalDialog` architecture.
- Forced colours: selection, the selected tab, the current page and elevation relied on
  backgrounds and shadows, which forced colours remove. A `forced-colors: active` block now draws
  them in system colours: a 2 px start bar on selected rows, a CanvasText tab indicator, an
  underline or top bar for the current page, frames only on pressed segments, and borders on
  overlays, the theme menu and the evidence dock.
- 200% text (Chromium font-size setting): Journal overflowed the page by 100 px at 320 px and 30 px
  at 390 px. Long control labels now wrap outside tables (they stay on one line inside table
  scroll regions). Spot form fields, the execution selects and the coverage grid no longer size
  to their content. Below 15em of viewport width the parts of a `RecordedTime` summary wrap. At
  the default text size 320 px is 20em, so this rule never applies there. A guard of 555 controls
  at 320/390/768/1024/1440 px on Research, Model Evidence and Journal shows no size or position
  change at the default text size.
- Measured but not changed:
  - With motion allowed, a theme change paints about 135 ms of mixed control colours (9 frames)
    while the 120 ms colour transitions run; the page background switches at once. With reduced
    motion there are no mixed frames. next-themes' `disableTransitionOnChange` was tried and
    changed nothing in Chromium (it removes its style after 1 ms without forcing a style flush), so
    it was reverted.
  - Journal layout shift on load stays 0.072–0.079 at 390 px. It comes from the owner-only
    sections arriving after the alerts, the order approved in Stage 6.
  - The main chunk is still about 630 kB raw (186 kB gzip), with the existing large-chunk warning.
    No interaction or load problem traces back to it, so it is not split here.
  - Sonner's 0.5 s collapse of a stacked background toast keeps the library value.
- Performance (synthetic laboratory, not field Core Web Vitals): production builds of main and of
  this branch on 127.0.0.1, Chromium 151.0.7922.34 headless, median of three runs, 4× CPU throttle
  at 390 px:
  - Research 390: FCP 172→160 ms, LCP 560→516 ms, TBT 22→23 ms, CLS 0→0, 8 commits, none while
    idle.
  - Journal 390: FCP 160→152 ms, LCP 424→420 ms, TBT 18→20 ms, CLS 0.0785→0.0785, 15 commits.
  - At 1440 px the results are within run-to-run noise. Interaction handlers take at most 43 ms
    under throttling, with no long task. Client CSS went from 86.9 to 84.4 kB (15.9→15.5 kB gzip).
    Nothing needed optimizing.
- Accessibility and browsers. Exact versions and the method of each check:
  - Chromium 151.0.7922.34 headless (automated): the 555-control guard, 200% text at 320/390/1280,
    zoom equivalents (200%: 640×450 at DPR 2; 400%: 320×256 at DPR 4), +40% pseudo-localisation,
    de-DE, en-IN (+5:30), en-CA St John's (−3:30) and ar-EG, forced-colours emulation in both
    themes, and keyboard focus (63 Research and 24–26 Journal stops, each visibly focused). Also
    route and region names, table captions and header scopes, live regions, theme persistence and
    cross-tab sync, and rendered contrast in both themes. No defect remains.
  - Chromium 156.0.8078.129 (desktop app browser pane): rendered toast timing.
  - Firefox 162.0 and WebKit 27.2, headless Playwright 1.66 engines installed after owner approval
    (user cache only; package manifests untouched). Research and Journal financial values match
    Chromium (541 Journal values). Sweeps show no page overflow, wrapped figure or contrast failure.
    Research sheet, dock, theme, touch and market flows match; so do Journal RecordedTime, linked
    fill (one write), states and reconciliation (Indeterminate, no figures). Cross-tab theme sync
    passes and the accessibility tree matches. Both reach the same 63 Research and 24/26 Journal
    keyboard stops, each visibly focused; WebKit needs Option+Tab for that. Firefox forced colours
    keep the selection bar, underlines and pressed segments. CLS, performance and zoom probes need
    Chromium's DevTools protocol and were not run there.
  - Engine behaviour, not app defects: WebKit writes dates as "Nov 19, 2026 at 07:33 PM", so some
    columns widen (the alerts table at 768 px scrolls 8 px inside its named region). With macOS's
    default keyboard setting, Tab in WebKit skips buttons and links, so in the evidence sheet it
    goes Close → Exact value → document and back; the page behind stays inert, and with Option+Tab
    the wrap matches Chromium. macOS WebKit draws native selects 26 px tall whatever their
    `min-height`, so three Journal execution selects are under 44 px at narrow widths; this predates
    Stage 7 and needs a real iPhone or iPad check before the canonical select changes. End scrolls
    the focused execution table differently per engine; arrow keys work in all three. WebKit has no
    forced-colours mode.
  - The engine install removed Playwright's cached Chromium 151; the Chromium results above stand
    and were not re-run.
  - Not available here, not passed: real Safari 27.3 (WebKit automation is not Safari; remote
    automation is off and turning it on is a system setting),
    actual browser zoom, Windows contrast themes, screen readers, real phones and tablets, safe
    areas and mobile browser chrome. The owner's manual checklist is in the private review
    package.
- Regression, synthetic data, every non-local request blocked: 541 Journal financial values and
  every Research value are identical before and after. One write per linked fill. Reconciliation
  stays "Indeterminate — commission coverage unverified" with no figures. Non-owner and
  error/empty/stale states are unchanged. The Stage 6 26-run Journal sweep and the Stage 5
  Research sweep and flows are clean.
- Node 25.8.2 checks on the final code: typecheck, lint (tracked files), Prettier, 141 test files /
  2,593 tests, the design-token audit and the production build pass. Database tests were not run
  (no Docker here). After removing `@radix-ui/react-dialog`: typecheck, production build, the four
  dialog test files (32 tests), Prettier and `npm ls` pass. Clean-checkout Node 22 verification
  remains a PR/CI gate.

## Stage 8 — Design QA and documentation

- Compare implementation against the tracked [DESIGN.md](../../DESIGN.md) and the review
  prototype screenshots in the [review archive](README.md#provenance).
- Record any accessibility-driven shade adjustments.
- Remove legacy tokens only after zero-consumer verification.
- Update the agent journal with a sanitized implementation handoff.

Gate: owner visual review, no tracked design drift, no unresolved P1/P2 accessibility issue, and
release checklist complete.

### Stage 8 result — 2026-12-12

Final QA on `main` at `9decfb6` (Stage 7 merged as #257). Its source tree is identical to the
reviewed Stage 7 head `1caafcd`, so the Stage 5–7 browser, financial and performance evidence
applies unchanged and was not repeated. Stage 8 changes documentation only: no code, style, token,
asset or dependency.

- **No tracked design drift.** All 170 token declarations in `src/tokens.css` equal
  `docs/design/tokens.css` and the r4 review archive's `tokens.css`. The font stacks differ only in
  quote style. No shade was changed for accessibility at any stage, so there is no adjustment to
  record against the semantic tokens. The token audit passes, including all 136 contrast checks
  across both themes.
- **Legacy and dead code.** The 53 removed legacy tokens have no declaration, no `var()` consumer
  and no colour utility left. No remote font remains. `framer-motion`, `tw-animate-css` and
  `@radix-ui/react-dialog` are absent from the manifest, the lockfile and the source, and nothing
  needs them. `@radix-ui/react-slot` is the only Radix package left, used by `Button asChild`.
  Nothing else was removed. The two documented literal exceptions stay:
  - `src/lib/allocation.ts` holds the legacy palette and an allocation helper that only its own unit
    test imports. It is portfolio arithmetic, outside a design stage. Removing it, or mapping it to
    `--series-*`, is the owner's call.
  - `src/lib/error-page.ts` is the standalone server error HTML.
- **Brand.** `favicon.svg`, `favicon.ico` and `apple-touch-icon.png` match the checksums in the
  [BRAND.md](../branding/BRAND.md) §12 register, and `favicon.svg` matches the prototype asset.
- **Screens against the prototype.** Final Research (panel, dock, sheet, Model Evidence) and Journal
  screens match the r4 hierarchy, Platinum & Sapphire roles, Geist and Geist Mono, and the sharp
  geometry. They differ in two places:
  - Journal records come first. The owner approved this deviation on 2026-12-12.
  - The Research and Journal links sit beside the header controls (theme and sign-out), not
    beside the brand. DESIGN.md §3.1 does not fix this placement; it shipped in Stage 4 (#254).
    The owner approved it on 2026-12-12, so the Stage 4 implementation stays as shipped.
- **Defects.** Stage 8 found no P1 or P2 defect. These remain as accepted P3/P4 limitations; the
  first four were measured in Stage 7:
  - With motion allowed, a theme change paints about 135 ms of mixed control colours.
  - Journal layout shift is 0.072–0.079 at 390 px, caused by the approved order.
  - The main chunk is 630 kB raw (186 kB gzip).
  - macOS WebKit draws native selects 26 px tall. The canonical `Select` changes only if a real
    iPhone or iPad shows a problem.
  - Six tracked pre-redesign files under `docs/` are not Prettier-formatted. Formatting is not a CI
    gate.
- **Verification on Node 26.12.1:** typecheck, ESLint on all 370 tracked TypeScript files, the
  design-token audit (15 tests), 141 test files / 2,593 tests, and the production build all pass.
  Database tests and the clean-checkout Node 22 run are CI gates.
- **Gate status: not met.** No tracked drift and no open P1/P2 issue remain. The owner accepted the
  independent review of the Stage 8 archive for PR preparation on 2026-12-12. That is not final
  acceptance: the manual checks in the table below are still open, so the redesign is release-ready
  but not yet accepted.

### Initiative closeout — 2026-12-12

The owner closed the UI/UX redesign on production baseline `742dc49`
(`742dc4915732cd9680d04bc67668fc22539d3d67`). Stages 0–8 are merged as #250–#258. The closeout is
documentation only: no code, token, asset, dependency, infrastructure or database change, and no
further design stage.

- **Merged after Stage 8:**
  - Public presentation alignment (#259, `b88358c`): the GitHub Pages product page and the README
    use Platinum & Sapphire and the R3 brand, and the token audit guards the page's CSS.
  - Timestamp locale correction (#260, `742dc49`): `RecordedTime`, `TechnicalTime`, `LocalTime` and
    the reconciliation wait sentence format local time with `en-GB` instead of the browser's
    default locale, so a non-English browser no longer mixes its month names and bidirectional
    marks into the English views. The browser's time zone, the UTC disclosure, the source value and
    the Binance millisecond text are unchanged; the
    [timestamp precision decision](#timestamp-precision-decision) stands.
- **Completed automated checks:** the browser, responsive and accessibility results recorded in the
  Stage 1–8 results, the #259 handoff and the table below. They were not repeated at closeout.
- **Completed owner review (desktop, production):** the deployed GitHub Pages page; the repository
  Social Preview, updated by hand; the new favicon in desktop Chrome; Research and Journal in light
  and dark themes; English timestamps, including historical GMT+2 and GMT+3 offsets.
- **Deferred by the owner, not passed:** physical phones and tablets (touch, rotation, safe areas,
  native select height); native Safari on macOS and iOS, and Android browsers; Windows contrast
  themes and other Windows accessibility settings; actual browser zoom; VoiceOver, other screen
  readers and other assistive technology; favicons outside desktop Chrome, including bookmarks and
  the home-screen icon.
- **Gate status: closed with qualification.** The owner accepted the desktop production review and
  concluded the initiative. The Stage 8 gate as written is not fully met, because the deferred
  checks above were not performed. The accepted P3/P4 limitations in the Stage 8 result remain. A
  deferred check runs only at the owner's request and reopens no resolved design work.
- **Maintenance completed:** local `main` matches `origin/main` at the baseline, obsolete branches
  are removed and the working tree is clean. Local development artifacts are archived outside the
  repository. Historical research datasets and the legacy ZeroChart compatibility identifiers are
  preserved.

## Timestamp precision decision

Recorded at adoption on 2026-12-09 ([DESIGN.md](../../DESIGN.md) §4). Binding for Stages 2, 5 and 6;
the adoption PR implements nothing.

- Owner-facing time stays local time with an explicit zone label.
- The technical UTC disclosure keeps the exact precision of the original source value: seconds,
  milliseconds or microseconds. Nothing rounds, truncates or pads it.
- JavaScript `Date` may convert a value for the local display. It is never the only representation
  of a source value with sub-millisecond precision. UTC offsets are whole seconds or minutes, so
  converting to UTC never changes the fractional digits: convert the whole seconds and carry the
  source's fraction across unchanged.
- The original source value is kept and shown as visible, selectable text in technical details,
  reachable by assistive technology. Valid HTML allows at most three fractional-second digits in a
  `datetime` attribute, so the exact value never depends on that attribute.
- Binance execution times arrive as integer milliseconds since the epoch. `Date` represents them
  exactly, and the disclosure shows the integer as reported.

## Pending acceptance gates

The Stage 1 and Stage 2 Chromium checks below are production-implementation evidence, not proof for
other engines or real devices. A gate closes only on the production implementation, with browser,
device and version recorded; an unavailable check is reported, never implied. At the
[initiative closeout](#initiative-closeout--2026-12-12) the owner deferred the remaining manual
checks; deferred is not passed.

| Gate                                                 | Closed in                           | Notes                                                                                                                                                                               |
| ---------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actual self-hosted Geist and Geist Mono              | Stage 1                             | Re-measure line lengths, table widths and 320px layouts with the real fonts                                                                                                         |
| Rendered contrast in production                      | Stage 1; re-run in Stage 7          | Re-run in Stage 7 (Chromium, both themes): no failure                                                                                                                               |
| Firefox and WebKit                                   | Stage 7                             | Pass (automated, headless Firefox 162.0, WebKit 27.2); engine differences recorded in the Stage 7 result                                                                            |
| Real Safari                                          | Stage 7                             | Deferred at closeout: WebKit automation is not Safari                                                                                                                               |
| 200% text resizing and 400% reflow                   | Stages 2 and 4; complete in Stage 7 | Chromium: clean after Stage 7. Actual browser zoom deferred at closeout                                                                                                             |
| Forced colours                                       | Stage 7                             | Rules added; Chromium emulation passes. Windows contrast themes deferred at closeout                                                                                                |
| Screen readers and other assistive technology        | Stage 7 (Stage 3: automated only)   | Automated semantics pass; VoiceOver and other screen readers deferred at closeout                                                                                                   |
| Real phone and tablet touch, rotation and safe areas | Stage 4                             | Deferred at closeout; emulation does not count as a real-device result                                                                                                              |
| Theme synchronization across tabs                    | Stage 1; menu in Stage 4            | Chromium (Stage 7): a choice in one tab reaches the other; it persists across reload                                                                                                |
| Real-browser favicon checks                          | Stage 8 at the latest               | Shipped files match the BRAND.md §12 checksums (Stage 8); desktop Chrome verified by the owner 2026-12-12; other browsers, bookmarks and the home-screen icon deferred              |
| Owner visual review                                  | Stage 8                             | Closed with qualification 2026-12-12: desktop production review in both themes; physical devices deferred. Header destination placement approved 2026-12-12 (as shipped in Stage 4) |

## Scope discipline

Keep each PR to one stage or one coherent vertical slice. Separate behavior fixes from visual
migration when practical. Never mix redesign commits with strategy, scanner, execution, market-data,
schema, or infrastructure changes.
