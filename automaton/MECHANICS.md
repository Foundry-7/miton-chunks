# Automaton mechanics

## Module map

| File | Responsibility |
|---|---|
| `schema.ts` / `validate.ts` | Graph schema + validation (`GraphValidationError`) |
| `topoSort.ts` | Deterministic topological ordering |
| `executor.ts` | Graph walker with stall detection (`DEFAULT_WORKFLOW_STALL_MS`, `NodeExecutionError`, `ExecuteGraphOptions`) |
| `subgraphExecutor.ts` | Nested graph execution (`RunSubgraphOptions`, `RunSubgraphResult`) |
| `nodeTypes.ts` | Node-kind registry/types |
| `interpolate.ts` | `${…}`-style value interpolation between nodes |
| `format.ts` | Human-readable run formatting |
| `id.ts` | ID generation |
| `attention.ts` | Vendored `AttentionContext` + `createAttentionPublisher` (extracted from `the shared package`; zero imports) |

## Invariants & failure behaviour

- Invalid graphs fail at validation, before any node executes.
- A node exceeding the stall budget surfaces as a stall result/error
  path, not an infinite hang (execution itself is host-driven async;
  the engine reports, the host decides retry/cancel).
- Interpolation happens per-node-input; missing references are
  validation/lookup errors, never silent empty strings (see tests).

## Host seams

You supply: node handlers (the actual tools/agents), persistence for
graph + run state if you want durability across processes, and an
attention sink if you want progress events (`createAttentionPublisher`
defaults are safe no-ops).

## Tests & extraction notes

Colocated tests included and passing (`vitest run automaton`).
Extraction: files copied from `packages/automaton/src/`; the single
`the shared package` surface (`AttentionContext`, `createAttentionPublisher`)
was vendored as `attention.ts` (303 lines, itself import-free) and
imports rewired to `./attention`.
