# Offline-first models.dev catalogue client (live fetch, 24h cache, vendored seed)

**Copy this if:** Your CLI or agent tool needs model facts (context, prices, capabilities, reasoning options) without hand-maintained tables and without always having the network.

**Keywords:** models.dev, model catalogue, llm pricing, context window, offline-first, typescript

the original project's standalone CLI catalogue client (Dec 2026): resolve provider
model facts (context windows, output limits, prices, capabilities,
reasoning options) from the models.dev catalogue — live fetch, 24h
last-known-good cache under the state dir, vendored snapshot as offline
seed — never from hand-maintained lists, and never via the desktop app.

## What's here

- `modelsDevCatalogue.ts` — the client (seed import rewired to
  `./models-dev-seed.json`, a dated Dec 2026 snapshot, ~6.6 MB)
- `catalogueFacts.ts`, `modelNames.ts` — vendored verbatim from the original project's
  `the shared package` (no imports)
- `reasoning.ts` — `parseModelReasoningOptions` + `ProviderModel` and
  supporting types extracted from `the shared package` providers module
- `cliPaths.ts` — home/state dir resolution

## Verification and limits

- Typechecks clean standalone (`tsc --noEmit ... --types node`).
- The seed JSON parses (154 providers at snapshot time) but is **dated
  Dec 2026 data** — refetch from models.dev before relying on facts.
- the original project's upstream unit test is **not included**: it is coupled to
  the original project's provider-building stack (`providerConfig.build(...)`).
  Treat the test absence as known debt, not an oversight.
- `CATALOGUE_FACTS_URL` points at the author's facts feed; point it at
  models.dev directly if you don't run such a feed.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE` (seed data: models.dev facts; check its terms).
