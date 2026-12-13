# Popup — Brand & Logo Specification

- **Version:** 1.3.1 (supersedes 1.3)
- **Design concept:** A3 — Shifted Monogram; final artwork **A3.3b Reveal, R3 Dynamic**
- **Visual identity:** Platinum & Sapphire
- **Status:** **Final artwork approved by the owner on 2026-12-01** after an independent review of
  the Phase 03.4 asset package. The symbol, lockups, favicon, ICO, Apple touch icon, clear space
  and minimum sizes are final (§3, §4, §7, §8, §12). The logo concept and geometry are closed.
- **Closeout:** the owner confirmed the uploaded GitHub Social Preview and the desktop Chrome
  favicon on 2026-12-12. Remaining checks are recorded in §10 and §16.
- **Authorises:** the canonical assets in §8 and their integration in the application and the
  product page. Interface colour roles, typography and components belong to DESIGN.md.

Product facts, safety boundaries and approved product decisions are in
[PRODUCT.md](../../PRODUCT.md). This document covers identity only.

---

## 1. Brand identity

- Official name: **Popup**. Visual wordmark: **`popup.`** (lowercase, with a final period).
- Category: financial technology. A private workspace for Binance Spot research and manual
  decision records.
- Purpose, as product copy may state it: candidate discovery, market research and evidence
  review, and the owner's own decision records.
- Personality: precise, intelligent, professional, confident, refined, modern, trustworthy.
  Never aggressive, speculative or luxurious.
- References: Robinhood for financial clarity, Raycast for precision and craft. They are quality
  bars, not visual templates.

### Copy boundaries (new in 1.1)

All brand copy (README, product page, banner, social preview, metadata) must keep the product's
safety boundaries:

- Say that the **workspace** places no orders and gives no investment advice. Scope the claim to
  the workspace: the repository also contains an owner-approved Futures execution function that
  is off (see [FUTURES_EXECUTION.md](../FUTURES_EXECUTION.md)).
- No performance, return or accuracy claims. No "winning signals", no "predicts", no "AI
  trader".
- Model output is described as evidence for review, never as a recommendation.
- **Approved brand copy (2026-12-01)**, used in the README banner, the social preview and the
  product page's social title. It is deliberately not tied to the current Binance Spot
  implementation; capability details belong in the README and product documentation.
  - Headline: "Private market research workspace"
  - Supporting line: "Market discovery, transparent model evidence and decision records"
  - Scope statement: "The web workspace places no orders and gives no investment advice."
- **Approved tagline (2026-12-12):** "Understand the signal. Inspect the evidence. Record the
  decision." It is the README tagline, and the product page uses it as its headline ("Understand
  the signal.") and lede. Like all brand copy it describes review, never a recommendation.

## 2. Logo concept — Shifted Monogram

An abstract geometric **P** made of two related elements, one deliberately displaced from the
other. The displacement stands for discovery, emergence, revealed information, movement and
analytical precision. The mark reads as one symbol, not two shapes.

Preferred execution: a **reveal cut** (a negative-space separation that exposes the monogram)
combined with a **forward tilt** (a restrained forward gesture). Movement comes from geometry,
never from arrows, charts or trading imagery.

**Final artwork (approved 2026-12-01): A3.3b Reveal, R3 Dynamic.** The upper part of the P (stem
top, bowl and a closed counter) is cut from a lower stem piece by a diagonal cut that rises
forward at 1:3, and sits 4.5 units ahead of it. The head's foot is shaved along the cut, so
nothing hangs below the bowl. Sapphire marks the shifted head; the lower stem is neutral. Earlier
studies (Lift, Vector, Reveal R1 and R2) are closed.

## 3. Symbol construction

- Clean geometric forms with consistent visual weight. Optical corrections over strict symmetry.
- Clearly defined negative space. No hairline strokes or fragile details. No enclosing shape.
- Must work without the wordmark, in a single colour, on light and dark grounds, and at every
  size in §7.
- Never depends on shadows, gradients or material effects.
- **The shift must survive without colour.** Measured contrast between the two spec colours is
  2.33:1 (light) and 1.91:1 (dark), so in greyscale, or for colour-blind viewers, hue alone does
  not separate the elements. The reveal cut must carry the concept on its own (tested in §10).

### Final geometry (approved 2026-12-01)

48 × 48 artboard; the glyph spans y 3–45 (42 units). Stem width `S` = 9 units. Paths are exact
and must not be edited; the head uses the even-odd fill rule.

| Part                   | Path data                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------- |
| Head (shared)          | `M12 3H28.5A10.5 10.5 0 0 1 28.5 24H21V21L12 24ZM21 9H25.5A4.5 4.5 0 0 1 25.5 18H21Z` |
| Lower stem, primary    | `M7.5 28.662L16.5 25.662V45H7.5Z`                                                     |
| Lower stem, small-size | `M6 30L15 27V45H6Z`                                                                   |

- **Primary master:** bowl 21 units tall with 6-unit arms and a 9 × 9 counter; cut 3 units wide
  measured square to its 1:3 slope; forward displacement 4.5 units.
