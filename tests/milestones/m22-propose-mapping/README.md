# M22 Propose mapping: test cases

Spec: `specs/041-propose-mapping.md`. Code: `packages/studio-model/src/proposal.ts`, `packages/ai-harness/src/jobs.ts` (propose-mapping), `apps/mapping-studio/src/stages/ProposalPanel.tsx`, `prompts/propose-mapping.md`.

| ID | Proves |
|---|---|
| M22-01 to M22-05 | Confidence from evidence: green, red for unknown source, never green for combine, unknown target red, counts with unanswered |
| M22-06 to M22-08 | Apply makes needsReview mappings, approve makes them mapped, no overwrite, nothing mapped until applied |
| M22-09 to M22-12 | Request is structure only, validated files and answers, saved with the project |
| M22-13, M22-14 | Harness checks and guided retry with feedback |
| e2e `proposal.spec.ts` | Upload on screen, band counts, apply and approve green, download, broken file refused |
