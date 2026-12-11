---
title: Popup design system
status: approved
version: 0.10.2
approved: 2026-12-09
baseline: f63f4be2a8839783b52f1c220b1704ac4509b261
review-archive: Popup-Phase-04-Design-System-Review-r4.zip
review-archive-sha256: 66979143c9a2fa3f7772760d7f13d6e2d3b69bd4fadd5e560a59e2fe124019ad
mode: operate
supersedes: 0.10.1-proposal
---

# Popup design system

This document is the approved visual and interaction specification for Popup, a private
owner-only Binance Spot research and decision-journal workspace. It consolidates the owner-approved
Phase 04.1–04.4 decisions and the Phase 04.5–04.8 proposal, with the corrections from the Phase 04
review (revision 0.10), the reviewer's final adjustments (revision 0.10.1), the specification
closure (revision 0.10.2) and the timestamp precision decision recorded at adoption (§4).

**Status.** On 2026-12-09 an independent reviewer accepted the Phase 04/05 review package,
revision 0.10.2 (archive r4), and the owner authorized its adoption. This document was committed as
the tracked `DESIGN.md` **before any production redesign implementation** (implementation plan,
Stage 0). It is the design source of truth: implementation is checked against it. Implementation
verification, and any amendment that verification shows to be necessary, follow in separate
reviewed changes. Provenance, the reference files and the revision history are in
[docs/design/](docs/design/README.md).

**Not implemented yet.** Production still uses the tokens in `src/styles.css`, DM Sans and
JetBrains Mono. [docs/design/tokens.css](docs/design/tokens.css) is a reference specification; no
production style imports it until Stage 1. Prototype results quoted here come from the review
prototype in Chromium only. They are supporting evidence, not proof that the production redesign
passes; the open acceptance gates are listed in §8.

The approved direction is closed: the Platinum & Sapphire palette, Geist and Geist Mono, Sharp
Precision geometry, the two-destination navigation, the canonical component architecture, the
prototype design and the staged plan. Reopening any of them needs a new owner decision.

## 1. Product and design posture

Popup is an Operate surface. It prioritizes verifiable market facts, provenance, owner decisions,
and honest unavailable states. The interface is precise, content-first, and quiet enough that
financial meaning remains dominant.

The world is Platinum & Sapphire with R3 Dynamic artwork, Robinhood-inspired financial clarity,
Raycast-inspired interaction precision, and no imitation of either product. Controlled Sapphire
marks action, selection, links, and focus. It is not decoration and never replaces financial or
status colour.

The system must preserve these product distinctions in text as well as colour:

- verified, failed verification, and unavailable;
- live, saved, historical, synthetic, and sample;
- current, stale, delayed, and unknown;
- positive movement versus successful system action;
- negative movement versus error or refusal, and both versus a destructive action;
- Long evidence versus Model Risk;
- read-only account data versus Popup records;
- indeterminate reconciliation, where figures remain hidden;
- model evidence versus calibrated probability, recommendation, or order.

## 2. Foundations

All values live in [docs/design/tokens.css](docs/design/tokens.css) (OKLCH). Every token, its role
and its consumers are listed in [docs/design/token-reference.md](docs/design/token-reference.md).
The review package's token audit checks the two against each other; Stage 1 ports it to CI.

### 2.1 Colour roles

Components choose a token by role, never by value. Every theme supplies a value for every role;
components never branch on theme to choose meaning.

**Theme mechanism.** The stored preference (System, Light, Dark; default System) is separate from the
effective theme. A blocking script in `<head>` resolves the preference before first paint and sets
`:root[data-theme="light" | "dark"]`. While the preference is System it follows
`prefers-color-scheme` changes live; an explicit choice persists across reloads and other tabs.
Tokens key on the effective theme only, so dark values are declared once. Changing theme never
changes workspace state, selection, filters, or drafts.

#### Foundation and text

