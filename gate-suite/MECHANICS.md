# Gate-suite mechanics

## Module map

| File | Responsibility |
|---|---|
| `gate-suite.mjs` | The contract: affected computation, suite definitions, `--unit-only/--no-browser/--affected/--base` handling, pre-push tuple parsing |
| `suite-duration-budget.mjs` | Per-suite duration budgets |
| `visual-attestation.mjs` | Visual-gate attestation records |
| `visual-specimens.mjs` | Specimen registry for visual gates |
| `gate-suite.test.mjs` | Included test suite (56 tests, passing) |

## Control flow (affected path)

Base SHA → changed files → affected packages (workspace graph) →
Turbo unit-test run scoped to those packages → duration-budget check.
The pre-push hook forwards git's ref tuples untouched; the suite
gates each exact local SHA against its remote base and skips
deletion-only refs.

## Invariants & failure behaviour

- A gate result is only valid for the exact SHA it ran on
  (attestation binds SHA + suite).
- Missing base (first push / shallow clone) degrades to a full run,
  never to a silent pass.
- The suite fails closed on unknown flags rather than ignoring them.

## Host seams

You supply: Turbo workspace, your suite definitions (replace the original project's
package names/UI gates), a base-SHA source (`--base`, CI env, or hook
tuples), and optionally `.husky/pre-push` (fixture included at shelf
root — inert here, live in your repo).

## Tests & extraction notes

`gate-suite.test.mjs` passes standalone in this repo (56/56) once the
`.husky/pre-push` fixture sits at the repo root, exactly as it would
in your repo at `scripts/` + `.husky/`. Files copied from the original project's
`scripts/` verbatim. Expect to edit suite definitions, not the engine.
