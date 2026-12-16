# Context compression and cache planning for long agent sessions (forge)

**Copy this if:** Your agent sessions blow context windows and naive truncation breaks tool conversations.

**Keywords:** context window compression, prompt caching, llm context, token budget, typescript

Context-window management for long agent sessions, extracted from
the original project's `the forge package`: condenser, cache planning/breakpoints,
payload shrinking, token accounting, and category thresholds
(`data/condenser-thresholds.ts`, rewired to `./data/`).

## Steal it if

You're building an agent loop and need deterministic context
compression/cache policy instead of ad-hoc truncation.

## Notes on extraction

- `the shared package` type imports were extracted into `shared-types.ts`
  (types verbatim from the original project's shared cache/session modules, plus
  `CacheUsageBreakdown`); no other the original project code is required.
- Tests are included and pass standalone (see root README for counts).

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
