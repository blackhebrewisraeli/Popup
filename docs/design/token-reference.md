# Token reference — revision 0.10.2

Every token in [tokens.css](tokens.css), with its semantic role, values, and the prototype
components that consume it. Part of the approved [design system](../../DESIGN.md). The review
package's token audit fails if a token has no row here, if a row names an undefined token, or if a
component uses a raw colour value; Stage 1 of the [implementation plan](implementation-plan.md)
ports it to CI. "Prototype consumers" are classes of the review prototype, which is kept in the
[review archive](README.md#provenance), not in the repository.

Rules that apply to every row:

- Components choose a token by **role**, never by value. Two tokens with equal values today
  (for example `--negative`, `--error` and `--action-destructive`) are separate roles. Changing one
  must never change another, so none is an alias of another.
- Colour values are OKLCH in `tokens.css`; the hex shown here is the sRGB value the audit checks
  against the token's comment.
- "No prototype consumer" means the token is defined for production use and is not exercised by
  the review prototype. Its role is still binding.
- Dark values apply when `:root[data-theme="dark"]`. A dash means the light value is kept.

## Typography

| Token                     | Role                                                                                 | Light                                       | Dark | Prototype consumers                                                |
| ------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------- | ---- | ------------------------------------------------------------------ |
| `--font-sans`             | Interface copy, navigation, headings, labels, asset names                            | Geist, then system UI fallbacks             | —    | `html`                                                             |
| `--font-mono`             | Every financial or technical figure, score, timestamp in tables, hash and identifier | Geist Mono, then system monospace fallbacks | —    | `.num`, `code`, `.pair-sub`                                        |
| `--font-weight-regular`   | Body copy and table data                                                             | 400                                         | —    | `.data-table`, `.tag`, `.radio-row`                                |
| `--font-weight-medium`    | Labels, controls, navigation, status text                                            | 500                                         | —    | buttons, tabs, segmented, field labels, status, badges, navigation |
| `--font-weight-semibold`  | Headings, emphasised pair codes, notice titles                                       | 600                                         | —    | page/section titles, `h3`, notice title, `.pair-base`, dock        |
| `--font-numeric`          | `font-variant-numeric` for every figure: tabular lining digits                       | `tabular-nums lining-nums`                  | —    | `.num`                                                             |
| `--tracking-heading`      | Letter-spacing for headings                                                          | −0.025em                                    | —    | page/section titles, `h3`, evidence head                           |
| `--tracking-body`         | Letter-spacing for ordinary copy                                                     | 0                                           | —    | `body`                                                             |
| `--type-display-size`     | Exceptional key measure or special title                                             | 2rem (32)                                   | —    | No prototype consumer                                              |
| `--type-display-line`     | Line height paired with display size                                                 | 2.5rem (40)                                 | —    | No prototype consumer                                              |
| `--type-page-size`        | Route heading (`h1`)                                                                 | 1.5rem (24)                                 | —    | `.page-title`                                                      |
| `--type-page-line`        | Line height for route heading                                                        | 2rem (32)                                   | —    | `.page-title`                                                      |
| `--type-section-size`     | Major section heading (`h2`)                                                         | 1.125rem (18)                               | —    | `.section-title`, evidence head                                    |
| `--type-section-line`     | Line height for section heading                                                      | 1.625rem (26)                               | —    | `.section-title`, evidence head                                    |
| `--type-component-size`   | Component title (`h3`)                                                               | 1rem (16)                                   | —    | `h3`                                                               |
| `--type-component-line`   | Line height for component title                                                      | 1.5rem (24)                                 | —    | `h3`                                                               |
| `--type-body-size`        | Primary interface copy and desktop control text                                      | 0.875rem (14)                               | —    | `body`, buttons, fields, `.pair-base`                              |
| `--type-body-line`        | Line height for body copy                                                            | 1.25rem (20)                                | —    | `body`, buttons, `textarea`                                        |
| `--type-compact-size`     | Dense rows, notices, evidence facts                                                  | 0.8125rem (13)                              | —    | `.data-table`, notices, facts, checks                              |
| `--type-compact-line`     | Line height for compact text                                                         | 1.25rem (20)                                | —    | `.data-table`, notices, facts, checks                              |
| `--type-caption-size`     | Metadata and supporting labels; floor for essential text                             | 0.75rem (12)                                | —    | meta, hints, labels, status, badges, captions                      |
| `--type-caption-line`     | Line height for captions                                                             | 1.125rem (18)                               | —    | meta, hints, labels, status, badges                                |
| `--type-input-touch-size` | Form text on touch layouts; prevents iOS focus zoom                                  | 1rem (16)                                   | —    | `input`, `select`, `textarea` under the touch rule                 |

## Spacing

| Token         | Role                                            | Light        | Dark | Prototype consumers                                    |
| ------------- | ----------------------------------------------- | ------------ | ---- | ------------------------------------------------------ |
| `--space-0-5` | Optical adjustment only                         | 0.125rem (2) | —    | bottom nav, notice, row text, checks, record lists     |
| `--space-1`   | Tight inner gap: label to control, icon to text | 0.25rem (4)  | —    | fields, buttons, status, badges, meta, facts           |
| `--space-2`   | Default inline gap between related items        | 0.5rem (8)   | —    | buttons, segmented, chips, stacks, meta, evidence dock |
| `--space-3`   | Control padding; cell padding; list rhythm      | 0.75rem (12) | —    | fields, tabs, table cells, notices, popover, sheet     |
| `--space-4`   | Panel padding; group gap                        | 1rem (16)    | —    | panels, toolbar, notices, sheet, auth card             |
| `--space-5`   | Gap between toolbar and content                 | 1.25rem (20) | —    | tabs, toolbar, panel, research layout                  |
| `--space-6`   | Gap between page sections                       | 1.5rem (24)  | —    | page, facts, journal grid                              |
| `--space-8`   | Page top/bottom spacing                         | 2rem (32)    | —    | `main`, page, header                                   |
| `--space-10`  | Authentication view top spacing                 | 2.5rem (40)  | —    | auth view                                              |
| `--space-12`  | Large separation between unrelated regions      | 3rem (48)    | —    | No prototype consumer                                  |
| `--space-16`  | Space reserved above the evidence dock          | 4rem (64)    | —    | `main.has-dock`, research layout                       |

## Geometry (Sharp Precision)

| Token              | Role                                      | Light        | Dark | Prototype consumers                                   |
| ------------------ | ----------------------------------------- | ------------ | ---- | ----------------------------------------------------- |
| `--radius-none`    | Tables and structural separators          | 0            | —    | No prototype consumer (tables inherit 0)              |
| `--radius-control` | Controls, badges, compact status          | 0.125rem (2) | —    | buttons, fields, segmented, status, badges, skip link |
| `--radius-panel`   | Panels and content surfaces               | 0.25rem (4)  | —    | panels, notices, table frames, scroll regions         |
| `--radius-overlay` | Dialogs, sheets, popovers                 | 0.375rem (6) | —    | `.popover`, `.sheet`                                  |
| `--radius-round`   | Icons, radio indicators, status dots only | 9999px       | —    | `.spinner`                                            |

## Sizing

Sizes are defaults or minimums, applied as `min-height` / `min-width`. They never clip content.

| Token                        | Role                                                                                                                | Light         | Dark | Prototype consumers                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--size-control-compact`     | Compact desktop control                                                                                             | 1.75rem (28)  | —    | `.exact` disclosure                                                                                                                                  |
| `--size-control`             | Default desktop control                                                                                             | 2.25rem (36)  | —    | buttons, fields, tabs, segmented, navigation                                                                                                         |
| `--size-control-large`       | Large desktop primary action                                                                                        | 2.75rem (44)  | —    | `.button-large`                                                                                                                                      |
| `--size-icon-button`         | Desktop icon button                                                                                                 | 2rem (32)     | —    | `.icon-button`                                                                                                                                       |
| `--size-touch-target`        | Minimum target on narrow or coarse-pointer layouts                                                                  | 2.75rem (44)  | —    | every control under the touch rule (below 768 px, or a coarse pointer at any width), including header navigation links and recorded-time disclosures |
| `--size-touch-large`         | Large primary action on touch layouts                                                                               | 3rem (48)     | —    | `.button-large` under the touch rule                                                                                                                 |
| `--size-table-header`        | Desktop table header row                                                                                            | 2rem (32)     | —    | `.data-table`                                                                                                                                        |
| `--size-table-row`           | Desktop table row                                                                                                   | 2.5rem (40)   | —    | `.data-table`                                                                                                                                        |
| `--size-table-header-touch`  | Table header row on touch layouts                                                                                   | 2.5rem (40)   | —    | `.data-table`                                                                                                                                        |
| `--size-table-row-touch`     | Adaptive table row on touch layouts                                                                                 | 3rem (48)     | —    | `.data-table`                                                                                                                                        |
| `--size-header`              | App bar, 768 px and wider and taller than 500 px                                                                    | 4rem (64)     | —    | `.app-header`                                                                                                                                        |
| `--size-header-compact`      | App bar below 768 px and on short viewports (≤ 500 px tall); height of the sticky header that scroll padding clears | 3.5rem (56)   | —    | `.app-header`, `html` scroll padding (short viewports)                                                                                               |
| `--size-bottom-nav`          | Bottom navigation height, before safe-area inset                                                                    | 4rem (64)     | —    | `.bottom-nav`, `main`, evidence dock                                                                                                                 |
| `--size-icon`                | Interface icon                                                                                                      | 1.125rem (18) | —    | `.icon`                                                                                                                                              |
| `--size-icon-touch`          | Icon in touch navigation and icon buttons                                                                           | 1.25rem (20)  | —    | bottom nav, icon button                                                                                                                              |
| `--size-border`              | Every border width                                                                                                  | 1px           | —    | all bordered components                                                                                                                              |
| `--size-focus-ring`          | Focus ring width                                                                                                    | 2px           | —    | `:focus-visible`, row focus, headings                                                                                                                |
| `--size-focus-offset`        | Gap between control and focus ring                                                                                  | 2px           | —    | `:focus-visible`                                                                                                                                     |
| `--size-selection-indicator` | Selected tab, row and nav indicator thickness                                                                       | 2px           | —    | tabs, selected rows, bottom nav                                                                                                                      |
| `--size-evidence-panel`      | Desktop Master–Detail evidence column                                                                               | 22.5rem (360) | —    | `.research-layout.has-panel`                                                                                                                         |
| `--size-sheet-max-block`     | Maximum height of the bottom evidence sheet                                                                         | 85dvh         | —    | `.sheet`                                                                                                                                             |

## Brand artwork (R3, BRAND.md §7)

| Token                        | Role                                         | Light    | Dark | Prototype consumers                                    |
| ---------------------------- | -------------------------------------------- | -------- | ---- | ------------------------------------------------------ |
| `--brand-lockup-width`       | Lockup rendered at its minimum (glyph 32 px) | 167.15px | —    | `.brand-lockup`                                        |
| `--brand-lockup-height`      | Lockup height at that size                   | 38.76px  | —    | `.brand-lockup`                                        |
| `--brand-symbol-size`        | Primary symbol master size                   | 32px     | —    | `.brand-symbol`                                        |
| `--brand-clear-space-lockup` | 1 S of clear space around the lockup         | 6.86px   | —    | No prototype consumer (layout keeps ≥ 8 px; measured)  |
| `--brand-clear-space-symbol` | 1 S of clear space around the symbol         | 6px      | —    | No prototype consumer (layout keeps ≥ 11 px; measured) |

## Layout

| Token                   | Role                                                      | Light         | Dark | Prototype consumers                     |
| ----------------------- | --------------------------------------------------------- | ------------- | ---- | --------------------------------------- |
| `--layout-research-max` | Research maximum width                                    | 100rem (1600) | —    | `.page`                                 |
| `--layout-journal-max`  | Journal maximum width                                     | 90rem (1440)  | —    | `.page-journal`                         |
| `--layout-form-max`     | Form maximum width                                        | 40rem (640)   | —    | observation form                        |
| `--layout-auth-max`     | Authentication card width                                 | 25rem (400)   | —    | `.auth-card`                            |
| `--layout-prose-max`    | Reading measure                                           | 72ch          | —    | `.lede`                                 |
| `--layout-gutter`       | Page edge padding: 16 / 24 from 768 / 32 from 1024        | 1rem          | —    | page, header, review bar, dock, popover |
| `--layout-gap`          | Gap between page regions: 12 / 16 from 768 / 24 from 1024 | 0.75rem       | —    | page, research layout, journal grid     |

## Elevation and layering

Three levels only. Level 0 canvas: no border, no shadow. Level 1 surface: `--border-subtle`, never a
shadow. Level 2 overlay: `--surface-elevated` with `--shadow-overlay`, never a border.

| Token              | Role                                                                        | Light                             | Dark               | Prototype consumers                                          |
| ------------------ | --------------------------------------------------------------------------- | --------------------------------- | ------------------ | ------------------------------------------------------------ |
| `--shadow-overlay` | The only shadow; level 2 overlays                                           | two-layer navy shadow, 8% and 14% | black, 30% and 45% | `.popover`, `.sheet`, evidence dock                          |
| `--scrim`          | Backdrop behind modal sheets and dialogs                                    | navy at 40%                       | `#0B0E14` at 64%   | `.sheet::backdrop`                                           |
| `--layer-sticky`   | Sticky headers and the evidence dock                                        | 10                                | —                  | evidence dock, sheet fallback                                |
| `--layer-nav`      | Navigation that stays in view: bottom bar, sticky compact header, skip link | 20                                | —                  | `.bottom-nav`, `.app-header` (short viewports), `.skip-link` |

Dialogs, sheets and popovers use the browser top layer and take no z-index token.

## Motion

| Token                   | Role                                         | Light                           | Dark | Prototype consumers                            |
| ----------------------- | -------------------------------------------- | ------------------------------- | ---- | ---------------------------------------------- |
| `--duration-instant`    | Press feedback                               | 80ms                            | —    | buttons                                        |
| `--duration-feedback`   | Hover, focus, selection colour               | 120ms                           | —    | buttons, tabs, fields, segmented, icon buttons |
| `--duration-disclosure` | Small disclosure, popover                    | 160ms                           | —    | `.popover`                                     |
| `--duration-overlay`    | Sheet and dialog entrance; exits are instant | 200ms                           | —    | `.sheet`                                       |
| `--duration-flash`      | Data flash, only for a real value change     | 520ms                           | —    | No prototype consumer (no live values)         |
| `--ease-out`            | Entrances and state transitions              | `cubic-bezier(0.16, 1, 0.3, 1)` | —    | buttons, tabs, fields, sheet, popover          |
| `--ease-in`             | Exits when an exit is animated               | `cubic-bezier(0.4, 0, 1, 1)`    | —    | No prototype consumer (exits are instant)      |

All motion is removed under `prefers-reduced-motion: reduce`.

## Colour: foundation and text

| Token                 | Role                                                                         | Light     | Dark      | Prototype consumers                                                                             |
| --------------------- | ---------------------------------------------------------------------------- | --------- | --------- | ----------------------------------------------------------------------------------------------- |
| `--canvas`            | Level 0 application background                                               | `#F3F5F9` | `#11151D` | `html`, `body`                                                                                  |
| `--surface`           | Level 1 content surface                                                      | `#FFFFFF` | `#191F2A` | panels, table frames, header, bottom nav, fields                                                |
| `--surface-secondary` | Grouped or inset content; table headers; row hover; disabled fill            | `#EDF0F5` | `#151A23` | table headers, row hover, ghost hover, disabled controls, review bar, recorded-time UTC details |
| `--surface-elevated`  | Level 2 overlay surface                                                      | `#FFFFFF` | `#222A37` | `.popover`, `.sheet`, evidence dock                                                             |
| `--border-subtle`     | Level 1 structural separation                                                | `#D8DFEA` | `#303948` | panels, tables, header, dividers, neutral status                                                |
| `--border-strong`     | Control boundaries (WCAG 1.4.11)                                             | `#7B899D` | `#66758B` | fields, segmented, outline button, tabs rule                                                    |
| `--text-primary`      | Headings, primary values, body                                               | `#202D43` | `#E2E8F2` | `html`, rows, facts, buttons, popover                                                           |
| `--text-secondary`    | Supporting copy, labels, metadata                                            | `#475569` | `#BAC5D5` | meta, hints, labels, table headers, inactive tabs                                               |
| `--text-muted`        | Placeholders and tertiary metadata; never the only carrier of essential text | `#5B6B80` | `#96A3B7` | `::placeholder`                                                                                 |
| `--text-disabled`     | Disabled controls only (exempt from 1.4.3)                                   | `#94A3B8` | `#66758B` | disabled fields and buttons                                                                     |

## Colour: interactive (Sapphire)

| Token                    | Role                                                             | Light                | Dark                 | Prototype consumers                                            |
| ------------------------ | ---------------------------------------------------------------- | -------------------- | -------------------- | -------------------------------------------------------------- |
| `--action-primary`       | Primary action fill; selected indicators                         | `#345FC0`            | `#86A9F0`            | primary button, tabs, segmented, selected row, nav indicator   |
| `--action-hover`         | Primary action hover                                             | `#294FA8`            | `#9AB8F5`            | primary button                                                 |
| `--action-pressed`       | Primary action pressed fill; secondary button pressed border     | `#22438F`            | `#7398E1`            | primary and secondary buttons                                  |
| `--action-foreground`    | Text and icons on a primary action fill                          | `#FFFFFF`            | `#11151D`            | primary button, skip link                                      |
| `--selection-background` | Selected row, current nav item, secondary button, text selection | `#E4EBFA`            | `#253550`            | selected rows, segmented, nav, secondary button, `::selection` |
| `--selection-foreground` | Text on a selection background                                   | = `--action-primary` | = `--action-primary` | segmented, nav, secondary button, dock                         |
| `--link`                 | Inline links and disclosures                                     | = `--action-primary` | = `--action-primary` | `a`, `.exact`, recorded-time "UTC" marker (`.utc-time-label`)  |
| `--focus-ring`           | Every focus indicator                                            | = `--action-primary` | = `--action-primary` | `:focus-visible`, row focus, headings                          |

The three `=` rows are deliberate aliases inside the Sapphire role family: they must stay the same
hue as the action colour.

## Colour: destructive action (new in 0.10)

An action that removes or abandons something. Never Sapphire, never a financial or outcome token.

| Token                             | Role                                                 | Light     | Dark      | Prototype consumers                                |
| --------------------------------- | ---------------------------------------------------- | --------- | --------- | -------------------------------------------------- |
| `--action-destructive`            | Destructive fill; destructive ghost label and border | `#B83E46` | `#F18C97` | `.button-destructive`, `.button-destructive-ghost` |
| `--action-destructive-hover`      | Destructive hover                                    | `#9F3139` | `#F5A3AC` | `.button-destructive`                              |
| `--action-destructive-pressed`    | Destructive pressed                                  | `#882930` | `#E57A87` | `.button-destructive`                              |
| `--action-destructive-foreground` | Text on a destructive fill                           | `#FFFFFF` | `#11151D` | `.button-destructive`                              |
| `--action-destructive-background` | Destructive ghost hover and pressed fill             | `#FBE8EA` | `#382329` | `.button-destructive-ghost`                        |

## Colour: financial data

Direction of a measured value. The sign is always written (`+`, U+2212 `−`); colour is never the
only carrier.

Revision 0.10.1 changed the light `--positive` from `oklch(0.5114 0.1102 158.4)` to
`oklch(0.4914 0.1102 158.4)`: lightness −0.02, chroma and hue unchanged. On `--selection-background`
it now measures 4.92:1 from the OKLCH values and 4.93:1 rendered (was 4.52:1); target ≥ 4.8:1.

| Token                   | Role                                   | Light                             | Dark      | Prototype consumers   |
| ----------------------- | -------------------------------------- | --------------------------------- | --------- | --------------------- |
| `--positive`            | Upward or positive value               | `#0D7348` (0.10.1; was `#18794E`) | `#55C69A` | `.value-positive`     |
| `--positive-background` | Fill behind a positive value treatment | `#E5F3EB`                         | `#172F29` | No prototype consumer |
| `--positive-border`     | Border of a positive value treatment   | `#A8C8B5`                         | `#2E5E4A` | No prototype consumer |
| `--negative`            | Downward or negative value             | `#B83E46`                         | `#F18C97` | `.value-negative`     |
| `--negative-background` | Fill behind a negative value treatment | `#FBE8EA`                         | `#382329` | No prototype consumer |
| `--negative-border`     | Border of a negative value treatment   | `#E9B3B2`                         | `#724549` | No prototype consumer |

## Colour: system outcome and status

Whether Popup's own operation worked, and what state data is in. Always named in text.

| Token                      | Role                                                        | Light                                                         | Dark                         | Prototype consumers                                                                    |
| -------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| `--success`                | Verified, reproduced, current                               | `#18794E` (unchanged; differs from `--positive` since 0.10.1) | `#55C69A`                    | success status and notice                                                              |
| `--success-background`     | Fill for success status and notices                         | `#E5F3EB`                                                     | `#172F29`                    | success status and notice                                                              |
| `--success-border`         | Border for success status and notices                       | `#A8C8B5`                                                     | `#2E5E4A`                    | success status and notice                                                              |
| `--error`                  | Failed verification, failed read, invalid input             | `#B83E46`                                                     | `#F18C97`                    | error status, notice, field error, `[aria-invalid]` border                             |
| `--error-background`       | Fill for error status and notices                           | `#FBE8EA`                                                     | `#382329`                    | error status and notice                                                                |
| `--error-border`           | Border for error status and notices                         | `#E9B3B2`                                                     | `#724549`                    | error status and notice                                                                |
| `--warning`                | Stale data, Model Risk                                      | `#855800`                                                     | `#E7BD70`                    | warning status, badge, notice                                                          |
| `--warning-background`     | Fill for warning treatments                                 | `#F8EDD8`                                                     | `#352D20`                    | warning status, badge, notice                                                          |
| `--warning-border`         | Border for warning treatments                               | `#CEBAA0`                                                     | `#6B5835`                    | warning status, badge, notice                                                          |
| `--information`            | Neutral information text                                    | = `--text-primary`                                            | = `--text-primary`           | information notice                                                                     |
| `--information-background` | Neutral information, read-only, synthetic, historical fills | `#E9EDF3`                                                     | `#252D3A`                    | neutral status and badge, information notice                                           |
| `--unavailable`            | Unavailable or future-capability text                       | = `--text-muted`                                              | = `--text-muted`             | No prototype consumer (unavailable text uses `--text-secondary` for 4.5:1 on the fill) |
| `--unavailable-background` | Fill for unavailable and indeterminate states               | = `--information-background`                                  | = `--information-background` | unavailable status and notice                                                          |

## Colour: analytical series (charts only)

Never navigation or decoration. Always paired with line style, marker or direct label.

| Token                | Role                            | Light                | Dark                 | Prototype consumers |
| -------------------- | ------------------------------- | -------------------- | -------------------- | ------------------- |
| `--series-primary`   | Primary evidence series (solid) | = `--action-primary` | = `--action-primary` | `.series-primary`   |
| `--series-benchmark` | Benchmark series (dashed)       | `#5B6B80`            | `#96A3B7`            | `.series-benchmark` |
| `--series-secondary` | Secondary analysis (dotted)     | `#6D4BA8`            | `#B5A0ED`            | `.series-secondary` |
| `--series-tertiary`  | Tertiary analysis (double)      | `#167B83`            | `#58BDC5`            | `.series-tertiary`  |