| Role              | Token                 | Light     | Dark      | Purpose                                               |
| ----------------- | --------------------- | --------- | --------- | ----------------------------------------------------- |
| Canvas            | `--canvas`            | `#F3F5F9` | `#11151D` | Level 0 background                                    |
| Surface           | `--surface`           | `#FFFFFF` | `#191F2A` | Level 1 content                                       |
| Surface secondary | `--surface-secondary` | `#EDF0F5` | `#151A23` | Inset content, table headers, row hover               |
| Surface elevated  | `--surface-elevated`  | `#FFFFFF` | `#222A37` | Level 2 overlays                                      |
| Border subtle     | `--border-subtle`     | `#D8DFEA` | `#303948` | Structural separation                                 |
| Border strong     | `--border-strong`     | `#7B899D` | `#66758B` | Control boundaries (3:1)                              |
| Text primary      | `--text-primary`      | `#202D43` | `#E2E8F2` | Headings, values, body                                |
| Text secondary    | `--text-secondary`    | `#475569` | `#BAC5D5` | Supporting copy, labels, metadata                     |
| Text muted        | `--text-muted`        | `#5B6B80` | `#96A3B7` | Placeholders, tertiary metadata; never essential-only |
| Text disabled     | `--text-disabled`     | `#94A3B8` | `#66758B` | Disabled controls only                                |

#### Interactive (Sapphire)

| Role                              | Token                                              | Light            | Dark             |
| --------------------------------- | -------------------------------------------------- | ---------------- | ---------------- |
| Primary action                    | `--action-primary`                                 | `#345FC0`        | `#86A9F0`        |
| Hover                             | `--action-hover`                                   | `#294FA8`        | `#9AB8F5`        |
| Pressed                           | `--action-pressed`                                 | `#22438F`        | `#7398E1`        |
| Action foreground                 | `--action-foreground`                              | `#FFFFFF`        | `#11151D`        |
| Selection background              | `--selection-background`                           | `#E4EBFA`        | `#253550`        |
| Selection foreground, link, focus | `--selection-foreground`, `--link`, `--focus-ring` | = primary action | = primary action |

Focus is a 2px ring (`--size-focus-ring`) with a 2px offset (`--size-focus-offset`) on every
control. Never remove focus styling without an equal or stronger replacement.

#### Destructive action (new in 0.10)

An action that removes or abandons something: discard a draft, unlink a fill, delete a record.

| Role               | Token                             | Light     | Dark      |
| ------------------ | --------------------------------- | --------- | --------- |
| Destructive        | `--action-destructive`            | `#B83E46` | `#F18C97` |
| Hover              | `--action-destructive-hover`      | `#9F3139` | `#F5A3AC` |
| Pressed            | `--action-destructive-pressed`    | `#882930` | `#E57A87` |
| Foreground on fill | `--action-destructive-foreground` | `#FFFFFF` | `#11151D` |
| Ghost hover fill   | `--action-destructive-background` | `#FBE8EA` | `#382329` |

Destructive controls never use Sapphire, including their hover and pressed borders. The shared
focus ring stays Sapphire so focus looks the same on every control.

#### Financial data, system outcome, status

| Role                        | Tokens                                      | Light fg / bg            | Dark fg / bg             |
| --------------------------- | ------------------------------------------- | ------------------------ | ------------------------ |
| Positive (data)             | `--positive`, `-background`, `-border`      | `#0D7348` / `#E5F3EB`    | `#55C69A` / `#172F29`    |
| Negative (data)             | `--negative`, `-background`, `-border`      | `#B83E46` / `#FBE8EA`    | `#F18C97` / `#382329`    |
| Success (outcome)           | `--success`, `-background`, `-border`       | `#18794E` / `#E5F3EB`    | `#55C69A` / `#172F29`    |
| Error (outcome)             | `--error`, `-background`, `-border`         | `#B83E46` / `#FBE8EA`    | `#F18C97` / `#382329`    |
| Warning (stale, Model Risk) | `--warning`, `-background`, `-border`       | `#855800` / `#F8EDD8`    | `#E7BD70` / `#352D20`    |
| Information                 | `--information`, `--information-background` | Primary text / `#E9EDF3` | Primary text / `#252D3A` |
| Unavailable                 | `--unavailable`, `--unavailable-background` | Muted text / `#E9EDF3`   | Muted text / `#252D3A`   |

Information stays neutral. Status is always named in text or an accessible label.

#### Three roles that never merge

|            | Financial data                               | System outcome                          | Destructive action                    |
| ---------- | -------------------------------------------- | --------------------------------------- | ------------------------------------- |
| Answers    | Which way did a measured value move?         | Did Popup's own operation work?         | Will this control remove something?   |
| Tokens     | `--positive`, `--negative`                   | `--success`, `--error`                  | `--action-destructive*`               |
| Carried by | Written sign (`+`, U+2212 `−`) and the value | Status word and icon (Verified, Failed) | Verb on the control (Discard, Unlink) |
| Example    | `+0.62%`, `−0.85%`                           | "Verification failed"                   | "Discard draft"                       |

