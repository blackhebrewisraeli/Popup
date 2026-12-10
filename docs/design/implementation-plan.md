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

## Stage 3 — Shared overlays and state patterns

- Unify Dialog, Sheet, Popover, and Tooltip behavior using existing dependencies.
- Move AuthModal to the shared focus/reduced-motion contract.
- Preserve the evidence sheet's proven focus containment and return.
- Consolidate loading, empty, stale, error, verification-failure, and unavailable presentations.

Gate: focus trap/return, Escape, outside-interaction policy, scroll lock, screen-reader labeling,
and async status announcements pass.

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

## Stage 7 — Motion, performance, and hardening

- Apply the restrained motion timings and JavaScript reduced-motion behavior.
- Remove decorative glows, blur, persistent `will-change`, and obsolete styles.
- Profile only after representative real rendering; report measurements, not assumptions.
- Sweep errors, localization pressure, long values, browser chrome, and safe areas.

Gate: responsive/accessibility matrix completed with explicit browser versions and unavailable
checks. Lint, typecheck, build, unit/integration tests, and database tests pass.

## Stage 8 — Design QA and documentation

- Compare implementation against the tracked [DESIGN.md](../../DESIGN.md) and the review
  prototype screenshots in the [review archive](README.md#provenance).
- Record any accessibility-driven shade adjustments.
- Remove legacy tokens only after zero-consumer verification.
- Update the agent journal with a sanitized implementation handoff.

Gate: owner visual review, no tracked design drift, no unresolved P1/P2 accessibility issue, and
release checklist complete.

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

None has been performed. The review prototype's Chromium results are supporting evidence, not proof
that the production redesign passes. A gate closes only on the production implementation, with
browser, device and version recorded; an unavailable check is reported, never implied.

| Gate                                                 | Closed in                           | Notes                                                                                              |
| ---------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| Actual self-hosted Geist and Geist Mono              | Stage 1                             | Re-measure line lengths, table widths and 320px layouts with the real fonts                        |
| Rendered contrast in production                      | Stage 1; re-run in Stage 7          | Port the rendered-contrast check; every text-token or selection change re-runs it                  |
| Firefox, WebKit and real Safari                      | Stage 7                             | Real Safari listed separately from WebKit                                                          |
| 200% text resizing and 400% reflow                   | Stages 2 and 4; complete in Stage 7 | No clipped values or actions                                                                       |
| Forced colours                                       | Stage 7                             | No forced-colours rule exists yet; controls, focus, selection and status must stay distinguishable |
| Screen readers and other assistive technology        | Stage 3; complete in Stage 7        | Route and region names, status announcements, tables, dialogs, time disclosures                    |
| Real phone and tablet touch, rotation and safe areas | Stage 4                             | Emulation does not count as a real-device result                                                   |
| Theme synchronization across tabs                    | Stage 1; menu in Stage 4            | An explicit choice made in one tab reaches the others without losing state                         |
| Real-browser favicon checks                          | Stage 8 at the latest               | Owner-run, [BRAND.md](../branding/BRAND.md) §10; already open for the shipped R3 favicon           |

## Scope discipline

Keep each PR to one stage or one coherent vertical slice. Separate behavior fixes from visual
migration when practical. Never mix redesign commits with strategy, scanner, execution, market-data,
schema, or infrastructure changes.
