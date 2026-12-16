# agents-sync mechanics

## Module map (single file, `agents-sync.mjs`)

| Piece | Responsibility |
|---|---|
| `listFiles(dir)` | Recursive file listing (sorted walk) |
| `buildOutputs(root)` | Pure map: repo-relative output path → content, for every harness file |
| `diff(outputs, root)` | Classify missing / stale / extra vs disk |
| `write(outputs, root)` | Delete extras, write changed files |
| `AGY_PERMISSIONS` | Example deny/allow policy exported for reuse/customisation |
| `SKILL_MIRRORS` | `['.agents/skills', '.claude/skills']` mirror targets |
| CLI tail | `--check` exits 1 listing problems; otherwise writes |

## Public surface

`buildOutputs(root?)`, `diff(outputs, root?)`, `write(outputs, root?)`,
`AGY_PERMISSIONS`, `SKILL_MIRRORS`, `ROOT`. Importing the module has
no side effects (`isMain` guard).

## Invariants & failure behaviour

- **Extras are deleted on write.** This is intentional (stale mirrors
  are bugs) and dangerous if you point `AGENTS_SYNC_ROOT` at a tree
  with hand-maintained files in the output paths. `--check` first.
- Generation is deterministic: same `agents/` tree → same output bytes
  (sorted walks, stable JSON formatting).
- Missing `agents/skills/` is treated as empty, not an error — a repo
  with only settings still syncs.

## Host seams

You supply: an `agents/skills/**` source tree (any `SKILL.md` layout),
and your own permission-policy constants. The script supplies the rest.

## Tests

No upstream unit test existed; extraction verified on a fixture tree:
`--check` fails listing 6 missing files → write → `--check` passes
("6 generated files match agents/"). Re-run that as your smoke test.
