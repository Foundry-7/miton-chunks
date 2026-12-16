# Gitforge core mechanics

## Module map (included files)

| File | Responsibility |
|---|---|
| `hosts.ts` | Known forge hosts/endpoints registry |
| `detect.ts` | Remote-URL → forge/host detection |
| `http.ts` | HTTP request/response shapes the adapters must fulfill |
| `client.ts` | Forge client surface built on `http.ts` |
| `patch.ts` | Unified-diff patch parsing/manipulation |
| `reviewDeltas.ts` | Incremental review-delta computation between revisions |
| `autoMerge.ts` | Merge-gate condition evaluation |
| `skills.ts` | Skill-file helpers for forge-hosted content |
| `types.ts` | Core types |

## Not included (by design)

`adapters/github.ts`, `adapters/gitlab.ts`, `adapters/bitbucket.ts`,
`adapters/bitbucketServer.ts` — each imported Tauri's `invoke` to run
HTTP inside the desktop app. To complete the chunk, implement those
four against `http.ts` with `fetch` (or your own transport) — the
core tests show the expected request/response shapes.

## Invariants & failure behaviour

- Detection is URL-based and total: unknown hosts return "unknown",
  never a guessed forge.
- Patch/delta computation is pure text-in/text-out; malformed patches
  surface as parse errors in tests' cases, not silent truncation.

## Tests & extraction notes

Colocated tests for included modules pass standalone
(`vitest run gitforge`). Extraction: copied `packages/gitforge/src/*.ts`
core files only; the single `the shared package` import (`Skill` type) is
vendored in `shared-types.ts`.
