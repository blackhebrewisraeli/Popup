# Popup product page

The standalone product overview lives in [`site/`](site/) and is published at
<https://blackhebrewisraeli.github.io/Popup/>. It complements the hosted application; it does not
replace the TanStack workspace or host the research tooling.

## Deployment

**Live since 13 November 2026.** The first deployment ran from the #167 merge (`cba3d86`) in
workflow run [43449416349](https://github.com/blackhebrewisraeli/Popup/actions/runs/43449416349).
The served `index.html` and `styles.css` matched `docs/site` on `main` byte for byte.

- Pages source: **GitHub Actions** (**Settings → Pages → Build and deployment**).
- The [Popup product page workflow](../.github/workflows/pages.yml) deploys on pushes to `main`
  that change `docs/site/**` or the workflow. To redeploy without a change, run
  **Actions → Popup product page → Run workflow** on `main`.
- Each run attempt uploads its own artifact, `github-pages-<run id>-<attempt>`, and deploys that
  name, so **Re-run failed jobs** works too. Before this, every attempt of a run used
  `github-pages`, and a re-run failed because deploy-pages found more than one artifact with that
  name.
- After each deployment, check the published page as described in [Preview](#preview).

The two links are kept apart. The application itself is <https://popup-signals.vercel.app>: the
README labels it **Open the app ↗** and shows its host, and the page's primary button has the same
label. This page is labeled **Product page** (overview only) in the README. The repository Website
field points to this page (checked 12 December 2026).

Only `docs/site` is uploaded. The workflow does not publish the rest of `docs`, raw market data,
research stores, account data, or application environment variables. It installs no dependencies
and runs no application build. No custom domain, analytics, campaign, or trading integration is added.

## Preview

From the repository root:

```bash
python3 -m http.server 4173 --directory docs/site
```

Open `http://localhost:4173`. Check 320 px to wide desktop widths, keyboard navigation, the skip
link, both light and dark system themes, reduced motion, and a doubled browser text size. The page
has no JavaScript and makes no request outside its own folder.

## Design

The page shares the application's visual identity ([DESIGN.md](../DESIGN.md)): Platinum & Sapphire
colour roles, Sharp Precision geometry (2 px controls, 4 px panels, borders instead of shadows),
Geist and Geist Mono, the R3 lockup, a 2 px Sapphire focus ring, and colour-only hover feedback
that reduced motion removes. It stays an editorial overview with a larger headline; its workflow
panel is a labeled illustration, not a picture of the application. It follows the reader's system
colour scheme, because it has no theme switch.

- **Tokens.** `site/styles.css` starts with copies of the approved values from
  [design/tokens.css](design/tokens.css) under the same names: light in `:root`, dark in a
  `prefers-color-scheme: dark` block. The design token audit (`scripts/designTokens.ts`, run by
  `npm test`) fails if a copy differs from the reference, if the file declares any other custom
  property or uses a token it did not copy, or if it contains a colour literal. Copy a token into
  both blocks (dark only where the reference has a dark value) before using it.
- **Fonts.** `site/fonts/` holds byte-identical copies of `public/fonts/geist/`: the two variable
  WOFF2 files and `OFL.txt`, which the licence requires alongside them. After a font update, copy
  them again and check from the repository root; no output means no drift:

  ```sh
  for f in Geist-Variable.woff2 GeistMono-Variable.woff2 OFL.txt; do
    cmp -s "public/fonts/geist/$f" "docs/site/fonts/$f" || echo "drift: $f"
  done
  ```

## Historical screenshots

[`screenshots/`](screenshots/) holds two captures of the real application from a local development
build of `main` at `cba3d86`: dark theme, 1280 px viewport at 2× scale, cropped only. Both show the
interface before the redesign (Coral, DM Sans) and views that no longer exist, so neither is
current product presentation. The README stopped showing `research-example-scan.png` in
[#234](https://github.com/blackhebrewisraeli/Popup/pull/234), which also removed the signed-out
example scan. `paper-desk-order-ticket.png` stopped being shown earlier: the Paper Desk was paused
in [#207](https://github.com/blackhebrewisraeli/Popup/pull/207). Neither the README nor the product
page shows an application screenshot. Both files are kept as historical evidence of what was
shown at the time.

| File                          | View                                                                  | Data shown                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `research-example-scan.png`   | The signed-out page's **Example scan**                                | The app's built-in synthetic readings (`DEMO1`–`DEMO5` in `LandingPage.tsx`), labeled _Illustrative_ and _Synthetic_ in the interface                            |
| `paper-desk-order-ticket.png` | Paper Desk with the order ticket open (historical, not in the README) | The dev-only `?devAuth=1` preview user, the app's own **Sample data** mode, a fresh paper account, and $2,500 typed into the ticket. The order was not submitted |

**Isolation.** The dev server ran with its Supabase URL pointed at an unused local port. The
capture browser answered its database reads with empty lists, which is what puts the app in Sample
data mode, and blocked Binance, TradingView, and analytics requests. Nothing reached production. No
account, credential, balance, execution history, or scan artifact was involved.

**Limitations.**

- The signed-in Research scan needs market candles from Binance or a private TradingView import.
  Neither is synthetic, so the README shows the built-in example. It uses the same model, setup
  rules, and condition list as Research.
- A populated paper ledger needs fills that the server accepts against fresh `assets_status`
  quotes. The isolated preview has none, so the image shows an unsubmitted order. With market data
  blocked, the Paper Desk chart has no candles; the crop ends above it.

Never edit the figures in these files. A future current screenshot needs a real capture of the
redesigned application with clearly labeled synthetic fixtures, kept apart from this folder.

## GitHub Social Preview

[`branding/popup-social-preview.png`](branding/popup-social-preview.png) is the 1280 × 640
repository card, rendered opaque from
[`branding/popup-social-preview.svg`](branding/popup-social-preview.svg). Both use the approved R3
lockup and the approved brand copy, with every letter outlined: there is no live text to edit.
Redrawn on 1 December 2026 in the Platinum & Sapphire palette. On 12 December 2026 the repository
used a custom image; whether it is this file is checked by the owner in GitHub settings.

To publish it, the owner opens **Settings → General → Social preview → Edit → Upload an image…**
and uploads `docs/branding/popup-social-preview.png`. Changing the copy means outlining new text
with the approved tooling and re-rendering the PNG at exactly 1280 × 640, then recording both
checksums ([BRAND.md](branding/BRAND.md) §12, §13).

## Editing

- `site/index.html`: product copy, semantic structure, links, and metadata.
- `site/styles.css`: copied design tokens (see [Design](#design)) and responsive layout.
- `site/fonts/`: copies of the self-hosted Geist fonts and their licence (see [Design](#design)).
- `site/favicon.svg`: the approved adaptive favicon, a byte-identical copy of
  `branding/icons/favicon.svg`.
- `site/popup-social-preview.png`: byte-identical copy of `branding/popup-social-preview.png`, the
  page's `og:image` (absolute URL, 1280 × 640, with alt text). Replace it from the master after a
  new Social Preview is approved; never edit the copy.
- `site/popup-lockup-light.svg` and `site/popup-lockup-dark.svg`: byte-identical copies of the
  approved outlined lockups in `branding/logo/`, used in the header and footer and chosen by the
  reader's colour scheme. Never edit the copies; replace them from the masters (see
  [BRAND.md](branding/BRAND.md) §13).
- `branding/popup-banner.svg`: repository README banner (approved lockup and copy, outlined), not
  part of the Pages artifact.
- `branding/popup-social-preview.svg` and `.png`: GitHub Social Preview source and upload file.
- `screenshots/*.png`: README product images and one historical capture, documented above.

Keep public copy aligned with [product status](PRODUCT_STATUS.md). All workflow illustrations must
stay visibly labeled; do not invent prices, model results, performance statistics, or screenshots.
