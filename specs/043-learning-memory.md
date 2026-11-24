# SPEC-043 Learning memory

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M24. Builds on SPEC-041 and SPEC-042.

## Objective
What the user approves is remembered and helps the next mapping, for the same entity and for others: which source feeds a target field, and the layouts used (such as a date format). Plain files, read into a graph in memory. Two layers keep customer detail apart from general SAP knowledge.

## Model
- `MemoryStore` (JSON, versioned): `layer` customer or general, and decisions: entity, sheet, field, kind (`direct`, `combine`, `lookup`), sources (table and field names), count, last approved, optional date format, optional routine settings that are layouts, and (customer layer only) a note.
- Graph (`buildGraph`): target field nodes, source field nodes, edges weighted by approvals. Built on load, not stored.

## Functional Requirements
1. Learn (`learnFromProject`): every approved (`mapped`) mapping with a source is recorded. The same decision approved again raises its count. Constants and JavaScript are never recorded. Lookups are recorded as "this field uses a lookup from that source", never the entries.
2. General layer: the same decisions without notes, and without anything in the customer namespace: target fields, source fields or tables starting with Z or Y. It holds no row values, constants, lookup entries or customer name.
3. Files: the general layer in the workspace folder at `_memory/memory.json`; the customer layer at `<customer>/memory.json`. Classic mode keeps both in this browser. The `_memory` folder is not treated as a customer. A file that cannot be read is ignored.
4. Suggestions (`suggestFromMemory`): customer layer first, then general; an exact sheet and field match before the same field name elsewhere; then most approvals.
5. Confidence: a decision approved before with the same sources adds up to 0.15 (capped at 1) and the reason says how often and from which layer.
6. Proposal from memory (`proposalFromMemory`): no Claude needed. For each target field with a remembered decision whose sources exist in the loaded tables. Others stay unanswered.
7. Screen (Map, Proposed mapping): Remember approved mappings, Suggest from memory, and a line with the counts of decisions, nodes and links. Marking a snapshot Approved also remembers.

## Acceptance Criteria
- AC-1 Only approved mappings are recorded; repeats raise the count.
- AC-2 The general layer contains no Z or Y names, notes, constants or row values.
- AC-3 Another customer gets suggestions from the general layer alone.
- AC-4 A second entity with the same field names gets suggestions.
- AC-5 Memory raises confidence and says why.
- AC-6 A broken memory file is ignored, never a crash.

Out of scope: forgetting or editing single decisions in the screen, merging memories from several workspaces, learning from the rejected proposals.

Tests: `tests/milestones/m24-learning-memory`, `apps/mapping-studio/e2e/proposal.spec.ts`.
