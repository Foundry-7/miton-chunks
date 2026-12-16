# Catalogue client mechanics

## Module map

| File | Responsibility |
|---|---|
| `modelsDevCatalogue.ts` | Client: live fetch → cache (24h, `<stateDir>/catalogue/models-dev.json`) → vendored seed; parsing into provider/model facts |
| `catalogueFacts.ts` | Vendored verbatim (no imports): facts-bundle parsing (`parseCatalogueFactsBundle`, `factsBundleToModelsDevCatalogue`, quality observations, signature verification, `CATALOGUE_FACTS_URL`) |
| `modelNames.ts` | Vendored verbatim: `publicModelName`, `usageMultiplierFromName` |
| `reasoning.ts` | Extracted from `the shared package` providers module: `parseModelReasoningOptions`, `isModelEffortLevel`, `REASONING_EFFORT_ORDER`, `ReasoningEffortLevel`, `ModelReasoningOption`, `ProviderModel` + referenced types |
| `cliPaths.ts` | `cliHomeDir` / `cliStateDir` resolution (env-overridable home) |
| `models-dev-seed.json` | Dated vendored snapshot (~6.6 MB, Dec 2026) |

## Control flow

Resolve → try live fetch (verify signature if using a facts feed) →
parse via `factsBundleToModelsDevCatalogue`/`parseCatalogueFactsBundle`
→ on any failure fall back to cache → on cache failure/miss fall back
to the bundled seed. Reasoning options decode per model via
`parseModelReasoningOptions` (shape-validated, open vocabulary).

## Invariants & failure behaviour

- A malformed catalogue row must not take model resolution down:
  per-entry decode failures skip the entry/field, whole-catalogue
  failures fall through to the next tier.
- Empty-but-published reasoning options (`[]`) are preserved as
  "reasons but exposes no control" — distinct from absent (`undefined`).
- Cache write failures never fail resolution; seed is always available.

## Host seams

You supply: state-dir location policy (`cliPaths` defaults to a
`~/.miton`-style home — rename for your tool), fetch implementation
(global fetch is used), and your seed refresh cadence. Replace
`CATALOGUE_FACTS_URL` unless you run a compatible facts feed.

## Tests & extraction notes

Typechecks clean standalone (`tsc --noEmit --types node …` — see
README). the original project's 776-line upstream test is **not included**: it drives
the original project's provider-building stack (`specForId(…).build(…)`) which is
product code, not catalogue code. Extraction rewired the seed import
to `./models-dev-seed.json` and split the `the shared package` import
across the three vendored files above.