Shared values are a deliberate choice, not an alias: each of these tokens is a literal in
[tokens.css](docs/design/tokens.css), so changing one role can never silently change another. The
token audit fails if one becomes a `var()` of another. Revision 0.10.1 shows why: the light
`--positive` was darkened for contrast on selected rows (§2.2) while `--success` kept its value.

**`--positive` adjustment (0.10.1).** Light theme only: `oklch(0.5114 0.1102 158.4)` `#18794E` →
`oklch(0.4914 0.1102 158.4)` `#0D7348`. Lightness −0.02; chroma and hue unchanged, so it is the same
green, slightly deeper. Positive figure on a selected row (`--selection-background`): 4.52:1 → 4.93:1
rendered (4.92:1 from the OKLCH values), above the 4.8:1 target. Dark theme, `--success`,
`--positive-background` and `--positive-border` are unchanged.

#### Analytical series

Sapphire is primary (`--series-primary`), Slate is benchmark, Violet (`#6D4BA8` / `#B5A0ED`) is
secondary, and Teal (`#167B83` / `#58BDC5`) is tertiary. Charts combine colour with line style
(solid, dashed, dotted, double), point marker, label, or direct annotation. Analytical colours never
become navigation or decoration. Coral retires as an interface accent; the R3 logo tokens and
artwork are unchanged.

### 2.2 Contrast, verified in the review prototype

Measured on the review prototype in Chromium (archive r4). Production rendered contrast is a
pending acceptance gate (§8).

- **Token pairs.** The token audit checks 68 documented foreground/background pairs per theme
  (136 in all) from the OKLCH values: text 4.5:1, non-text 3:1. All pass.
- **Rendered pairs.** The rendered-contrast check reads every visible text element in 24 views per
  theme through the browser's own colour pipeline (OKLCH gamut mapping included). No failures. Lowest
  ordinary text: light 4.67:1 (error notice title on its fill), dark 5.25:1 (link on a selected
  row). Positive figure on a selected row: 4.93:1 light, 5.83:1 dark. Field borders, focus ring and
  selection indicator are 3.11:1 or higher.
- Any change to a text token or to `--selection-background` re-runs both checks.
- Disabled text is exempt (WCAG 1.4.3) and is reported, not enforced: 2.24:1 light, 3.72:1 dark.

### 2.3 Typography

Self-host Geist and Geist Mono from the verified release recorded in
[BRAND.md](docs/branding/BRAND.md): WOFF2, `font-display: swap`, only the weights listed here. The
repository does not contain the font files yet, so the review prototype rendered the declared
fallbacks (system UI and system monospace). Its measurements are fallback measurements; Stage 1
measures again with the real fonts (§8).

| Token pair                | Size / line | Weight  | Use                                            |
| ------------------------- | ----------- | ------- | ---------------------------------------------- |
| `--type-display-*`        | 32 / 40     | 600     | Exceptional key measure or special title       |
| `--type-page-*`           | 24 / 32     | 600     | Route heading (`h1`)                           |
| `--type-section-*`        | 18 / 26     | 600     | Major section (`h2`)                           |
| `--type-component-*`      | 16 / 24     | 600     | Component title (`h3`)                         |
| `--type-body-*`           | 14 / 20     | 400     | Interface copy; desktop control text           |
| `--type-compact-*`        | 13 / 20     | 400–500 | Dense rows, notices, evidence facts            |
| `--type-caption-*`        | 12 / 18     | 400–500 | Metadata, labels; floor for essential text     |
| `--type-input-touch-size` | 16          | —       | Form text on touch layouts (prevents iOS zoom) |

- Weights: `--font-weight-regular` 400, `--font-weight-medium` 500, `--font-weight-semibold` 600.
  Avoid 700 as a default emphasis mechanism.
- `--font-sans` (Geist): interface copy, navigation, headings, labels, asset names.
- `--font-mono` (Geist Mono) with `--font-numeric` (tabular, lining): every financial or technical
  figure, score, table timestamp, hash, identifier, and API metadata.
- Sizes are in rem. No essential ordinary-use text below 12px.
- Headings use sentence case and `--tracking-heading` (−0.025em); copy uses `--tracking-body` (0).
  Uppercase is reserved for tickers and established abbreviations.
