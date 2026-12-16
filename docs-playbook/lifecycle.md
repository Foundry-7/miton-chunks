# Implementer Lifecycle

```
branch → read context → colocate test → implement → verify → ledger → commit → push main
```

1. **Branch** — one `feature/`, `fix/` or `docs/` branch per logical change; merge to `main` the
   same day when ready.
2. **Read context** — `docs/development_trail.md` is the sole sequencing authority. Use
   `docs/active_context.md` for current status and `docs/implementation_tracker.md` for historical
   detail.
3. **Test first** — for behavioural code, colocate `*.test.ts(x)` next to the source and prove the
   red-green transition. Documentation-only work uses focused documentation checks.
4. **Implement** — minimum surface area, no drive-by refactors.
5. **Verify** — run all six commands in `docs/agents/context/verification.md`; confirm runtime code
   has a production caller and UI has a rendered mount.
6. **Ledger** — prepend a `## YYYY-MM-DD — <summary>` entry with `### What landed` and
   `### Verification` to `docs/progress_ledger.md`.
7. **Commit** — `subsystem: imperative summary` (AU English, <72 chars).
8. **Push** — after user approval, `git push -u origin <branch>` and then merge to `main` under the
   policy below. The pre-push gate suite must be green. Do not silently bypass it.

## Merge policy — direct push to `main` is the default

Pull requests are **not** required for direct LLM-driven development on this repository. When the
implementer is the LLM (or any local agent) operating against a feature branch:

- The branch is **pushed directly to `main`** once the gate suite passes (and, in the case of an LLM
  agent, the user has approved the push). The pre-push gate suite is the primary review gate; the
  Linux full-workspace post-push job supplies the complete TypeScript/PWA/Worker/browser backstop.
- The commit history on the feature branch is the audit trail — the ledger entry, development-trail
  close marker and per-commit messages carry the context a PR description would otherwise carry.
- Squashing at merge is **not** required. Each commit must be independently shippable; follow the
  active development-trail step's acceptance shape.

Pull requests are **reserved for external contributions** — anyone working outside the immediate
repository owner / agent loop. This includes:

- Third-party developers submitting changes via forks.
- Contributions from automated bots that operate in a separate trust domain (e.g. dependabot,
  code-review bots).
- Vendor or partner integrations where a code review is a contractual step.

External PRs follow the standard GitHub flow: fork → branch → PR → CLA signature check
(`docs/legal/CLA.md`) → review → merge. Miton hosts no general GitHub Actions PR gate (ADR-0068 —
day-to-day gates stay on the local agent); the two scoped workflow exceptions are
`companion-web-lock.yml` and the trimmed `push-ci.yml` (install, lint, typecheck, script tests and
the affected TS unit tests on one ubuntu runner, plus a focused windows build-wrapper job), both
scope-gated by `scripts/dependabot-config.test.mjs` so neither can grow into the general gate
ADR-0068 removed. Contributors should install husky and run `node scripts/gate-suite.mjs` (or push
so `.husky/pre-push` runs it) before merge; reviewers treat a green local gate as the quality bar,
not a remote Checks badge.

## Headless runner tasks

Tasks run unattended by `scripts/agent.ps1` are the exception to the direct-push default. Each one
lands through a `task/<id>` pull request labelled with its model maker. A model from a different
maker reviews it and sets the `review/cross-vendor` commit status, and the owner merges. The same
pre-push gate suite runs on every push. See [`../headless-runner.md`](../headless-runner.md).

## Gate bypass policy

The pre-push hook blocks a push on a failed gate. Normal work has no bypass: do not use `HUSKY=0`,
`git --no-verify` or an equivalent mechanism. If an infrastructure failure prevents the hook from
running, stop or obtain explicit user approval, run `node scripts/gate-suite.mjs --affected`
manually, and record the blocker, approval and exact evidence in the progress ledger. A skipped cell
remains skipped, not passed.

## Why this asymmetry

LLM-driven work already has a layered review (the user reviews each turn, the agent re-asserts
context on every session, the ledger captures rationale, the pre-push gate suite is the
deterministic check). Adding a PR step on top would be review-the-review with no new information.
External contributions, by contrast, cross a trust boundary and warrant the explicit review PRs
provide.
