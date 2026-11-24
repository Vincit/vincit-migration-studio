# M23 Mapping sheet in Excel: test cases

Spec: `specs/042-mapping-sheet.md`. Code: `packages/studio-model/src/mapping-sheet.ts`, `apps/mapping-studio/src/stages/ProposalPanel.tsx`, `lib/files.ts` (`readMappingSheetFile`).

| ID | Proves |
|---|---|
| M23-01 to M23-03 | Export: one row per target field, filled from a proposal or the existing mapping, blank otherwise |
| M23-04 to M23-08 | Reading back: filled rows only, combine from commas, Kind and loose headers, bad rows reported with reasons, non-sheet refused |
| M23-09 | Excel round trip |
| M23-10 | An edited sheet applies like any proposal |
| e2e `proposal.spec.ts` | Download as Excel, upload a filled copy, warnings shown, apply everything, refusal |

The e2e tests block the Claude bridge port, so they pass whether or not the bridge is running.
