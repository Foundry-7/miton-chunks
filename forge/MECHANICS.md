# Forge mechanics

## Module map

| File | Responsibility |
|---|---|
| `condenser.ts` | Main condensation pipeline; protected-message collection |
| `caching.ts` / `cachePlan.ts` | Cache breakpoint/TTL planning (`CachePlan`, `CacheBreakpointPolicy`) |
| `payloadShrink.ts` | Shrink opaque tool payloads in place |
| `forgemind.ts` | Orchestrates compression + cache decisions per turn |
| `tokens.ts` / `limits.ts` | Token accounting helpers, context limits (`UNKNOWN_CONTEXT_WINDOW_TOKENS = 32_000` fallback) |
| `static-context.ts` | Compress system prompt while preserving core instructions (`SYSTEM_PROMPT_MAX_LINES = 60`) |
| `data/condenser-thresholds.ts` | Per-category thresholds (`resolveCategoryThreshold`) |

## Public surface (highlights)

`condense`, `condenseWithSummary`, `compress`, `compressToolResults`,
`rollingDropToolResults`, `evictStaleReasoningTraces`,
`collectProtectedUserMessages`, `collectReusedToolCallIds`,
`compressSystemPrompt*`, `baselineRecentTurns`, `getRecentTurnsBudget`.

## Invariants & failure behaviour

- User messages are never compressed away (protection is by identity,
  collected before any dropping).
- Unknown context window falls back to a conservative 32k budget
  rather than assuming infinity.
- Compression is pure over message arrays — same input, same output;
  all randomness-free, hence the heavy unit tests.

## Host seams

You supply: message/tool-call types compatible with `Message` in
`shared-types.ts`, a tokenizer or provider usage counts, and your
category thresholds. `shared-types.ts` was extracted verbatim from
the original project's `the shared package` (cache/session modules) at extraction time;
`TokenUsage.cache` uses the local `CacheUsageBreakdown` type.

## Tests

Colocated `*.test.ts` included; `vitest run forge` from the shelf
root passes. Extraction rewired `../data/condenser-thresholds` →
`./data/condenser-thresholds` and vendored that data module.
