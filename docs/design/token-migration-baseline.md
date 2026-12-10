# Token migration baseline

Stage 1 of the [implementation plan](implementation-plan.md) moved the interface from the legacy
shadcn/Coral variables to the approved semantic tokens in [`tokens.css`](tokens.css), copied to
`src/tokens.css`. This file records what the token audit (`scripts/designTokens.ts`, run by
`npm test`) accepts beyond the approved tokens. The audit reads the three tables below: a row is
the only way to allow a declaration, a colour literal or a runtime property, and a row for
something that no longer exists fails too. Change a row only with the change that needs it.

## Production-only declarations

Custom properties `src/styles.css` declares outside `@theme inline`, with their exact values.

| Selector                   | Token                 | Value                      | Why                                                                                                                                   |
| -------------------------- | --------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `:root`                    | `--radius`            | `0.5rem`                   | Feeds Tailwind's `rounded-*` scale for the existing controls. Stage 2 moves controls to the 0/2/4/6px geometry tokens and removes it. |
| `:root`                    | `--brand-logo-ink`    | `oklch(0.296 0.044 260.6)` | Canonical R3 logo ink, light (BRAND.md §5). Artwork colour, never an interface role.                                                  |
| `:root`                    | `--brand-logo-accent` | `oklch(0.509 0.16 263.7)`  | Canonical R3 logo accent, light.                                                                                                      |
| `:root[data-theme='dark']` | `--brand-logo-ink`    | `oklch(0.929 0.015 260.7)` | Canonical R3 logo ink, dark.                                                                                                          |
| `:root[data-theme='dark']` | `--brand-logo-accent` | `oklch(0.737 0.111 263.8)` | Canonical R3 logo accent, dark.                                                                                                       |

The `@theme inline` bridge is checked by rule, not listed: `--color-<role>` must be
`var(--<role>)` for a defined token, `--text-<step>` and `--text-<step>--line-height` must be the
matching `--type-<step>-size` / `--type-<step>-line`, and `--radius-*` derives only from
`--radius`.

## Allowed colour literals

| File                           | Literal                                                                  | Why                                                                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/AuthModal.tsx` | `#4285F4, #34A853, #FBBC05, #EA4335`                                     | Google "G" mark on the sign-in button: third-party brand artwork, drawn in its own colours.                                                                                                   |
| `src/lib/error-page.ts`        | `#fafafa, #111, #4b5563, #fff, #d1d5db`                                  | Standalone HTML the server returns when rendering fails; the app stylesheet and tokens are not loaded there. Deferred: restyle it with the token values when the error states are redesigned. |
| `src/lib/allocation.ts`        | `#00E5FF, #6366F1, #22D3EE, #64748B, #0EA5E9, #818CF8, #14B8A6, #38BDF8` | Legacy allocation palette with no rendered consumer (only its unit test). Deferred: remove it, or map it to the `--series-*` tokens if an allocation chart returns.                           |

## Runtime custom properties

Properties that components set at run time and styles read.

| Property     | Set by                         | Why                                                               |
| ------------ | ------------------------------ | ----------------------------------------------------------------- |
| `--segments` | `src/components/Segmented.tsx` | Number of options; sizes the segmented control's selection thumb. |

## Legacy tokens removed in Stage 1

No consumer remains in `src/styles.css` or in component markup. The audit fails on the removed
Tailwind utilities (`bg-primary`, `text-muted-foreground`, `border-input`, …) because they no
longer generate any CSS.

`--background`, `--foreground`, `--card`, `--card-foreground`, `--card-shadow`, `--popover`,
`--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`,
`--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`,
`--destructive`, `--destructive-foreground`, `--border`, `--input`, `--ring`, `--chart-1`…`--chart-5`,
`--sidebar*` (8), `--brand-blue`, `--brand-blue-soft`, `--brand-blue-border`, `--signal-green`,
`--signal-green-soft`, `--signal-green-border`, `--signal-red`, `--signal-red-soft`,
`--signal-red-border`, `--signal-yellow`, `--accent-amber`, `--accent-amber-soft`,
`--accent-amber-border`, `--accent-violet`, `--accent-violet-soft`, `--accent-violet-border`,
`--crypto-ink`, `--equity-ink`, `--surface-raised`, `--overlay-shadow`.

## How consumers were mapped

By purpose, following the [legacy role map](legacy-role-map.md), never by nearest value.

| Legacy use                                                        | Now                                                                                       |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Page background                                                   | `--canvas`                                                                                |
| Panels, sticky table cells, holdings, fields and outline controls | `--surface`                                                                               |
| Sheets, dialogs, toasts and the sticky evidence header            | `--surface-elevated` with `--shadow-overlay`                                              |
| Row hover, inset blocks, skeletons, segmented track, factor track | `--surface-secondary`                                                                     |
| Body text                                                         | `--text-primary`                                                                          |
| Supporting text                                                   | `--text-secondary`; status dots, the dashed dev marker, hints and chevrons `--text-muted` |
| Dividers and panel borders                                        | `--border-subtle`; field and control boundaries `--border-strong`                         |
| Focus outlines                                                    | `--focus-ring`                                                                            |
| Coral primary action                                              | `--action-primary`, `--action-hover`, `--action-foreground`                               |
| Selected rows, segmented thumb, saved-scan marker                 | `--selection-background`, `--selection-foreground`, 2 px `--action-primary` leading bar   |
| Gains, losses and price flashes                                   | `--positive`, `--negative` and their backgrounds                                          |
| Model Risk tags, stale and partial data, evidence warnings        | `--warning` family                                                                        |
| Failed scans and reloads, error banners, sign-in and field errors | `--error` family                                                                          |
| Factor bars                                                       | `--series-secondary`                                                                      |
| Modal scrims                                                      | `--scrim`                                                                                 |
| Button variants                                                   | DESIGN.md button matrix colours (Primary, Secondary, Outline, Ghost, Destructive, Link)   |

Removed with Coral, as the migration required: the radial page glow and sheet gradients, glows on
hover, the segmented thumb, the sign-in button and price flashes, and the dark-only white
segmented label.

Type: DM Sans and JetBrains Mono became `--font-sans` (Geist) and `--font-mono` (Geist Mono) one
for one, so every figure that was monospaced still is. Font sizes moved to the nearest step of the
type scale, with Caption (12 px) as the floor: 9–12 px → Caption, 12.5–13 px → Compact, 13.5–14 px
→ Body, 15 px → Component, 20 px → Section, 22–26 px → Page.

## Tailwind theme names the tokens share

`src/tokens.css` is unlayered, so where a token has the same name as a Tailwind theme variable
the token wins: `font-mono` and the base font use `--font-mono` / `--font-sans` (Geist Mono,
Geist), `font-medium` / `font-semibold` use `--font-weight-medium` / `--font-weight-semibold`, and
`ease-in` / `ease-out` use the motion curves.

## Deferred to later stages

These still carry pre-token values on purpose; Stage 1 changed colour and type only.

- Radii, spacing, letter-spacing and line-heights written as literals in component CSS.
- Button `shadow` / `shadow-sm` (DESIGN.md: Level 1 surfaces take a border, no shadow) and the
  Button, input and badge variants: Stage 2 component consolidation.
- Overshooting sheet entrance curves and the segmented thumb's slide: Stage 7 motion.
- Long setup tags use `--positive`; DESIGN.md's neutral badge treatment comes with the Stage 2
  badge component.
- The System / Light / Dark radio menu: Stage 4. Stage 1 cycles the preference with the existing
  button.
