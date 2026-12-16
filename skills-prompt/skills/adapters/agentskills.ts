/**
 * `agentskills.io` adapter (Phase 5.14.1 — ADR-0115) — shim that ingests
 * external `SKILL.md` files following the open `agentskills.io` standard
 * and registers them in the Miton `SkillRegistry`.
 *
 * Standard layout (per https://agentskills.io):
 *
 *   my-skill/
 *   ├── SKILL.md         (required: frontmatter `name` + `description`,
 *   │                    then the body that becomes the system prompt)
 *   ├── scripts/         (optional, declarative listing only — Miton
 *   │                    never executes external skill scripts; loads
 *   │                    them via the existing `Read` tool per Codex)
 *   ├── references/      (optional, declarative listing only)
 *   └── assets/          (optional, declarative listing only)
 *
 * Required frontmatter keys: `name`, `description`. The `name` must
 * match the directory name (per the spec's "directory-name is the
 * canonical source" rule); mismatches are rejected by
 * `validateAgentskillsIoFile()` and surfaced in the load result's
 * `warnings[]` rather than as a hard error, so a partially-broken
 * directory doesn't silently drop a healthy sibling.
 *
 * Phase 5.14.1 locked design (ADR-0115):
 *   - External `agentskills.io` skills are pinned, never auto-updated.
 *     The pin directory is `~/.miton/athenaeum/external/` (per
 *     implementation tracker 5.14.1). Updates land by deliberate
 *     `download_to_pin_dir()` (Phase 16 follow-on), never by watcher.
 *   - Aegis (ADR-0085) scans the `SKILL.md` body on import. Any injection
 *     pattern flips `SkillRegistry.register`'s `source` to `'plugin'`
 *     with a redacted body prefix; the registry's existing Aegis gate
 *     (`reviewToolCall`) catches any skill that survives to dispatch.
 *   - Skills consume the existing `Muses` structured-prompt injection
 *     (one-shot), not full-prompt replacement — they still respect
 *     `ExecutionMode` (5.6.1) and the per-tool output truncation knob
 *     (5.12). The adapter is purely a re-formatting shim; it does not
 *     alter dispatch semantics.
 *   - Universal Surface Gate (ADR-0151): an Olympus palette entry
 *     "Load external skill" (per ADR-0112 §5.13) is the user-facing
 *     surfacing. The adapter itself ships as pure-TS in
 *     `packages/skills/src/adapters/`.
 */
import { parseFrontmatter, type ParsedFrontmatter } from '../frontmatter';
import type { Skill, SkillResources, RegistrySource } from '../shared-types';
import type { SkillRegistry } from '../registry';

export interface AgentskillsIoFile {
  /** Directory name (the canonical source per the spec). */
  directoryName: string;
  /** Raw `SKILL.md` content with frontmatter. */
  skillMarkdown: string;
  /**
   * Optional bundled resources — paths under `scripts/`, `references/`,
   * `assets/`. Content is **not** loaded; only the file paths are
   * surfaced so the chat renderer / agent can `Read` them on demand.
   */
  resources?: {
    scripts?: string[];
    references?: string[];
    assets?: string[];
  };
}

export type AgentskillsIoLoadStatus = 'registered' | 'skipped';

export interface AgentskillsIoLoadResult {
  /** Stable identifier (aegis-safe) for the loaded skill entry. */
  id: string;
  /** Directory / skill name as registered. */
  name: string;
  /** Status — `'registered'` on success, `'skipped'` when an Aegis
   *  finding or a frontmatter validation failure caused the skill to
   *  be excluded. */
  status: AgentskillsIoLoadStatus;
  /** Human-readable warnings — Aegis findings, name mismatches, etc. */
  warnings: string[];
}

/**
 * Validate one external `SKILL.md` file against the agentskills.io
 * canonical schema. Pure — no I/O, no Aegis scan, no registry writes.
 * Pinpoint reasons are returned in `warnings[]` so the caller can
 * route them into the bus's `kind: 'skill-import'` notification
 * (see `notificationsStore` producer pattern).
 */
export function validateAgentskillsIoFile(file: AgentskillsIoFile): {
  ok: boolean;
  warnings: string[];
} {
  const warnings: string[] = [];
  const parsed = parseFrontmatter(file.skillMarkdown);

  if (!parsed.meta.name || parsed.meta.name.trim() === '') {
    warnings.push('Missing required frontmatter field: name');
  }
  if (!parsed.meta.description || parsed.meta.description.trim() === '') {
    warnings.push('Missing required frontmatter field: description');
  }
  if (
    parsed.meta.name !== undefined &&
    file.directoryName !== '' &&
    parsed.meta.name !== file.directoryName
  ) {
    warnings.push(
      `Frontmatter name "${parsed.meta.name}" does not match directory name "${file.directoryName}" — the canonical source per agentskills.io is the directory name.`,
    );
  }
  if (parsed.body.trim() === '') {
    warnings.push('SKILL.md body is empty.');
  }

  return { ok: warnings.length === 0, warnings };
}

