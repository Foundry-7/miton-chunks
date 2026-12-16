# Skills + Muses mechanics

## Module map

**skills/** (`the skills package` extract):

| Area | Responsibility |
|---|---|
| registry/loader (`loader.ts` etc.) | Skill discovery and default skill set (`createDefaultSkills`, e.g. the `grill-me` read-only chat skill) |
| `selfEvolve/` | Session→skill proposal pipeline: `extractor.ts` (candidate extraction + PII redaction), `confidence.ts` (two-axis Aegis + quality scoring), `index.ts` (draft lifecycle, caps, nonce allocation) |
| `adapters/agentskills.ts` | agentskills.io-format adapter |
| `shared-types.ts` | Vendored `the shared package` types (Skill, CommandDefinition, ExecutionMode, routing…) |
| `aegis/` + `aegis-shim.ts` | Vendored Aegis safety surface actually imported: `pii.ts` (find/redact), `scan.ts` (injection detection), `multimodal.ts` (attachment scanning) |

**muses/** (`the muses package` extract): prompt library + structured
inference (`inference/`, `intent/`, `library/`, `i18n/`, `observability/`;
only external dep is `zod`).

## Invariants & failure behaviour

- Self-evolution: a non-zero Aegis axis blocks auto-registration
  regardless of quality score; daily caps turn excess proposals into
  drafts for review; concurrent proposals get distinct nonces so
  drafts can't collide (all covered by tests).
- Registry lookups return `undefined` for unknown skills — hosts must
  handle absence, skills never throw on lookup.

## Host seams

You supply: skill source folders on disk, any host scan bridge for
safety findings (the original project routed summaries to its safety store), and
your execution environments. Replace `shared-types.ts` types with
your own contracts if they diverge.

## Tests & extraction notes

Included tests pass in the shelf run, including the `grill-me`
reference-copy test (fixture `arts/grill-me.md` included at
`../arts/` relative to `skills/`). Extraction vendored only the Aegis
modules actually imported (`pii`, `scan`, `multimodal`) rather than
the whole Aegis package.
