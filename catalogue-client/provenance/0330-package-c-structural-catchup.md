# ADR 0330: Package C — the structural catch-up (C5 generated dialect tables, C6 dual-compiler sweep, C7 open effort vocabulary, C8 protocol onboarding contract, D8 unified tool-pair recovery)

**Status:** Accepted **Date:** 2026-10-26 **Deciders:** James (product), implementer session
**Scope:** Register item 4 — Package C of the deferred-task register, the last package in the item-4
column: **C5** (hand-maintained Example Provider/Zen dialect tables plus a fail-closed pending list — new
gateway models unusable until a human scrapes docs and edits code), **C6** (the dual request
compilers diverged — `enable_thinking` existed only in TS so toggle-only thinking models got nothing
on the kernel chat path; the ExampleG TS streamer showed `thought` summary parts as visible text while
the Rust parser routed them to the thinking channel; the OpenCode chat wrapper re-emitted
`reasoning_effort` after the toggle translation deleted it), **C7** (the reasoning-effort vocabulary
was hard-coded in four places and silently dropped new catalogue ladder levels), **C8**
(`validate_body` is closed to five protocols — document that as the onboarding contract for new
protocols rather than a bug), **D8** (dual tool-pair recovery stacks — the kernel dropped unpaired
halves while the TS repair filled them, and `wireToolPairing.ts` was an orphan carrying a stale
ledger claim). Owner decisions (2026-10-26, the structured question tool): **one slice, one commit**
· C5 = **sync-time docs scrape → generated tables** (the hand tables retire to a narrow override
layer; a fetch failure keeps the last good tables, fail-closed — never infer a transport from a
model name) · C7 = **open vocabulary from the catalogue** (this widens the ADR-0256 union; see the
amendment below) · D8 = **unify on fill semantics** (the kernel fills synthetic cancel results
instead of dropping unpaired halves, matching the TS repair, so both stacks behave identically).

**Amendment to ADR-0256 (accepted here, 2026-10-26):** `ModelKnobs.reasoningEffort` is no longer the
closed union `none | minimal | low | medium | high | xhigh | max | undefined`. The models.dev
`reasoning_options` vocabulary is open — a catalogue row may advertise any level name — and Miton
carries what the catalogue advertises instead of dropping what a hard-coded list does not know.
`REASONING_EFFORT_ORDER` remains the canonical ladder for ordering, budget tables and UI chrome;
levels outside it pass through to the wire verbatim and are priced by nearest-level budget mapping
(§7). Narrowing to what a given model supports still happens at the UI edge, never in the type.

## Context

Register item 4's remaining structural column, one defect per letter:

