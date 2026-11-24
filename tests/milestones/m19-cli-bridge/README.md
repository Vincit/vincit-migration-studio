# M19 Prompt repo and CLI bridge: test cases

Spec: `specs/038-prompt-repo-cli-bridge.md`. Code: `packages/ai-harness`, `apps/cli-bridge`, `prompts/`.

| ID | Proves |
|---|---|
| M19-01 to M19-04 | Payload is structure only: data-like keys and unknown keys refused, preview shows the rendered prompt without a model call |
| M19-05 to M19-09 | Guided run: ok on attempt 1 (also fenced JSON), retry with feedback, needs-review after the limit keeps the last output, refused input never reaches the runner |
| M19-10 to M19-15 | Bridge HTTP: health lists fixed jobs, preview and run, 422 for refused input, 404 for unknown job, foreign Host and Origin refused, runner failure is 502 |

All tests use a fake runner. Claude CLI is not needed and the bridge need not be running.
Run the bridge for real: `npm run bridge` (127.0.0.1:5174, override with `MMS_BRIDGE_PORT`).