/**
 * Aegis scan helper — runs the standard injection detector over the
 * `SKILL.md` body. Adapted from
 * `apps/desktop/src/lib/tempestBridge/aegisGate.ts`'s post-tool-result
 * path so the signals land in the unified `aegisStore`. The adapter
 * calls this directly (without the Tauri invoke round-trip) so it can
 * run in unit tests without the desktop runtime.
 *
 * The injected `detectInjection` parameter lets tests inject a
 * stub; production callers get the real `@miton/aegis` helper.
 */
export async function agentskillsIoAegisScan(
  body: string,
  detectInjection: (
    text: string,
    source: 'user-prompt',
  ) => Promise<{
    clean: boolean;
    findings: Array<{ id: string; severity: string; message: string }>;
  }>,
): Promise<{ clean: boolean; findings: Array<{ id: string; severity: string; message: string }> }> {
  return detectInjection(body, 'user-prompt');
}

/**
 * Register one external skill in the Miton `SkillRegistry`.
 *
 * Phase 5.14.1 locked semantics:
 *   - When `validateAgentskillsIoFile` or `agentskillsIoAegisScan` reports
 *     a problem, the skill is **skipped** (status `'skipped'`) — the
 *     registry is not mutated and the caller sees the warning, not a
 *     thrown error. Imported skills fail closed.
 *   - When the load succeeds, the skill is registered with
 *     `source: 'user'` so the existing
 *     `SkillRegistry.listFiltered({ source })` selector can surface
 *     external skills distinctly from bundled ones (`'builtin'`).
 *     The chat keyboard / slash-command completion uses this to group
 *     "External" under its own section (Universal Surface Gate,
 *     ADR-0151 item 4 — discoverability).
 */
export async function loadAgentskillsIoSkill(
  registry: SkillRegistry,
  file: AgentskillsIoFile,
  options: {
    detectInjection: (
      text: string,
      source: 'user-prompt',
    ) => Promise<{
      clean: boolean;
      findings: Array<{ id: string; severity: string; message: string }>;
    }>;
    source?: RegistrySource;
  },
): Promise<AgentskillsIoLoadResult> {
  const id = `agentskills:${file.directoryName}:${crypto.randomUUID()}`;
  const validation = validateAgentskillsIoFile(file);
  if (!validation.ok) {
    return {
      id,
      name: file.directoryName,
      status: 'skipped',
      warnings: validation.warnings,
    };
  }

  const parsed = parseFrontmatter(file.skillMarkdown);
  const aegis = await agentskillsIoAegisScan(parsed.body, async (text, source) =>
    options.detectInjection(text, source),
  );

  if (!aegis.clean) {
    const warnings = [
      'Aegis flagged the imported SKILL.md body:',
      ...aegis.findings.map((f) => `[${f.severity}] ${f.message}`),
    ];
    return {
      id,
      name: file.directoryName,
      status: 'skipped',
      warnings,
    };
  }

  const skill = buildSkillFromAgentskillsIo(file, parsed);
  if (!skill) {
    return {
      id,
      name: file.directoryName,
      status: 'skipped',
      warnings: ['Unable to construct Skill from frontmatter'],
    };
  }

  registry.register(skill, { source: options.source ?? 'user' });
  return {
    id,
    name: skill.meta.name,
    status: 'registered',
    warnings: [],
  };
}

/**
 * Construct a `Skill` from a parsed external `SKILL.md`. Pure helper
 * exported for tests.
 */
export function buildSkillFromAgentskillsIo(
  file: AgentskillsIoFile,
  parsed: ParsedFrontmatter,
): Skill | null {
  const name = (parsed.meta.name ?? file.directoryName).trim();
  const description = (parsed.meta.description ?? '').trim();
  if (name === '' || description === '') return null;

  const resources: SkillResources | undefined = file.resources
    ? {
        scripts:
          file.resources.scripts && file.resources.scripts.length > 0
            ? file.resources.scripts
            : undefined,
        references:
          file.resources.references && file.resources.references.length > 0
            ? file.resources.references
            : undefined,
        assets:
          file.resources.assets && file.resources.assets.length > 0
            ? file.resources.assets
            : undefined,
      }
    : undefined;

  const skill: Skill = {
    meta: {
      name,
      description,
      ...(parsed.meta.tags && parsed.meta.tags.length > 0
        ? { tags: [...parsed.meta.tags, 'external', 'agentskills-io'] }
        : { tags: ['external', 'agentskills-io'] }),
      ...(parsed.meta.modelPreference ? { modelPreference: parsed.meta.modelPreference } : {}),
      ...(parsed.meta.maxTurns !== undefined ? { maxTurns: parsed.meta.maxTurns } : {}),
      ...(parsed.meta.version ? { version: parsed.meta.version } : {}),
      ...(parsed.meta.author ? { author: parsed.meta.author } : {}),
      ...(parsed.meta.mode ? { mode: parsed.meta.mode } : {}),
      // Invocation defaults to the directory name (per ADR-0082 §1 and
      // agentskills.io's canonical `name` rule).
      slashCommand: name,
    },
    body: parsed.body,
  };
  if (resources) skill.resources = resources;
  return skill;
}