- **C5.** `packages/providers/src/opencodeDialect.ts` carried two hand-maintained endpoint tables
  (Go and Zen) and two hand-maintained pending sets, both grown by human docs-scraping at catalogue
  refreshes ("12 October catalogue refresh: endpoint documentation could not be retrieved from the
  official Go/Zen URLs"). The pending lists duplicated rows across gateways and blocked every new
  gateway model from the callable set until code was edited. The 2026-10-26 docs fetch showed the
  shape of the real fix: both pages publish a machine-parseable endpoint table
  (`Model | Model ID | Endpoint | AI SDK Package`) and ten rows the pending list still blocked are
  classified there.
- **C6.** `enable_thinking` (the boolean dial of toggle-only reasoning models — Qwen3 hybrid, Kimi
  K2.6) existed only in `packages/providers/src/openai.ts`; the kernel's `apply_reasoning_policy`
  sent `reasoning: { effort }` to those models on the OpenAI-compatible wires and nothing else. The
  OpenCode chat wrapper (`buildChatAdapter`) re-emitted `reasoning_effort` after the inner adapter's
  toggle translation had deleted it, so a toggle-only model received both fields. On the stream
  side, `gemini.ts` pushed `thought: true` summary parts as visible text while the Rust parser
  routed the same parts to the thinking channel (the display divergence C1 spotted).
- **C7.** The effort vocabulary was closed in four places — `REASONING_EFFORT_ORDER` +
  `isReasoningEffort` (`@miton/shared`, which also filtered `parseModelReasoningOptions`), the
  `REASONING_EFFORT_ORDER` filters in `reasoningLadder.ts` and `validateKnobs`, and Rust
  `is_reasoning_effort` + the `ANTHROPIC_LEVEL_BUDGET` / `GEMINI_LEVEL_BUDGET` tables. A catalogue
  row advertising a new level had it dropped at decode time; if one survived, `validateKnobs`
  rejected the request and the budget tables priced `undefined` (NaN) or the kernel silently
  downshifted to the first advertised level.
- **C8.** `validate_body` (`commands/provider_stream.rs`) and the compiler dispatch are closed over
  the five `ExecutionProviderProtocol` values. That closure is a feature — a new wire dialect is a
  change with a checklist — but the checklist existed only as tribal knowledge.
- **D8.** Three tool-pairing implementations existed. `drop_unpaired_tool_calls` (Rust kernel)
  dropped every unpaired half and a partially-answered turn wholesale, so a run that crashed
  mid-tool lost the whole turn's real work on resume. `repairToolCallPairs` (TS, production callers
  in `ChatPane` and `softErrorFix`) filled missing results with synthetic cancel messages.
  `wireToolPairing.ts` was a third copy with no production caller at all — its ledger claim ("runs
  before every provider payload") went stale when provider payloads moved into the kernel.

## Decision

> **Implementation source update — 2026-11-11:** The official Console endpoint tables have moved to
> [`https://opencode.ai/docs/console/go/`](https://opencode.ai/docs/console/go/) and
> [`https://opencode.ai/docs/console/models/`](https://opencode.ai/docs/console/models/). The sync
> source list in `scripts/sync-opencode-dialect.mjs` tracks these current pages. The older URLs in
> this decision describe the original source location when the decision was recorded.

1. **The dialect classification is generated at sync time from the official docs tables (C5).**
   `scripts/sync-models-dev-catalogue.mjs` fetches `https://opencode.ai/docs/go` and
   `https://opencode.ai/docs/zen`, parses the endpoint table (headers
   `Model | Model ID | Endpoint | AI SDK Package`) and writes the **raw** id → endpoint-URL snapshot
   to `packages/providers/data/opencode-endpoints.json` — faithful provenance, no dialect inference
   at fetch time. A fetch or table-parse failure keeps the previous snapshot and says so — the last
   good tables stay in force, fail-closed; a gateway whose rows all map to no dialect is scheme
   drift and fails the sync. `scripts/generate-catalogue-artifacts.mjs` derives
   `packages/providers/src/generated/opencodeDialect.ts` from the snapshot + the override layer +
   the models.dev bundle: the endpoint maps (URL → dialect mapping at generation time, snapshot ∪
   overrides with overrides winning), the pending sets **derived** as bundle rows the maps do not
   classify, and the per-dialect callable sets. A row whose endpoint URL maps to no dialect Miton
   speaks is kept verbatim, reported, and lands in the pending set — the transport is never inferred
   from a model name (Zen's `systemone` endpoint rows sit exactly there today). The pending lists
   are no longer hand-maintained and cannot drift or duplicate: a new catalogue row is classified or
   explicitly pending by construction, and pending rows stay out of the callable sets.
   `packages/providers/src/opencodeDialect.ts` becomes the stable API surface re-exporting the
   generated tables, so no consumer changes import site.

2. **The hand layer is a narrow, self-pruning override register (C5).**
   `packages/providers/data/opencode-endpoint-overrides.json` carries per-gateway id → endpoint
   overrides, each with a written reason. It is seeded with the seven ids the 2026-09-13 docs review
   classified that the current docs table no longer lists while their catalogue rows live (GO:
   `example/model-31`; Zen: `example/model-32`, `example/model-33`,
   `ling-3.0-flash-fin-free`, `example/model-34`, `muse-spark-1.2-contributor-free`,
   `muse-spark-1.3-contributor-free`). The dialect coverage gate fails on a stale override (an
   override whose row has left the catalogue), so the layer only shrinks as the gateway retires rows
   — the "the audit gate fails on a stale allowlist entry" rule applied to this register.

3. **Toggle-only thinking crosses both compilers (C6).** `isToggleOnlyReasoning` moves to
   `@miton/shared` (one predicate over `ModelReasoningOption[]`) and the toggle translation
   (`reasoning_effort` deleted, `enable_thinking` = effort ≠ `none`) becomes one knob-layer helper
   called after every OpenAI-compatible knob emission — the OpenAI adapter and the OpenCode chat
   wrapper both, so the wrapper can no longer re-emit the deleted field. The renderer marks
   toggle-only models `thinkingMode: 'toggle'` on `ExecutionReasoningPolicy` (catalogue
   `reasoning_options` is the structural authority and wins over the legacy ADR-0220 native
   profile), and the kernel's `apply_reasoning_policy` mirrors the translation on the OpenAI-family
   wires: `enable_thinking` boolean, no `reasoning` object. On the Anthropic wire a toggle model
   maps to adaptive thinking (the TS `resolveAnthropicThinkingMode` rule, mirrored); on ExampleG and
   Ollama the existing shapes stand.

4. **ExampleG `thought` parts are thinking on every stream (C6).** The TS `gemini.ts` parser routes
   `thought: true` text parts to the `{ type: 'thinking' }` channel — the same routing the Rust
   parser already applies — so a summary part can no longer render as visible prose on one surface
   and as reasoning on the other.

5. **The effort vocabulary is open, priced by nearest level (C7).** A catalogue-advertised level is
   a legal `reasoningEffort`. Validation is shape, not membership: the `'undefined'` sentinel or a
   bounded, well-formed level name (mirror seam — the same charset rule as the kernel's
   `is_reasoning_effort`, pinned verbatim by tests on both sides). `parseModelReasoningOptions` no
   longer filters values against a closed list; `reasoningLadder.ts` renders the model's ladder in
   the catalogue's own order (the canonical re-sort is gone — it dropped unknown levels to the
   front); `validateKnobs` accepts what the catalogue advertises. Cross-model narrowing
   (`normaliseReasoningEffortForModel`) keeps its "strongest supported level that does not exceed
   the requested one" rule for canonical levels; a non-canonical requested level the target model
   does not advertise falls back to the model's advertised `defaultEffort`, else the knob is omitted
   and the provider default applies. Budget pricing (`budget_tokens` models, ExampleG thinking
   budgets) maps a non-canonical level to the **nearest canonical level by position in the model's
   advertised ladder** (ties resolve to the stronger level; no canonical member on the ladder → the
   table default) and the kernel marks the mapping in the knob-drop diagnostic — never silent, never
   fatal. `REASONING_EFFORT_ORDER` remains the single canonical ordering and budget anchor, with
   `REASONING_EFFORT_ORDER`-keyed tables retyped to the canonical union and looked up through the
   nearest-level helper on both surfaces.

6. **The five-protocol closure is documented as the onboarding contract (C8).**
   `docs/architecture/providers.md` §12 is the checklist for adding a provider protocol: the
   `ExecutionProviderProtocol` enum and `as_str`, the `validate_body` message-input rule, the
   request compilers and history compilers per protocol, the stream runners and parsers, the
   knob/reasoning/cache application matches, the TS adapter and emitters, and the egress and usage
   normalisation seams. `validate_body`'s doc comment points at it and states why the set is closed.

7. **One tool-pair recovery vocabulary; the kernel fills (D8).** The kernel's
   `drop_unpaired_tool_calls` becomes `repair_unpaired_tool_calls`: an unanswered tool call keeps
   its place in history and gains a synthetic result immediately after the last item of its provider
   turn (so every compiler groups the pair correctly), carrying `is_error: true` and the canonical
   cancellation text — verbatim the string `repairToolCallPairs` has always written
   (`Error: Tool call cancelled before a result was produced.`), a named cross-language mirror seam
   with the same-commit movement rule. An orphan result (no call to answer) is still dropped — there
   is nothing to pair it with — and the old wholesale drop of a partially-answered turn is gone: a
   resumed run keeps the real work of the turn that crashed. `wireToolPairing.ts` and its test are
   retired (its consumer died with the TS build loop; its semantics now live kernel-side and in
   `repairToolCallPairs`), and the stale ledger claim is corrected in the ledger.

## Consequences

- The 29 gateway models the pending list was blocking (10 Go, 19 Zen) become callable at the next
  generation, and every future models.dev row is classified or pending automatically at sync time.
- A docs fetch failure is never silently wrong: the previous snapshot stays in force and rows added
  in the meantime stay pending (not callable) until a successful fetch.
- A model advertising a new effort level gets it end to end — decode, picker, request, wire — with
  an honest budget mapping instead of a silent drop, a thrown validation error, or NaN.
- Toggle-only thinking models work on the desktop's kernel-compiled turns as they did on the TS
  adapters' turns.
- A run that crashed mid-tool resumes with that turn's completed work intact and one named,
  identical cancellation marker in place of the call that never returned.

## Verification (dual-surface statement, per the network/security rule)

This ADR changes provider request bodies and stream parsing on **both** request surfaces: the
WebView `fetch` path (`packages/providers` emitters/adapters — `knobs.ts`, `openai.ts`,
`opencode.ts`, `gemini.ts`) and the Rust `reqwest` path (`execution_kernel/provider.rs` compilers
and `commands/provider_stream.rs` parsing). Both were checked; the egress accounting completeness
guards (`egressAccounting.test.ts`) pass unchanged and `lint:rust-egress` stays green — no request
site moved and no credential or secret moved; the C5 fetch is a build-script fetch of public docs
pages (same class as the existing models.dev sync), not a runtime surface. The C5 artifact
regeneration is pinned by the catalogue freshness gate's integrity check
(`verify-models-dev-catalogue.mjs` ARTIFACTS), the derivation by colocated node tests, the
fail-closed coverage rule by `verify-opencode-dialect-coverage.ts` (now also failing on stale
overrides). The C6/C7 wire shapes are pinned by mirrored TS and Rust tests (toggle translation,
ExampleG thought routing, open-vocab validation, nearest-level budgets, knob-drop marking). D8 is
pinned by kernel tests (fill placement across provider turns, orphan-result drop, cancellation text)
and the TS repair tests.

## Amendment — 2026-11-29: generated provider protocols and frozen reasoning

Provider protocol admission now comes from the generated `provider-protocols.json` and
`providerProtocols.ts` artifacts. Unknown providers and unknown protocol strings fail closed before
credential lookup or provider egress; they never become OpenAI Chat by default. Example Provider/Zen keep
their model-specific generated dialect table and pending rows remain refused.

The C6/C7 reasoning contract is frozen on the admitted route. Combined effort-plus-budget models
keep both controls, published-empty options suppress legacy reasoning fields, and root chat uses
Rust's primary profile rather than a renderer recomputation. The artifact integrity, routing and
shared reasoning fixture gates cover the TS and Rust surfaces.

## Amendment — 2026-11-30: generated provider endpoints

Provider API destinations now come from a generated endpoint map in `provider-endpoints.json` and
`providerEndpoints.ts`. Each catalogue row's `api` is canonical. A reviewed override file,
`packages/providers/data/provider-endpoint-overrides.json`, fills only the providers the bundle does
not describe. It may replace a published value only with `supersedesCatalogue` and a reason. Every
override needs a reason, a repeated or silent contradiction fails generation, and legacy connection
ids resolve through the map's alias table.

Desktop Rust key validation, native streaming, the Anthropic Messages endpoints and the trusted
catalogue host check all read the map, and the TypeScript catalogue transport reads the same map.
The four hand-written endpoint tables are gone. A Rust source guard rejects a provider host written
in `provider.rs` or `provider_stream.rs`. Generation also showed that ExampleMM China validation and
streaming used three hosts ExampleMM does not document. They now use `api.minimax.cn`, as the
catalogue and ExampleMM's China quickstart give. Novita keeps its documented `/openai/v1` path as an
explicit override.

## Close-out contract

Every differentiating artifact of this ADR, with its non-test production caller:

- Live artifact: `packages/providers/src/generated/opencodeDialect.ts` — consumed by the
  `packages/providers/src/opencodeDialect.ts` re-export surface (itself consumed by
  `packages/providers/src/opencode.ts`, `packages/providers/index.ts`, and the CLI's
  `apps/cli/src/lib/providerConfig.ts`)
- Live artifact: `packages/providers/src/opencodeDialect.ts` — re-export surface consumed by
  `opencode.ts` (composite providers) and `providerConfig.ts` (CLI callable unions)
- `scripts/sync-opencode-dialect.mjs` and `deriveOpenCodeDialect` in
  `scripts/generate-catalogue-artifacts.mjs` — wired through
  `scripts/sync-models-dev-catalogue.mjs`, `scripts/generate-catalogue-artifacts.mjs`'s
  `generateCatalogueArtifacts` and the `lint:models-dev-catalogue` chain; `scripts/` sits outside
  the close-out validator's source roots, so the caller chain is declared here in prose rather than
  as a checked artifact.
- Live artifact: `packages/shared/src/providers.ts`#`isToggleOnlyReasoning` — non-test callers
  `packages/providers/src/knobs.ts`#`applyToggleOnlyThinking` and
  `apps/desktop/src/lib/desktopExecutionRequest.ts` (toggle detection)
- Live artifact: `packages/providers/src/knobs.ts`#`applyToggleOnlyThinking` — non-test callers
  `packages/providers/src/openai.ts` (buildRequest) and `packages/providers/src/opencode.ts`
  (`buildChatAdapter`)
- Live artifact: `packages/shared/src/providers.ts`#`isModelEffortLevel` — non-test callers
  `parseModelReasoningOptions`, `isReasoningEffort`, and
  `apps/desktop/src/lib/models/reasoningLadder.ts`
- Live artifact: `packages/shared/src/providers.ts`#`nearestCanonicalEffort` — non-test callers
  `packages/providers/src/knobs.ts`#`budgetTokensForLevel` and
  `packages/providers/src/gemini.ts`#`geminiThinkingConfig`
- Live artifact: `apps/desktop/src-tauri/src/execution_kernel/contracts.rs`#`is_reasoning_effort` —
  non-test callers `execution_kernel/provider.rs`#`selected_reasoning_effort` and
  `commands/provider.rs`#`reasoning_effort`
- Live artifact:
  `apps/desktop/src-tauri/src/execution_kernel/provider.rs`#`nearest_canonical_effort` — non-test
  callers `level_budget` and `apply_gemini_thinking`
- Live artifact:
  `apps/desktop/src-tauri/src/execution_kernel/provider.rs`#`repair_unpaired_tool_calls` — non-test
  caller `provider_history` (request compile)
- Live artifact: `apps/desktop/src/lib/tempestBridge/repairToolCallPairs.ts`#`repairToolCallPairs` —
  non-test callers `apps/desktop/src/components/chat/ChatPane.tsx` and
  `apps/desktop/src/lib/softErrorFix.ts`
- `docs/architecture/providers.md` §12 (the protocol onboarding contract) and the `validate_body`
  doc comment are documentation artifacts — the checklist is referenced from
  `docs/decisions/0328-package-a-model-api-caching-knobs-catalogue.md`'s successor notes and this
  ADR; docs sit outside the validator's source roots.

## Partial scope and remainders (ADR close-out contract)

- The docs snapshot tracks the official tables as fetched at sync time; nothing re-fetches at gate
  time, so a docs-side classification change reaches the build at the next sync (the 24 h catalogue
  cadence). Recorded, not silent.
- Zen's `jev-1.13` / `jev-1.13-free` serve an endpoint dialect Miton does not implement
  (`/inference/systemone/v1/systemone`, no AI SDK package). They stay pending — excluded from the
  callable sets, reported at every sync and in the coverage gate — until someone implements that
  dialect (a §12 checklist item) or the rows retire. Never inferred from the name.
- The Example Provider google dialect (`example/model-35`, newly classified) is wired through the shared
  composite provider by symmetry with Zen's google transport (`/v1` + Bearer on the gateway root);
  live acceptance names a real GO `example/model-35` round trip.
- The override layer's seven seeded rows are "reviewed transport retained while the catalogue row
  lives"; each must be dropped when the gate says its row is gone (the gate fails until it is).
- Register item 5 (2026-10-26): the global `KnobFieldsEditor` default selector now combines
  canonical ordering anchors with names actually advertised by the vendored catalogue. Existing
  saved names remain visible. It changes global defaults only; `ReasoningChip` remains the sole
  per-model/session control and filters through the model's advertised ladder.
- The seven retained transport overrides were checked by `lint:models-dev-catalogue`: every row
  remains in the catalogue, so none qualifies for retirement. The coverage gate still rejects a
  stale override when its row disappears.
- `normaliseReasoningEffortForModel`'s non-canonical fallback (advertised `defaultEffort`, else
  omit) is deliberately conservative where the old "strongest ≤" rule cannot rank the level;
  recorded here so the asymmetry is a decision, not an oversight.
- The knob-drop mark for an unpriceable thinking budget is emitted on the kernel path only; the TS
  adapters (tempest loop / CLI) map to the same defaults but have no diagnostic journal to mark in.
- The ExampleG/Ollama wires express toggle thinking through their existing shapes only
  (`thinkingLevel` mapping / `think` boolean); no new wire field is emitted there.
- Live acceptance (register): a sync run against the live docs tables producing the generated
  artifact, and a toggle-only model round trip on the kernel chat path showing `enable_thinking` on
  the wire — see the manual acceptance register.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
