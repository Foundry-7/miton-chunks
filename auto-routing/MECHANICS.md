# Auto-routing mechanics

## Module map

| File | Responsibility |
|---|---|
| `routing.ts` | `route()` / `routeWithFallback()` entry points, allowlist restrictions, route cache wiring |
| `scoring.ts` | Candidate scoring: `scoreModel`, `estimateQualityScores`, cost efficiency |
| `eligibility.ts` | Hard filters + benchmark trust (`hasBenchmarkScore`) |
| `capabilityDemand.ts` | Prompt → capability demand; `scoreCapabilityFit` |
| `classifier.ts` + `promptSignals.ts` | Heuristic task classification from prompt signals |
| `health.ts` | Ledger-derived model health tiers (`computeHealth`) |
| `fallback.ts` | Fallback-chain selection excluding tried/unreachable |
| `adaptive.ts` | Profile-adaptive cost shifts, `computeSessionMix` |
| `labPriors.ts` | Per-lab shrunk quality priors, probationary admission |
| `routeCache.ts` | Decision cache (`RouteCache`) |
| `recommend.ts` / `freeModels.ts` | Profile recommendation; free-tier ranking/sibling walk |
| `nativeProfile.ts` | Edit-dialect detection (apply-patch vs replace heuristics) |
| `routerModels.ts` | Router-model identity re-exports (see `shared-types.ts`) |
| `publicScores.ts` + `publicScorePolicy.ts` | Public benchmark score snapshots + identity normalisation |
| `merge.ts` / `seed-guard.ts` | Seed entry → `ModelProfile` conversion; seed validation |
| `userClassifier.ts` | Per-user classifier adaptation over the base classifier |
| `data/scoring-weights.ts`, `data/models.json` | Dated weights/profiles and seed fixture data |
| `embeddings/` | Optional classifier heads: TF-IDF, Bayes, FastText-style, heuristic/embedding classify, host client, LRU, identity |

## Public surface (highlights)

`route`, `routeWithFallback`, `scoreModel`, `estimateQualityScores`,
`deriveRoutingCapabilityDemand`, `scoreCapabilityFit`, `computeHealth`,
`computeSessionMix`, `computeLabPriors`, `seedToProfile`,
`rankFreeModelsByScore`, `pickFreeSiblingModelId`, `buildPublicScoreSnapshots`.
Shared types live in `shared-types.ts` (extracted from `the shared package`
+ pathfinder's own `modelIdentity` helpers: `isRouterModel`,
`KNOWN_ROUTER_MODEL_IDS`, `canonicalProviderId`, …).

## Invariants & failure behaviour

- Eligibility is a hard gate before scoring; restrictions
  (`includeModels`, privacy/budget sets) apply before ranking.
- Unscored labs get global-mean priors (shrunk), never zero — a new
  model from a scored lab enters probationarily, from an unscored
  lab not at all.
- Health below minimum sample size reports `unknown`, distinct from bad.
- Fallback never re-offers a tried or unreachable model.

## Host seams

You supply: candidate `ModelProfile`s (wire from `../catalogue-client`),
your scoring weights and lab priors (dated snapshots included),
reachability predicates, and optionally an embeddings host
(`embeddings/client.ts` seam) — the heuristic classifier works without one.

## Tests & extraction notes

201 tests pass standalone in this repo (`vitest run auto-routing`),
including embeddings heads. Extraction: `the shared package` types
vendored into `shared-types.ts` (one extractor truncation on
`TaskCategory` and a regex-literal splice for `ROUTER_MODEL_TOKEN`
were repaired by hand — see git history); `macos`-style absolute
paths in fixtures scrubbed; model identifiers generalised to
`example/model-N` with test expectations updated to the placeholder
semantics (namespace stripping, family-match confidence).
