# M21 Import ECC structures: test cases

Spec: `specs/040-import-ecc-structures.md`. Code: `packages/file-import/src/text-dictionary.ts`, `packages/studio-model/src/table-verify.ts`, `apps/mapping-studio/src/stages/SourcesStage.tsx`, `TablesStage.tsx`.

| ID | Proves |
|---|---|
| M21-01 to M21-04 | DD03T and DD02T texts read, refused when malformed, applied only to loaded tables and fields |
| M21-05 to M21-08 | Verification: unchecked without structure, header-only file, dictionary for unloaded tables, case-insensitive |
| e2e `tables-stage.spec.ts` (Import structures) | Checklist on Sources, header-only upload counts as loaded, descriptions upload, Tables stage shows Verified |
