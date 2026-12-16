# ADR 0269: Make Rust the sole desktop execution authority

**Status:** Accepted  
**Date:** 2026-08-25  
**Deciders:** James (Foundry Seven), Codex  
**Related:** [ADR-0196](0196-workspace-context-navigation-contract.md),
[ADR-0243](0243-deterministic-plan-accept-build-and-git-workflow.md),
[ADR-0253](0253-shared-plan-build-runtime.md), and [ADR-0266](0266-agent-execution-isolation.md)

---

## Context

Desktop execution has accumulated several concurrent owners. The renderer bridge, build loop,
Tempest stream loop, subagent executor, Chronicle, Moirai, write-lease store, routing stores and
native provider transport each retain part of a run's identity or lifecycle. The documented "thin"
Tempest bridge has grown to 3,842 lines and directly imports 24 Zustand stores; the wider bridge
imports 48 distinct stores. Stop crosses several controller maps, and background builds can still
consult whichever project the UI currently displays.

The same mixing is a performance defect. The observed stress session contains 849 Chronicle records,
including 63 empty assistant anchors and 58 internal Oracle preflights. Streaming persistence clones
and serialises the complete multi-megabyte session instead of writing a delta, while the transcript
rebuilds tool indexes from the whole message array. Internal execution events therefore compete with
visible chat for storage, rendering and scrolling.

The native backend already owns SQLite, provider sockets, Vault credentials, project confinement,
policy evaluation and most write-capable tools. Keeping lifecycle ownership in the renderer adds
coordination boundaries without adding a capability that Rust lacks.

> **Amendment 2026-11-28 — two decisions moved into the kernel.** Treasury "approve for this
> session" grants are kept by the kernel (`treasury.rs`, keyed by session and limit revision): a
> held limit with a grant passes without asking the renderer, and the renderer only reports the
> user's answer (`approved-session`) and asks the kernel to forget grants when "don't ask again"
> turns off. Blueprint structural-index consent is recorded by the kernel (`blueprint_consent.rs`),
> written only by the consent command from the Blueprint switch and disclosure; the
> host-availability sync no longer reports it.

## Decision

Rust is the sole execution authority for the desktop. One `ExecutionKernel` owns immutable run
context, parent/child lifecycle, provider routing, tool contracts, cancellation, deadlines, leases,
plans, work items, recovery and the execution event journal. React is a read-only projection and may
not infer or mutate execution state through unrelated UI stores.

### Run identity and context

- Every run has one `WorkspaceContextSnapshot` containing project, root, session, workspace mode,
  trust and policy revision. It is frozen when the run starts.
- Every provider route is one `RouteKey` containing canonical provider, model, connection and wire
  protocol. These fields are validated and persisted together.
- Native tools resolve authority from the run id. They do not consult a process-global current
  folder or the visible project.
- Child agents are ordinary child runs with a parent id and inherited cancellation token.

### Lifecycle and cancellation

- One Tokio task tree and `CancellationToken` hierarchy owns a run and all descendants.
- Stop cancels provider streams, tools, questions and children, joins bounded cleanup, releases the
  lease and persists the paused/cancelled boundary before acknowledging the command.
- First-output, mid-stream and tool deadlines are independent. Heartbeats and valid progress reset
  only the relevant liveness deadline.
- Route retry and fallback history is durable. A cache disturbance retries the same route once and
  cannot switch models until two completed-turn miss windows or an independent provider failure.

### Persistence and projections

- Conversation messages contain user-visible authorship only.
- Internal progress, preflights, retries, diagnostics and tool activity use an append-only run event
  journal and never become empty assistant messages.
- Streaming content is persisted incrementally in bounded transactions. Full-session JSON
  serialisation is prohibited on the streaming path.
- Accepted plan steps are canonical work items. The todo view is a projection over those rows, so a
  plan and its todo set cannot diverge.
- React subscribes to coalesced run events and paginated message queries. It does not own provider,
  lease, route, run or child-agent state.

### Provider, tool and credential boundaries

- Rust resolves aliases and catalogue protocol before opening a provider stream. Protocol adapters
  are provider-neutral and keyed by catalogue facts, not example/model-114 branches.
- The model-visible tool schema and dispatcher share one immutable `ToolContract` and contract hash.
  A mismatch fails before egress with durable diagnostics.
- Native tools execute directly. UI-only domain tools cross one typed `ToolInvocation` /
  `ToolResult` boundary with cancellation and deadlines.
- Vault metadata and model discovery perform zero secret reads. The kernel asks the credential
  broker for one named provider key only when opening a real provider stream.

### Desktop cutover and reset

- The replacement is built in parallel but has one production cutover. The legacy desktop execution
  owners are removed rather than retained as a fallback runtime.
