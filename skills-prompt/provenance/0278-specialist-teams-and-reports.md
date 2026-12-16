# ADR 0278: Specialist teams and structured reports

**Status:** Accepted **Date:** 2026-09-01 **Deciders:** James (Foundry Seven), implementer
**Related:** [ADR-0215](0215-dynamic-specialist-rosters.md),
[ADR-0269](0269-rust-owned-desktop-execution-kernel.md),
[ADR-0274](0274-chat-transcript-density.md), [ADR-0275](0275-run-inspector.md),
[ADR-0194](0194-signature-ui-design-authority.md), [ADR-0145](0145-beginner-chat-first-flow.md)

> **Amendment 2026-11-27 — Unified inline Specialist card.**
> [ADR-0361](0361-specialists-vertical-rework.md) supersedes §Decision 4's quiet-Chat receipt for
> Phase 1. `SpecialistCard` now presents live and settled specialists in one rich collapsible inline
> card, projected by `specialistProjection.ts`. Phases 2–4 (dock consolidation, runtime
> simplification and Settings cleanup) remain outstanding under development-trail Step 69.

---

## Context

The Dynamic Specialist Roster work established a planner, a registry, a bounded graph executor,
approval cards, and a summary pipeline. The current seams still allow the pieces to disagree:
planner-generated prompts can omit the task, native dispatch only knows the original built-in names,
and the graph adapter drops structured deliverables. The chat can also show both a team receipt and
expanded child results, while the Agents dock is the place where the durable activity belongs.

Miton needs a mixed roster. Built-ins remain the right choice for broad, repeatable work; a
generated specialist is justified only when its domain focus and quality bar add value, such as an
expert game designer or a grammar-focused copywriter. Read-only teams can proceed inside the
existing trust, model, budget, and read-tool boundaries. A team that declares writes, destructive
tools, or external egress needs an additional team-level permission decision unless the effective
execution mode is `fullaccess` (the user-facing label is **Full access**). Full access does not
override workspace trust, safety scanning, individual tool policy, or the initial proposal
explanation.

The report is a product surface, not a provider transcript. Users need a concise activity receipt in
Chat, a readable Markdown report per specialist in the Agents dock, and raw output as optional,
truncated evidence. Provider-private reasoning is never promoted to the primary report.

---

## Decision

Miton adopts one **Specialist Work Contract** for roster members, direct mentions, and the native
`subagent` tool. The contract has four locked parts:

1. **Mixed, registry-backed members.** A roster may reference a compatible built-in definition or
   create an ephemeral generated definition. Generated members declare domain focus, quality bar,
   expected deliverables, tool scope, and write scope. Built-in names remain backwards-compatible
   aliases. Saved user/workspace definitions and ephemeral roster definitions are resolved through
   the same enabled registry; desktop Rust dispatch sends every `subagent` request through the
   existing typed host boundary, while headless kernel runs retain the built-in compatibility
   aliases because no live renderer registry exists there.
2. **Authoritative task composition.** One prompt composer replaces every `{{task}}` occurrence or
   appends a task section when no placeholder exists. The concrete task occurs exactly once, role
   instructions and quality criteria are retained, and the worker is asked for conclusions and
   deliverables rather than private chain-of-thought.
3. **Derived team gate and durable report.** Team risk is derived from declared write scopes and
   tool capabilities; planner `riskLevel` is descriptive evidence, not authority. Read-only teams
   may auto-run when existing policy allows. Write-capable teams pause for proposal consent and then
   permission unless the effective mode is `fullaccess`; untrusted workspaces remain blocked. Every
   completed or failed child carries a bounded `SpecialistReport` through the graph and execution
   journal. The report is normalised by an LLM with the worker route preferred, then a reachable
   fallback route; route, usage, cost, attempts, and fallback state are recorded.
