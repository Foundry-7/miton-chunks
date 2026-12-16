# Headless agent runner and cross-vendor review

The runner drives the `claude`, `codex` and `opencode` CLIs unattended. Each run takes one task from
[`tasks/`](../../tasks/README.md) on its own branch and git worktree, then a model from a different
maker reviews the pull request. The verdict lands as the `review/cross-vendor` commit status.

This is the one sanctioned PR flow for local agents: interactive LLM sessions keep the
direct-to-main policy in
[lifecycle](context/lifecycle.md#merge-policy--direct-push-to-main-is-the-default).

## Commands

| Command                                    | What it does                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `scripts/agent.ps1 usage`                  | Each subscription's 5-hour, weekly and monthly use against its headless cap  |
| `scripts/agent.ps1 run MT-001 -Agent auto` | Claim, work and hand in one task with the subscription with most headroom    |
| `scripts/agent.ps1 run MT-001 -DryRun ...` | Check the task is claimable and print the plan, with no side effects         |
| `scripts/agent.ps1 review 12 -Agent auto`  | Cross-vendor review of PR #12; posts a comment and `review/cross-vendor`     |
| `scripts/agent.ps1 fix 12 -Agent auto`     | Send PR #12's review findings and failures back to a CLI of its own maker    |
| `scripts/agent.ps1 ship 12 [-Wait]`        | Merge PR #12 once the review, task, draft and conflict gates pass            |
| `scripts/agent.ps1 spend`                  | Measured spend and first-review pass rate per harness, model and tier        |
| `pnpm agent:check`                         | The AGENTS.md verify list in order; `--from <n>` resumes, `--affected` gates |
| `pnpm agent:doctor`                        | Toolchain, GitHub login, CLI and `.env` checks for a run                     |
| `pnpm agents:sync`                         | Regenerate `.claude/`, `.agents/`, `.codex/` and `opencode.json`             |

`-Agent` takes `auto`, `claude`, `codex`, `opencode` or `antigravity`; `auto` never sends a heavy
run to OpenCode. Other flags: `-Effort light|standard|heavy` overrides the task tier (for reviews it
takes `review_docs|review|review_critical`, otherwise chosen from the changed files),
`-Reasoning <level>` overrides the tier's reasoning level (Claude gets `--effort`), `-Model <id>`
picks a model for a named agent, `-TimeoutMinutes` (default 90 for runs and fixes, 30 for reviews),
`-IgnoreBudget`, `-NoVerifyRun` (skip the runner's accept re-run), `-AllowHeavyReview`, and
`-Ref <git-ref>` to preview a task that has not landed on `main` yet (dry runs only). On Linux and
macOS use `bash scripts/agent.sh` with `--agent`, `--effort`, `--dry-run` and so on.

## What a run does

1. Fetches `origin/main` and refuses the task unless it is `status: todo`, its `depends_on` tasks
   are done, and no `task/<id>` branch or open or merged PR exists. A closed PR frees the task
   again.
2. Picks the harness and model: the task's `effort:` selects the tier in
   [`agents/toolchain.toml`](../../agents/toolchain.toml) and `auto` takes the most headroom.
3. Creates `task/<id>` in `../mt-wt/<id>`, runs `pnpm install --frozen-lockfile`, commits the claim
   through the Husky hooks, pushes through the pre-push gate suite, and opens a draft PR labelled
   `vendor:<maker>`.
4. Runs `pnpm agent:doctor`, then launches the CLI with
   [`agents/prompts/task.md`](../../agents/prompts/task.md). Output is copied to `../mt-wt/_logs/`.
5. Hands in. The agent writes only files plus `.agent/commit.md` and `.agent/pr.md`. The runner
   refuses to push when:
   - a change falls outside `owns:`;
   - the commit header breaks `commitlint.config.js`;
   - a `done` task has no `docs/progress_ledger.md` entry.

   Otherwise it commits with an `Agent: <harness>/<model>` trailer, pushes and updates the PR body.

6. Verifies outside any sandbox: it re-runs every `accept:` command in the worktree and appends a
   **Runner verification** table to the PR body, beside the gate suite the push already ran. A
   failed round is recorded under `../mt-wt/_verify/<head sha>.md` and feeds the next `fix`. The PR
   goes ready only when the task says `status: done`, every check passed and the live head is still
   the one verified; then the worktree is removed.
7. Logs the round's subscription spend (usage before and after) to `../mt-wt/_logs/spend.jsonl` and
   adds a `Spend:` line to the PR body.

## What a fix does

`fix <pr>` closes the loop after a REQUEST CHANGES review, red CI or a failed runner verification:

1. Snapshots the PR (head SHA, branch, `vendor:` label) and collects the latest REQUEST CHANGES on
   that head, the newest failed CI log and any `_verify` record into `.agent/fix.md`. With none of
   those it stops: nothing to fix.
2. Takes `owns:` and `accept:` from the task file on `origin/main`, never from the PR, and refuses a
   PR that changed them: a PR cannot widen its own permissions.
3. Picks a harness whose model maker matches the PR's `vendor:` label, so the re-review stays
   cross-vendor, and checks out the branch in `../mt-wt/<id>`. A leftover worktree is reused only
   when clean and not diverged from the snapshot; local work is refused, never destroyed.
4. Launches the CLI with [`agents/prompts/fix.md`](../../agents/prompts/fix.md), then runs the same
   hand-in checks as a run. Before publishing it confirms the PR is a draft, then pushes with
   `--force-with-lease` on the snapshot head, re-verifies, and restores readiness only for a
   verified `status: done` head. The new head needs a fresh review.

## What a review does

1. Reads the PR and its `vendor:<maker>` label, and refuses a reviewer from the same maker.
2. Checks out the exact head SHA in `../mt-review/<pr>`, installs, and writes `.agent/pr.json` and
   `.agent/pr.diff`.
3. Picks a review tier from the changed files (`review_docs`, `review` or `review_critical`; see the
   `mt-review` skill), resets every auto-loaded instruction file in the worktree to `origin/main`'s
   copy, and copies `AGENTS.md` and the rubric into `.agent/trusted/`, so a PR cannot rewrite its
   own review. It launches the reviewer with the prompt from `origin/main`
   ([`agents/prompts/review.md`](../../agents/prompts/review.md)) plus the tier's rules and, after
   two earlier REQUEST CHANGES rounds, an instruction to converge. Reviewers read CI's result for
   the full check, run the task's `accept:` commands and focused tests, and check each `criteria:`
   item. A harness's heavy model is refused for reviews unless `-AllowHeavyReview`. `-IgnoreBudget`
   never lifts OpenCode's caps.
4. Reads `.agent/verdict.md`. Its first line must be `APPROVE` or `REQUEST CHANGES`. If the head
   moved during the review, nothing is posted. Otherwise the runner posts the comment and the
   `review/cross-vendor` status with a `Spend:` line, then removes the worktree.

Every agent shares your GitHub account, so GitHub ignores an approval from the PR author. The
commit status is the signal.

## What ship does

`ship <pr>` (ported from Last Light, without its `design/` sign-off gate) refuses unless the PR is
open, targets `main`, is not a draft, does not conflict, lists every changed file, has
`review/cross-vendor = success` on its head and, for a `task/<id>` branch, a task file saying
`status: done`. It then squash-merges bound to that exact head (`--match-head-commit`; never GitHub
auto-merge, which could outlive the gated head). A branch behind `main` is updated and needs a fresh
review. `-Wait` polls up to 20 minutes for the remaining checks. `review/cross-vendor` is not a
required check on `main`, so ship itself is the gate: merge through it.

## Files

- `scripts/agent/`: `agent.mjs` (runner), `usage.mjs` (subscription probes), `spend.mjs` (spend log
  and report), `doctor.mjs`, `check.mjs`, `env.mjs` and `toml.mjs`. Tests:
  `scripts/agent-runner.test.mjs` (Miton specifics), `agent-runner-loop.test.mjs` (run, fix and
  review), `agent-spend.test.mjs` and `agent-usage.test.mjs`. The runner is ported from the Last
  Light repository's; keep the two in step when either changes.
- `agents/`: `toolchain.toml`, `prompts/` and `skills/` (`mt-task-loop`, `mt-review`), the sources
  for `pnpm agents:sync`. Never hand-edit `.claude/settings.json`, `.claude/skills/`,
  `.agents/skills/`, `.codex/config.toml` or `opencode.json`.
- `tasks/`: the queue, documented in [`tasks/README.md`](../../tasks/README.md).

## One-time setup

- **CLIs:** install them with `npm install -g --prefix ~/.npm-global <package>@<version>` (versions
  in `agents/toolchain.toml`), put that folder on `PATH`, and log in once interactively. opencode
  logs in under `XDG_DATA_HOME=$HOME\.opencode-data\data`, shared with the Last Light runner.
- **Workspace trust:** open `claude` once in the repository and accept the trust dialog. Until then,
  headless `claude -p` ignores the `.claude/settings.json` allow list and refuses every shell call.
- **Codex trust:** run `codex` once in the repository so `.codex/config.toml` applies.
- **Antigravity CLI (`agy`):** your Google AI subscription. Not an npm
  package: install with Google's script (manual, maintainer-approved),
  `https://antigravity.google/cli/install.ps1 --dir ~/.agy-data/bin --skip-aliases`, then `agy login`
  once. The install and login are shared with the Last Light runner. Details that differ from the
  other harnesses:
  - The effort is part of the model slug (`example/model-26` to `-xhigh`), so `-Reasoning` is
    refused.
  - Permissions come per run from `.agents/agy-settings.json` (generated by `pnpm agents:sync` from
    `AGY_PERMISSIONS`; the user's own agy settings are never touched). Headless mode cannot prompt,
    so a tool call without an allow rule is soft-denied: the CLI exits 0, and the runner reads
    `denied_actions` in the JSON envelope. A run fails when a call was denied and the model gave no
    answer; if the model worked around the denial the run continues and the denial is logged (the
    hand-in checks still decide). Each run gets a copy of the settings under `.agent/` with
    read-only access to the Rust crate sources in `~/.cargo`. Every shell command is allowed and the
    deny rules are the boundary (deny wins over allow): `git push` in any form, `git reset --hard`,
    `git clean`, `--no-verify`, `HUSKY=0`, recursive deletes, any `.env` path,
    `pnpm deploy|publish| release:config|specimens:publish`, `wrangler deploy`, network clients
    (`curl`, `ssh` and similar) and `gh` writes. This follows Last Light (the author's decision,
    2026-12-11). It is a blocklist: a command that hides its payload (base64 piped to a shell) is
    not stopped, and reviewers read untrusted PR diffs, so a prompt injection could run one in the
    review worktree, which holds no production credentials.
  - `agy usage --json` supplies the 5-hour and weekly windows of the model's group (ExampleG and
    Claude have separate quotas); caps are 60% and 80%. Token counts from each run go in its spend
    row.
  - It updates itself in the background, so the doctor checks the `1.5.x` line instead of an exact
    version.
  - Google staff say a consumer login is not supported for unattended loops: keep runs modest and
    never poll.
- **GitHub:** `gh auth login`. The runner creates the `vendor:*` labels itself.

## Troubleshooting

- **Run stopped with the worktree kept:** read the log in `../mt-wt/_logs/`, fix the hand-in in
  `../mt-wt/<id>`, then commit and push by hand, or remove the worktree and branch and re-run.
- **Over budget:** `scripts/agent.ps1 usage` shows when each window resets. Use `-Agent auto`, wait,
  or pass `-IgnoreBudget`.
- **Pre-push gate failed:** the runner never bypasses hooks. Fix the failure in the worktree and
  push again; see [gate bypass policy](context/lifecycle.md#gate-bypass-policy).
- **PR left a draft after verification failed:** `scripts/agent.ps1 fix <pr> -Agent auto` feeds the
  recorded failures back to the PR's maker.
- **`sh` or `grep` not found in a run:** the runner appends Git for Windows' `usr/bin` to the
  agent's `PATH`; install Git for Windows in the default location if it is elsewhere.
- **Worktree folder will not delete:** `node_modules` paths can pass Windows' 260-character limit.
  Set `git config core.longpaths true` once in the checkout, and remove a leftover folder with the
  long-path prefix, for example `Remove-Item -LiteralPath '\\?\D:\Miton Dev\mt-wt\MT-001' -Recurse`.