- **Small-size master:** identical head. The lower stem moves 1.5 units back (displacement 6) and
  its top is snapped to whole pixels at 16 and 32 px, so the stem edges render sharp and one clear
  pixel row remains in the cut. It keeps the 1:3 slope and the 9-unit stem.
- **Usage:** small-size master below 32 px; primary master at 32 px and above (§7).

## 4. Wordmark

- `popup.` in **Geist Semibold**, lowercase, with the font's own kerning and −0.04 em tracking.
- The final period is Sapphire in the full-colour version and matches the wordmark in
  monochrome.
- Never stretched, condensed or over-geometrised.
- Production artwork uses **outlined paths**, never live text. Geist Mono is for technical and
  numeric data, never the wordmark.
- **Approved lockup (2026-12-01), L1:** the symbol (primary master) beside the outlined wordmark.
  The wordmark's cap height equals the symbol's glyph height (42 units) and sits on the symbol's
  baseline (y 45). The gap is 1.5 `S` (13.5 units), measured between the visible artwork bounds.
  ViewBox `7.5 3 219.389 50.873`. Outlines come from Geist SemiBold v1.9.2 (§11); the font's
  kerning (−10 units for p–o, o–p and p–u, at 1000 units per em) is applied. The outlined
  wordmark matched live text set in the same font file at 99.98% intersection over union.
- Retired: the DM Sans live-text wordmark, the tinted `.brand-mark` tile and the uppercase "POPUP"
  variant in `src/components/Brand.tsx` (removed in 1.3), and the capitalised "Popup" in Arial
  Bold in the README banner and social preview (still present until their replacements are
  approved).

## 5. Colour

### Targets

Initial values. Final tokens depend on rendered verification.

| Role            | Light     | Light (OKLCH)              | Dark      | Dark (OKLCH)               |
| --------------- | --------- | -------------------------- | --------- | -------------------------- |
| Brand Sapphire  | `#345FC0` | `oklch(0.509 0.160 263.7)` | `#86A9F0` | `oklch(0.737 0.111 263.8)` |
| Wordmark        | `#202D43` | `oklch(0.296 0.044 260.6)` | `#E2E8F2` | `oklch(0.929 0.015 260.7)` |
| Background      | `#F3F5F9` | `oklch(0.970 0.006 264.5)` | `#11151D` | `oklch(0.195 0.017 264.0)` |
| Neutral surface | `#FFFFFF` | `oklch(1 0 0)`             | `#191F2A` | `oklch(0.239 0.023 262.4)` |

### Measured contrast (WCAG 2.x contrast formula, 2026-11-29)

These ratios support Popup's internal quality and acceptance targets for the logo (§10.4). WCAG
2.x sets no contrast requirement for text that is part of a logo or brand name (SC 1.4.3), so
these figures are not a compliance claim. Contrast calculations alone do not establish
accessibility compliance.

| Pair                                        | Ratio   |
| ------------------------------------------- | ------- |
| Sapphire on background, light               | 5.43:1  |
| Sapphire on surface, light                  | 5.93:1  |
| Sapphire on background, dark                | 7.79:1  |
| Sapphire on surface, dark                   | 7.04:1  |
| Wordmark on background, light               | 12.68:1 |
| Wordmark on surface, light                  | 13.84:1 |
| Wordmark on background, dark                | 14.85:1 |
| Wordmark on surface, dark                   | 13.42:1 |
| Sapphire vs wordmark, light                 | 2.33:1  |
| Sapphire vs wordmark, dark                  | 1.91:1  |
| Light Sapphire on dark background (swapped) | 3.08:1  |
| Dark Sapphire on light background (swapped) | 2.15:1  |

Every intended pairing meets the internal targets. Swapped theme variants fall short or only just
meet them, so a variant is never used on the other theme's ground.

### Rules

- **Sapphire is the brand and interface accent family.** It covers the logo accent, primary
  actions, selection, focus and links. Each role gets its own accessible token: at least 4.5:1
  where it is text, and at least 3:1 where it is a non-text indicator. Role names and values are
  defined in DESIGN.md, not here.
- **Financial semantics stay separate.** Gain, loss, risk and warning colours are never Sapphire,
  and Sapphire is never used to mean gain, loss or risk. These colours are never brand
  decoration.
- **Existing financial semantic tokens are protected.** `--signal-green`, `--signal-red`,
  `--signal-yellow`, their soft and border variants, and `--destructive` are not removed or
  reassigned without an impact review covering every view that uses them.
- **No near-blue in other roles.** Sapphire (hue ≈ 264) sits between today's `--equity-ink`
  (hue 230) and `--accent-violet` / `--crypto-ink` (hue 285–290). Those roles get an impact
  review, and any change is approved in DESIGN.md, so nothing reads as a second brand blue.
- **Where colour values live:**
  - Standalone, portable SVG artwork (files under `docs/branding/`, served favicon copies) may
    contain approved hex colours.
  - Inline SVG inside the application uses semantic CSS tokens or `currentColor`, never literal
    colours, as [docs/AGENTS.md](../AGENTS.md) requires.
  - Application CSS keeps the repository's OKLCH convention (`src/styles.css`).
