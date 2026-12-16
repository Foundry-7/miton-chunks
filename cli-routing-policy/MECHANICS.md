# CLI routing policy mechanics

## Module map

| File | Responsibility |
|---|---|
| `routing.ts` | `routeCliPrompt`, `cliRouteWithFallback`, candidate assembly (`cliRoutingCandidates`), profile recommendation/labels, public-score application |
| `cliHealth.ts` | Ledger → telemetry → enriched candidates (`enrichCandidates`, `healthRows`, 7-day window) |
| `usageLedger.ts` | JSONL usage ledger: record shape, append/read (`readUsageRecords`), summarise, accumulator |
| `planUsage.ts` | Plan inference, window status, `treasuryHeadroomFromUsage`, formatting |
| `usageCost.ts` | Cost estimation (`estimateUsageCost`, `estimateCompletionCost`), billing classes, formatting |
| `modelDetails.ts` | Context/cache-rate resolution against catalogue rows (`resolveModelContext`, cache-hit math) |
| `paid-plans.ts` | Dated paid-plan registry snapshot (caps, windows, routing facts) |
| `cliPaths.ts` | State/config dir resolution (vendored from catalogue-client) |
| `pathfinder-shim.ts` / `shared-types.ts` | Rewired `@miton/pathfinder` / `the shared package` surfaces (see below) |

## Cross-chunk wiring (read before copying one folder alone)

This chunk **pairs with two sibling chunks in this repo**: routing
decisions come from `../auto-routing/` (via `pathfinder-shim.ts`) and
catalogue facts from `../catalogue-client/modelsDevCatalogue`.
Copy all three folders together, or repoint the two shims.

## Invariants & failure behaviour

- Health below minimum samples = `unknown` tier, ranked below known-good.
- Manual health/fallback modes never change the route — pinned by tests.
- Zero-cost verified routes survive budget exhaustion; unknown-cost
  routes are labelled unknown, never priced by guess.
- Ledger append failures must not fail the turn (records are evidence,
  not control flow).

## Host seams

You supply: an `LLMProvider`-shaped provider (minimal stand-in in
`shared-types.ts` — expand to your real interface), your plan
registry numbers, ledger location policy (`cliPaths`), and clocks.

## Tests & extraction notes

Included tests (`routing`, `cliHealth`, `usageLedger`, `planUsage`,
`usageCost`, `modelDetails`) pass standalone (55 tests).
Extraction surgery worth knowing: `usageLedger`'s `cliConfigDir`
import was repointed from the original project's 1,886-line `providerConfig.ts` to
the vendored `cliPaths.ts` (where it actually lives); test mocks were
repointed to the rewired module specifiers; two tests that asserted
against the *real* catalogue seed now assert against the synthetic
stub seed in `../catalogue-client` (free-model and cache-rate cases).
Plan/provider identifiers (e.g. `minimax-coding-plan`,
`MiniMax-token-plus`) are functional registry keys and were kept
verbatim during the model-scrub pass.
