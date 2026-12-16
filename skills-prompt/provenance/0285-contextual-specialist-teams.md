# ADR 0285: Contextual specialist teams, live workspace, validation, and synthesis

**Status:** Accepted (implementation source complete; native quality gate remains)

**Date:** 2026-09-07

**Deciders:** James (Foundry Seven), implementer

**Related:** [ADR-0278](0278-specialist-teams-and-reports.md),
[ADR-0215](0215-dynamic-specialist-rosters.md), [ADR-0257](0257-shell-rails-and-context-dock.md),
[ADR-0275](0275-run-inspector.md), [ADR-0194](0194-signature-ui-design-authority.md)

## Context

ADR-0278 made generated specialists executable and gave them structured reports, but the product
surface could still make a contextual team look like a generic collection of `Verifier` or
`Researcher` rows. The planner also depended too heavily on caller-supplied context, and there was
no mandatory team-level check proving that each report met its original instruction before the main
agent synthesised it.

Miton needs the team to be understandable while it is being created and while it is working. A
project audit should produce job titles such as **Mobile App Reviewer**, **CLI Packaging Analyst**,
and **Desktop Platform Tester** when those are the actual responsibilities. The name is a compact
job label, not a new user-facing subsystem name. Human-name mode may add a stable identity, but the
job subtitle must remain visible.

## Decision

Miton adds a contextual specialist-team contract that extends ADR-0278 without replacing its
permission, registry, report, or quiet-Chat boundaries.

### Context and role planning

- The trusted desktop host gathers a bounded, sanitised `ProjectContextSnapshot` from manifests,
  package boundaries, instruction and architecture files, platform structure, Git/project
  intelligence, and the user request.
- The model proposes contextual decomposition for `multi_domain_audit`; the host compiles its
  proposal into safe tools, identities, routes, bounded budgets and validation requirements. A fixed
  desktop/CLI/companion roster is not an acceptable substitute for semantic planning (ADR-0286).
- For other contextual work, the planner receives the snapshot automatically and records the
  `contextual_specialist_team` intent. Its output fills bounded semantic fields; it does not own
  permissions, approval state, budgets, or lifecycle transitions.
- Every generated role has a safe `SpecialistRoleBrief`: display name, job title, responsibility,
  context basis, why it is needed, sanitised instruction brief, quality bar, deliverables,
  dependencies, and read/write scope. The complete system prompt remains session-only.
- Generated roles remain ephemeral unless explicitly promoted. Built-ins remain available for
  narrow, well-matched work, but a contextual role is not silently replaced with a generic built-in.

### Naming preference

The global Settings → Specialists control is stored in `settingsStore`, migrated and synced with the
existing settings contract:

- **Contextual job titles** (default): a concise, natural, project-specific job title;
- **Human names**: a stable generated identity plus the visible job subtitle, for example
  `Maya — Mobile App Reviewer`;
- **General role names**: a broad job label such as `Coder`, `Artist`, or `Researcher`.

Names are one to four words where the selected mode allows it, contain a meaningful job word, and
are checked against the responsibility and context. Generic-only names are rejected in contextual
mode and are revised or deterministically derived from the host-owned job contract. The preference
affects new teams only; existing runs retain their recorded identities. `Auditor` is one possible
job word, not a required suffix.

### Identity and observable lifecycle

Team and role identity is carried through ephemeral definitions, registry cleanup, roster execution,
kernel and legacy runs, execution events, durable execution state, Chat, CLI, companion, and mobile
projections. `specialist-team-created` is emitted only after registration. User-facing projections
contain safe role metadata and model display names, never raw prompts, reasoning traces, secrets, or
private context paths.

### Chat and workspace

Chat renders one canonical receipt — “Miton created N specialists for this project” — with each
actual job title, purpose, rationale, status, and a bounded role-detail disclosure. The receipt
progresses through planning, registration, running, partial completion, validation, and final
outcome. `Watch live` opens the in-app Focus view.

The Agents tab is a team workspace with Overview, Specialists, Validation, and Synthesis hierarchy.
It keeps a named roster visible, shows the selected stream with bounded raw output and meaningful
milestones, and exposes validation evidence without exposing private prompts. The existing dock is
resizable up to the larger Agents width with persisted geometry. Focus view uses the available shell
as an overlay and becomes full-screen on small shells; the legacy dashboard reuses the same data and
stream components.

### Mandatory validation and synthesis