- **To be retired with the new identity,** subject to the DESIGN.md token review:
  - coral `#ff7a5c` and its tokens (`--primary`, and `--brand-blue`, which is coral despite its
    name);
  - the `.brand-mark` tinted box and glow;
  - the dark `#09090b` favicon tile.
- At most two colours in the primary logo. Sapphire goes on the shifted element; the neutral
  foreground goes on the rest of the geometry and the wordmark.

## 6. Logo variants

- **Primary horizontal lockup:** symbol left of the wordmark. For navigation, sign-in,
  documentation and product branding.
- **Standalone symbol:** for the favicon, compact navigation and narrow screens.
- **Monochrome:** solid black and solid white, each carrying the complete concept.
- **Theme variants:** for light grounds and for dark grounds.
- **Small-size variant:** the approved small-size master (§3), used below 32 px.
- **Application icon container:** an opaque tile behind the symbol, used only where a platform
  requires one: the Apple touch icon and the stable ICO (§8). It is never part of the symbol.
- **No small-size lockups** unless a demonstrated application requirement needs one.

## 7. Scalability, clear space and size

- **Test sizes for the symbol:** 16, 24, 32, 48, 64, 192 and 512 px. 16 px is a mandatory
  recognition test.
- **Clear space unit `S`:** the stem width, 9 units, which is 3/14 of the symbol's glyph height.
  **Minimum clear space: 1 `S`** on every side of the symbol and of the lockup, measured from the
  visible artwork bounds (approved 2026-12-01).
- **Standalone symbol:** small-size master from 16 to 31 px; primary master from 32 px. Not used
  below 16 px. Sizes refer to the 48-unit artboard.
- **Lockup:** the symbol's glyph must be at least 32 px tall, so the lockup is at least
  **167 × 39 px**. Where that does not fit, use the standalone symbol.
- **Application header:** the lockup at its minimum size; at viewport widths of 580 px and below,
  the standalone symbol at 32 px (`src/styles.css`). The sign-in screen keeps the lockup at every
  width.

## 8. Asset locations and the favicon

### Where files live (replaces v1.0's root `branding/`)

A root `branding/` folder would not be served by the application, so files are split by purpose:

```text
docs/branding/                      canonical masters (vector) and records
├── BRAND.md                        this specification
├── logo/
│   ├── popup-symbol-{light,dark,black,white}.svg
│   ├── popup-lockup-{light,dark,black,white}.svg
│   └── popup-symbol-small-{light,dark,black,white}.svg
├── icons/
│   ├── favicon.svg                 adaptive master
│   ├── favicon.ico                 16, 32, 48 px
│   └── apple-touch-icon.png        180 × 180, opaque
├── popup-banner.svg                README banner, 1280 × 320
└── popup-social-preview.svg / .png GitHub social preview, 1280 × 640 (PNG opaque)

public/                             served by the app, copied from docs/branding/icons/
├── favicon.svg
├── favicon.ico
└── apple-touch-icon.png

docs/site/                          GitHub Pages product page
├── favicon.svg                     copy of the adaptive master
├── popup-lockup-{light,dark}.svg   copies of the lockup masters, chosen by colour scheme
├── popup-social-preview.png        copy of the social preview, the page's og:image
└── fonts/                          copies of public/fonts/geist/ (Geist, Geist Mono, OFL)
```

All served copies are byte-identical to their masters (§12, §13). The product page keeps its own
`theme-color`, which follows the reader's colour scheme with the canvas values `#F3F5F9` and
`#11151D` (DESIGN.md §2.1) rather than the logo.

- **In the app,** `src/components/Brand.tsx` draws the approved outlined lockup and symbol as
  inline SVG, not as live text, with path data copied verbatim from the masters. Its fills come
  from the logo tokens `--brand-logo-ink` and `--brand-logo-accent` in `src/styles.css` (the §5
  wordmark and Sapphire values in OKLCH), never literal colours. `src/routes/__root.tsx` links
  `favicon.ico` (16, 32, 48 px), then `favicon.svg`, then `apple-touch-icon.png`.
- **GitHub social preview** is a repository setting. The owner uploads the approved PNG in GitHub
  Settings; changing the file in the repository does not update it.
- **Apple touch icon:** an opaque 180 × 180 PNG (no alpha channel): primary geometry, dark set on
  a `#11151D` square, glyph height 108 px (60%), optically centred halfway between the bounding-box
  centre and the ink centroid. No rounded mask is baked in; the platform applies its own.
- **Deferred:** web app manifest, service workers, `icon-192`, `icon-512`, maskable icons and
  installability.

### Favicon behaviour

A browser tab follows the browser's theme, not Popup's, so the favicon must be legible on both
light and dark browser chrome regardless of the app's theme.

- **Adaptive SVG.** Light and dark colours chosen by an internal
  `@media (prefers-color-scheme: dark)` style. No script and no external references. Browser
  support for media queries in SVG favicons varies, so test each target browser.
