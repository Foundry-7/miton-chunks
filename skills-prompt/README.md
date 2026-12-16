# Skill registry, invocation policy, and prompt library for coding agents (skills + muses)

**Copy this if:** You are building a skills system for coding agents and need a registry, invocation policy, and structured prompt inference.

**Keywords:** agent skills, skill registry, SKILL.md, prompt library, zod, typescript

Two related extractions from the original project:

- `skills/` — the skill registry, invocation, and routing-signal layer
  (`the skills package`), including the self-evolution proposal pipeline.
  Its only external surfaces were `the shared package` types (vendored as
  `shared-types.ts`) and `the aegis safety package` safety helpers (vendored under
  `skills/aegis/` as `pii.ts`, `scan.ts`, `multimodal.ts`, re-exported
  via `aegis-shim.ts`). One upstream test reads `../arts/grill-me.md`;
  that fixture is included at `arts/grill-me.md`.
- `muses/` — prompt library and structured prompt inference
  (`the muses package`, zero internal deps; only runtime dep is `zod`).

## Steal it if

You're building a skills/prompts system for coding agents and want a
worked registry + invocation implementation in TypeScript.

Verified Dec 2026: included tests pass standalone in the shelf run
(see root README; `zod` is in the shelf root devDependencies).

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
