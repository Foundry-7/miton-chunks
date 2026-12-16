# ADR Close-out Contract

This is the close-out convention for Architecture Decision Records and the development trail. It
exists to prevent a tested core layer or a partially shipped phase from being recorded as fully
complete.

## Amendment versus immutability

An Accepted ADR's original Context, Decision, Consequences and Alternatives remain the historical
record. Do not rewrite them to match a later implementation.

- Add a dated `## Amendment — <topic>` section for a clarification, implementation detail or
  close-out evidence that does not reverse the accepted decision. Record the reason and link the
  supporting evidence. Update the index status to `Accepted (amended YYYY-MM-DD — see "<section>")`.
- If the decision itself changes, write a new ADR that supersedes the old one and link both records.
  Do not turn the old Decision section into the new decision.
- Adding or refreshing a `## Close-out contract` is evidence maintenance, not a decision amendment.
  It must still satisfy the live-artifact and partial-scope rules below.

The development trail remains the sequencing authority; an amendment or close-out note never opens a
second queue.

## Pattern 0: Close-out Population Coverage

An ADR cannot be protected by the live-artifact checker if no close-out contract was ever added. The
checker therefore also builds a candidate population from:

- Accepted ADRs created after the latest recorded full sweep; and
- Proposed ADRs whose canonical phase/tracker records contain completion claims or checked
  implementation sections.

Every candidate must either contain a `## Close-out contract` with at least one `Live artifact`
declaration or appear as `Revalidate ADR-XXXX` in the current dated coverage register under
`docs/audits/`. A revalidation row is explicit audit debt, not an exemption or completion claim. It
may be removed only when a source audit records the outcome or a valid live-artifact contract is in
place.

## Pattern 1: Live Artifacts

An ADR that names an exported module, function, command, store, component, or other implementation
artifact must include a `## Close-out contract` section before its ADR or trail step can be marked
closed.

Each required artifact is declared with one line using this form:

```text
- Live artifact: `relative/path.ts`#`exportedSymbol` — non-test caller required
```

Rules:

- Use a repository-relative path and the exact exported symbol or command name.
- Add one line for every differentiating or user-visible artifact named by the Decision section; do
  not list incidental helpers that cannot establish feature completeness.
- A close-out check must find at least one production caller outside `*.test.*`, `*.spec.*`, test
  fixtures, and documentation. A definition, barrel re-export, or test-only import is not a caller.
- Commands must be checked at both ends of the boundary: the Rust command definition and its
  frontend invocation/consumer. A registered command with no consumer is not live.
- If an artifact is intentionally deferred, do not declare it as live. Record it under the partial
  scope rule below and leave the trail entry open or explicitly partial.

The mechanical checker at `scripts/lint-adr-closeout.mjs` reports the ADR, artifact, and
missing-caller reason. It is a close-out gate, not a general dead-code detector: it checks the
explicitly declared contract lines and the candidate-population coverage described above.

## Pattern 5: Partial Scope

`✅ CLOSED` means all acceptance criteria in scope shipped. A phase that ships a useful subset must
not use an unqualified close marker. Use this exact shape on the same trail line:

```text
✅ CLOSED (partial: `item-a`; `item-b` deferred to Step N / follow-up ADR-XXXX)
```

Rules:

- Name every open acceptance item inline; “minor gaps”, “follow-up work”, and similar summaries are
  not sufficient.
- Give each open item a destination: a numbered trail step, a follow-up ADR, or an explicit
  post-beta/release milestone.
- Keep the same item names in the ADR's implementation/deferral section and in the trail line so a
  later audit can compare them without interpretation.
- A plain `✅ CLOSED` line is permitted only when there are no open acceptance items.
- A partial close is still a useful milestone, but it must remain searchable as partial and must not
  be included in summaries that claim all acceptance criteria are complete.

## Re-audit Cadence

The ADR implementation sweep runs at the earliest of these triggers:

1. Every fifth completed development-trail step, counting from the last sweep.
2. Immediately when a new ADR or trail step references an ADR whose close-out line is marked
   partial.
3. Before beta/release readiness is declared.

The sweep records its date, range of ADRs checked, partial closures re-checked, and unresolved
findings in `docs/audits/`. The next due step is written in the sweep's closing note. A triggered
sweep does not reset the five-step counter until its results are recorded.

**Cadence marker (2026-09-24).** The
[`2026-09-24 ADR implementation sweep`](audits/2026-09-24-adr-implementation-sweep.md) rechecks the
completed development-trail claims since Step 45 (Steps 57, 57a–57d and 59), the partial Step 53.3
close, and Step 60. Its close-out population check scans every declared live artifact in the ADR
corpus. This **resets the five-step counter to zero** at Step 60. The next periodic sweep is due
after five more completed trail steps (Step 65). The independent beta/release trigger remains
active: the pre-beta verdict is still 🔴 **NOT READY FOR BETA** pending Step 56.3, and the sweep
records ADR-0293 as open revalidation debt before that milestone.

## Pattern 6: Agent-facing prompt + tool + scope + eval

Any ADR or trail step that adds or changes an **agent-facing capability** (a tool the model can
call, a behavioural contract in `AGENT_BASE_PROMPT`, a workspace mode scope, or a tool-use eval
case) must record the four-way sync row before `✅ CLOSED`:

```text
- Agent sync: prompt=touched|N/A; tool=touched|N/A; scope=touched|N/A; eval=touched|N/A
```

Rules:

- **prompt** — `AGENT_BASE_PROMPT` (or a mode/skill prompt) updated when the capability changes
  proactive behaviour; otherwise N/A.
- **tool** — registered in `createAgentTools` or host bridge; inventory updated in
  `packages/tools/src/agent-tool-manifest.json`.
- **scope** — `SURFACE_TOOL_MAP` / `RegisteredTool.modes` / `manifest.surfaces` updated so the tool
  is available on the intended workspace surfaces only. Native desktop model tools must also be
  present in the generated Rust execution manifest.
- **eval** — ADR-0176 `TOOL_USE_CASES` extended when the change is a behavioural contract; otherwise
  N/A.

`pnpm lint:prompt-tool-sync` (ADR-0202) is the mechanical gate for inventory honesty. The trail row
is the human checklist that the gate cannot invent (whether a behavioural eval case was warranted).

## Review Checklist

Before adding `✅ CLOSED` to a trail entry:

- [ ] The ADR is covered by a close-out contract or a visible revalidation row.
- [ ] Every Decision-section implementation artifact has a `Live artifact` declaration.
- [ ] Each declared artifact has a non-test production caller, including both sides of Rust IPC.
- [ ] Every open acceptance item is either shipped or named inline as partial with a destination.
- [ ] Agent-facing work records the Pattern 6 prompt/tool/scope/eval sync row (or N/A).
- [ ] The current re-audit counter and trigger status are recorded in the close-out note.

The contract is intentionally explicit rather than fully inferred. Inference from ADR prose was the
failure mode this process is replacing.
