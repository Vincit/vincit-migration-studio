# SPEC-044 Styled Excel sheets

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M25. Replaces the plain look of the downloads in SPEC-039 and SPEC-042.

## Objective
The mapping sheet and the table list look like the SAP migration template, not a bare grid, and show where to type. The app writes the file itself (Claude only proposes the content), so the result is always a valid xlsx.

## Functional Requirements
1. `toStyledXlsx` (file-export): a title band (blue as in the template, white bold italic), a small subtitle line, a bordered header row, wide wrapped columns, the header frozen, a filter, no grid lines. Every value stays text.
2. Column kinds: `band` (pale blue, bold), `info` (plain), `key` (grey, bold), `input` (pale yellow with an amber header), `confidence` (green, yellow, red or grey from the text).
3. Mapping sheet: Table, Field, Kind, Note are yellow; Sheet Name is the band; Target Field is the grey key; Confidence is coloured. A Read me sheet and the Source tables sheet are included.
4. Table list: same look, wide columns, Category as band, Table as key.
5. Reading: the title band moves the header down, so uploads look for the header on rows 3, 1, 2 and 4. A file saved by this app, edited in Excel, reads back.

## Acceptance Criteria
- AC-1 Title band, widths, frozen header, filter and kind colours are in the file.
- AC-2 Confidence text maps to the right colour.
- AC-3 Both downloads upload back unchanged.
- AC-4 Text with `&` and `<` survives.

Out of scope: copying the template's own cell styles, colouring by sheet group, data validation lists for Kind.

Tests: `tests/milestones/m25-styled-sheets`, `apps/mapping-studio/e2e/proposal.spec.ts`, `tables-stage.spec.ts`.
