# vault-env mechanics

## Module map

| File | Responsibility |
|---|---|
| `env.ts` | Env-file parsing (`parseEnvFile`), source types (`EnvSource`, `ResolvedKey`), `EnvFileReader` seam, path joining |
| `credentials.ts` | Project credential YAML parsing, provider/account picking (`PROJECT_CREDENTIAL_PROVIDERS`, `pickAccountForProvider`) |
| `node.ts` | Node-side execution helpers (`CredentialCommand`/`CredentialCommandResult`) |

Only import in the subset: `node:child_process`. No `@miton/*` deps.

## Public surface (highlights)

- `parseEnvFile(raw): Record<string,string>`
- `parseCredentialsYaml(...)`, `pickAccountForProvider(...)`
- `PROVIDER_KEY_NAMES` / `ProjectCredentialProvider` — the author's provider key table; **replace with your own providers**

## Invariants & failure behaviour

- Resolution returns provenance with the value; callers must not log
  the value field (the type can't stop them — treat `ResolvedKey` as
  radioactive beyond the call site that consumes it).
- Malformed env/YAML input yields parse results/errors from the
  parser, never silent half-credentials (see tests for cases).

## Host seams

You supply: where `.env` files may be read from (the walk-up search is
a policy choice — disable it if your threat model disallows parent-dir
env files), the provider/key-name table, and any OS-vault backend
behind `EnvFileReader`.

## Tests

`env.test.ts`, `node.test.ts`, `credentials.test.ts` included and
passing in the shelf run (`vitest run vault-env` from shelf root).
Extraction: files copied verbatim; desktop/Tauri files excluded.
