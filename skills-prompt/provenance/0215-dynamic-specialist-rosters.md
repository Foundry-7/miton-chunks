# ADR 0215: Dynamic Specialist Rosters

**Status:** Accepted **Date:** 2026-07-20 **Deciders:** James (Foundry Seven), Implementer
**Related:**
[docs/plans/5.29-dynamic-specialist-rosters.md](../plans/5.29-dynamic-specialist-rosters.md) (build
plan — subordinate to this ADR), [ADR-0100](0100-subagent-mention-dispatch.md),
[ADR-0180](0180-research-orchestrator-browser-automation.md),
[ADR-0184](0184-agent-transparency-plan-rendering.md), [ADR-0030](0030-execution-modes.md),
[ADR-0146](0146-cross-surface-project-goals.md),
[ADR-0151](0151-universal-surface-gate-cross-surface-state.md),
[ADR-0194](0194-signature-ui-design-authority.md), `docs/development_trail.md` Step **25**

---

## Context

Miton can classify prompts onto a fixed subagent registry and dispatch `@mention` subagents
(ADR-0100), run research-parallel orchestrations (ADR-0180), and will render structured PlanPanel
approval (ADR-0184). None of those generate a **task-specific ephemeral specialist team** with
per-specialist Pathfinder routing and a bounded dependency graph. The build plan at
`docs/plans/5.29-dynamic-specialist-rosters.md` is detailed; this ADR is the Accepted decision and
**differentiates** 5.29 from sibling multi-agent surfaces so Miton does not ship four competing
approval stories.

---

## Decision

Adopt **Phase 5.29 — Dynamic Specialist Rosters** as trail Step **25**, owned by this ADR. The plan
file remains the implementation checklist; when plan and ADR conflict, **this ADR wins**.

### Differentiation (locked)

| Surface                            | Owns                                                                                      | Does **not** own                                  |
| ---------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------- |
| **ADR-0184 PlanPanel**             | Structured plan markdown → per-task accept/reject → Moirai                                | Generating ephemeral agent definitions            |
| **ADR-0180 research orchestrator** | Parallel `researcher` sub-tasks + synthesis                                               | General specialist teams outside research         |
| **ADR-0100 `@mention`**            | Explicit user-named existing subagents                                                    | Planner-generated ephemeral rosters               |
| **This ADR (5.29)**                | Planner → validated `DynamicRosterPlan` → ephemeral registry → graph executor → promotion | Replacing PlanPanel, research mode, or `@mention` |

**One approval vocabulary:** roster approval reuses the PlanPanel / ActivityBlock accept-reject
pattern and G-08 verbs (Accept, Reject, Edit, Run). Do not invent a fourth checkbox idiom. Land
PlanPanel anatomy (DESIGN_AUTHORITY amendment) **before** 5.29.5 UI.

### Locked product rules

1. Planner returns a strict schema; reject cycles, unknown tools, invalid model requirements.
2. Generated specialists are **ephemeral** by default; promotion to reusable agents is explicit.
3. Per-specialist model selection goes through Pathfinder; no free-form model strings from the LLM.
4. Reuse `spawnSubagent` / existing executor — no second agent loop.
5. Aegis, Styx, Vault, Treasury, egress, and project approval boundaries are non-bypassable.
6. Chat-first: beginners see a concise team explanation; power users get Roster Trace detail.
7. Signature UI gate 4: chips and approval compose from Phase 8.1b adaptive chrome + Phase 4
   activity-block vocabulary; G-08 display names only.

### Sub-phases

Follow the plan’s 5.29.0–5.29.7 sequence. **5.29.0** (contracts) must land before runtime work.

---

## Consequences

### Positive

- Greppable owner for dynamic teams; plan is no longer “ADR TBD”.
- Prevents approval UX fork with 0184 / 0180 / 0100.

### Negative

- Hard dependency on PlanPanel anatomy amendment increases schedule coupling with Step 22.
- Ephemeral registry adds lifecycle complexity (expiry, cancellation, promotion).

---

## Alternatives

### A. Extend ADR-0100 only

Rejected — `@mention` is user-authored selection, not planner decomposition.

### B. Fold into ADR-0180

Rejected — research is one domain; rosters are general maker/developer work.

---

## Verification

- Trail Step 25 cites ADR-0215; plan header points here.
- Colocated tests for planner validation, graph executor bounds, and approval round-trip before
  close-out.
- Universal Surface Gate + discoverability registration for approval UI.

---

## Self-checks

- [x] AU English
- [x] No placeholders
- [x] Differentiation table present
- [x] Signature UI / G-08 cited

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
