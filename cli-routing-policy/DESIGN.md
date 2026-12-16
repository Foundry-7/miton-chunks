# CLI routing policy design

## Problem

A multi-provider CLI routing a prompt at runtime needs more than
"pick by price": yesterday's fast model is stalling today, a plan's
budget is nearly exhausted, the free route is actually fine and the
paid one is depressed. the original project's CLI encoded those judgements as
policy: ledger health, fallback modes, and treasury headroom gates.

## Decisions

- **Ledger health, rolling 7-day.** Every turn appends to a local
  usage ledger (`usageLedger.ts`: outcome, duration, tokens, cost
  estimate). `cliHealth.ts` aggregates it per model (minimum sample
  sizes; below them health is `unknown`, not zero). `healthMode`
  (`auto|manual|off`) controls whether routing blends it — manual
  mode must never change routes, and tests pin that.
- **Fallback is a mode, not a reflex.** `cliRouteWithFallback`
  reroutes on turn failure only in `auto` fallback mode; `manual`
  reports what *would* be picked without rerunning; `off` never
  falls back. The user chooses the autonomy level per failure.
- **Budget is a gate, not a warning.** `treasuryHeadroomFromUsage`
  (`planUsage.ts`) computes the tightest rolling window's headroom
  ratio from ledger records against the plan registry
  (`paid-plans.ts`, dated Nov 2026 snapshot); exhausted budgets
  filter candidates *before* scoring, while verified zero-cost
  routes survive exhaustion.
- **Catalogue prices overlay, estimates stay labelled.**
  `usageCost.ts` prices from catalogue rate cards where published,
  labels sources (`catalogue`/`custom`/`local`), halves effective
  rates for "2x usage" models, and returns `null` (unknown) rather
  than guessing — unknown BYO usage is reported unknown, local is 0.

## Alternatives rejected

- *Server gateway routing (LiteLLM-style)* — different deployment
  shape; this is in-process policy over your own ledger.
- *Health by ping* — a fast ping says nothing about turn outcomes,
  stalls, or cache behaviour. The ledger is the evidence.

## Dated assumptions

Dec 2026. Plan registry (`paid-plans.ts`) is a dated commercial-facts
snapshot — plan ids are functional registry keys (kept verbatim);
re-verify prices/caps before trusting headroom math. Depends on the
sibling `auto-routing/` and `catalogue-client/` chunks in this repo
(see MECHANICS.md).