- **Stable ICO fallback.** It cannot adapt. Reference measurements against assumed Chrome-like
  tab colours (`#FFFFFF`, `#DEE1E6`, `#35363A`, `#202124`; assumed, not taken from a browser):

  | Colour                   | Lowest ratio | On        |
  | ------------------------ | ------------ | --------- |
  | Light Sapphire `#345FC0` | 2.04:1       | `#35363A` |
  | Dark Sapphire `#86A9F0`  | 1.79:1       | `#DEE1E6` |

  No single target colour reaches 3:1 on all four, so the ICO needs either an opaque tile or a
  contrasting keyline. **Approved: the full-size opaque dark tile** (`#11151D`, corner radius 8
  of 48) with the dark symbol set. A keyline filled the 1 px cut and most of the counter at 16 px.
  Frames: 16 px from the small-size master; 32 and 48 px from the primary master. At 48 px the
  primary stem edges fall on half pixels and render as grey columns; **this anti-aliasing is
  accepted** (2026-12-01).

- **Legibility test:** at 16 and 32 px, on light and dark browser chrome, in at least Chromium,
  Firefox and Safari.

## 9. Prohibited patterns

The logo must not use:

- gradients, metallic or chrome effects, glow or neon, glassmorphism, 3D effects, or decorative
  shadows;
- candlesticks, bar charts, upward arrows, bulls or bears, coins or currency symbols, rockets, or
  generic crypto imagery;
- decorative elements without conceptual purpose;
- generic AI-generated startup aesthetics.

## 10. Verification tests (new in 1.1)

Every candidate artwork is tested before approval. Results are recorded in §12.

1. **Monochrome:** solid black on white and solid white on black. The full concept, including the
   shift, must read.
2. **Greyscale:** full-colour artwork desaturated. The shifted element stays distinct through
   geometry, not hue.
3. **Small size:** symbol at 16, 24, 32 and 48 px, rendered from the master and viewed at 1× and
   2× pixel density. The P is recognisable at 16 px; if not, produce the small-size variant.
4. **Theme and contrast** (internal acceptance target, not a WCAG compliance claim; see §5): each
   variant on its intended ground. The symbol must reach at least 3:1 against its ground and the
   wordmark at least 4.5:1. Reported as measured ratios.
5. **Favicon:** the §8 legibility test.
6. **Similarity:** §11.

**Results for the approved artwork (2026-12-01).** Run in the built-in Chromium of the Claude
desktop app and in Google Chrome:

- 1 to 3 passed: monochrome, greyscale, and 16, 24 and 32 px at 1× and 2×.
- 4 passed: the §5 pairs (unchanged colours).
- ICO frames and Apple touch icon: decoded and checked pixel by pixel; the 48 px
  anti-aliasing is accepted (§8).
- Adaptive SVG favicon: switches between the light and dark sets under emulated colour schemes.
- Integrated application, light and dark at 1440 and 375 px: logo colours, sizes and accessible
  names; no horizontal overflow.

