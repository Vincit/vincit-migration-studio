# M27 Fill the Field List: test cases

Spec: `specs/046-fill-field-list.md`. Code: `packages/ai-harness/src/jobs.ts` (fill-field-list), `packages/studio-model/src/fill.ts`, `proposal.ts` (unverified scoring), `apps/mapping-studio/src/stages/TablesStage.tsx`, `prompts/fill-field-list.md`.

| ID | Proves |
|---|---|
| M27-01 to M27-03 | The request is the Field List with ids and no data; chunks |
| M27-04 to M27-08 | Answers become items, bad answers refused, chunks merge, table list derived, sheet rows filled |
| M27-09 to M27-12 | Confidence without loaded tables, red only when a known structure lacks the field, dictionary check, constants and derived are grey |
| M27-13, M27-14 | Harness checks and guided retry |
| e2e `tables-stage.spec.ts` (Fill the Field List) | Preview, fill, derived table list, download, failure then continue (bridge faked) |

Real run on the Fixed Asset Field List (192 fields): 72 fields same source as the manual mapping, 86 both none, 17 different, 4 where only the manual mapping has a source, 13 where only Claude has one.
