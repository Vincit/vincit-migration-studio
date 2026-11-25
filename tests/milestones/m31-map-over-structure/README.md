# M31 Map over structure-only tables

Design: `docs/superpowers/specs/2026-11-25-map-and-source-files-design.md`, Part A. Includes the M30 review fixes.

| Statement | Covered by |
|---|---|
| A new structure never relabels the structure-built tables | `M30-16` |
| Rebuilding never drops a mapping unless the user confirms; the removals are listed | `M30-17`, `M31-07`; e2e "pre-fill again ... asks before removing" |
| Near-miss answers are at most yellow and say Claude chose them; waiting rows are counted apart | `M30-18`, `M30-19` |
| Source tables follow the structure at once; pre-fill is a separate, optional step | `M31-05`, `M31-06`; e2e "pre-fill is optional" |
| Candidate source fields for an unmapped target, never for a mapped one | `M31-01` to `M31-04`; e2e "an unmapped target offers suggested sources" |
| Both Map views list the tables; no data blocks mapping; waiting tables shown | e2e "both Map views", "tables without a structure are listed as waiting" |
| Review fixes: waiting rows are `na` in the Map, a refused rebuild still updates tables that lose nothing and says so in Map, finalizing builds tables, confirmed joins and row generation are listed before removal, `viaGap` cleared on user edits, candidate words (camelCase, small words) | `M31-08` to `M31-14`; e2e "the Map says when tables were not updated" |
| The gap preview is cleared when the request changes; no-op preview explains itself | StructureStage logic (no automated test; keyed on the request JSON) |

Run: `npx vitest run tests/milestones/m31-map-over-structure tests/milestones/m30-generated-mapping` and `npx playwright test map-over-structure structure-stage --project chromium` from `apps/mapping-studio`.