After specialist work and configured per-specialist review gates settle, a distinct read-only
**Quality Reviewer** validation stage receives the original task and host-side instruction, safe
role brief and quality bar, structured report, output, and relevant context evidence. It produces a
typed `TeamValidationResult` with per-specialist verdicts, evidence, gaps, repairs, and an overall
status.

If a gap is repairable, Miton runs one bounded, targeted repair against the affected specialist,
then validates the team again. A remaining gap produces an explicit incomplete packet; unavailable
routing, budget, or policy produces `Validation blocked`. Neither state may be described to the user
as validated success. Only a passed result produces a validated `SpecialistSynthesisPacket` for the
main agent. Validator cost, tokens, duration, and repair attempts count against team limits.

Read-only multi-domain teams may auto-run under existing policy. Write-capable teams retain the
ADR-0278 approval boundary.

### Cross-surface behaviour

Desktop and CLI execute the team and show the receipt, names, purposes, lifecycle, validation, and
main-agent synthesis. Companion, mobile, and PWA projections expose safe team identity, roles,
statuses, validation, and report summaries. They do not receive complete prompts or private project
context. The shared contracts are `ProjectContextSnapshot`, `SpecialistContextBasis`,
`SpecialistRoleBrief`, `SpecialistTeamReceipt`, `SpecialistRunMetadata`, structured audit findings,
`TeamValidationResult`, and `SpecialistSynthesisPacket`.

## Consequences

### Positive

- A specialist team explains the job it is doing instead of exposing generic subsystem labels.
- The user can observe named work in progress, switch streams, and understand validation and
  synthesis as separate stages.
- The main agent receives either evidence-backed validated work or an explicit incomplete/blocked
  packet, preventing an unearned success claim.
- CLI and companion clients share the same safe identity contract as desktop.

### Negative

- Context gathering and final validation add bounded latency and cost.
- Model compatibility is improved because a provider cannot block a read-only multi-domain team by
  failing to emit a large planner JSON object; model output enriches a host-owned structure instead
  of defining the execution contract.
- The native quality rubric still requires an actual provider-backed run; deterministic structural
  tests cannot prove that generated reports are substantively good.
- More lifecycle metadata must be retained and migrated without leaking private prompt content.

## Alternatives considered

### Keep generic Verifier and Researcher names

- Minimal UI and planner change.
- **Rejected because** it hides the actual responsibility and fails to demonstrate contextual agent
  creation.

### Show the full generated prompts in Chat

- Maximum apparent transparency.
- **Rejected because** prompts may contain private project context and provider instructions; safe
  briefs and bounded evidence are sufficient for user understanding.

### Let the main agent synthesise immediately after child completion

- Lowest latency.
- **Rejected because** completion is not proof that the role met its quality bar. Team validation is
  the required hand-off boundary.

## Verification contract

Required source and focused evidence includes context sanitisation, naming modes and migration,
registration timing, metadata propagation, Chat receipt, dock/Focus navigation, resizing, companion
projection, validator input and verdict parsing, targeted repair, revalidation, blocked validation,
and synthesis packet gating. The native audit must also demonstrate a real contextual multi-domain
team with distinct prompts, reports, validation, and final synthesis. L9-SPL-001 stays open until
those generated reports pass the existing domain-quality rubric.

## Close-out contract

- Live artifact: `packages/shared/src/specialistTeams.ts` — consumed by planner, host, execution,
  Chat, workspace, CLI, and companion projections.
- Live artifact: `apps/desktop/src/lib/roster/projectContext.ts` — consumed by the contextual team
  host before planning.
- Live artifact: `apps/desktop/src/lib/roster/teamValidator.ts` — consumed by roster execution after
  specialist settlement and before synthesis.
- Live artifact: `apps/desktop/src/components/agent/SpecialistFocusView.tsx` — mounted by
  `ContextDock` from Chat and the Agents surface.
- Live artifact: `apps/cli/src/lib/specialistTeamCli.ts` — registered by standalone CLI tool
  construction.
- Live artifact: `apps/desktop/src/lib/companion/canonicalPorts.ts` — consumed by the companion
  run-read projection.
- Agent sync: prompt=touched; tool=touched; scope=touched; eval=touched.

## Notes

ADR-0278 remains the base specialist-work contract. This ADR governs contextual role generation,
safe identity projection, the live workspace, mandatory team validation, repair, and the main-agent
synthesis boundary.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
