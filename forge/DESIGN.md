# Forge design

## Problem

Long agent sessions blow context windows in predictable ways: stale
tool results accumulate, the system prompt bloats, reasoning traces
linger. Truncating naively breaks conversations (dangling tool calls,
lost instructions); doing nothing hits hard limits mid-task.

## Decisions

- **Compress by category, not by age alone.** The condenser applies
  per-category thresholds (`data/condenser-thresholds.ts`): tool
  results, reasoning traces, and system-prompt sections compress on
  different budgets, because they have different value densities.
- **Protect user messages.** `collectProtectedUserMessages` marks
  user turns as compression-resistant; the condenser works around
  them rather than summarising the human away.
- **Cache-aware, not just token-aware.** `cachePlan.ts`/`caching.ts`
  plan cache breakpoints against provider cache semantics
  (`CacheBreakpointPolicy`, TTLs in `shared-types.ts`), because a
  compression that invalidates a prompt cache can cost more than it saves.
- **Deterministic over clever.** Rolling drops, stale-trace eviction,
  and payload shrinking are rule-based and test-covered; no LLM calls
  in the compression path itself.

## Alternatives rejected

- *Provider-native compaction only* — opaque, unavailable per-provider,
  and can't protect user messages by your policy.
- *Summarise-everything* — an extra model call in the hot path, with
  quality variance exactly where you can least afford it.

## Dated assumptions

Dec 2026: provider cache semantics (Anthropic/OpenAI breakpoints) and
context windows move fast; thresholds in `data/` are the author's
tuning — re-measure against your models. Full original: `provenance/forge.md`.
