# Legacy visual-role migration map

This map guides a future implementation of the approved [design system](../../DESIGN.md). It is
not a mechanical find-and-replace list; each consumer must be classified by meaning before
migration.

| Current role/pattern                       | Current meaning                             | Proposed role                                                                    | Migration note                                                                       |
| ------------------------------------------ | ------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `--background`                             | Page canvas                                 | `--canvas`                                                                       | Replace after route-by-route screenshot baseline                                     |
| `--card` / `--surface-raised`              | Mixed content and elevated surfaces         | `--surface`, `--surface-elevated`                                                | Split by depth instead of aliasing                                                   |
| `--secondary`, `--muted`, `--accent`       | Multiple neutral surfaces                   | `--surface-secondary`, semantic selection roles                                  | Map by function; remove duplicate aliases later                                      |
| `--foreground`                             | Primary text                                | `--text-primary`                                                                 | Straight semantic migration                                                          |
| `--muted-foreground`                       | Secondary, muted, disabled, and status copy | `--text-secondary`, `--text-muted`, `--text-disabled`                            | Highest-risk split; do not map globally                                              |
| `--primary`                                | Coral action/accent                         | `--action-primary`                                                               | Retire Coral after consumer classification                                           |
| `--brand-blue`                             | Misnamed Coral action/selection/glow        | `--action-*`, `--selection-*`, `--focus-ring`                                    | Delete misleading name after migration                                               |
| `--brand-logo-ink` / `--brand-logo-accent` | Canonical R3 artwork                        | unchanged logo-only tokens                                                       | Never remap to interface colors                                                      |
| `--signal-green`                           | Positive financial and success              | `--positive`, `--success`                                                        | Separate literal tokens even though values match today                               |
| `--signal-red` / `--destructive`           | Negative financial, error, destructive      | `--negative`, `--error`, `--action-destructive*`                                 | Split data, outcome and action; each consumer is classified by meaning               |
| `--signal-yellow` / amber family           | Stale, warning, analytical accent           | `--warning` plus analytical role if justified                                    | Remove status text contrast failure                                                  |
| `--accent-violet`                          | Quant/factor emphasis                       | `--series-secondary`                                                             | Analytical surfaces only                                                             |
| Crypto/equity ink                          | Category decoration                         | Audit then remove or map to analytical series                                    | No category color without a continuing product job                                   |
| Page radial glow                           | Decoration                                  | none                                                                             | Remove                                                                               |
| Segmented glass thumb/glow                 | Selection                                   | restrained selected tint/border                                                  | Replace motion and ARIA behavior together                                            |
| Bespoke card glows                         | Elevation/attention                         | border or overlay shadow                                                         | One depth mechanism only                                                             |
| 4–24px radius mix                          | Competing geometries                        | 0/2/4/6px scale                                                                  | Migrate primitive-first, then surfaces                                               |
| DM Sans remote                             | Interface type                              | self-hosted Geist                                                                | Remove Google Fonts only after local files and fallback verification                 |
| JetBrains Mono remote                      | Numeric/technical type                      | self-hosted Geist Mono                                                           | Full Monospace financial/technical numerics                                          |
| 9–11.5px labels                            | Compact metadata                            | 12px caption minimum                                                             | Verify row density and wrapping                                                      |
| 43 raw buttons                             | Action variations                           | canonical Button/IconButton                                                      | Preserve unique behavior before consolidation                                        |
| Ad hoc inputs/selects                      | Form controls                               | Input/Select/Textarea                                                            | Keep native select unless search behavior justifies custom                           |
| Custom AuthModal                           | Overlay                                     | shared Dialog contract                                                           | Add focus trap, reduced motion, and opener return                                    |
| Native evidence dialog                     | Overlay                                     | shared Sheet/Dialog contract                                                     | Preserve proven containment and return behavior                                      |
| Research account summary                   | Cross-workspace duplication                 | Journal                                                                          | Move only in the later Research redesign phase                                       |
| Current light/dark toggle                  | Binary preference                           | System/Light/Dark preference                                                     | Preserve workspace state and persist explicit selection                              |
| Displayed timestamps                       | Mixed presentation                          | Local time with zone label; UTC in technical details; UTC calendar days labelled | PRODUCT.md approved direction 4; display only, stored values and UTC input unchanged |
| Ad hoc heights, z-indexes, shadows         | Per-component values                        | `--size-*`, `--layer-*`, `--shadow-overlay`, `--scrim`                           | Replace per component during Stages 2–4                                              |
| Many media breakpoints                     | Local responsive fixes                      | five bands plus content/container breakpoints                                    | Migrate per surface; no global breakpoint rewrite                                    |

## Preserve without visual-semantic change

- R3 geometry, lockups, clear space, and logo color tokens.
- Verification refusal and no-fallback behavior.
- Financial positive/negative/risk meaning.
- Explicit stale, historical, synthetic, read-only, and unavailable copy.
- Semantic table markup, captions, and scoped headers.
- Evidence sheet focus containment and focus return.
- Focus-preserving `aria-disabled` pattern for in-flight actions where justified.
- Exact numeric precision and stored timestamp semantics.
