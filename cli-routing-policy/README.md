# CLI routing policy: ledger health, fallback modes, treasury headroom gates

**Copy this if:** Your CLI or agent runner needs to stop sending turns to slow or unaffordable models, with auto, manual, and off fallback modes.

**Keywords:** fallback routing, usage ledger, budget gates, cli, model health, typescript

The runtime routing policy from the original project's standalone CLI: a rolling
7-day usage ledger feeds per-model health tiers, `cliRouteWithFallback`
reroutes on turn failure in auto mode (reports-only in manual mode),
and treasury headroom gates candidates against plan budgets before
scoring. Includes cost estimation with labelled rate sources and
cache-aware pricing.

**Pairs with [`../auto-routing`](../auto-routing) and [`../catalogue-client`](../catalogue-client)** — copy all three folders together (see `MECHANICS.md` cross-chunk wiring).

Design and mechanics: [`DESIGN.md`](DESIGN.md), [`MECHANICS.md`](MECHANICS.md).

Verified Dec 2026: included tests pass standalone (`vitest run cli-routing-policy`).
Dec 2026 snapshot, unmaintained snapshot. MIT — see `../LICENSE`.