- Figures right-align in their column. Timestamps and identifiers are monospaced but left-aligned.
- Values keep their exact business precision; typography never rounds or truncates silently.

### 2.4 Spacing and geometry

Spacing `--space-*`: 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px. 2px is optical adjustment only.

Sharp Precision radii: `--radius-none` 0 (tables, separators), `--radius-control` 2px (controls,
badges, compact status), `--radius-panel` 4px (panels, surfaces), `--radius-overlay` 6px (dialogs,
sheets, popovers), `--radius-round` (icons, radio indicators, status dots only). Pills are not the
default for buttons, filters, or navigation.

### 2.5 Sizing

Sizes are defaults or minimums applied as `min-height`/`min-width`; content, zoom, translation and
validation messages may grow them. Nothing clips.

The **touch rule** is `@media (width < 768px), (pointer: coarse)`. Under it every control is at least
`--size-touch-target` (44px), form text is `--type-input-touch-size` (16px), and table rows use the
touch sizes.

| Element                                         | Desktop                                          | Touch rule                                                   |
| ----------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| Compact control                                 | `--size-control-compact` 28                      | 44 target                                                    |
| Default control                                 | `--size-control` 36                              | `--size-touch-target` 44                                     |
| Large primary action                            | `--size-control-large` 44                        | `--size-touch-large` 48                                      |
| Icon button                                     | `--size-icon-button` 32                          | 44                                                           |
| Table header / row                              | `--size-table-header` 32 / `--size-table-row` 40 | `--size-table-header-touch` 40 / `--size-table-row-touch` 48 |
| App bar                                         | `--size-header` 64 (≥ 768px)                     | `--size-header-compact` 56 (< 768px)                         |
| Bottom navigation                               | —                                                | `--size-bottom-nav` 64 + `env(safe-area-inset-bottom)`       |
| Icon                                            | `--size-icon` 18                                 | `--size-icon-touch` 20 in navigation and icon buttons        |
| Border, focus ring, offset, selection indicator | 1 / 2 / 2 / 2                                    | same                                                         |
| Evidence panel                                  | `--size-evidence-panel` 360 (≥ 1024px)           | sheet, max `--size-sheet-max-block` 85dvh                    |

### 2.6 Elevation and layering

Three levels, one depth treatment each:

| Level | Surface                            | Treatment                               | Examples                           |
| ----- | ---------------------------------- | --------------------------------------- | ---------------------------------- |
| 0     | `--canvas`                         | none                                    | Page background                    |
| 1     | `--surface`, `--surface-secondary` | `--border-subtle` only, never a shadow  | Panels, tables, header, bottom nav |
| 2     | `--surface-elevated`               | `--shadow-overlay` only, never a border | Sheet, popover, evidence dock      |

Modal sheets and dialogs dim the page with `--scrim`. Dialogs, sheets and popovers use the browser
top layer and need no z-index; in-page stacking uses only `--layer-sticky` (10) and `--layer-nav`
(20). No glow, gradient, glass, blur, or nested cards.

### 2.7 Motion

| Token                   | Duration | Use                                          |
| ----------------------- | -------- | -------------------------------------------- |
| `--duration-instant`    | 80ms     | Press                                        |
| `--duration-feedback`   | 120ms    | Hover, focus, selection colour               |
| `--duration-disclosure` | 160ms    | Small disclosure, popover                    |
| `--duration-overlay`    | 200ms    | Sheet and dialog entrance; exits are instant |
| `--duration-flash`      | ≤ 520ms  | Data flash, only for a real value change     |

`--ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`) for entrances and transitions; `--ease-in` only if an
exit is ever animated. No spring, bounce, entrance cascade, or persistent `will-change`. Never
animate layout in a way that obscures value comparison.
`prefers-reduced-motion: reduce` removes every animation and transition; state changes stay
immediate and perceptible.

### 2.8 Brand artwork

R3 artwork comes only from the approved masters in [docs/branding/logo/](docs/branding/logo/)
([BRAND.md](docs/branding/BRAND.md) §7, checksums in the master register). The header shows the lockup at its minimum size (`--brand-lockup-width`
167.15 × 38.76px) from 581px and the primary symbol (`--brand-symbol-size` 32px) at 580px and below,
where the lockup and the actions cannot both keep their clear space. The sign-in view always shows
the lockup. Clear space is 1 `S` (`--brand-clear-space-lockup` 6.86px, `--brand-clear-space-symbol`
6px); the layout keeps at least 8px. Light and dark masters switch with the effective theme. The
favicon is the registered `public/favicon.svg`.

