# M20 Find source tables: test cases

Spec: `specs/039-find-source-tables.md`. Code: `packages/studio-model/src/table-plan.ts`, `apps/mapping-studio/src/stages/TablesStage.tsx`, `lib/bridge.ts`, `components/UploadZone.tsx`.

| ID | Proves |
|---|---|
| M20-01 to M20-03 | New stage order, Tables status, Tables never blocks Ready |
| M20-04 to M20-08 | Table list file: sample sheet shape, errors, Excel and JSON round trips, missing tables |
| M20-09, M20-10 | Saved with the project; old projects load |
| M20-11, M20-12 | Request is structure only; Claude's answer becomes a proposed plan or is refused |
| e2e `tables-stage.spec.ts` | Stepper order, needs-target message, upload on screen, accept, download, bridge-off message, bad file |

Real Claude call (manual): start `npm run bridge` and `npm run dev`, load a target, open Tables, Show what will be sent, then Find source tables with Claude.
