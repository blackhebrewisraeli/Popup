## Popup architecture

- Use the owner-gated workspace routes for Research (`/`) and Journal (`/account`). The public
  product overview is a separate GitHub Pages site.
- Read public `assets_status` through the existing browser client and React Query, with ordered pagination.
- Keep sample assets separate from live query data and label previews explicitly; invented prices must never be represented as live market data.
- Define all visual colors in global semantic CSS tokens; signal colors must remain consistent across every view.

## Project handoff

- Use code and configuration for implementation facts and dated provider evidence for deployment facts.
  [Product status](PRODUCT_STATUS.md) summarizes the current capabilities and verified operating state.
- Use [Product](../PRODUCT.md) for approved product boundaries, [Architecture](../ARCHITECTURE.md)
  for implementation structure, [Design](../DESIGN.md) and [Brand](branding/BRAND.md) for the frozen
  specifications, and [Release](RELEASE.md) for database releases and rollback.
- Use frozen specifications, reports and provenance records for research conclusions. Preserve
  historical identifiers and evidence. Treat archived plans as records of their original scope.
- Read [the agent journal](AGENT_JOURNAL.md) before starting a task. Check GitHub for current status
  and leave a short, sanitized handoff after meaningful changes.
