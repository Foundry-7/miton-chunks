# Gate-suite design

## Problem

In a monorepo, "run the tests" locally and in CI drift apart: different
commands, different selections, green in one place and red in the
other. the original project needed **one** contract that both the pre-push hook and
CI call, which runs affected tests for a change instead of everything.

## Decisions

- **One tool, one contract.** `gate-suite.mjs` owns construction of
  the test run (Turbo filters, affected-package computation from a
  base SHA); CI borrows it with `--unit-only --no-browser --affected`
  rather than duplicating Turbo construction in YAML. The hook is
  the authority; CI is the second gate, not a reimplementation.
- **Affected means diff-based.** Base SHA in, affected packages up
  (via the workspace dependency graph), unit tests for those packages
  out. Docs-only changes still exercise the affected TS graph through
  the same path.
- **Budgets are enforced, not aspirational.**
  `suite-duration-budget.mjs` tracks per-suite durations so slow
  suites are visible as they creep.
- **Attestation, not vibes.** Visual/UI gates produce attestations
  (`visual-attestation.mjs`, `visual-specimens.mjs`) recorded against
  the exact SHA gated — a pass for a different commit is not a pass.

## Alternatives rejected

- *Full suite everywhere* — correct but slow; the hook would be
  bypassed in practice, which is worse than a scoped gate.
- *CI-only gating* — failures arrive after the push, gated by nothing local.

## Dated assumptions

pnpm + Turbo monorepo, Dec 2026. the original project package names and UI-gate
commands are inside the suite — the extraction cost is renaming
those, not rethinking the contract.
