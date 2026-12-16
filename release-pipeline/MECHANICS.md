# Release pipeline mechanics

## Module map

| File | Responsibility |
|---|---|
| `release-config.mjs` | Fleet/version/signing-presence config; imports `../ops/fleet.json` (shelf root `ops/`, example stub) |
| `release-matrix.mjs` | Platform × channel build matrix derivation; refuses inconsistent signed/unsigned requests |
| `validate-beta-publication.mjs` | Pre-publish validation: tag, signed update entries, checksums |
| `package-git-bash.mjs` | Portable Git-Bash discovery (`gitRootCandidates`, `pickGitRoot`) and bundling |

## Control flow (typical)

Config (fleet + version + cert presence) → matrix derivation →
per-platform package/sign/smoke (CI) → manifest + checksums →
`validate-beta-publication` → feed pointer advance. Any inconsistent
step aborts before artifacts move.

## Invariants & failure behaviour

- Signed channel + missing certificate = hard refusal, never an
  unsigned fallback in disguise.
- Feed validation checks every asset checksum before publishing.
- `pickGitRoot` returns the first candidate that actually contains
  `bash.exe` — preference order is Program Files, (x86), LocalAppData.

## Host seams

Your fleet map, signing certificates/keys (secret names only here),
bucket credentials, Tauri config, and smoke scripts. Replace every
`miton`-named env/secret reference with your own.

## Tests & extraction notes

`package-git-bash.test.mjs` is included: 7/8 pass — the one failure
(path-separator assertion on `Program Files\Git`) reproduces on macOS
in the original repo and is pre-existing, not extraction damage.
`release-matrix`/`validate-beta-publication` upstream tests asserted
the author's fleet values/layout and are omitted; scripts are
syntax-checked. `fleet.json` in this repo is a stub (see DESIGN.md).