**Production closeout (2026-12-12).** Desktop Chrome favicon and the uploaded GitHub Social Preview
were checked by the owner. Favicon checks in other browsers, bookmarks and the home-screen icon
were deferred. See the [closeout](../design/implementation-plan.md#initiative-closeout--2026-12-12)
for scope.

## 11. Accessibility, similarity review and licences

### Accessibility

- Inline SVG in the app is `aria-hidden="true"`. In the header it sits inside the link named
  "Popup home"; where it is not inside a link (the sign-in screen), its wrapper has `role="img"`
  and `aria-label="Popup"`.
- Standalone SVG files carry `role="img"` and `<title>Popup</title>`.
- The logo conveys no information by colour. It is static; any future animation must respect
  reduced-motion settings.
- The header logo link keeps the application's existing focus indicator until DESIGN.md defines
  the Sapphire focus token.
- The logo's own exemption from text contrast (§5) never extends to the controls around it. The
  logo link, its focus indicator and every other interactive control and UI element keep the
  WCAG 2.2 AA requirements in [PRODUCT.md](../../PRODUCT.md): accessible name, visible focus,
  non-text contrast of indicators and target size.

### Trademark and similarity review

Before approval, the reviewer (named in §12) checks the final symbol and lockup against:

- figurative marks in the WIPO Global Brand Database, plus USPTO and EUIPO searches, for classes
  9, 36 and 42;
- finance and productivity app-icon grids (App Store and Google Play);
- known P monograms and fintech marks, including PayPal, Patreon, Pinterest, Perplexity, Plaid,
  Robinhood and Raycast.

Record the date, sources, closest matches and conclusion in §12. This is a design-similarity
review, not legal clearance; the owner may seek counsel.

**Status (2026-12-01): preliminary and incomplete. Formal trademark clearance has not been
obtained, and no legal clearance is claimed.** No artwork was uploaded to any search or
similarity service; only text terms and published classification codes were used.

| Source                         | Search                                                               | Result                          | Finding                                                                                                            |
| ------------------------------ | -------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| WIPO Global Brand Database     | Vienna 27.05.21 (one letter) AND brand name "P" AND Nice 9, 36 or 42 | 4,559 marks; first 100 screened | None built like R3. Related: UK00003872756, a P with speed dots (classes 35, 36, 42, 45); italic and split P forms |
| WIPO Global Brand Database     | Brand name "popup", Nice 9, 36 or 42                                 | 120 marks                       | Includes POPUP, VLV Consulting Sàrl (Switzerland), classes 9, 35, 38, 42, 44, registered 2021-11-03                |
| USPTO Trademark Search         | Wordmark "popup"                                                     | 125 marks                       | Live: POPUP, serial 98611194, class 42 (SaaS); POPUP WIFI, serial 87579890, classes 9, 35, 38, 42                  |
| EUIPO TMview                   | Name contains "popup"                                                | 856 marks                       | Not reviewed; figurative filter not run                                                                            |
| Israel Patent Office           | Name "popup"                                                         | 12 marks                        | All closed                                                                                                         |
| App Store, Finance top 25 (US) | Visual                                                               | 25 icons                        | PayPal and Progressive use italic P's; R3 is upright                                                               |

- **Closest structural reference:** Parler's P, in two pieces with a diagonal gap. It differs in
  organic curves, an open bowl, no forward step and a tile.
- **Name:** existing POPUP wordmark registrations were found in software-related classes. Name
  clearance is a separate question for counsel.
- **Deferred until before external distribution:** the remaining figurative searches (USPTO
  design codes, TMview and Israeli Vienna searches, the remaining WIPO results, productivity and
  Google Play icon grids) and legal review.

### Font licence record

| Family            | Licence                   | Source                                                                                                                                                | Checked    |
| ----------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Geist, Geist Mono | SIL Open Font License 1.1 | [github.com/vercel/geist-font](https://github.com/vercel/geist-font) (`LICENSE.txt`, `OFL.txt`); also published on npm as `geist` and on Google Fonts | 2026-11-29 |

- **Copyright lines** differ between the two licence files: "Copyright (c) 2023 Vercel, in
  collaboration with basement.studio" (`LICENSE.txt`) and "Copyright 2026 The Geist Project
  Authors" (`OFL.txt`). Record both.
- **Self-hosting** the font files is permitted. The OFL text and copyright notice must ship with
  the files, and the fonts may not be sold on their own.
- **Reserved Font Name:** none is declared. Never name a modified font "Geist".
- **Outlined logo artwork** is a document created with the font, which the OFL does not restrict.
  This is a reading of the licence text, not legal advice.
- **Wordmark source (verified 2026-12-01):**
  - Release vercel/geist-font **v1.9.2**, published 2026-11-06, tag commit
    `ef2597cfc42f4797676df105517ccc0a1cfa6569`.
  - Asset `geist-font-v1.9.2.zip`, 8,837,264 bytes, SHA-256
    `15f066d58dcb99fb10014a49913009fdaf41e464cfb8851a44b44e593c95d3d8`, equal to GitHub's
    published asset digest. No build attestation is published.
  - File used: `Geist/otf/Geist-SemiBold.otf`, internal version 1.900, SHA-256
    `e7516c6998318861f48335d94ba1fc485cdd13eae46f1144e58cddef80e0e93e`; its `OFL.txt` has SHA-256
    `021caa749f89fecd7c2e40a50499de29e84d2bc19251659b47d499c2fbfffc17`.
  - Name-table copyright: "Copyright 2024 The Geist Project Authors".
  - Loaded from the local file with Core Text and never installed system-wide.
- **Application fonts (Stage 1, 2026-12-10):** the interface self-hosts Geist and Geist Mono from
  the same verified v1.9.2 release asset, with no npm package and no remote font request.
  - `public/fonts/geist/Geist-Variable.woff2`, from `Geist/webfonts/Geist[wght].woff2`, 69,488
    bytes, SHA-256 `3626eba547294501c8a4d662c7d9ea3b49734409a4c5a1ccf12fa86429b1687e`.
  - `public/fonts/geist/GeistMono-Variable.woff2`, from `GeistMono/webfonts/GeistMono[wght].woff2`,
    71,212 bytes, SHA-256 `5d93ee62680bbec1abc5405c2658311f9396f6f9a821ef8551ec463887e600d4`.
  - `public/fonts/geist/OFL.txt`, the release's licence text with its copyright notice, SHA-256
    `021caa749f89fecd7c2e40a50499de29e84d2bc19251659b47d499c2fbfffc17`.
  - Unmodified variable WOFF2 files, declared in `src/styles.css` for weights 400–600 only, with
    `font-display: swap` and system fallbacks from `--font-sans` / `--font-mono`. One variable file
    per family (140,700 bytes together) is smaller than the three static weights it replaces
    (Geist 400/500/600 and Geist Mono 400/500/600 WOFF2: 291,608 bytes).

## 12. Approval records (new in 1.1)

Master artwork is approved before any raster or served copy is generated.

| Version | Date       | Approver                                                | Master files (path, SHA-256)                                                             | Tests (§10) | Similarity review             | Notes                                                                                      |
| ------- | ---------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| 1.3     | 2026-12-01 | Owner, after an independent review of the asset package | `docs/branding/logo/` (8 symbols, 4 lockups) and `docs/branding/icons/`; checksums below | §10 results | Preliminary, incomplete (§11) | R3 Dynamic; L1, gap 1.5 `S`, −0.04 em; clear space 1 `S`; 48 px ICO anti-aliasing accepted |

Final geometry is in §3, the lockup in §4, sizes and clear space in §7.

**Master checksums (SHA-256):**

| Master                              | SHA-256                                                            |
| ----------------------------------- | ------------------------------------------------------------------ |
| `logo/popup-symbol-light.svg`       | `5c308f028ef2470d5ac83ddc13cc6a6c7e045820386b19ae0ccc491128fbdf96` |
| `logo/popup-symbol-dark.svg`        | `d62e48a81f42bc4081a81ce791d138d9adb004be7f9158fa831ef9896ea0756a` |
| `logo/popup-symbol-black.svg`       | `de920800f01a0433bbb035003e6129d0c7d794e3693957bc2a108677981255bc` |
| `logo/popup-symbol-white.svg`       | `6a346b75025ed608d21040539bd0738f86c84a09b8dab0282a91147e14e88731` |
| `logo/popup-symbol-small-light.svg` | `1054d1457c59792b6f9f1e93be3301abc40c3f9061ccbdbfcc6fa834c05b9f71` |
| `logo/popup-symbol-small-dark.svg`  | `6d507ac860ffb9c03ecad204479b96576ea46ca98c878abdab3df0da01c28910` |
| `logo/popup-symbol-small-black.svg` | `0eed4b5220f05b4301b4221c182005d95d12afb1a4fd2d2690fac6e8a116aef8` |
| `logo/popup-symbol-small-white.svg` | `bf190fda9ab57621c949fd9cf17c2337b90a2b154f814c10ac66689152f41f51` |
| `logo/popup-lockup-light.svg`       | `7970bb726c742bc4260f13ccfc3c1a222242f73ab095073ca20f1cfa5081aeac` |
| `logo/popup-lockup-dark.svg`        | `bfc770556e363a76a509f8ae3e6a5482a95b60d68e781d8505876daf868f79a2` |
| `logo/popup-lockup-black.svg`       | `a32826e22915820f2da8806eb065bfe8d54ebf69488ab18ab4836050e6ce17bf` |
| `logo/popup-lockup-white.svg`       | `99a26f19a8cb8f0d4d393cecd7d87a26b4e82dcd469c0d2456c5772b3b105b2b` |

### Asset register (new in 1.2)

Every served or derived asset is listed against the master it comes from. A row is added when an
asset is produced from an approved master and updated whenever either side changes.

| Derived or served asset              | Canonical master                                                   | Master SHA-256           | Derived SHA-256                                                    | Generation method                                                           | Tool and version                                                                             | Date       |
| ------------------------------------ | ------------------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------- |
| `icons/favicon.svg`                  | small-size light + dark                                            | `1054d145…`, `6d507ac8…` | `ce27fe2ac8d711c31645f61c86a60033aa7dcfbe0d0c04ee09a9a21e2532a6be` | Composed from the masters' paths                                            | Python 3.9.6 standard library                                                                | 2026-12-01 |
| `icons/favicon.ico` (16, 32, 48)     | small-size dark (16), primary dark (32, 48), dark tile             | `6d507ac8…`, `d62e48a8…` | `812753dd5e5c0f58207728bd54f07770f150b2ca433468b23f62602735c7a781` | PNG frames rendered, packed as PNG-in-ICO                                   | Chrome for Testing 151.0.7922.34 (Playwright headless shell); Python standard library packer | 2026-12-01 |
| `icons/apple-touch-icon.png`         | primary dark                                                       | `d62e48a8…`              | `aaf15ec0f338832af7aef065992417ba8236f8b899c0c1531c717766cb318cb2` | Rendered at 180 × 180, opaque                                               | Chrome for Testing 151.0.7922.34                                                             | 2026-12-01 |
| `public/favicon.svg`                 | `icons/favicon.svg`                                                | `ce27fe2a…`              | `ce27fe2a…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `public/favicon.ico`                 | `icons/favicon.ico`                                                | `812753dd…`              | `812753dd…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `public/apple-touch-icon.png`        | `icons/apple-touch-icon.png`                                       | `aaf15ec0…`              | `aaf15ec0…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `docs/site/favicon.svg`              | `icons/favicon.svg`                                                | `ce27fe2a…`              | `ce27fe2a…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `docs/site/popup-lockup-light.svg`   | `logo/popup-lockup-light.svg`                                      | `7970bb72…`              | `7970bb72…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `docs/site/popup-lockup-dark.svg`    | `logo/popup-lockup-dark.svg`                                       | `bfc77055…`              | `bfc77055…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-01 |
| `docs/site/popup-social-preview.png` | `popup-social-preview.png`                                         | `f15c79e3…`              | `f15c79e3…` (identical)                                            | Copy                                                                        | —                                                                                            | 2026-12-12 |
| `popup-banner.svg`                   | `logo/popup-lockup-light.svg` + approved copy (§1)                 | `7970bb72…`              | `48c673f49416171088c26942f17ff1834038685e43474bcd04654c609172e4d3` | Lockup placed unchanged; copy outlined from Geist Medium and Regular v1.9.2 | Core Text (Swift 6.4.2); Python standard library                                             | 2026-12-01 |
| `popup-social-preview.svg`           | `logo/popup-lockup-light.svg` + approved copy (§1)                 | `7970bb72…`              | `0b5936d8799db78ab530b2f95506e5825962dae37c450fa5c1e194dbbb440caf` | As above                                                                    | As above                                                                                     | 2026-12-01 |
| `popup-social-preview.png`           | `popup-social-preview.svg`                                         | `0b5936d8…`              | `f15c79e3fb365a4f49e84dcc32fb4c24d1882177d7f6cd86f03dcbc1ce13e93e` | Rendered at 1280 × 640, opaque                                              | Chrome for Testing 151.0.7922.34                                                             | 2026-12-01 |
| `src/components/Brand.tsx` (inline)  | `logo/popup-lockup-light.svg`, `logo/popup-symbol-small-light.svg` | —                        | Path data verbatim                                                 | Copied paths; fills from logo tokens                                        | —                                                                                            | 2026-12-01 |

The lockups themselves were outlined from Geist SemiBold v1.9.2 (§11) with macOS 26.7.4 Core Text,
called through Apple Swift 6.4.2, and composed with the Python 3.9.6 standard library. The banner
and social preview copy uses Geist Medium (SHA-256 `bd73ca3934c6502c6f865bd9b630ab6f6f59c16478824aefaee3e2da664d6a58`)
and Geist Regular (`674ccb412bf5f6bc75bb1658189f83daf6a4046d742da64bdd46e671fbd779e0`) from the same
release; every text block was checked to sit inside its canvas margins.

Covered paths:

- `public/favicon.svg`, `public/favicon.ico` and `public/apple-touch-icon.png`;
- `docs/site/favicon.svg`;
- `docs/branding/popup-banner.svg`;
- `docs/branding/popup-social-preview.svg` and `.png`. The owner confirmed the GitHub upload on
  2026-12-12.
- the inline SVG in `src/components/Brand.tsx`, recorded by its source master and path data rather
  than a file checksum.

## 13. Asset generation requirements (new in 1.1)

- SVG is canonical. Production artwork uses outlined vector paths only: no `<text>`, no font
  references, no embedded rasters, no scripts, no external references. A `viewBox` on every file;
  transparency preserved except where §8 requires an opaque tile.
- Raster files (`.ico`, `.png`) are generated only from approved masters, by a recorded tool and
  version. SHA-256 checksums of masters and outputs go in §12.
- Optimisation must not change appearance. Compare renders before and after.
- **Approved generation tooling (2026-12-01):**
  - Outlines: macOS Core Text called from the system Swift toolchain, from the verified font file
    (§11).
  - Rasters: Chrome for Testing 151.0.7922.34, the headless shell bundled with Playwright, at
    device scale factor 1.
  - ICO: a small Python standard-library packer and PNG decoder.
  - Nothing was installed. The generation scripts, the font and the review package stay in the
    owner's private files outside this repository, as approved.
- Impeccable is read-only guidance. Its engine, launcher, hooks, browser scripts, `shot` and
  `font-fetch` stay outside the approved security scope.

### Consistency verification (new in 1.2)

This procedure keeps the application, the documentation and the public assets from drifting
apart. It is run by hand; no generation or verification script is introduced in this phase.

1. Before any change that touches a branding asset, and before release, recompute the SHA-256 of
   each master and each derived asset listed in the §12 register.
2. Every hash must match its register entry. A served SVG copy must be byte-identical to its
   master, unless the register records an optimisation step and its tool.
3. **Inline application geometry.** Every path in `src/components/Brand.tsx` must be byte-identical
   to the canonical masters: the head, primary stem, wordmark and period from
   `logo/popup-lockup-light.svg`, the small-size stem from `logo/popup-symbol-small-light.svg`, and
   the lockup viewBox. Run this from the repository root; no output means no drift:

   ```sh
   for f in docs/branding/logo/popup-lockup-light.svg docs/branding/logo/popup-symbol-small-light.svg; do
     grep -o ' d="[^"]*"' "$f" | cut -d'"' -f2 | while read -r d; do
       grep -qF "'$d'" src/components/Brand.tsx || echo "drift: a path in $f"
     done
   done
   vb=$(grep -o 'viewBox="[^"]*"' docs/branding/logo/popup-lockup-light.svg | cut -d'"' -f2)
   grep -qF "'$vb'" src/components/Brand.tsx || echo "drift: lockup viewBox"
   ```

   Its colours come from semantic tokens (§5), never literal values.

4. Any mismatch is drift. Either restore the asset from its master, or record a newly approved
   master in §12 first.
5. Record the date, the result and the person who ran the check as a note in §12.

**Record, 2026-12-01 (integration):** the approved package's ZIP and its 41-entry manifest were
re-verified. All 21 integrated files match their masters or registered derivatives byte for byte.
The inline SVG in `Brand.tsx` uses the masters' path data verbatim. Run by Claude Code for the
owner. Re-run after the banner and social preview were added: 18 of 18 canonical and derived
files match their recorded checksums; 6 of 6 served copies are identical to their masters; the
banner and social preview embed the lockup paths verbatim; the step 3 command reports no drift.

## 14. Acceptance criteria

The final logo is accepted only when:

- [x] The letter P is recognisable.
- [x] The shift is deliberate and coherent, and survives in greyscale (§10.2).
- [x] The symbol has an identity independent of the wordmark.
- [x] It is recognisable at 16 × 16 px (§10.3).
- [x] Light and dark variants are equally polished and meet the §10.4 contrast results.
- [x] Monochrome variants preserve the full concept (§10.1).
- [ ] Full browser coverage for light and dark favicon legibility (§8). Desktop Chrome was
      checked at closeout. Other browser and icon surfaces were deferred (§10).
- [x] The wordmark is optically balanced and outlined.
- [x] It follows Platinum & Sapphire with no prohibited effect (§9).
- [x] No copy or imagery implies trading, advice or financial promises (§1).
- [x] The similarity review is recorded (§11). It is preliminary and incomplete.
- [x] All production assets come from approved vector masters with recorded checksums (§12, §13).
- [x] The asset register is complete and the consistency verification passes (§12, §13).
- [x] Inline application SVG uses semantic tokens or `currentColor` (§5).
- [x] The owner has explicitly approved the final design (§12).

## 15. Implementation boundaries

- Brand work stays isolated from trading strategies, market scanning, ranking and scoring,
  execution, risk management, the database and external financial integrations.
- No existing asset (`public/favicon.*`, `docs/site/favicon.svg`, `docs/branding/*`,
  `src/components/Brand.tsx`, the brand CSS or tokens) is replaced before final approval.
- Typography and colour token changes in the application are a design-foundations task
  (DESIGN.md), sequenced separately from logo production.

## 16. Open artwork decisions

Resolved on 2026-12-01: geometry, the small-size master, the ICO dark tile, the Apple touch
square, the lockup parameters and minimum sizes, and the generation tooling.

Still open:

1. Formal trademark clearance and the deferred figurative searches (§11), before external
   distribution.
2. Favicon checks outside desktop Chrome, including bookmarks and the home-screen icon (§10).

The owner approved the README tagline and the product page headline on 2026-12-12 (§1).

## 17. Principle

**Precision over decoration. Recognition over complexity. Identity over imitation. Clarity over
spectacle.**

## Changelog

**1.3.1 (2026-12-12):** the tagline is approved (§1). The product page serves a byte-identical copy
of the social preview as its `og:image` and follows the reader's colour scheme for `theme-color`
(§8, §12). No artwork changed.

**1.3 (2026-12-01), approved:** final R3 Dynamic artwork and its integration.

- Final geometry (§3) and lockup parameters (§4) recorded; clear space and minimum sizes set (§7).
- Canonical assets added under `docs/branding/logo/` and `docs/branding/icons/`, with served
  copies in `public/` and `docs/site/` (§8). The ICO uses the dark tile; 48 px anti-aliasing is
  accepted.
- Master and derived checksums, the font provenance and the approved generation tooling recorded
  (§11, §12, §13); consistency verification run.
- The application logo now draws the outlined artwork with logo-only colour tokens. The DM Sans
  wordmark, the tinted tile and the uppercase variant are retired.
- Similarity status recorded as preliminary and incomplete; no legal clearance (§11).
- README banner and social preview redrawn with the approved lockup and the approved brand copy
  (§1); the product page's social title follows the same copy.
- The consistency procedure now checks the inline application geometry with a shell command (§13).

**1.2 (2026-11-29), proposed:** corrections from the independent review.

- Colour values clarified:
  - standalone SVG artwork may contain approved hex colours;
  - inline application SVG uses semantic tokens or `currentColor`;
  - application CSS stays OKLCH;
  - financial semantic tokens are protected by an impact review;
  - the neighbouring blue and violet roles go to an impact review instead of being retired.
- Logo contrast targets restated as internal acceptance requirements, not a WCAG compliance claim.
  Interactive controls keep their full WCAG 2.2 AA requirements.
- Opaque 180 × 180 Apple touch icon is now in the eventual scope. The ICO tile-or-keyline choice
  stays pending artwork evaluation. Service workers added to the deferred list.
- Asset register (§12) and a manual consistency-verification procedure (§13) added. No script is
  introduced.
- A3 restated as the approved concept only. No artwork is approved by this revision.

**1.1 (2026-11-29), proposed:**

- Asset locations moved to `docs/branding/` masters with served copies in `public/` and
  `docs/site/`. README banner, product page and GitHub social preview added to scope.
- Adaptive SVG favicon with a stable ICO (16, 32, 48 px), plus a favicon legibility requirement
  independent of the app's theme, with measured constraints.
- Outlined artwork required. Monochrome, greyscale and small-size tests added. Clear space unit
  `S` (stem width). Lockup proportions deferred until artwork approval.
- Sapphire defined as the brand and interface accent family with role tokens. OKLCH for CSS, hex
  allowed in artwork. Measured contrast and OKLCH equivalents added. Neighbouring blue and violet
  roles flagged.
- Copy boundaries added (no orders, no advice, no performance claims).
- PWA manifest, 192 and 512 px icons and maskable icons deferred. Opaque 180 × 180 Apple touch
  icon made conditional.
- Accessibility requirements, similarity-review procedure, Geist OFL 1.1 licence record, approval
  record and asset-generation requirements added.
