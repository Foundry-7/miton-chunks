# ADR 0342: Close the remaining desktop Rust-ownership gaps

**Status:** Accepted  
**Date:** 2026-11-19  
**Deciders:** James (product), `/grill-me` architecture review  
**Amends:** [ADR-0269](0269-rust-owned-desktop-execution-kernel.md)  
**Related:** [ADR-0229](0229-generation-safety-policy.md),
[ADR-0235](0235-mid-stream-downshift-abort.md), [ADR-0337](0337-plan-step-verification-evidence.md),
[ADR-0340](0340-specialist-delegation-from-chat.md),
[ADR-0341](0341-orchestrator-handback-and-escalation.md)

---

## Context

ADR-0269 made Rust the sole desktop execution authority and the cut-over is complete (see
`docs/audits/2026-08-28-rust-execution-kernel-migration-boundary.md`). Five areas still depend on
the renderer for behaviour the kernel should own:

1. **Generation-safety gate.** `execution_kernel/generation_policy.rs` emits
   `execution://host-generation-policy` on every input/output/tool-media gate and waits (20 s) for
   `@miton/aegis` in the renderer.
2. **Non-UI host-bridged tools.** `HOST_BRIDGED_AGENT_TOOLS` in `executionHostTools.ts` still routes
   `github_client`, `linear_client`, `data_ingest`, `data_analyse` and `ocr_image` through the
   renderer, with Styx approval (`hostApprovalTier`) decided in TS, although Rust already has
   `commands/github.rs`, `linear_api.rs`, `data_ingest.rs` and `ocr.rs`.
3. **Pre-flight routing and request assembly.** `pathfinderRouting.ts` and
   `desktopExecutionRequest.ts` score candidates and assemble the request before `execution_start`.
4. **Multi-stage orchestrators.** `cascadeTurn`, `blindCompareTurn`, `fusionTurn`, `apertureTurn`
   (and `oracleBriefTurn` preflight) sequence child runs in TS; a WebView reload loses their state.
5. **Embeddings and heavy renderer work.** Embedding generation (`@miton/embeddings`) runs in the
   renderer and ships `f32` vectors to `argus_vec.rs`; eight Web Workers (catalogue parse / hydrate
   / facts / quality, public score snapshots, pathfinder settings, document import, fun stats) do
   JSON and scoring work.

## Decision

Port these to Rust in the order below. The following **stay in TypeScript**:

- The standalone CLI and `@miton/*` packages (ADR-0114 / ADR-0269). Parity is kept with
  language-neutral conformance fixtures (Miton Execution Protocol v1), not shared code.
- True UI/surface host tools on `execution://host-tool`: `canvas_*`, `browser_panel_*`,
  `open_settings`, `question`, `todo`, `plan`, `scene`, `delegate` / hand-back surfaces.

### Phases

| Phase | Status                              | Work                                                                                                                                                                                                                                                      | Primary files                                                                                                                                                                                          |
| ----- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0.1  | **Done** (`83b600a5e`, `732dcd77b`) | Rust generation-safety evaluation (`evaluate_generation` + parity corpus); `execution://host-generation-policy` removed; `aegisStore` projected from kernel events                                                                                        | `policy/generation.rs`, `execution_kernel/generation_policy.rs`, `executionKernelClient.ts`, `executionHostTools.ts`, `packages/aegis/fixtures/generation-policy-parity.json`                          |
| P0.2  | **Done** (`20760ff29`)              | Dispatch `github_client`, `linear_client`, `data_ingest` natively under Rust Styx; drop `ocr_image`, `data_ingest`, `github_client`, `linear_client` from `HOST_BRIDGED_AGENT_TOOLS` (`data_analyse` stays hosted because it runs Python in Pyodide WASM) | `execution_kernel/tool_dispatch.rs`, `execution_kernel/linear_tool.rs`, `commands/github.rs`, `commands/linear_api.rs`, `commands/data_ingest.rs`, `executionHostTools.ts`, `executionKernelClient.ts` |
| P1.3  | **Done** (`7b6f744c2`)              | Rust Ollama embedding generation (`argus_vec_index_file`, `argus_vec_semantic_search`) feeding `argus_vec.rs`; `f32` vectors no longer cross IPC                                                                                                          | `commands/embeddings.rs`, `commands/argus_vec.rs`, `apps/desktop/src/lib/argus/semanticSearch.ts`                                                                                                      |
| P1.1  | Deferred (TS retained)              | `pathfinderRouting.ts` / `routeAndProvider.ts` remain in TS alongside the TF-IDF / Bayes / FastText / MiniLM miss-zone classifiers and `@miton/pathfinder` (shared with CLI)                                                                              | `pathfinderRouting.ts`, `routeAndProvider.ts`                                                                                                                                                          |
| P1.2  | Deferred (already kernel-backed)    | `cascadeTurn`, `blindCompareTurn`, `fusionTurn`, `apertureTurn` already dispatch every model leg as a native Rust `ExecutionKernel` child run via `runKernelSubagent`                                                                                     | `tempestBridge/*Turn.ts`                                                                                                                                                                               |
| P2    | Deferred (thin UI workers)          | The 8 Web Workers (18–91 lines each) operate on renderer-resident Zustand/IndexedDB state or browser `File` drops off the main thread                                                                                                                     | `apps/desktop/src/workers/*`                                                                                                                                                                           |

