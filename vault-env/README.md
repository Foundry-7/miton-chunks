# Credential resolution and secret-boundary patterns for Node tools (vault-env)

**Copy this if:** You need disciplined env-file parsing and credential lookup with explicit provenance in a Node tool.

**Keywords:** env file parser, credentials, secrets handling, dotenv, nodejs

The Node-side subset of the original project's vault package: resolving credentials
from environment / env files without leaking them into broader scopes
(`env.ts`, `credentials.ts`, `node.ts` + tests). The desktop/Tauri parts
of the original package are **not** included.

## Steal it if

You need disciplined env-file parsing and credential lookup in a Node
tool that handles API keys — as a pattern to adapt.

## Honest limits

This is a pattern extracted from a working system, **not an audited
security product**. Node-only; no encryption-at-rest claims. Review it
against your own threat model before trusting it with real secrets.

Verified Dec 2026 (`node.test.ts`, `env.test.ts` pass in the shelf test
run). Dec 2026 snapshot, unmaintained snapshot.
MIT — see `../LICENSE`.