## 3. Layout system

### 3.1 Shell

Research and Journal are the only primary destinations. Where they sit follows the viewport's
shape, never scrolling:

| Viewport                                           | Destinations                                                 | Header                                                               |
| -------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| ≥ 768px wide                                       | In the header                                                | 64px, scrolls with the page; 56px and kept in view when ≤ 500px tall |
| < 768px, portrait                                  | Persistent bottom navigation, 64px plus the bottom safe area | 56px, scrolls with the page                                          |
| 480–767px wide and ≤ 500px tall (landscape phones) | In the compact header                                        | 56px, kept in view (`position: sticky`)                              |

On short viewports a 56px header plus a 64px bottom bar would take a third of a 375px-tall screen, so
the destinations move into the header, which stays in view as the bottom bar does in portrait.
`scroll-padding-top` keeps keyboard focus from being hidden beneath it. Rotating keeps the route,
filters, selection and evidence dock; a focused destination hands focus to the same destination in
the other bar. The dock sits on the bottom edge when there is no bottom bar. Every control keeps
its 44px target under the touch rule. The rule follows the pointer as well as the width
(`(width < 768px), (pointer: coarse)`): on a touch tablet or touch laptop the header links, brand,
theme and sign-out are 44 × 44px; with a mouse they keep their compact 36px height.
Safe areas: the bottom bar and dock take the bottom inset; header, page and dock take the left and
right insets; a standalone (installed) display mode also needs the top inset on the header.

The header always keeps the brand, the theme menu and sign-out. The theme menu offers System, Light and Dark as a radio
group, names the effective theme under System, and states the current choice in the button's name.

### 3.2 Widths, breakpoints, containers

- Maximum widths: Research `--layout-research-max` 1600px, Journal `--layout-journal-max` 1440px,
  forms 640px, authentication 400px, prose 72ch.
- Gutters `--layout-gutter` 16 / 24 / 32px and gaps `--layout-gap` 12 / 16 / 24px change at 768
  and 1024px.
- Grid: 12 columns desktop, 8 tablet, 4 mobile, as a guide; never enforce a column count when it
  harms the content.
- Breakpoints are constants (CSS cannot read custom properties in media queries): 480, 581 (header
  artwork), 768 (shell), 1024 (evidence panel), 1440, and a 500px height limit for short viewports.
- Components that depend on their own width use container queries rather than the viewport: the
  Research tables add their wide columns at a 40rem container, and Journal scroll hints show below
  a 56rem container.

| Band           | Width       | Composition                                                                               |
| -------------- | ----------- | ----------------------------------------------------------------------------------------- |
| Compact mobile | 320–479px   | Bottom nav, one column, adaptive rows, symbol                                             |
| Mobile         | 480–767px   | Bottom nav (header nav when ≤ 500px tall), one column, symbol to 580px, lockup from 581px |
| Tablet         | 768–1023px  | Header nav, one column, evidence as a side sheet                                          |
| Desktop        | 1024–1439px | Master–Detail with the evidence panel                                                     |
| Wide           | 1440px+     | Master–Detail within bounded widths                                                       |

### 3.3 Research

Research is asset-first and measurable-before-modelled: Daily candidates first, Model Evidence second,
as two true tabs. Selecting a pair opens its evidence:

- **≥ 1024px:** a persistent evidence panel beside the list; focus stays on the row; Escape or the
  close button closes it and returns focus to the row.
- **< 1024px:** a modal sheet (bottom below 768px, side from 768px) with focus containment, an inert
  background, page scroll lock, Escape and backdrop dismissal, and focus return to the row.
- After the sheet closes, an **evidence dock** above the bottom navigation keeps the selected pair
  and reopens its evidence in one step, so mobile never loses access to Model Evidence.
- The selection, the active tab and every filter survive resizing across 1024px and theme changes.
  Crossing 1024px moves the evidence between panel and sheet without opening a modal on its own,
  and focus never falls to the page body.

USDT and BTC are separate quote-market views. BTC-quoted pairs are a future capability: the BTC view
says so and shows no data. Price, 24-hour change and asset names are future capabilities and are
absent, not simulated.

### 3.4 Journal

