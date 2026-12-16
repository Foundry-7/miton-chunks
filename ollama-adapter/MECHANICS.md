# Ollama adapter mechanics

## Module map

| File | Responsibility |
|---|---|
| `ollama.ts` | `createOllamaProvider`: chat streaming (NDJSON), model listing/probing, knob emission |
| `base.ts` | `BaseProvider` abstraction: request lifecycle, mid-stream reconnection policy, error taxonomy |
| `knobs.ts` | `validateKnobs`, `emitOllamaKnobs` + other providers' knob emitters (Anthropic thinking shapes etc. — shared plumbing) |
| `utils.ts` | `parseNDJSON` and stream helpers |
| `promptTools.ts` | Tool-prompt rendering for models without native tool calls (family-detection regexes) |
| `shared-types.ts` | Extracted `the shared package` types/functions (incl. reasoning-effort helpers, `parseTolerantJson`, private helpers appended verbatim) |
| `tauri-reference/` | Desktop install/launch/library Tauri wrappers (reference only, `@/lib/tauriInvoke` seam) |

## Public surface (highlights)

`createOllamaProvider({ baseUrl, models, fetchImpl? })` returning an
`LLMProvider` (per `shared-types.ts`), `BaseProvider` subclass hooks,
`validateKnobs` / `emitOllamaKnobs`, `parseNDJSON`.

## Invariants & failure behaviour

- A provider-returned HTTP error is a hard stop: no silent mid-stream
  reconnection replay (pinned in `base.test.ts`).
- Shape-invalid reasoning-effort names throw; any catalogue-advertised
  effort *name* (open vocabulary) validates — never a closed list.
- Daemon unreachable ⇒ no local candidates; discovery failures are
  absence, not errors that break hosted routing.

## Host seams

You supply: `fetch` (or let the adapter use global fetch against
`baseUrl`), model lists or daemon discovery, and knob policy.
Desktop install/launch (`tauri-reference/`) needs your own shell/Tauri
bridge — the seam is marked in each file.

## Tests & extraction notes

Included tests pass (108 tests across ollama/base/knobs/utils/
promptTools). Extraction: copied the five-module closure from
`packages/providers/src/`; `the shared package` surface vendored into
`shared-types.ts` (two private helpers — `isCanonicalReasoningEffort`,
`containsRedactionToken` — appended verbatim because extracted
functions call them). Model identifiers in fixtures generalised by
the shelf scrub pass; regex literals containing placeholders were
rewritten to `example[/-]model-N` form.
