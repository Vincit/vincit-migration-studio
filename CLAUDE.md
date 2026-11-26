# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current State

M0 (tooling, docs), M1 (`packages/mapping-core`), M2 (`packages/file-import`, `packages/profiler`) and M3 (`packages/relationships`, `packages/target-parser`) M4 (`packages/transformation-engine`) and M5 (`packages/routine-library`, `packages/js-sandbox`) and M6 (`packages/test-engine`) and M7 (`packages/studio-model`, `apps/mapping-studio`) and M8 (snapshots, `packages/file-export`, `packages/local-run`, golden scenario) are done. and M9 (container, `container/`, `npm run e2e:container`) are done. M10 (project library in the browser, Visual Mapper shows all sources) is done. M11 (two-panel mapper replacing the node-graph Visual Mapper, Fresh start button) is done; its `packages/mapping-suggest` was removed later. M12 (`packages/workspace-files`, customer home, business objects) is done; M13 (OneDrive folder: `lib/folder-store.ts`, input copies, rows re-attached, conflict dialog) is done; M14 (outputs saved to the object's output/ folder, card shows last output) is done. M19 to M27 (CLI bridge, table finding, structures, proposals, sheets, memory, fill the Field List) are done and on `main`; M28 (Source suggestions step: inline edit, corrections upload, finalize) is done on `milestone/m28-source-suggestions`; M29 (Source structure step: structure upload with alias columns, received/missing, saved column templates) is done on `milestone/m29-source-structure`; M30 (Generated mapping: datasets from structure with no rows, suggestions scored and applied for review, Claude only for near-misses) is done on `milestone/m30-generated-mapping`; M31 (Map over structure-only tables: source tables follow the structure at once, optional pre-fill that never drops mappings unasked, candidate sources) is done on `milestone/m31-map-over-structure`; M32 (Map before Source files; files attach to structure-built tables by column name with a report) is done on `milestone/m32-source-files`; M33 (Test and full run wait only for tables a mapping reads; joins refresh on attach) is done on `milestone/m33-run-on-attached-data`; M34 (Map chat: fixed `map-assist` job, validated change cards, Apply/Skip/Apply all) is done on `milestone/m34-map-chat`; M35 (chat history saved with the project, undo) is done on `milestone/m35-chat-history`; M36 (bridge status light with Start and Restart through the dev server, `apps/mapping-studio/bridge-plugin.mjs`, `apps/cli-bridge/src/control.ts`) is done on `milestone/m36-bridge-status`; M37 (polish: second sheet waits, chat Cancel reaches the bridge, undo for rebuild) is done on `milestone/m37-polish`. M16 and M17 (AI suggestions, structure pairing) were built and then removed on `milestone/remove-suggestions` to be redesigned (last version with them: commit `78677c0`); conflicts, delete with undo and Hard-code stay. Classic single-project mode is `/?legacy=1` (the e2e helpers use it). The sandbox tests need no extra setup (QuickJS WASM ships with the npm package). Milestone plan: `docs/MILESTONES.md`. Agent rules: `AGENTS.md`. Model decisions: `docs/ARCHITECTURE.md` section 14.

## Commands

```bash
npm test                 # vitest run (tests/** and packages/*/test/**)
npx vitest run tests/milestones/m0-setup/m0-setup.test.ts   # single file
npx vitest run -t "M0-02"                                   # single test by name
npm run typecheck        # tsc for tests, every package (no DOM/Node types in core packages) and the app
npm run dev              # start the app on http://127.0.0.1:5173
npm run build            # type-check and build the app
npm run e2e              # Playwright browser tests (Chromium; starts the dev server)
npx playwright test -g "lookup" --project chromium   # one e2e test by name (run from apps/mapping-studio)
npm run lint             # eslint
npm run coverage         # v8 coverage
```

## Milestone Workflow

One branch per milestone (`milestone/mN-name`). Merge to `main` only after tests pass. Test cases for each milestone live in `tests/milestones/<mN-name>/` (with a README). Playwright for web milestones. No git remote yet; do not push. A separate Python tracker is at `../milestone-tracker/` (outside Git): update item statuses as work completes.

Sample fixtures (Profit Center): `test-data/profit-center/{input,target}/`. CSV headers are display names. Dictionary fields are matched by column order after skipping `.INCLUDE` placeholders (CEPC_BUKRS: 12 dictionary rows, 10 real fields, 10 CSV columns).

## What the Product Is

Migration Mapping Studio: local-first app for data migration consultants. Load CSV/XLSX sources, define target structures, map fields with routines/constants/lookups/conditions (sandboxed JS as escape hatch), test and preview in-app, trace lineage, save named snapshots, run full datasets, export CSV/XLSX. Reference scenario: SAP ECC Profit Center → S/4HANA (targets: Profit Center, Company Codes, Translation). Engine must stay generic — no Profit-Center-specific logic.

## Source-of-Truth Order (docs/DEVELOPMENT_WORKFLOW.md)

1. Approved spec in `specs/`
2. `docs/ARCHITECTURE.md`
3. `docs/PRODUCT_DECISIONS.md`
4. `PRD.md`
5. Existing interfaces and tests

Implement only the requested spec scope. Specs should contain: objective, inputs, outputs, dependencies, functional reqs, acceptance criteria, fixtures, error behavior, test command, out-of-scope, DoD.

## Architecture Rules (big picture)

- **Canonical mapping model is the center.** Technology-independent. No dependency on React, React Flow, Power Apps, AI provider, or a DB technology.
- **Layering:** import adapters (CSV/XLSX) → source model → profiler/relationships → canonical mapping model (+ routines, lookups, conditions) → transformation engine → target datasets + diagnostics + lineage → test/validate/export. File formats are adapters only, not internal representation.
- **Planned packages** (`packages/`): `mapping-core` (types/contracts), `file-import`, `profiler`, `transformation-engine`, `routine-library`, `test-engine`. App lives in `apps/mapping-studio/`. Core packages must never import from the app.
- **UI owns no business logic.** An approved mapping must be executable without React Flow initialized. React Flow is visualization only (lineage, relationships, routine chains), not the serialization format. Mapping Table is the primary UX.
- **Deterministic execution:** same sources + snapshot + routines → same output. Exception: UUID v4 routine.
- **Targets are multi-structure** (one source object may produce several target tables).
- **Transformation preference order:** direct → constant → built-in routine → lookup → conditional → shared routine → custom JS.
- **Custom JS must be sandboxed:** no filesystem, network, process, OS, or credential access.
- **AI proposes, humans approve.** Runtime never depends on AI.
- **Diagnostics contract:** severity, error code, message, dataset, source row/field/value, target structure/field, mapping ID, routine ID, technical details (not all required each time).
- **Later layers (SharePoint, Power Automate, PCF/Power Apps)** must execute existing approved mappings, never add mapping semantics or run row-by-row transforms.

## Do Not Silently Change

Canonical source/target model, mapping semantics, routine contract, snapshot semantics, execution semantics. If a spec forces a change: explain why, list affected components, update architecture docs and impacted specs, add compatibility handling.

## Conventions

- Branches: short-lived, `feature/spec-NNN-<name>`.
- Commits: conventional style with scope, e.g. `feat(mapping-core): add canonical source dataset model`, `fix(date): reject ambiguous unconfigured short dates`.
- Golden fixtures: sanitized Profit Center files go under `test-data/profit-center/`. Don't edit them to make a broken implementation pass; if wrong, document and change intentionally.
- Completion report should list: files created/modified, design decisions, tests added/run/results, assumptions, unresolved issues.
- Planner tracks work status; Git holds the contract (PRD, specs, code, tests).

## Stray Data

`../data/audit.jsonl` sits outside the repo (parent dir `Migration MappingStudio/data/`); not part of this project's source.
