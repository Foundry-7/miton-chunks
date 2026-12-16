/**
 * Frontmatter parser — extracts YAML-like key-value pairs from the top of a
 * markdown file, bounded by the first `---` fence.
 *
 * Supports:
 *   - Simple scalar values: `key: value`
 *   - Inline arrays: `key: [a, b, c]`
 *   - Quoted strings (stripped)
 *
 * Does NOT support nested objects, multi-line values, or full YAML spec.
 * That's intentional — Arts stay simple.
 *
 * Phase 14.1.1 / ADR-0082 §1: the legacy `slash_command` field is no longer
 * recognised as a `SkillMeta` scalar. When detected it is captured as a
 * migration hint (in `legacyFields`) so the registry can emit a one-line
 * migration warning and auto-rewrite body `$skill-name` references to
 * `/skill-name`. The field value itself is discarded — invocation now
 * defaults to the skill's `name`.
 */

import type { SkillMeta, TaskCategory } from './shared-types';

const TASK_CATEGORIES: readonly string[] = [
  'debugging',
  'code_generation',
  'code_review',
  'planning',
  'architecture_decision',
  'data_analysis',
  'creative_writing',
  'research',
  'simple_chat',
];

function isTaskCategory(value: string): value is TaskCategory {
  return TASK_CATEGORIES.includes(value);
}

const SCALAR_KEYS: Record<string, keyof SkillMeta> = {
  name: 'name',
  description: 'description',
  model_preference: 'modelPreference',
  max_turns: 'maxTurns',
  version: 'version',
  author: 'author',
  mode: 'mode',
  disable_model_invocation: 'disableModelInvocation',
};

const EXECUTION_MODES: ReadonlySet<string> = new Set([
  'plan',
  'chat',
  'confirm',
  'autoedit',
  'fullaccess',
]);

/**
 * Frontmatter fields that were recognised in earlier skill-spec revisions
 * but are no longer part of `SkillMeta`. Detected values are surfaced in
 * `ParsedFrontmatter.legacyFields` so the registry can apply the migration
 * log + body rewrite defined in ADR-0082 §1.
 */
const LEGACY_FIELDS = new Set<string>(['slash_command']);

export interface ParsedFrontmatter {
  meta: Partial<SkillMeta>;
  /** Unknown frontmatter keys (not in the SkillMeta map, not legacy). */
  extras: Record<string, unknown>;
  /** Legacy frontmatter keys that were recognised in earlier specs. */
  legacyFields: string[];
  body: string;
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseInlineArray(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return [stripQuotes(trimmed)];
  }
  return trimmed
    .slice(1, -1)
    .split(',')
    .map((v) => stripQuotes(v))
    .filter((v) => v.length > 0);
}

function scalarOrArray(value: string): string | string[] | number | boolean {
  const trimmed = value.trim();

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;

  const num = Number(trimmed);
  if (Number.isFinite(num) && trimmed !== '') return num;

  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return parseInlineArray(trimmed);
  }

  return stripQuotes(trimmed);
}

export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('---')) {
    return { meta: {}, extras: {}, legacyFields: [], body: trimmed };
  }

  const end = trimmed.indexOf('---', 3);
  if (end === -1) {
    return { meta: {}, extras: {}, legacyFields: [], body: trimmed };
  }

  const frontmatter = trimmed.slice(3, end).trim();
  const body = trimmed.slice(end + 3).trim();

  const meta: Partial<SkillMeta> = {};
  const extras: Record<string, unknown> = {};
  const legacyFields: string[] = [];

  for (const line of frontmatter.split('\n')) {
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;

    const key = line.slice(0, colonIndex).trim();
    const value = line.slice(colonIndex + 1).trim();

    if (LEGACY_FIELDS.has(key)) {
      // Capture the key for migration reporting but do NOT map it into
      // `SkillMeta`. The field value is discarded; invocation now defaults
      // to the skill's `name` per ADR-0082 §1.
      legacyFields.push(key);
      continue;
    }

    if (key in SCALAR_KEYS) {
      const fieldName = SCALAR_KEYS[key];
      if (!fieldName) continue;
      if (fieldName === 'maxTurns') {
        const num = Number(value);
        if (Number.isFinite(num) && num > 0) {
          (meta as Record<string, unknown>)[fieldName] = num;
        }
      } else if (fieldName === 'disableModelInvocation') {
        (meta as Record<string, unknown>)[fieldName] = value === 'true';
      } else if (fieldName === 'mode') {
        const val = stripQuotes(value);
        if (val === 'append' || val === 'replace' || val === 'merge') {
          (meta as Record<string, unknown>)[fieldName] = val;
        }
      } else {
        (meta as Record<string, unknown>)[fieldName] = stripQuotes(value);
      }
    } else if (key === 'execution_mode') {
      const stripped = stripQuotes(value);
      if (EXECUTION_MODES.has(stripped)) {
        meta.executionMode = stripped as SkillMeta['executionMode'];
      }
    } else if (key === 'tools_required') {
      meta.toolsRequired = parseInlineArray(value);
    } else if (key === 'tags') {
      meta.tags = parseInlineArray(value);
    } else if (key === 'requires') {
      meta.requires = parseInlineArray(value);
    } else if (key === 'files') {
      meta.files = parseInlineArray(value);
    } else if (key === 'preferred_model') {
      const stripped = stripQuotes(value);
      if (stripped.length > 0) {
        meta.preferredModel = stripped;
      }
    } else if (key === 'category') {
      const stripped = stripQuotes(value);
      if (isTaskCategory(stripped)) {
        meta.category = stripped;
      }
    } else {
      extras[key] = scalarOrArray(value);
    }
  }

  return { meta, extras, legacyFields, body };
}
