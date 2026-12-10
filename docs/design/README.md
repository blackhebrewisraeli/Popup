# Design system reference

The approved specification is [DESIGN.md](../../DESIGN.md). This folder holds its reference files.
None of them changes production behaviour.

| File                                                                     | What it is                                                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [tokens.css](tokens.css)                                                 | Semantic light and dark tokens in OKLCH: the approved reference. `src/tokens.css` is its production copy |
| [token-migration-baseline.md](token-migration-baseline.md)               | What the token audit allows beyond the approved tokens, the removed legacy tokens, deferred work         |
| [token-reference.md](token-reference.md)                                 | Every token's role, light and dark value, and review-prototype consumers                                 |
| [component-state-matrix.md](component-state-matrix.md)                   | Components, variants, states, state tokens, keyboard and responsive rules                                |
| [responsive-accessibility-matrix.md](responsive-accessibility-matrix.md) | Acceptance matrix for the implementation, with the review prototype's status                             |
| [legacy-role-map.md](legacy-role-map.md)                                 | Map from today's visual roles to the approved ones                                                       |
| [implementation-plan.md](implementation-plan.md)                         | Staged redesign plan, the timestamp precision decision and the pending acceptance gates                  |

## Provenance

- **Review package:** Phase 04/05 design-system review package, revision 0.10.2 (specification
  closure), prepared from baseline `f63f4be2a8839783b52f1c220b1704ac4509b261`.
- **Archive:** `Popup-Phase-04-Design-System-Review-r4.zip`, 3,966,031 bytes, 65 files.
  SHA-256 `66979143c9a2fa3f7772760d7f13d6e2d3b69bd4fadd5e560a59e2fe124019ad`, verified
  independently by the reviewer and again before adoption.
- **Approval:** on 2026-12-09 the independent reviewer accepted the package for adoption, including
  its archive and token-audit verification, and the owner authorized Stage 0.
- **Kept outside the repository:** the owner retains the archive unchanged. It holds the
  interactive review prototype with synthetic data, 36 screenshots, the verification scripts and
  their outputs, the validation report and the full changelog. None of these is committed.

### Changes made at adoption

Every token value, decision and threshold is as in the archive. Only these edits were made:

- `DESIGN.proposed.md` became [DESIGN.md](../../DESIGN.md), with approved metadata and status.
- The timestamp precision decision was added: DESIGN.md §4, the
  [implementation plan](implementation-plan.md#timestamp-precision-decision), and the recorded-time
  rows of the component and acceptance matrices.
- The pending acceptance gates were listed: DESIGN.md §8, the
  [implementation plan](implementation-plan.md#pending-acceptance-gates), and two new "Not run"
  rows in the acceptance matrix (theme synchronization across tabs, real-browser favicon checks).
- The implementation plan records the Stage 0 status.
- References to files that stay in the archive (prototype, screenshots, checks, validation report,
  changelog) now point here. `tokens.css` changed only in its header comment.

### Revision history

| Revision | Archive       | Summary                                                                                                                                                                      |
| -------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.9      | first package | First proposal with a static specimen                                                                                                                                        |
| 0.10     | r2            | Review corrections: 129 tokens and their reference, destructive-action tokens, success and error as literals, interactive prototype, DESIGN.md tracked before implementation |
| 0.10.1   | r3            | Execution-time UTC disclosure, compact landscape header, light `--positive` `#18794E` → `#0D7348`                                                                            |
| 0.10.2   | r4            | One recorded-time disclosure for every time outside technical details; touch at 768px and wider verified; specification closure                                              |
| Adoption | —             | Approved and tracked on 2026-12-09, with the timestamp precision decision                                                                                                    |
