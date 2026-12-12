# Responsive and accessibility acceptance matrix

Target: WCAG 2.2 AA. This matrix defines the checks the production implementation must pass. The
review prototype has passed the subset marked in "Prototype status" below, in Chromium only; nothing
here claims the current application passes.

## Viewport matrix

| Width | Band             | Required checks                                                                     |
| ----- | ---------------- | ----------------------------------------------------------------------------------- |
| 320   | Compact mobile   | No page overflow; 44px targets; long asset labels; bottom safe area; evidence sheet |
| 375   | Compact mobile   | Common phone portrait; keyboard focus; form input 16px                              |
| 390   | Compact mobile   | Reference mobile specimen; browser chrome; bottom navigation                        |
| 480   | Mobile boundary  | Adaptive row transition; filters preserve state                                     |
| 580   | Mobile           | Current header pressure point; lockup/symbol rule; long controls                    |
| 768   | Tablet boundary  | Header navigation; one/two-column transitions; landscape phone                      |
| 1024  | Desktop boundary | Master–detail threshold; evidence panel/sheet handoff                               |
| 1280  | Desktop          | Full core workflow; 200% zoom                                                       |
| 1440  | Wide boundary    | Bounded Research/Journal widths; density and whitespace                             |
| 1920  | Wide             | No uncontrolled stretching; stable reading measure                                  |
| 2560  | Wide maximum     | Adaptive workspace; no oversized gaps or detached actions                           |

Also sweep every breakpoint boundary at ±1px and at intermediate widths. Rotate supported mobile
and tablet viewports. Test viewport height pressure, not width alone.

### Height, orientation and pointer

| Viewport                                                                              | Required checks                                                                                                                                          |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 375×667 ↔ 667×375 (rotate both ways)                                                  | Destinations move between the bottom bar (portrait) and the compact header (landscape); route, filters, selection, evidence dock and keyboard focus kept |
| 480–767px wide, ≤ 500px tall (568×320, 667×375)                                       | Destinations in the sticky 56px header; theme and sign-out in view when scrolled; focus never hidden under the header; dock on the bottom edge           |
| 844×390, 932×430, 1024×600                                                            | Header navigation; sticky compact header; Model Evidence reachable                                                                                       |
| Touch at 768px and wider (768×1024, 820×1180, 1024×768, 1180×820, 1280×800, 1440×900) | The pointer, not the width, sets target size: navigation, brand, theme, sign-out and time disclosures ≥ 44 × 44px; a mouse keeps the compact sizes       |
| Safe areas, portrait and landscape                                                    | Bottom bar and dock clear the bottom inset; header, page and dock clear the side insets; top inset in standalone display mode                            |

## Theme matrix

For every representative route and component state:

- Light explicit preference.
- Dark explicit preference.
- System with light operating-system preference.
- System with dark operating-system preference.
- System preference change while the workspace is mounted.
- Persisted explicit choice after reload.
- No workspace state, filter, selection, or unsaved input loss during theme change.

## Input matrix

| Input mode     | Required behavior                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keyboard       | Logical order, visible focus, skip path where needed, no keyboard trap, arrow behavior by ARIA pattern                                                                                       |
| Mouse/trackpad | Hover not required for discovery; horizontal table scrolling is contained and discoverable                                                                                                   |
| Touch          | Primary targets ≥44px at every width where the primary pointer is coarse; no hover-only content (including UTC equivalents of times); safe-area support; scrolling not captured unexpectedly |
| Screen reader  | Route and region names, status announcements, table relationships, error association, dialog boundaries                                                                                      |
| Reduced motion | CSS and JavaScript motion reduced; state changes remain perceptible                                                                                                                          |
| High zoom      | 200% text/browser zoom; 400% reflow where applicable; no clipped values or actions                                                                                                           |

## Content stress matrix

- Long asset name and ticker.
- Maximum supported numeric precision and large absolute values.
- Negative values, zero, and explicit missing value.
- Long translated labels and validation messages.
- Stale timestamp plus explicit timezone; its UTC equivalent reachable by keyboard, pointer and touch,
  at the exact source precision (seconds, milliseconds or microseconds), with the original source
  value as text ([DESIGN.md](../../DESIGN.md) §4).
- Multiple simultaneous semantic statuses without color-only differentiation.
- Synthetic/sample label at both section and row level.
- Read-only account data with an unavailable refresh.
- Indeterminate reconciliation with all figures withheld.
- Model Evidence with a long reason and threshold explanation.

## Route scenarios

### Research

1. Daily candidates verified and populated.
2. Current batch absent, failed, and stale without fallback.
3. Model scan loading, populated, refresh failure with safe earlier universe, and unavailable.
4. Selected asset with evidence panel; selection retained across resize.
5. Evidence sheet keyboard containment and focus return.
6. Saved scan explicitly historical/non-refreshing and synthetic fixtures explicitly labeled.

### Journal

1. Balances current, stale, and unavailable.
2. Executions table with keyboard-focusable horizontal scroll; every time opens UTC to the millisecond
   and Binance's own value.
3. Experiment with long evidence, rules, observations, and linked fills.
4. No-entry record; every Journal time (observations, no-entry records, experiment records, read
   times, stale notices) is a UTC disclosure, none hover-only.
5. Reconciliation indeterminate with no figures.
6. Read-only boundary visible next to external account data.

### Authentication and shell

1. Signed-out page at 320px and 200% zoom.
2. Dialog initial focus, trap, Escape, outside dismissal policy, scroll lock, and return.
3. Owner check pending, failed, denied, and successful.
4. Research/Journal navigation and current-page announcement.
5. Theme menu offering System, Light, and Dark.