Balances, reconciliation, experiments, executions and no-entry decisions are stacked sections with
restrained boundaries. Tables that can be wider than their container (balances at narrow widths,
executions, comparison) stay semantic tables inside a scroll region. When, and only when, the table
actually overflows, the region becomes keyboard-focusable and is named "… (scrolls sideways)". This
horizontal scroll is intentional and never becomes document-level overflow.

## 4. Data presentation policies (preserved)

Design applies these existing rules; it never changes them.

- **Daily candidates.** Ordered by rolling 24-hour quote volume under the
  `binance-spot-usdt-liquidity-v1` policy, whose identity stays visible. Raw quote volumes in
  different quote assets are never compared or ordered together.
- **Quote volume.** Whole units, truncated (never rounded up), en-US grouping; the exact decimal is
  one step away ("Exact value").
- **Binance account data.** Balances and executions show exactly as Binance reports them, with no
  regrouping or rounding, and are marked read-only. They never become a Popup ledger.
- **Signed values.** Always written with `+` or U+2212 `−`; colour is never the only carrier.
- **Time.** Local time with an explicit zone label (e.g. "8 Dec 2026, 19:30 GMT-5") is the visible
  owner-facing value everywhere. Every recorded time outside technical details is a disclosure: an
  optional label ("Recorded", "Last read", "Collected") and the local time, marked "UTC". It opens
  the UTC equivalent at the exact source precision (next item). It opens by click, tap, Enter or
  Space; nothing shows UTC until asked; nothing is hover-only (no `title` tooltips). Technical
  details such as the evidence panel show UTC as text beside the local time, at the same exact
  precision. Batch and candle dates are UTC calendar days and are labelled "(UTC)". Time inputs stay
  UTC until the separately proposed input policy is approved. Stored timestamps do not change.
- **Timestamp precision (decided at adoption, 2026-12-09).** Closes the question Stage 6 of the
  [implementation plan](docs/design/implementation-plan.md) left open.
  - The technical UTC value keeps exactly the precision of the original source value: seconds,
    milliseconds or microseconds, whatever the source carries. It is never rounded, truncated, or
    padded with digits the source did not have.
  - JavaScript `Date` may convert a timestamp for the local display. It holds milliseconds only, so
    it is never the sole representation of a timestamp whose source has sub-millisecond precision
    (for example a database `timestamptz` with microseconds). The UTC text is derived from the
    original source value, not from a `Date` round trip.
  - The original source value is kept unchanged and exposed accessibly in technical details: as
    visible, selectable text inside the disclosure or the technical panel, reachable by assistive
    technology. A `datetime` attribute is not that exposure. HTML allows at most three
    fractional-second digits there, so it cannot carry a microsecond value losslessly.
  - The local value may show less precision than the source (minutes or seconds); the exact value is
    always one step away.
  - Not implemented. Production time handling changes only in the stages that own it (Stages 2, 5
    and 6).
- **Execution times.** Local time to the second; the disclosure adds UTC to the millisecond and the
  time exactly as Binance reports it (milliseconds since the epoch).
- **Verification before display.** A batch or saved scan that fails verification is shown as a
  failure with no figures; no older batch, sample, or estimate stands in its place.
- **Indeterminate reconciliation** shows no figures.
- **Model Evidence** shows Model 1.0.0's published rules with each condition met or not met (Long
  setup: score ≥ 78 and momentum ≥ +0.05%; Model Risk: ATR(14) ÷ close ≥ 4% or score ≤ 28; at least
  34 daily candles). It is never a probability, recommendation, or order, and says so.
- **Provenance** (source, time, coverage, freshness, policy, model version, saved-scan identity)
  stays visible or one step away. Synthetic data is labelled at section and item level.
- **Authorization.** The workspace is owner-only; Binance access is read-only; the web workspace
  places no orders. The design adds no data access, authentication path, or integration.

## 5. Component principles

Canonical components, variants, states and their tokens are in the
[component and state matrix](docs/design/component-state-matrix.md).

- One Button system: primary, secondary, outline, ghost, destructive, destructive ghost; plus
  IconButton. Loading keeps the label and announces busy state.
- Native labels stay visible; placeholders never replace labels.
- True tabs (`tablist`/`tab`/`tabpanel`, roving tab stop, arrows, Home/End) only where panels
  coexist; otherwise grouped buttons (`role="group"`, `aria-pressed`).
