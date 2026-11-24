# Target-first mapping with a Claude CLI harness and learning memory

Status: draft for approval. Date: 2026-11-24. Branch: `process-redesign-1`. Milestones: M19 to M24 in `docs/MILESTONES.md`.

## 1. Intent

The first flow loaded all sources and targets and tried to auto-map them. It did not work. The new flow starts from the target:

1. The user gives only the target structure.
2. Claude CLI researches (web) which ECC source tables and fields are needed.
3. The user supplies those tables: structure exports, empty header-only files, or dumps.
4. The app proposes a source-to-target mapping with a confidence per mapping.
5. The user finalises the mapping in Excel, JSON, the visual mapper or the mapping table.
6. Approved mappings are remembered and improve later suggestions, including for other entities.

The user checked steps 1 to 4 by hand for Fixed Assets and it worked. The goal is to automate that, keep the human in control, and make the second mapping cheaper than the first.

First entity: Fixed Assets (`FIXED_ASST_M`, ECC FI-AA, Nordics). The design stays entity-agnostic. Profit Center remains the regression fixture.

## 2. Goals, non-goals, anti-goals

Goals
- Target in, extract table list out, with sources cited.
- Mapping proposal per target tab with green / yellow / red / N/A confidence.
- Three equal review modes plus Excel and JSON round trip (download, edit, re-upload; a file edited in OneDrive reloads).
- A memory that carries approved decisions and general rules to the next mapping.

Non-goals
- No SAP system connection (extractors stay a later adapter).
- No change to canonical mapping model semantics, routine contract, snapshot or execution semantics.
- Not a hosted or multi-user service in this scope.

Anti-goals (failure even if it technically works)
- Row data reaching Claude.
- Claude silently deciding a mapping. AI proposes, humans approve.
- The app needing Claude to run, or entity-specific logic inside the engine.
- Customer values leaking into another customer's suggestions.

## 3. Constraints

- Source of truth order and rules in `CLAUDE.md` and `AGENTS.md` apply. Core packages must not import from the app. No React Flow in serialization.
- Local-first. Only the user's machine runs the bridge. Claude CLI uses the user's own login, no API key in the app.
- Field lists from model knowledge are not verified. Every proposed source field must be checked against real structure headers (Verified, else "check in SE11").

### Input rule (from the user)

Wherever the flow needs something from the user, the screen offers file upload (browse and drag and drop) right there: target template (xlsx or SpreadsheetML xml), scope notes, ECC structure exports, empty or dump files, corrected mapping Excel/JSON. Inputs are given on screen, not by pointing at folders. Folder pickers (OneDrive workspace) stay as an extra, never the only way. Every step also shows what it expects (format, example) next to the upload.

## 4. Approaches considered (CLI link)

| | How | Trade-off |
|---|---|---|
| A. Local bridge (chosen, user picked) | Small helper process in the repo, starts with the app, runs `claude` headless for fixed job types, returns schema-validated JSON | Automatic, versioned prompts, works for every entity. One more process to run |
| B. Dev-server middleware | Same, inside Vite | Less code, but dev-only and breaks in the container build |
| C. Manual | User runs prompts in Claude Code and uploads results | Safest, but not the automatic flow wanted |

## 5. Design

### 5.1 Flow

```
Target template + scope
   -> [1 Find tables]  Claude CLI (structure only)  -> Extract Table List (xlsx/json)
   -> user extracts tables from ECC
   -> [2 Import structures]  DD03L/DD03T/DD02T, header-only files, dumps (local)
   -> [3 Propose mapping]  Claude CLI (structure only) + local checks + memory -> mapping with confidence
   -> [4 Review]  Excel | JSON | visual mapper | mapping table
   -> approve -> [5 Memory]  node/edge files, customer layer + general layer
```

### 5.2 Harness and prompt repo (M19)

- New package for the bridge and job runner (name to be set in the M19 spec). A versioned prompt repo holds one prompt per process step, plus an output JSON schema per step.
- Job types are fixed: `find-source-tables`, `propose-mapping`, later `suggest-rules`. The bridge never runs arbitrary commands and listens on `127.0.0.1` only.
- Guided run: payload builder, preview, run, schema validation, checks, result. Mechanical checks (schema valid, every target field covered, proposed tables and fields exist) may auto-retry a limited number of times, then surface to the user. Judgment calls always go to the user. This retry rule is my call, not yet confirmed.
- With the bridge off, the app works exactly as today.

### 5.3 Privacy

- Claude sees only structure: target template, table and field names, types, lengths, dictionary exports. Never row data.
- Data-derived hints (patterns, counts) are off by default and per-customer opt-in. Masked samples are not offered in this scope. The user did not explicitly confirm this default.
- An allow-list payload builder is the only path to Claude. A "what will be sent" preview shows the exact payload before each call. The payload is logged locally for audit.

### 5.4 Confidence

Green, yellow, red, with N/A (grey) where no source exists. Evidence-based, not model self-report:
- cited source for the table or field,
- match with an earlier approved mapping (memory),
- field type and length fit,
- header verification result.

Green is pre-filled but still needs the user's approval (my call). Yellow is marked for review. Red is empty and flagged. Bulk approve per band.

### 5.5 Import and review

- Import reuses the existing dictionary loading (`field_dictionary.csv` style, DD03L columns) and extends it to DD03T and DD02T for descriptions.
- Mapping file Excel/JSON reuses the M18 mapping file and `packages/file-export`. Visual mapper and mapping table stay equal views of one mapping.

### 5.6 Memory

- Plain files in the workspace folder (nodes and edges as JSON), graph built in memory on load. No database engine.
- Records both field decisions (target field, source fields, transformation, e.g. `NAME = NAME1 + NAME2`) and general rules (date formats, flag conversions).
- Two layers: customer layer and general layer without customer values. Another customer sees the general layer plus its own.
- Written only on user approval. Suggestions show their origin and feed confidence.

### 5.7 Entity packs

Same stages for every entity (my call, not yet confirmed). An entity is a pack: target template, scope questions, seed rules. Business Partner later should need a new pack, not new engine code.

## 6. Reuse (verify before building)

`packages/ai-kit` (guided wizard prompt), `packages/target-parser` (SpreadsheetML target), `packages/workspace-files` and `apps/mapping-studio/src/lib/folder-store.ts` (OneDrive folder), `packages/file-export` and the M18 mapping file, `packages/mapping-core`.

## 7. Open questions (settled in the named milestone spec)

- Fixed Asset first-run scope: master-data sheets only, or also Ledger, Valuation, Time-Based Valuation (needs ANLC, ANLP and more). M20 and M22.
- Fixed stages for every entity versus entity-specific steps. M19.
- Check-failure behaviour (auto-retry limit). M19.
- Privacy default confirmation. M19.
- M18 has no row in `docs/MILESTONES.md`. Add it.

## 8. Verification

- M19: bridge starts, a fixed job returns schema-valid output, preview shows no row data, app works with the bridge off.
- M20: Fixed Asset target produces a table list matching the sample `ECC_Extract_Table_List.xlsx`, each row with a citation.
- Per milestone: tests in `tests/milestones/<mN-name>/`, `npm test`, `npm run typecheck`, Playwright for web parts. Profit Center fixture keeps passing.
- Sample artifacts (OneDrive `Vincit/Assets/target/`): `ECC_Extract_Table_List.xlsx`, `Fixed_Asset_Field_Mapping_ECC_to_S4.xlsx`, `fixed-asset-mapping-process.drawio`.
