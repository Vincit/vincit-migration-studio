# SPEC-041 Propose mapping with confidence

Design: `docs/superpowers/specs/2026-11-24-target-first-mapping-design.md`. Milestone M22. Builds on SPEC-038 to SPEC-040.

## Objective
Propose where each target field comes from, with a green, yellow, red or "no source" confidence worked out locally from evidence. Claude (structure only) or an uploaded file supplies the proposal. The proposal is advice: nothing is mapped until applied, and applied rows stay "needs review" until approved.

## Functional Requirements
1. Job `propose-mapping` (SPEC-038 harness): input is target sheets and fields plus the loaded source tables and fields (names, types, lengths, descriptions, keys). Never rows. Output items: sheet, field, kind (`direct`, `combine`, `constant`, `lookup`, `none`), sources, rationale, optional note and citations.
2. Mechanical checks with guided retry: every target field answered once, named sources exist in what was sent, `none` has no sources, `direct` has exactly one.
3. Confidence (`scoreProposal`): source exists in the structure 0.35, types fit 0.20, length fits 0.10, names or descriptions overlap 0.20, the table list names the table for this sheet 0.10, a source is cited 0.05. Green needs 0.8 or more, a single direct source that exists. Yellow 0.5 or more. Red below. `none` is "no source". Combine, constant and lookup are never green and are not applied automatically. Reasons are listed per item.
4. Apply: direct proposals in chosen bands become `needsReview` mappings. Existing mappings are never overwritten. Approve: the proposal's `needsReview` mappings in a band become `mapped`.
5. Proposal is saved with the project (optional field).
6. Map stage panel: show what will be sent, send, upload a proposal `.json` on screen, band counts with colour and label, bulk Apply green, Apply yellow for review, Approve applied green, Download JSON, per-band list with reasons.

## Acceptance Criteria
- AC-1 Same name and type is green; a weak match is not; no source is "no source".
- AC-2 Nothing is mapped until applied; applied rows need approval; no overwrite.
- AC-3 The request contains no row value and passes the harness payload check.
- AC-4 A broken file or answer is refused with a message.
- AC-5 Works with the bridge off (upload).

Out of scope: Excel round trip and editing in Excel (M23), learning from approvals (M24), building combine/lookup mappings automatically.

Tests: `tests/milestones/m22-propose-mapping`, `apps/mapping-studio/e2e/proposal.spec.ts`.
