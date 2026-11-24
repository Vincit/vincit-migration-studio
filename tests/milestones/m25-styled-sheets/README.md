# M25 Styled Excel sheets: test cases

Spec: `specs/044-styled-sheets.md`. Code: `packages/file-export/src/styled-xlsx.ts`, `apps/mapping-studio/src/lib/sheets.ts`.

| ID | Proves |
|---|---|
| M25-01 | Title band, widths, frozen header, filter, merged title |
| M25-02 | Column kind and confidence colours |
| M25-03 | Reads back with the header on row 3; `&` and `<` kept |
| M25-04, M25-05 | Several sheets with unique names; no title puts the header on row 1 |
| e2e `proposal.spec.ts`, `tables-stage.spec.ts` | The downloaded mapping sheet and table list upload back unchanged |
