# Popup — Brand & Logo Specification

- **Version:** 1.2 (supersedes 1.1; 1.0 was supplied in chat on 2026-11-29)
- **Design concept:** A3 — Shifted Monogram, the approved conceptual direction
- **Visual identity:** Platinum & Sapphire
- **Status:** Design direction approved. The technical resolutions in this version are
  **proposed, pending owner review**. Still pending approval: exact geometry, tilt, cut,
  displacement, lockup proportions, typography metrics, colour accessibility and every final
  asset.
- **Authorises:** nothing. **No artwork is approved by this revision.** No artwork, asset, code,
  CSS or token change follows from this document without the owner's explicit approval.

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
- Current copy to review when artwork is approved:
  - the README tagline "Understand the signal. Inspect the evidence. Record the decision.";
  - the banner's "CANDIDATES / EVIDENCE / RECORDS";
  - the social preview's "Explainable market research & manual Spot records · Open source ·
    Private testing".

## 2. Logo concept — Shifted Monogram

An abstract geometric **P** made of two related elements, one deliberately displaced from the
other. The displacement stands for discovery, emergence, revealed information, movement and
analytical precision. The mark reads as one symbol, not two shapes.

Preferred execution: a **reveal cut** (a negative-space separation that exposes the monogram)
combined with a **forward tilt** (a restrained forward gesture). Movement comes from geometry,
never from arrows, charts or trading imagery.

A3 is the approved concept. Its exact geometry, tilt, cut and displacement are not yet decided;
they are approved only through §12.

## 3. Symbol construction

- Clean geometric forms with consistent visual weight. Optical corrections over strict symmetry.
- Clearly defined negative space. No hairline strokes or fragile details. No enclosing shape.
- Must work without the wordmark, in a single colour, on light and dark grounds, and at every
  size in §7.
- Never depends on shadows, gradients or material effects.
- **The shift must survive without colour.** Measured contrast between the two spec colours is
  2.33:1 (light) and 1.91:1 (dark), so in greyscale, or for colour-blind viewers, hue alone does
  not separate the elements. The reveal cut must carry the concept on its own (tested in §10).
- Exact angles, proportions, radii and displacement are set by optical evaluation of vector
  artwork and recorded in §12 on approval.

## 4. Wordmark

- `popup.` in **Geist Semibold**, lowercase, optically kerned, with restrained tracking. The
  interface tracking floor is −0.04 em; the current DM Sans wordmark uses −0.045 em.
- The final period is Sapphire in the full-colour version and matches the wordmark in
  monochrome.
- Never stretched, condensed or over-geometrised.
- Production artwork uses **outlined paths**, never live text. Geist Mono is for technical and
  numeric data, never the wordmark.
- Retired: the uppercase monospace "POPUP" variant in `src/components/Brand.tsx`, which is unused,
  and the capitalised "Popup" in Arial Bold in the README banner and social preview.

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
- **Small-size variant:** an optically simplified symbol, only if §7 testing requires one.
- **Application icon container:** an opaque tile behind the symbol, used only where a platform
  requires one. That is the Apple touch icon, and the stable ICO if a tile is chosen over a
  keyline (§8). It is never part of the symbol.

## 7. Scalability, clear space and size

- **Test sizes for the symbol:** 16, 24, 32, 48, 64, 192 and 512 px. 16 px is a mandatory
  recognition test.
- **Clear space unit `S`:** the stem width of the monogram's vertical. Provisional minimum
  clear space is 1 `S` on all sides of the symbol and the lockup. Final values are set after
  artwork approval.
- **Lockup proportions:** symbol-to-wordmark ratio, gap and baseline or x-height alignment are
  defined only after artwork approval.
- **Minimum lockup width,** and the viewport width at which navigation switches to the
  standalone symbol: defined after artwork approval.

## 8. Asset locations and the favicon

### Where files live (replaces v1.0's root `branding/`)

A root `branding/` folder would not be served by the application, so files are split by purpose:

```text
docs/branding/                      canonical masters (vector) and records
├── BRAND.md                        this specification
├── logo/
│   ├── popup-symbol-{light,dark,black,white}.svg
│   ├── popup-lockup-{light,dark,black,white}.svg
│   └── popup-symbol-small-*.svg    only if §7 requires it
├── icons/
│   ├── favicon.svg                 adaptive master
│   ├── favicon.ico                 16, 32, 48 px
│   └── apple-touch-icon.png        180 × 180, opaque
├── popup-banner.svg                README artwork (existing; to be redrawn)
└── popup-social-preview.svg / .png GitHub social preview (existing; to be redrawn)

public/                             served by the app, copied from docs/branding/icons/
├── favicon.svg
├── favicon.ico
└── apple-touch-icon.png

docs/site/                          GitHub Pages product page
└── favicon.svg                     copy of the adaptive master; also update its theme-color
```

- **In the app,** `src/components/Brand.tsx` draws the approved outlined lockup and symbol as
  inline SVG, not as live text. `src/routes/__root.tsx` keeps linking the served favicon files.
- **GitHub social preview** is a repository setting. The owner uploads the approved PNG in GitHub
  Settings; changing the file in the repository does not update it.
- **Apple touch icon:** an opaque 180 × 180 PNG on the application icon container, in the
  eventual asset scope.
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

  No single target colour reaches 3:1 on all four, so the ICO needs either an opaque tile (the
  application icon container) or a contrasting keyline. The choice stays pending until the
  artwork is evaluated.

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

## 11. Accessibility, similarity review and licences

### Accessibility

- Inline SVG in the app is `aria-hidden="true"` inside a link with an accessible name. The
  existing header link name is "Popup home".
