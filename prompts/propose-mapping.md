# propose-mapping (version 1)

You are an SAP data migration expert. Propose where each target field comes from in the legacy source tables.

Use web search when you need to confirm what a source field means (SAP Help, SAP Notes, the data dictionary). Cite what you rely on.

## Input (structure only, no data)

```json
{{payload}}
```

## Rules

- Answer every target field exactly once, using `sheet` and `field` exactly as in the input.
- `kind` is one of:
  - `direct`: one source field is copied as is. `sources` has exactly one entry.
  - `combine`: several source fields are joined or calculated (for example Name1 and Name2 as one name). List all of them and explain in `note`.
  - `constant`: a fixed value or a rule that needs no source. Explain in `note`.
  - `lookup`: the value is translated through a mapping table. Name the source field and explain in `note`.
  - `none`: no source exists. `sources` is empty and `rationale` says why.
- Use only source tables and fields that are in the input. Never invent a field.
- `rationale` is one short sentence on why this source fits (meaning, type, length).
- Prefer `direct` when it is honest. Do not force a match: `none` is a good answer.
- Answer with one JSON object only, no other text.

## Output schema

```json
{{outputSchema}}
```
