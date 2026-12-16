# Auto-routing design

## Problem

Picking a model per prompt by hand doesn't scale: capability needs
vary (tools? thinking? vision? context?), prices vary 100×, and
yesterday's best model is slow or down today. the original project needed routing
that is evidence-aware (measured quality/health), cost-aware
(profile-dependent), and honest about confidence — without a server.

## Decisions

- **Demand first, candidates second.** `capabilityDemand.ts` derives
  what the prompt actually needs (tools, thinking, vision, context)
  from prompt signals; eligibility then hard-filters candidates
  (reachable, tool-capable, context fits, restriction sets) before
  any scoring. Scoring never rescues an ineligible model.
- **Scores are shrunk estimates, not vibes.** `scoring.ts` combines
  quality priors per lab (`labPriors.ts`: averages from *scored*
  models of the same lab only, shrunk toward the global mean),
  benchmark-trust factors from eligibility evidence, and
  profile-dependent effective cost (`adaptive.ts`): the same model
  prices differently under Economy vs Cheapest profiles.
- **Health is a ledger, not a ping.** `health.ts` aggregates
  recorded turn outcomes (success/error/stall/duration) into tiers;
  routing blends health in auto mode and ignores it in manual mode
  (`healthMode`). Unknown health (below minimum samples) is reported
  as unknown, never as zero.
- **Fallback is a chain, exclusion is explicit.** `fallback.ts`
  walks siblings excluding every tried model and unreachable ones;
  free-tier models are last-resort by default, promoted only on the
  Cheapest/Economy profiles or when paid routes are exhausted.
- **Classification is heuristic-first.** `classifier.ts` +
  `promptSignals.ts` classify task category from prompt signals with
  no ML dependency; the embeddings heads in `embeddings/` (TF-IDF,
  Bayes, FastText-style, host-embedding client) are an optional
  upgrade behind the same seam.

## Alternatives rejected

- *Static favourite-model lists* — rot instantly and ignore health/cost (see `freeModels.test.ts`).
- *Gateway-style load balancing (LiteLLM-style)* — fine for servers, wrong layer for in-process agent routing where turn outcomes are local evidence.
- *LLM-judged routing* — an extra model call to choose a model; cost and latency nonsense for this layer.

## Dated assumptions

Dec 2026. `data/scoring-weights.ts`, lab priors, free-tier limits and
`data/models.json` are dated snapshots with model identifiers
generalised to `example/model-N` at extraction — re-derive weights
and priors from your own evals before trusting rankings. The
*algorithm* (demand → eligibility → shrunk scoring → health blend →
fallback walk) is the durable part.