### Isolation rules (orchestrator / planning work)

1. Work happens in a **separate git worktree** cut from a committed HEAD, never on a branch carrying
   uncommitted orchestrator or planning changes.
2. **P0.1, P1.3 and P2 may start immediately.** P0.2, P1.1 and P1.2 start only after the
   orchestrator/planning branch (ADR-0337/0340/0341 work, currently `fix/plan-review-recovery`) is
   committed and merged; the worktree is then rebased on it.
3. Plan/handoff host tools (`plan`, `question`, `todo`, `delegate`, hand-back) and
   `hostPlanTool.ts`, `planToolSchema.ts`, plan prompt blocks are **out of scope** and not edited.
4. `provider.rs`, `downshift.rs`, `persistence.rs`, `contracts.rs` and `mod.rs` receive only
   minimal, additive hooks until ADR-0341 lands. Where ADR-0341 introduces a per-route policy
   bundle, P1.1 consumes it rather than adding a parallel structure.
5. Generated `execution-tools.json` and `execution-prompts.json` are regenerated **after** the
   rebase, never merged by hand; the contract-hash check must pass before merge.
6. Each phase merges independently with its own tests and does not change the Miton Execution
   Protocol v1 schema without a version bump.

### Acceptance gates per phase

- `cargo clippy --all-targets -- -D warnings` and `cargo test` pass.
- `pnpm --filter @miton/desktop test:full`, `pnpm lint`, `pnpm typecheck`,
  `pnpm lint:cli-standalone` pass.
- Tool manifest hash verified by Rust and by `createDesktopExecutionRequest`.
- ADR close-out contract lists a non-test production caller for each new Rust artefact.
- Rust egress ledger (`lint-rust-egress`) still passes for any new network path (GitHub, Linear,
  Ollama embeddings).

## Consequences

### Positive

- No kernel run depends on the WebView to gate egress or run non-UI tools.
- Routing has one owner on desktop; multi-stage runs survive WebView reload.
- Less renderer-thread work; vectors and catalogue data stop round-tripping through IPC.

### Negative

- More Rust to maintain, and desktop/CLI logic is duplicated where the CLI keeps TS. Conformance
  fixtures must cover generation policy, routing and cascade behaviour.
- P0.2, P1.1 and P1.2 are blocked on the orchestrator/planning branch merging.
- Moving the generation gate to Rust needs a decision on how the remote classifier and
  perceptual-hash calls are reached from Rust (egress ledger and Vault boundaries apply).

## Resolved questions (2026-11-19, verified against the code)

1. **Aegis generation rules: shared data plus a Rust evaluator.**
   - `packages/aegis/src/generationPolicy.ts` is small. Its local layer is the `HARD_BLOCK_PATTERNS`
     regex table plus `classifyLocalText` / `classifyLocalImage`. The remote layers (`matchHash`,
     `classify`) are a pluggable `GenerationPolicyBackend`, installed in the renderer by
     `tempestBridge/managedModeration.ts` behind Hermes consent and the `MITON_HOST_SUFFIXES`
     allow-list.
   - The rule table is emitted as versioned JSON (`GENERATION_POLICY_VERSION`, currently
     `gsp/v1.0.0`) and loaded by both the TS evaluator (CLI/SDK) and Rust. A conformance fixture
     asserts identical verdicts.
   - Evaluation order, trust-tier fail-closed posture and gate timing are ported to Rust.
   - The managed client is ported to Rust `reqwest` (egress ledger applies). Rust does not read
     consent or endpoint from renderer stores; they are frozen facts in the run request, so revoking
     consent still stops traffic. The `resetGenerationPolicyBackend` consent-revocation path gets a
     tested Rust equivalent.
   - The current patterns have no lookaround or backreferences, so they work with the Rust `regex`
     crate. A test must keep it that way and flag any future incompatible pattern.
