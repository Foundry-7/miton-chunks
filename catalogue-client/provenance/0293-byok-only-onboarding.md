# ADR 0293: BYOK-only onboarding — no credentialless free tier

**Status:** Accepted  
**Date:** 2026-09-23  
**Deciders:** James (Foundry Seven), implementer  
**Related:** [ADR-0037](0037-onboarding-v2-welcome-import-tour.md),
[ADR-0046](0046-path-a-free-gateway.md), [ADR-0145](0145-beginner-chat-first-flow.md),
[ADR-0186](0186-provider-catalogue-routing-scope-and-fallback.md),
[ADR-0203](0203-onboarding-provider-gateway-forge-oauth.md)

---

## Context

ADR-0046 made a credentialless OpenCode Zen route the last-resort free gateway, and the first-run
consent ladder offered "try a no-key route" and "connect a free-tier provider" beside bring-your-own
key. On 22 September 2026 the credentialless Zen chat endpoint returned HTTP 403 `FreeTierError`
("OpenCode's free tier can only be used from within OpenCode") for Miton's own client. Model
discovery still listed those models, so the app could offer a route it could not call.

Impersonating the OpenCode client (user-agent, session id shape, dummy tools) is not an acceptable
fix. Miton does not host inference and will not pretend to be another vendor's app.

## Decision

Miton has no free tier and no credentialless inference fallback.

1. **A turn needs a key or a local model.** Inference runs only with a user-supplied provider key in
   Vault, or a local runtime on the user's machine (Ollama). OpenCode Zen and Example Provider are
   ordinary keyed providers. A vendor key that includes that vendor's own free allocation is still
   bring-your-own-key. Miton does not offer, route, or onboard a credentialless free mode. A
   catalogue model whose published price is zero keeps a Free tag; using it still needs that
   provider's key.
2. **Welcome stays chat-first.** The welcome frame, type-ahead, import cards, and optional
   orientation from ADR-0145 stay. Provider choice stays off the welcome screen. Skipping welcome or
   typing a first prompt may open the shell. The first send opens a connect dialog until a verified
   key or a reachable local model exists. Dismissing that dialog does not start inference.
3. **Setup reasons are `connected` or `skipped`.** A stored `free-gateway` reason is not a usable
   path. `hasUsableModelPath` is true only for a configured keyed connection or a reachable local
   model.
4. **No promotional no-key fallback.** Pathfinder must not retry a credentialless gateway when
   connected routes fail. The routing profile that was named Free is renamed Economy so it is not a
   Miton mode. `MITON_FREE_ONLY` is retired.
5. **Trust is not a free-gateway tier.** A missing key means the user is not connected. Tool policy
   does not special-case a free-gateway trust level.

This supersedes the free-gateway product in ADR-0046 and the consent choices that offered a no-key
or Miton free-tier path in ADR-0037 and ADR-0203. ADR-0145's welcome behaviour is unchanged except
that a send without a usable route cannot complete.

## Consequences

- First-run and the model picker no longer offer a no-key route or a free gateway. Zero-cost
  catalogue rows keep a Free tag. The tag is the published price, and the model still needs a key.
- Users who previously relied on credentialless Zen must connect a provider key or a local model.
- The CLI does not configure or fall back to a keyless Zen tier. An unconfigured CLI tells the user
  to run setup.
- Handbook, marketing, and the features catalogue stop promising a session without a key.
- Historical audits that describe the old gateway remain historical. They are not the product
  contract.

## Amendment — 2026-11-29: evidenced commercial claims only

Paid-plan and provider-account registries now carry explicit verified, unknown and retired states
with source URL, checked date, reviewer, evidence and scope. `lastVerified` is reserved for
supported facts. Unknown and retired entries publish no numeric allowance and cannot appear as
current offers. Prose and structured caps must agree; included-model names and published prices
resolve from the catalogue.

The plan-registry gate warns at 75 days and fails published verified claims at 90 days using a fixed
clock in tests. Unsupported historical claims are removed from production consumers; any eval-only
history lives in an owned fixture. Provider-account terms never grant model access, create a zero
price or enable keyless fallback. FX is refreshed or explicitly marked stale.

## Verification

- Desktop: skip welcome, send, and confirm the connect dialog opens and no stream starts. Connect a
  provider and send. Confirm Settings and the model picker have no free-gateway control.
- CLI: `miton setup` has no keyless Zen choice, and a config with no key does not call the Zen chat
  endpoint.
- `hasUsableModelPath()` is false when the only previous setup reason was `free-gateway`.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