- Because the product is alpha with no users, the cutover carries no legacy execution migration.
  Before live acceptance, the existing developer application state is archived and Miton starts
  clean. A fixed, archive-only allowlist covers project/session metadata, caches, route history and
  UI execution metadata; renderer-side project labels and registry records are cleared so no old
  projects appear in the fresh build, while project folders and documents remain in place. Provider
  credentials, Vault records, keychain entries, provider metadata and credential configuration are
  explicitly outside the reset target set. The archive keeps the reset recoverable. This is a
  deliberate release procedure, not a recurring startup migration or a prompt imposed on future
  users.
- The standalone CLI remains TypeScript and cannot depend on the desktop. Language-neutral
  conformance fixtures keep routing, cancellation, cache and condensation behaviour aligned. The
  desktop boundary is explicitly versioned as Miton Execution Protocol v1; its canonical JSON Schema
  and fixture are consumed by both TypeScript and Rust tests, and unsupported versions fail before a
  run is persisted or provider egress begins.

## Consequences

### Positive

- Project, route, tool, lease and cancellation identity become structural guarantees rather than
  repair logic.
- Renderer navigation and failure cannot silently retarget a running build.
- Stop and child-agent cleanup have one owner and one durable acknowledgement boundary.
- Transcript work scales with visible pages and changed records instead of total execution history.
- Provider credentials stay within the process that opens the socket.
- Provider-neutral fake adapters can deterministically test every recovery state.

### Negative

- Desktop orchestration and provider protocol composition must be ported from TypeScript to Rust.
- UI-only tools need a reconnectable host boundary rather than direct store access.
- The cutover intentionally drops selected pre-beta application history and execution settings;
  provider credential configuration is preserved.
- Desktop and standalone CLI runtimes remain separate implementations and require shared conformance
  fixtures to prevent behavioural drift.
- The rewrite has a longer red period than incremental bridge repair; production callers switch only
  after the replacement suite is green.

## Alternatives considered

### Dedicated Web Worker

This would isolate React rendering while retaining the TypeScript provider ecosystem. It was
rejected because WebView reload still destroys ownership and native tools, credentials and policy
would continue to cross a second orchestration boundary.

### Renderer service

This would improve file organisation but keep execution, serialisation and cancellation on the UI
thread. It was rejected because it cannot remove the lifecycle and performance failure classes.

### Continue bridge hardening

This preserves short-term velocity but adds more synchronisation and repair paths between existing
owners. It was rejected because recent fixes repeatedly exposed a neighbouring source of truth.

## Security and verification

The kernel does not weaken Styx, Aegis or Vault. Tool contracts remain checked both before provider
egress and immediately before dispatch. A run-scoped root replaces the mutable global root for
native execution. Provider credentials remain Rust-only and are zeroised by the existing Vault
boundary.

Both network surfaces were reviewed. The WebView `globalThis.fetch` path is removed from desktop
agent execution; Rust `reqwest` remains the provider transport and stays covered by the egress
ledger. The standalone CLI retains its independent network path and conformance tests.

## Close-out contract

- Live artifact: `apps/desktop/src-tauri/src/execution_kernel/commands.rs`#`execution_start` —
  non-test caller required
- Live artifact: `apps/desktop/src-tauri/src/execution_kernel/commands.rs`#`execution_stop` —
  non-test caller required
- Live artifact: `apps/desktop/src-tauri/src/execution_kernel/commands.rs`#`execution_resume` —
  non-test caller required
- Live artifact:
  `apps/desktop/src-tauri/src/execution_kernel/commands.rs`#`execution_host_tool_result` — non-test
  caller required
- Live artifact: `apps/desktop/src/lib/executionKernelClient.ts`#`startExecution` — non-test caller
  required
- Live artifact: `apps/desktop/src/stores/executionStore.ts`#`useExecutionStore` — non-test caller
  required
- Live artifact: `apps/desktop/src-tauri/src/commands/alpha_reset.rs`#`alpha_reset_status` —
  renderer boot status caller; the pre-launch `perform_alpha_reset` helper is invoked only by the
  native process bootstrap before Tauri command registration.
- Live artifact: `apps/desktop/src/lib/desktopExecutionRequest.ts`#`createDesktopExecutionRequest` —
  native ChatPane and child-run callers; request construction validates the Rust execution-tool
  manifest before any run is started.
- Live artifact: `apps/desktop/src/lib/goalLoop/nativeGoalLoop.ts`#`runNativeGoalLoop` — slash
  command and Moirai callers required
- Live artifact: `apps/desktop/src/components/chat/ChatPane.tsx`#`runOneMessage` — native chat and
  Oracle Brief callers required
- Agent sync: prompt=touched; tool=touched; scope=touched; eval=touched

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