2. **Embeddings (P1.3): Ollama HTTP only; no local-model work.** The `transformers` host in
   `packages/embeddings/src/client.ts` is a hashing stub, not a real model, so there is no local
   model to port. Rust implements Ollama embeddings (`/api/embeddings`, 384 dimensions, timeout and
   dimension-mismatch checks matching the TS client) plus the deterministic hashing fallback. With
   neither available, search stays lexical-only, as `argus_vec.rs` already does. A real local model
   (`ort` or `candle`) needs its own ADR.
3. **P1.2 stage graphs sit beside the ADR-0341 hand-back state machine.** ADR-0341 is still Proposed
   and is about role escalation, whereas cascade, blind-compare, fusion and aperture are fixed
   sequences. They share durable child runs and kernel cancellation, and P1.1 consumes ADR-0341's
   per-route policy bundle once merged. Revisit after ADR-0341 lands.

### Source recheck — 2026-11-23

Native legs already back cascade, fusion and blind comparison. Their coordinators still run in the
renderer. Aperture's current desktop path is a context inspector and override helper. PlanBuild
continuation and verifier retries already run in Rust. Native Chat and PlanBuild use the route
profile and hand-back paths introduced for ADR-0341, whose status remains Proposed. Follow
[P1.1 and P1.2 in the desktop transfer plan](../plans/2026-11-23-desktop-rust-execution-transfer-plan.md)
for the remaining authority and acceptance work.

## Amendment — 2026-11-29: Ollama facts and vector compatibility stay native

Native route discovery resolves the saved Ollama destination through the provider authority and
reads `/api/show` for context, output, vision, thinking, tools, embedding dimensions and model
revision. Unknown limits remain absent; the native request emits `num_ctx`/`num_predict` only when
verified. Exact catalogue rows merge with daemon facts rather than creating competing candidates.

Embedding identity resolution, generation staging, atomic publication, project partitioning and
semantic/hybrid Argus queries remain in Rust. The renderer projects results and owns file-watch
interaction, but cannot choose an embedding endpoint or publish an incompatible vector generation.
The language-neutral `embedding-identity-v1.json` fixture defines TS/Rust compatibility verdicts.
Live remote-daemon and packaged cross-OS acceptance remain external gates.

## Close-out contract

- Live artifact: `apps/desktop/src/lib/desktopExecutionRequest.ts`#`createDesktopExecutionRequest` —
  builds the kernel execution request with rust-owned tool and policy contracts.
- Live artifact: `apps/desktop/src/lib/argus/semanticSearch.ts` — consumes Rust Ollama embeddings
  (`argus_vec_index_file` / `argus_vec_semantic_search`).

## Amendment — 2026-12-01: fusion has one executor; the Roster mirror is retired

ADR-0341 Phases 1–2 are now accepted, which clears the P1.2 deferral. A source check showed that
"already kernel-backed" hid duplicate execution. Inside Tauri, fusion and Roster each ran their
stages through renderer-dispatched kernel children and also started a native parent that ran the
same stages again. Fusion now runs only under its native parent, with parallel panels, synthesis,
history, images and one `fusionResult` projection. The Roster mirror is removed until the native
Roster parent (transfer plan 5.2) can wait on dependencies. Earlier mirror parents are cancelled on
recovery. Cascade, blind comparison and slides already use a single native parent. Open: 5.2 and the
proposal-to-launch half of 5.4.

## Amendment — 2026-12-01: the Specialist team runs under a native parent

`execution_kernel::roster` is now the only executor of an approved Specialist team. The renderer
freezes each specialist's primary and fallback route requests, its reviewer, and its ceilings into
one plan (`execution_roster_start`). The native parent owns dependency release with optional edges,
bounded concurrency, aggregate cost reservation and the cost, token and duration ceilings,
per-attempt deadlines and cost ceilings, transient-failure recovery onto the next distinct route
(never for a specialist with a write scope), and the one-pass Subagent Review Gate with egress
redaction. It records each specialist's progress and one `rosterResult`. Stop cancels the parent and
every specialist (`execution_roster_discard`).

Final quality validation, targeted repair, the merged deliverable and the Chat outcome stay in
`runRoster`. They are projection and a single follow-up kernel child, not graph sequencing. After an
app restart, the paused team can be resumed from run activity. Completed specialists are not re-run,
but the Chat synthesis for that turn is not regenerated. A Roster plan saved by an earlier release
is cancelled on recovery. Open: the proposal-to-launch half of transfer plan 5.4.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
