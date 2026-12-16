# Evidence-aware model routing for AI agents: capability demand, scoring, health, fallback (auto-routing)

**Copy this if:** You pick models manually per prompt (or by price alone) and want demand, eligibility, quality priors, ledger health, and cost in one decision.

**Keywords:** llm routing, model selection, cost optimization, fallback, health scoring, typescript

The model-routing brain from the original project: derive capability demand from the
prompt, hard-filter by eligibility (reachable, tool-capable, context,
restrictions), score with shrunk per-lab quality priors + profile-
dependent cost, blend ledger health, and walk a fallback chain that
excludes tried/unreachable models. Includes the heuristic task
classifier and optional pure-TS embeddings classifier heads
(TF-IDF/Bayes/FastText-style) under `embeddings/`.

Pairs with [`../catalogue-client`](../catalogue-client) (model facts)
in the same repo. Scoring weights, lab priors, and seed data are
labelled Dec 2026 snapshots — the algorithm is the durable part;
re-derive the numbers from your own evals.

Design and mechanics: [`DESIGN.md`](DESIGN.md), [`MECHANICS.md`](MECHANICS.md).

Verified Dec 2026: included tests pass standalone (`vitest run auto-routing`).
Dec 2026 snapshot, unmaintained snapshot. MIT — see `../LICENSE`.
