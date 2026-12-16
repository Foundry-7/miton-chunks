# Docs playbook — process documents worth stealing

**Copy this if:** You run AI-assisted development and want proven process rules (ADR close-out, decision protocol, lifecycle, headless runner design) instead of inventing them.

**Keywords:** adr, decision protocol, development lifecycle, ai-assisted development, process documents

Verbatim excerpts from the original project's process documentation, included because
the *process* was a large part of the work and other teams running
AI-assisted development keep reinventing it badly:

- `adr-closeout-contract.md` — no trail step closes without a
  non-test production caller per differentiating artifact, and partial
  scope lists every open item inline with a destination.
- `decision-protocol.md` — how decisions get made/recorded instead of
  relitigated in chat.
- `lifecycle.md` — branch → read context → colocate test → implement →
  verify → ledger → commit → push, including the direct-to-main merge
  policy and its headless-runner exception.
- `headless-runner.md` — the full headless agent runner design: task
  files with `owns:`/`accept:`, worktree-per-task runs, cross-vendor
  PR review (`review/cross-vendor` status), subscription budget
  pacing, spend logging, and the ship gate. Added Dec 2026 as a
  design document; the runner code itself is not in this shelf.

## Honest limits

These are the author's documents for the author's repo: the original project names,
ADR numbers, and internal paths remain as a worked example. Adapt the
structure and rules; don't expect the references to resolve. No
secrets or credentials are included.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
