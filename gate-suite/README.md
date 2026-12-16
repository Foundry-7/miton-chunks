# Affected-test selection for Turbo monorepos: one contract for hook and CI (gate-suite)

**Copy this if:** Your pre-push hook and CI run different tests, so green in one place means red in the other.

**Keywords:** turbo, affected tests, monorepo ci, pre-push hook, test selection

the original project's `scripts/gate-suite.mjs` (+ `suite-duration-budget.mjs`,
`visual-attestation.mjs`, `visual-specimens.mjs`): the single contract
that decides which tests a change must run (`--affected` diffs against
a base SHA and drives Turbo), reused by both the local pre-push hook
and CI so the two never drift.

## Steal it if

Your monorepo CI and your pre-push hook have quietly diverged and you
want one affected-selection contract both call.

## Assumptions (adapt before use)

- pnpm + Turbo workspace; the original project package names and UI-gate commands
  appear inside the suite — replace them with your own.
- The test reads `.husky/pre-push` at the repo root (tuple parsing /
  attestation). The author's hook is included at the shelf repo root
  `.husky/pre-push` as that fixture; it is inert text in this repo
  (no hooks are installed from it).

Verified Dec 2026: `gate-suite.test.mjs` passes standalone (56 tests).

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
