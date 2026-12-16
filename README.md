# Code chunks for AI coding agents (miton-chunks)

Copy-paste TypeScript chunks for building AI coding agents: model routing with ledger health and fallback, a persistent milestone engine, multi-harness skills sync (Claude Code / Codex / OpenCode / agy), context compression, durable workflow graphs, affected-test gating for Turbo monorepos, an Ollama adapter with verified tool support, and Tauri signed-release scripts. MIT licensed, unmaintained Dec 2026 snapshots, tests and design docs included where they could be made standalone. Steal the folders; there is no product here and no support.

## Find by problem

| If you need to… | Chunk | Start here |
|---|---|---|
| Route prompts to models by capability, cost, health | [`auto-routing/`](auto-routing/) + [`cli-routing-policy/`](cli-routing-policy/) | `auto-routing/routing.ts`, `cli-routing-policy/routing.ts` |
| Stop sending turns to slow or unaffordable models | [`cli-routing-policy/`](cli-routing-policy/) | `cliRoutingCandidates`, `treasuryHeadroomFromUsage` |
| Get model facts (context, prices, capabilities) offline-first | [`catalogue-client/`](catalogue-client/) | `modelsDevCatalogue.ts` |
| Persist project goals agents can act on across sessions | [`moirai/`](moirai/) | `moirai.ts` |
| Sync skills/settings across Claude Code, Codex, OpenCode, agy | [`agents-sync/`](agents-sync/) | `agents-sync.mjs` |
| Govern a skills registry and prompt library | [`skills-prompt/`](skills-prompt/) | `skills/`, `muses/` |
| Compress long agent context without breaking tool calls | [`forge/`](forge/) | `condenser.ts`, `cachePlan.ts` |
| Run agent workflows as a resumable graph | [`automaton/`](automaton/) | `executor.ts` |
| Make pre-push hooks and CI run the same affected tests | [`gate-suite/`](gate-suite/) | `gate-suite.mjs` |
| Call local Ollama models with verified tool support | [`ollama-adapter/`](ollama-adapter/) | `ollama.ts` |
| Match local models to a user's hardware | [`matchmaker/`](matchmaker/) | `modelLabs.ts`, `recommendationFilters.ts` |
| Work with GitHub/GitLab/Bitbucket PR mechanics | [`gitforge/`](gitforge/) | `client.ts`, `reviewDeltas.ts` |
| Sync state to a companion/mobile client | [`companion-protocol/`](companion-protocol/) | `contract.ts`, `projection.ts`, `deltas.ts` |
| Enforce repo conventions with guardrail lints that fail builds | [`lint-pack/`](lint-pack/) | `lint-*.mjs` |
| Resolve credentials with explicit provenance in Node | [`vault-env/`](vault-env/) | `env.ts`, `credentials.ts` |
| Ship signed Tauri releases on 3 OSes | [`release-pipeline/`](release-pipeline/) | `release-matrix.mjs`, `package-git-bash.mjs` |
| Learn from an ACP editor-protocol server | [`acp-server-reference/`](acp-server-reference/) | `COUPLING.md` first |
| Copy proven process docs (ADR close-out, lifecycle, runner design) | [`docs-playbook/`](docs-playbook/) | `adr-closeout-contract.md` |
| Study 3-OS shell confinement or UI specimens | [`reference/`](reference/) | `confinement.md`, `specimens/` |

## Chunk index

| Chunk | What it is | Tests |
|---|---|---|
| [`auto-routing/`](auto-routing/) | Capability demand, eligibility, shrunk lab priors, health, fallback (plus embeddings classifier heads) | Included, passing |
| [`cli-routing-policy/`](cli-routing-policy/) | Ledger health, fallback modes, treasury headroom, cost estimation (pairs with auto-routing + catalogue-client) | Included, passing |
| [`catalogue-client/`](catalogue-client/) | Offline-first models.dev client: live fetch, 24h cache, synthetic dated seed | Typecheck clean; upstream test omitted (provider-coupled) |
| [`moirai/`](moirai/) | Persistent milestone/task engine plus drift detection, blueprint, scaffolding | Included, passing |
| [`agents-sync/`](agents-sync/) | One `agents/` source generates every harness's skills/settings, with `--check` | Fixture-verified |
| [`skills-prompt/`](skills-prompt/) | Skill registry/invocation (with safety-scanned self-evolution) and prompt library | Included, passing |
| [`forge/`](forge/) | Context compression, cache planning, payload shrinking | Included, passing |
| [`automaton/`](automaton/) | Durable workflow-graph execution with stall detection | Included, passing |
| [`gitforge/`](gitforge/) | Forge-agnostic Git/PR core (adapters excluded, see its README) | Included, passing |
| [`ollama-adapter/`](ollama-adapter/) | Ollama provider: NDJSON streaming, verified capability probe, knobs split | Included, passing |
| [`matchmaker/`](matchmaker/) | Lab resolution, hardware fingerprint, recommendation filters, logo assets | Included, passing |
| [`companion-protocol/`](companion-protocol/) | Snapshot+delta sync protocol (snapshot; libp2p deps not installed at extraction) | Snapshot, see README |
| [`lint-pack/`](lint-pack/) | Greppable guardrail lints (tokens, model display, ADR close-out, docs) | Syntax-checked; upstream tests omitted |
| [`release-pipeline/`](release-pipeline/) | Tauri signed-release matrix, feed validation, Git-Bash bundling | Syntax-checked; git-bash test included (7/8) |
| [`gate-suite/`](gate-suite/) | Affected-test contract shared by pre-push hook and CI | Included, passing |
| [`vault-env/`](vault-env/) | Node credential resolution patterns (not an audited security product) | Included, passing |
| [`acp-server-reference/`](acp-server-reference/) | ACP server as coupled reference (see `COUPLING.md`) | Reference only |
| [`docs-playbook/`](docs-playbook/) | Verbatim process docs: ADR close-out, decision protocol, lifecycle, headless-runner design | Reference copies |
| [`reference/`](reference/) | Confinement notes, UI specimens, eval corpora, dashboard fixture | Reference only |

Every chunk has `DESIGN.md` (decisions and alternatives) and `MECHANICS.md` (module map, API surface, invariants, host seams, extraction notes), plus provenance copies of original design docs where they exist (`provenance/` folders, bannered verbatim excerpts).

## How to use this repo

Find your problem in the table above, open that folder, read its README top block, copy the folder. Chunk tests run from the repo root (the root `package.json` is private and exists only so tests can run; nothing here is published to npm):

```bash
pnpm install --ignore-scripts   # verification tooling only
./node_modules/.bin/vitest run moirai vault-env forge automaton gitforge skills-prompt auto-routing cli-routing-policy ollama-adapter matchmaker
node --test gate-suite/gate-suite.test.mjs release-pipeline/package-git-bash.test.mjs
```

For AI assistants: see [`llms.txt`](llms.txt) for a linked map of every chunk, and [`index.json`](index.json) for a machine-readable manifest (path, summary, keywords, entry files, dependencies, test command per chunk).

## Ground rules

- Unmaintained Dec 2026 snapshots. No support, no releases, no changelog. Issues and PRs are disabled.
- MIT licence (`LICENSE`); provenance and trademark terms in `NOTICE`. Original documents under `provenance/` folders are historical verbatim copies and may mention the original project by name.
- Pricing, scoring weights, priors, and catalogue data are dated snapshots. Re-derive them from your own evals before trusting rankings or costs.