4. **Quiet Chat, canonical Agents dock.** Chat renders one compact team receipt with status, count,
   summary, and **Open in dock**. The Agents dock owns activity, tool/action history, model, cost,
   timeline, cancellation, dismissal, and the selected specialist's Markdown report. Raw output is
   preserved separately in a collapsed, truncated disclosure with an explicit full-view action.
   Durable team/run ids, not specialist-name heuristics, group activity. The composition follows the
   Signature UI ActivityBlock anatomy, semantic tokens, keyboard access, readable sans typography,
   and reduced-motion behaviour.

A build request that may need writes receives a lightweight preflight. Miton asks whether the user
wants a specialised team proposed; only agreement triggers planning. The displayed plan explains
objective, rationale, built-in versus generated roles, the value of each custom role, dependencies,
tools, write and egress scope, display names, estimated cost and duration, and deliverables. A
read-only plan may move directly from planning to running. A build plan pauses at the required
consent or permission state.

## Close-out contract

The differentiating live artefacts are declared individually so the ADR close-out checker can verify
that each contract has a non-test production caller:

- Live artifact: `packages/shared/src/rosters.ts`#`RosterMember` — consumed by roster approval and
  execution integration.
- Live artifact: `packages/shared/src/rosters.ts`#`SpecialistReport` — consumed by report
  generation, graph merging, persistence and the Agents dock.
- Live artifact: `packages/shared/src/messages.ts`#`SubagentInlineResult` — consumed by execution
  projection and the Chat transcript.
- Live artifact: `packages/subagent/src/ephemeralRoster.ts`#`renderSubagentPrompt` — consumed by the
  subagent executor and desktop kernel child adapter.
- Live artifact: `packages/subagent/src/rosterGate.ts`#`resolveRosterTeamGate` — consumed by the
  desktop roster execution seam.
- Live artifact: `packages/subagent/src/rosterPlanner.ts`#`planDynamicRoster` — consumed by the
  specialised-team host tool.
- Live artifact: `packages/subagent/src/rosterFixtures.ts`#`EXPERT_GAME_DESIGNER_FIXTURE` — consumed
  by the custom-agent evaluation corpus.
- Live artifact: `packages/subagent/src/rosterFixtures.ts`#`GRAMMAR_COPYWRITER_FIXTURE` — consumed
  by the custom-agent evaluation corpus.
- Live artifact:
  `apps/desktop/src/lib/tempestBridge/composeSubagentPrompt.ts`#`composeSubagentPromptContext` —
  consumed by native and direct-mention child execution.
- Live artifact: `apps/desktop/src/lib/registeredSubagentResolver.ts`#`resolveRegisteredSubagent` —
  consumed by native host dispatch and direct mentions.
- Live artifact: `apps/desktop/src/lib/executionKernelClient.ts`#`waitForSpecialistReport` —
  consumed by roster graph completion before the merged deliverable is projected.
- Live artifact: `apps/desktop/src/lib/roster/runRoster.ts`#`runRoster` — consumed by accepted plans
  and the read-only specialist-team path.
- Live artifact: `apps/desktop/src/components/chat/AgentSpawnNotice.tsx`#`AgentSpawnNotice` —
  consumed by the Chat pane's quiet activity receipt.
- Live artifact: `apps/desktop/src/components/agent/AgentActivityPanel.tsx`#`AgentActivityPanel` —
  consumed by the canonical Agents ContextDock surface.
- Live artifact: `packages/eval-runner/src/customAgents/runner.ts`#`runCustomAgentEval` — consumed
  by the opt-in live custom-agent evaluation command.

- Agent sync: prompt=touched; tool=touched; scope=touched; eval=touched

Each item must have a non-test production caller before a follow-up tracker item is marked complete.
The plan deliberately does not add a second provider runtime, persist ephemeral prompts in
Chronicle, auto-create Moirai tasks, or expose raw reasoning as a user-facing deliverable.

---

## Consequences

### Positive

- Custom agents can produce genuinely domain-specific work and can be reused through normal saved
  agent, mention, and native dispatch paths.
- The concrete task cannot disappear when a generated prompt omits `{{task}}`.
- Structured decisions, artefacts, risks, blockers, and follow-up proposals survive graph execution,
  reload, and the Agents dock.
- Read-only delegation becomes quiet and low-friction, while write capability remains explicit and
  auditable.
