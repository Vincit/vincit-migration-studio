# M24 Learning memory: test cases

Spec: `specs/043-learning-memory.md`. Code: `packages/studio-model/src/memory.ts`, `apps/mapping-studio/src/memory.tsx`, `workspace.tsx` (readMemory, writeMemory), `stages/ProposalPanel.tsx`.

| ID | Proves |
|---|---|
| M24-01 to M24-04 | Learning: approved only, repeats raise the count, general layer has no Z or Y names, notes or values, constants never recorded |
| M24-05 to M24-08 | Suggestions: exact and customer first, same field elsewhere, other customer sees the general layer, proposal from memory only with existing sources |
| M24-09, M24-10 | Memory raises confidence with a reason, graph of target and source nodes |
| M24-11 | Memory file round trip, garbage refused |
| e2e `proposal.spec.ts` (Learning memory) | Remember approved mappings, counts, start a proposal from memory |
