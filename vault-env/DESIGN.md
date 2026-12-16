# vault-env design

## Problem

Developer tools juggle API keys from many sources (process env, `.env`
files, OS vaults, per-project credential stores). Ad-hoc `process.env`
reads leak keys into logs, pick the wrong source, and make rotation
impossible. the original project needed one resolution order with explicit provenance.

## Decisions

- **Resolution order is data, not folklore.** Sources are an explicit
  chain — vault → `process.env` → cwd `.env` → walk-up `.env`
  (`EnvSource` in `env.ts`) — and every resolved key carries its
  source (`ResolvedKey`), so callers can audit where a credential
  came from instead of guessing.
- **Parsing is boring on purpose.** `parseEnvFile` handles the boring
  95% of dotenv syntax deterministically; no interpolation magic, no
  shell evaluation. Credentials YAML (`parseCredentialsYaml`,
  `pickAccountForProvider`) is parsed, never executed.
- **Node subset only in this chunk.** The original package also had
  Tauri desktop bindings (`invoke.ts`, `env-desktop.ts`) which are
  excluded here; `node.ts` covers process execution needs via
  `node:child_process` only.

## Alternatives rejected

- *dotenv expansion/interpolation* — surprising and unsafe next to secrets.
- *Single global env read at startup* — provenance and per-project
  scoping are the point.

## Dated assumptions / honesty

Extracted Dec 2026 (Dec 2026 snapshot) (`packages/vault/src/{node,env,credentials}.ts`).
This is a pattern, not an audited security product: no encryption at
rest, no side-channel claims. Full hardening context: `provenance/`
ADR-0143 (summarised there, not a substitute for your own review).