- Users get a readable report first and raw evidence only when they ask for it.

### Negative

- A summary call adds latency and may add cost; the worker route is preferred but can fall back or
  fail visibly when Treasury, reachability, or provider health prevents it.
- Desktop Rust dispatch now needs a host round trip for every registered Specialist name; headless
  Rust runs still support only the built-in aliases unless a renderer host is present.
- Planner output is more demanding and some formerly accepted sparse fixtures remain compatible only
  through the legacy optional fields; explicit generated members are rejected when their quality
  contract is incomplete.
- The old dashboard component and historical tracker entries remain in the repository for
  compatibility evidence until their callers are removed in a separate cleanup.

---

## Alternatives Considered

### Duplicate the custom registry in Rust

- Copy saved and ephemeral definitions into the kernel request and maintain a second resolver.
- **Rejected because** it creates two sources of truth, duplicates lifecycle and disablement rules,
  and would make registry reloads or plugin additions stale.

### Send every child transcript into Chat

- Render each child output inline and let users expand the result in the transcript.
- **Rejected because** it duplicates the Agents dock, dominates the conversation, and makes provider
  prompts or reasoning easy to mistake for the product result.

### Trust the planner's `riskLevel`

- Use the risk label as the team permission decision.
- **Rejected because** a malformed or adversarial plan could label a writing team read-only. The
  gate must inspect declared scopes and tools.

### Use a fixed cheap summariser only

- Always send reports to the first free or low-cost route.
- **Rejected because** the worker may have the best context for domain-specific terminology and the
  product requirement is to prefer the worker model when safe and reachable.

### Status quo

- Keep built-in-only native dispatch, sparse graph deliverables, and duplicated Chat/dock detail.
- **Rejected because** the custom-agent promise remains unverified and the interface keeps exposing
  two competing explanations of the same work.

---

## Compliance

- [x] **Naming** — retains the existing Specialist/Roster vocabulary; no new subsystem is named.
- [x] **Package boundaries** — shared contracts stay in `@miton/shared`; pure roster policy stays in
      `@miton/subagent`; desktop host wiring and Rust IPC remain at their existing boundaries.
- [x] **Public API** — fields are additive; built-in ids and persisted summaries remain readable.
- [x] **Security** — Styx remains the outer policy, Aegis scans planner/report egress and output,
      Vault remains the credential owner, and trust is not bypassed by Full access.
- [x] **Cost** — worker-preferred summaries are bounded, recorded, and subject to existing route,
      Treasury, and budget limits; fallback is explicit.
- [x] **Performance** — compact Chat projection avoids rendering child transcripts; focused tests
      cover bounded report and raw-output sizes, with full measurement in verification.
- [x] **Reversibility** — reversible; the additive report fields and host dispatch path can be
      disabled without changing built-in ids or existing persisted messages.

---

## Related

- **Architecture doc:** `docs/architecture/subagents.md`
- **Plan section:** `docs/plans/5.29-dynamic-specialist-rosters.md` and the Specialist Work Contract
  follow-up recorded in `docs/implementation_tracker.md`
- **Tracker item:** `docs/implementation_tracker.md` → “5.29 follow-up — Specialist teams and
  structured reports”
- **Prior ADRs:** ADR-0215, ADR-0269, ADR-0274, ADR-0275, ADR-0194

---

## Notes

This ADR is a follow-up to the historical 5.29 closure. It does not rewrite the original phase
claims; it records the additional contract required to make generated specialists work in the
current Rust-owned desktop runtime and to align the Chat and Agents dock surfaces.

## Follow-up: contextual teams

[ADR-0285](0285-contextual-specialist-teams.md) extends this base contract with automatic project
context gathering, job-based names and naming preferences, safe identity propagation, the live team
workspace/Focus view, mandatory final validation, one bounded repair pass, and the main-agent
synthesis boundary. ADR-0278 continues to govern the underlying registry, permission, report, and
quiet-Chat rules; ADR-0285 governs the contextual team lifecycle where the two documents overlap.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