- Selectable rows are one button per row whose target spans the row; the selected row has
  `aria-current`, a tint and a leading indicator; rows use a roving tab stop with arrows, Home, End.
- Tables keep captions, scoped headers, right-aligned figures, and focusable overflow regions.
- Status uses text plus icon or shape, never colour alone.
- Overlays share one contract: initial focus, containment, Escape, outside dismissal, inert
  background, focus return, reduced motion. Native `<dialog>` and the Popover API are sufficient.
- Tooltips are supplemental only; a `title` never carries essential data or the only accessible name.
- Empty, stale, error, unavailable and verification-failure states name what is absent, whether
  earlier evidence remains, and the recovery available.

## 6. Interaction

Keyboard interaction is first-class: a skip link, visible focus, logical order, no trap outside
overlays, arrow navigation where the ARIA pattern requires it, focus restoration after temporary UI,
and a focused route heading after in-app navigation. Status changes that do not move focus (filter
counts, selection on desktop) are announced through a polite live region.

## 7. State design

Every data surface distinguishes:

1. initial loading, with a named status and geometry-preserving skeleton where useful;
2. refreshing, preserving safe earlier evidence and naming that it is retained;
3. empty, naming the successful query and absence of results;
4. stale, keeping allowed values visible with age, source and recovery;
5. unavailable, showing no invented substitute;
6. verification failure, refusing the affected data and never falling back silently;
7. write uncertainty, explaining whether a retry may duplicate and what the product knows;
8. read-only, attached to the data source and action boundary;
9. synthetic or sample, visibly labelled at section and item level.

Indeterminate reconciliation shows no figures. Model scores are evidence, not probability or expected
return. Design cannot soften or hide these statements.

## 8. Accessibility contract

Target WCAG 2.2 AA. The
[responsive and accessibility acceptance matrix](docs/design/responsive-accessibility-matrix.md) is
mandatory for implementation and records what the prototype has and has not verified. Highlights:

- 4.5:1 ordinary text, 3:1 large text and essential non-text UI, measured as rendered;
- a route `h1` on every view and a coherent heading and landmark structure;
- 44px targets and 16px form text under the touch rule;
- 200% text resize and 400% reflow where applicable;
- no document-level horizontal overflow from 320 to 2560px;
- focus containment and return for dialogs and sheets;
- robust names, labels, status announcements and error association;
- no financial meaning conveyed by colour alone;
- Light, Dark and System verified in Chromium, Firefox, WebKit and real Safari when available;
  unavailable checks are reported, never implied.

**Pending acceptance gates.** None of these has been performed. The review prototype's Chromium
results are supporting evidence, not proof that the production redesign passes them. Each stays
open until it passes on the production implementation, with browser, device and version recorded:

1. actual self-hosted Geist and Geist Mono;
2. rendered contrast in production;
3. Firefox, WebKit and real Safari;
4. 200% text resizing and 400% reflow;
5. forced colours;
6. screen readers and other assistive technology;
7. real phone and tablet touch, rotation and safe areas;
8. theme synchronization across tabs;
9. real-browser favicon checks ([BRAND.md](docs/branding/BRAND.md) §10).

The [implementation plan](docs/design/implementation-plan.md#pending-acceptance-gates) assigns each
gate to the stage that must close it.

## 9. Content and voice

Precise, plain, factual copy. Controls name actions. Errors state the problem, the effect, and a
recovery when one exists. Never imply advice, prediction, automated trading, calibrated performance,
unsupported markets, or unavailable data.

## 10. Governance

- Product truth lives in [PRODUCT.md](PRODUCT.md); approved brand artwork and geometry live in
  [BRAND.md](docs/branding/BRAND.md).
- This system never changes financial algorithms, thresholds, ordering, execution, data policies,
  authentication, authorization, or schema.
- Add a token only for a reusable semantic role, with a row in the token reference. No
  component-named colour tokens. Roles that differ in meaning stay separate literals.
- Add a component variant only when behaviour or meaning differs, not for one-off decoration.
- The approved document was tracked as `DESIGN.md` on 2026-12-09, before production redesign work
  (Stage 0). Implementation proceeds in the gated stages of the
  [implementation plan](docs/design/implementation-plan.md). Verification findings amend the tracked
  document in their own reviewed changes; implementation never silently diverges from it.
- [tokens.css](docs/design/tokens.css) stays a reference specification until Stage 1 introduces
  the production tokens; it is not imported by application styles.