- Standalone SVG files carry `role="img"` and `<title>Popup</title>`.
- The logo conveys no information by colour. It is static; any future animation must respect
  reduced-motion settings.
- The header logo link has visible hover and focus states using the Sapphire focus token.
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
- **Re-verify** the licence from the release actually downloaded at implementation time.
  Installing the npm package is a dependency change and needs approval.

## 12. Approval records (new in 1.1)

Master artwork is approved before any raster or served copy is generated.

| Version | Date | Approver | Master files (path, SHA-256) | Tests (§10) | Similarity review | Notes                   |
| ------- | ---- | -------- | ---------------------------- | ----------- | ----------------- | ----------------------- |
| —       | —    | —        | —                            | —           | —                 | No artwork approved yet |

Final geometry (angles, proportions, radii, displacement, `S`, clear space, lockup ratio, minimum
sizes) is recorded here on approval.

### Asset register (new in 1.2)

Every served or derived asset is listed against the master it comes from. A row is added when an
asset is produced from an approved master and updated whenever either side changes.

| Derived or served asset | Canonical master | Master SHA-256 | Derived SHA-256 | Generation method | Tool and version | Date |
| ----------------------- | ---------------- | -------------- | --------------- | ----------------- | ---------------- | ---- |
| —                       | —                | —              | —               | —                 | —                | —    |

Covered paths, once produced:

- `public/favicon.svg`, `public/favicon.ico` and `public/apple-touch-icon.png`;
- `docs/site/favicon.svg`;
- `docs/branding/popup-banner.svg`;
- `docs/branding/popup-social-preview.svg` and `.png`, plus the upload date of the GitHub social
  preview;
- the inline SVG in `src/components/Brand.tsx`, recorded by its source master and path data rather
  than a file checksum.

## 13. Asset generation requirements (new in 1.1)

- SVG is canonical. Production artwork uses outlined vector paths only: no `<text>`, no font
  references, no embedded rasters, no scripts, no external references. A `viewBox` on every file;
  transparency preserved except where §8 requires an opaque tile.
- Raster files (`.ico`, `.png`) are generated only from approved masters, by a recorded tool and
  version. SHA-256 checksums of masters and outputs go in §12.
- Optimisation must not change appearance. Compare renders before and after.
- **Tools available today:**
  - The Chromium bundled with Playwright can render SVG to PNG.
  - No font-outlining tool (fontTools, opentype.js), SVG rasteriser (sharp, resvg) or ICO packer
    (Pillow) is installed.
  - Outlines and `.ico` therefore need either an approved tool installation or outlined vectors
    supplied by the designer.
  - **No tools are installed during this phase.**
- Impeccable is read-only guidance. Its engine, launcher, hooks, browser scripts, `shot` and
  `font-fetch` stay outside the approved security scope.

### Consistency verification (new in 1.2)

This procedure keeps the application, the documentation and the public assets from drifting
apart. It is run by hand; no generation or verification script is introduced in this phase.

1. Before any change that touches a branding asset, and before release, recompute the SHA-256 of
   each master and each derived asset listed in the §12 register.
2. Every hash must match its register entry. A served SVG copy must be byte-identical to its
   master, unless the register records an optimisation step and its tool.
3. The inline SVG in `src/components/Brand.tsx` must use the master's path data. Its colours come
   from semantic tokens or `currentColor` (§5).
4. Any mismatch is drift. Either restore the asset from its master, or record a newly approved
   master in §12 first.
5. Record the date, the result and the person who ran the check as a note in §12.

## 14. Acceptance criteria

The final logo is accepted only when:

- [ ] The letter P is recognisable.
- [ ] The shift is deliberate and coherent, and survives in greyscale (§10.2).
- [ ] The symbol has an identity independent of the wordmark.
- [ ] It is recognisable at 16 × 16 px (§10.3).
- [ ] Light and dark variants are equally polished and meet the §10.4 contrast results.
- [ ] Monochrome variants preserve the full concept (§10.1).
- [ ] The favicon is legible on light and dark browser chrome (§8).
- [ ] The wordmark is optically balanced and outlined.
- [ ] It follows Platinum & Sapphire with no prohibited effect (§9).
- [ ] No copy or imagery implies trading, advice or financial promises (§1).
- [ ] The similarity review is recorded (§11).
- [ ] All production assets come from approved vector masters with recorded checksums (§12, §13).
- [ ] The asset register is complete and the consistency verification passes (§12, §13).
- [ ] Inline application SVG uses semantic tokens or `currentColor` (§5).
- [ ] The owner has explicitly approved the final design (§12).

## 15. Implementation boundaries

- Brand work stays isolated from trading strategies, market scanning, ranking and scoring,
  execution, risk management, the database and external financial integrations.
- No existing asset (`public/favicon.*`, `docs/site/favicon.svg`, `docs/branding/*`,
  `src/components/Brand.tsx`, the brand CSS or tokens) is replaced before final approval.
- Typography and colour token changes in the application are a design-foundations task
  (DESIGN.md), sequenced separately from logo production.

## 16. Open artwork decisions

1. Final geometry: reveal-cut position, tilt angle, displacement, stem width `S`.
2. Whether a small-size symbol is needed.
3. ICO fallback treatment: opaque tile or keyline, decided after the artwork is evaluated.
4. Tile colour and radius for the application icon container (the Apple touch icon, and the ICO
   if a tile is chosen).
5. Lockup ratio, gap, alignment and minimum width; wordmark typography metrics.
6. Redrawn README banner and social preview: layout and copy (§1).
7. How outlines and the `.ico` are produced: an approved tool or designer-supplied vectors.

## 17. Principle

**Precision over decoration. Recognition over complexity. Identity over imitation. Clarity over
spectacle.**

## Changelog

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
