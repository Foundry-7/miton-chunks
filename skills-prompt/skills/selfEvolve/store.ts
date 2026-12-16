/**
 * Draft and audit persistence seams for Phase 5.14.5 (ADR-0162).
 *
 * The JSON store writes only through an injected filesystem adapter. This
 * keeps the browser-safe `@miton/skills` barrel free of Node imports while
 * giving the desktop/CLI host a concrete `~/.miton/skills/_drafts/` store.
 */

import type { AegisSummary } from './confidence';

export const DEFAULT_SELF_EVOLUTION_DRAFT_DIRECTORY = '~/.miton/skills/_drafts';

export type SelfEvolutionDraftReason = 'aegis' | 'usefulness' | 'daily-cap' | 'name-conflict';

export interface SkillDraft {
  readonly id: string;
  readonly workspacePath: string;
  readonly sessionId: string;
  readonly skillName: string;
  readonly skillMarkdown: string;
  readonly createdAt: number;
  readonly confidenceAegis: number;
  readonly confidenceUsefulness: number;
  readonly aegisSummary: AegisSummary;
  readonly tags: readonly string[];
  readonly reason: SelfEvolutionDraftReason;
}

export interface AutoRegisteredSkillAuditRow {
  readonly id: string;
  readonly name: string;
  readonly workspacePath: string;
  readonly registeredAt: number;
  readonly confidenceAegis: number;
  readonly confidenceUsefulness: number;
  readonly aegisSummary: AegisSummary;
  readonly nonce: number;
}

export interface SkillDraftStore {
  get(id: string): Promise<SkillDraft | undefined>;
  list(): Promise<readonly SkillDraft[]>;
  put(draft: SkillDraft): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface AutoRegisteredSkillAuditStore {
  list(): Promise<readonly AutoRegisteredSkillAuditRow[]>;
  append(row: AutoRegisteredSkillAuditRow): Promise<void>;
  remove(id: string): Promise<void>;
}

export interface SkillDraftFileSystem {
  ensureDirectory(directory: string): Promise<void>;
  listFiles(directory: string): Promise<readonly string[]>;
  readFile(path: string): Promise<string | null>;
  writeFile(path: string, content: string): Promise<void>;
  removeFile(path: string): Promise<void>;
}

function joinPath(directory: string, fileName: string): string {
  return `${directory.replace(/\/$/, '')}/${fileName}`;
}

function fileNameForId(id: string): string {
  return `${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`;
}

function parseDraft(path: string, raw: string): SkillDraft {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Skill draft file is not valid JSON: ${path} (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!isSkillDraft(value)) throw new Error(`Skill draft file has an invalid shape: ${path}`);
  return value;
}

function isAegisSummary(value: unknown): value is AegisSummary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const byCategory = record.byCategory;
  return (
    typeof record.signalCount === 'number' &&
    typeof byCategory === 'object' &&
    byCategory !== null &&
    !Array.isArray(byCategory) &&
    Object.values(byCategory as Record<string, unknown>).every((count) => typeof count === 'number')
  );
}

function isSkillDraft(value: unknown): value is SkillDraft {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.workspacePath === 'string' &&
    typeof record.sessionId === 'string' &&
    typeof record.skillName === 'string' &&
    typeof record.skillMarkdown === 'string' &&
    typeof record.createdAt === 'number' &&
    typeof record.confidenceAegis === 'number' &&
    typeof record.confidenceUsefulness === 'number' &&
    isAegisSummary(record.aegisSummary) &&
    Array.isArray(record.tags) &&
    record.tags.every((tag) => typeof tag === 'string') &&
    (record.reason === 'aegis' ||
      record.reason === 'usefulness' ||
      record.reason === 'daily-cap' ||
      record.reason === 'name-conflict')
  );
}

/** A filesystem-backed draft store; hosts expand `~` before supplying a path. */
export function createSkillDraftStore(
  fileSystem: SkillDraftFileSystem,
  directory = DEFAULT_SELF_EVOLUTION_DRAFT_DIRECTORY,
): SkillDraftStore {
  const ensure = () => fileSystem.ensureDirectory(directory);

  return {
    async get(id) {
      await ensure();
      const path = joinPath(directory, fileNameForId(id));
      const raw = await fileSystem.readFile(path);
      return raw === null ? undefined : parseDraft(path, raw);
    },
    async list() {
      await ensure();
      const files = await fileSystem.listFiles(directory);
      const drafts: SkillDraft[] = [];
      for (const file of files.filter((name) => name.endsWith('.json'))) {
        const path = joinPath(directory, file);
        const raw = await fileSystem.readFile(path);
        if (raw !== null) drafts.push(parseDraft(path, raw));
      }
      return drafts.sort((left, right) => right.createdAt - left.createdAt);
    },
    async put(draft) {
      await ensure();
      await fileSystem.writeFile(
        joinPath(directory, fileNameForId(draft.id)),
        JSON.stringify(draft),
      );
    },
    async remove(id) {
      await ensure();
      await fileSystem.removeFile(joinPath(directory, fileNameForId(id)));
    },
  };
}

export function createMemorySkillDraftStore(): SkillDraftStore {
  const drafts = new Map<string, SkillDraft>();
  return {
    async get(id) {
      return drafts.get(id);
    },
    async list() {
      return [...drafts.values()].sort((left, right) => right.createdAt - left.createdAt);
    },
    async put(draft) {
      drafts.set(draft.id, draft);
    },
    async remove(id) {
      drafts.delete(id);
    },
  };
}

export function createMemoryAutoRegisteredSkillAuditStore(): AutoRegisteredSkillAuditStore {
  const rows = new Map<string, AutoRegisteredSkillAuditRow>();
  return {
    async list() {
      return [...rows.values()].sort((left, right) => left.nonce - right.nonce);
    },
    async append(row) {
      rows.set(row.id, row);
    },
    async remove(id) {
      rows.delete(id);
    },
  };
}