## Browser matrix

| Browser  | Automation target         | Manual target                  | Reporting rule                       |
| -------- | ------------------------- | ------------------------------ | ------------------------------------ |
| Chromium | Current stable engine     | Chrome current                 | Record version and screenshots       |
| Firefox  | Current stable engine     | Firefox current when available | Unavailable is not a pass            |
| WebKit   | Current automation engine | Safari current                 | Real Safari result listed separately |

Test macOS at minimum. Add Windows and mobile devices when the release scope requires them. Do not
claim a real-device result from an emulator.

Stage 7 status (2026-12-12, macOS 26.7.4): automated checks ran in Chromium 151.0.7922.34
(headless), Chromium 156.0.8078.129 (desktop app browser pane), and headless Firefox 162.0 and
WebKit 27.2 (Playwright 1.66 engines). WebKit automation is not a Safari result. Real Safari 27.3,
actual browser zoom, Windows contrast themes, screen readers and real devices were not available to
the agent and are not passed. Results are in the
[implementation plan](implementation-plan.md#stage-7-implementation-result--2026-12-12).

## Prototype status (revision 0.10.2)

Run on 2026-12-09 in Chrome for Testing 158 (Playwright, headless), after the last change in
revision 0.10.2. The validation report and check outputs are in the
[review archive](README.md#provenance), not in the repository. "Since" says when a check first ran;
every row marked PASS was executed again for 0.10.2.

These are results for the review prototype in Chromium. They are supporting evidence, not proof
that the production redesign passes; production runs this matrix again, from the
[pending acceptance gates](implementation-plan.md#pending-acceptance-gates) onward.

| Check                                                                                                                                                                 | Prototype result                                   | Since                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------- |
| 320–2560px, both sides of 480, 581, 768, 1024 and 1440, five landscape sizes, typical and long content                                                                | PASS, 270 checks, 0 issues                         | 0.9; re-run                            |
| Document overflow vs intended table scrolling                                                                                                                         | PASS; named, focusable scroll regions only         | 0.9; re-run                            |
| 44px targets and 16px form text under the touch rule, below 768px                                                                                                     | PASS                                               | 0.9; re-run                            |
| Touch at 768px and wider: six sizes, navigation, brand, theme, sign-out 44 × 44px; tap opens Journal; Journal time disclosures 44px; mouse keeps compact links (36px) | PASS, 21 checks (Chromium touch emulation)         | **0.10.2, new**                        |
| Rotation 375×667 ↔ 667×375 and 568×320: navigation moves, state and focus kept, header in view, focus not obscured                                                    | PASS, 16 checks                                    | 0.10.1; re-run                         |
| Simulated safe areas (landscape 47/47/21px, portrait bottom 34px)                                                                                                     | PASS, 2 checks (Chromium inset override)           | 0.10.1; re-run                         |
| Recorded times: executions, Journal records and notices, Research headers; local default, UTC by keyboard, pointer and touch, no `title`, 320px with all open         | PASS, 37 checks                                    | 0.10.1 executions; **0.10.2 the rest** |
| Keyboard: skip link, tabs, roving rows, sheet containment, Escape, focus return                                                                                       | PASS                                               | 0.9; re-run                            |
| Theme: explicit Light/Dark, System following the OS live, persistence, state kept                                                                                     | PASS                                               | 0.9; re-run                            |
| Interactions in all                                                                                                                                                   | PASS, 137/137, three consecutive runs              | re-run                                 |
| Rendered text and non-text contrast, 24 views per theme, time disclosures opened                                                                                      | PASS, 0 failures                                   | 0.9; re-run                            |
| Token audit (values, documented pairs, reference completeness)                                                                                                        | PASS                                               | 0.9; re-run                            |
| Reduced motion                                                                                                                                                        | PASS (no animation or transition)                  | 0.9; re-run                            |
| Firefox 162.0 and WebKit 27.2 (headless automation)                                                                                                                   | PASS; engine notes in the implementation plan      | Stage 7                                |
| Real Safari                                                                                                                                                           | Not run                                            | —                                      |
| Real phones and tablets: touch, rotation, safe areas, browser chrome                                                                                                  | Not run (emulated only)                            | —                                      |
| Screen readers and other assistive technology                                                                                                                         | Not run                                            | —                                      |
| 200% text resize, 400% browser zoom                                                                                                                                   | Not run (320px reflow width covered)               | —                                      |
| Forced colours / Windows High Contrast                                                                                                                                | Not run; no forced-colours rule exists yet         | —                                      |
| Self-hosted Geist and Geist Mono                                                                                                                                      | Not run; prototype uses fallback fonts             | —                                      |
| Theme synchronization across tabs                                                                                                                                     | Not run; only persistence after reload was checked | —                                      |
| Real-browser favicon checks                                                                                                                                           | Not run ([BRAND.md](../branding/BRAND.md) §10)     | —                                      |

## Pass/fail criteria

Pass only when all apply:

- no unintended document-level horizontal overflow;
- no overlapping, clipped, or unreachable control;
- no financial value, status, provenance, or available action disappears across widths;
- scroll-contained tables remain semantic and keyboard reachable;
- focus remains visible and returns correctly from temporary surfaces;
- selection, filter, disclosure, and draft state survive viewport changes;
- text and non-text contrast meet WCAG 2.2 AA for the actual rendered pairing;
- headings and landmarks expose a coherent structure;
- touch target and spacing requirements are met;
- unavailable tests are explicitly recorded with reason.
