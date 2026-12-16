/**
 * Muses — community feed validator.
 *
 * Parses a raw community entry (loaded from the bundled
 * `data/community/feed.json`) into a typed `CommunityPromptEntry`. Throws a
 * structured error on validation failure so the host can surface a
 * non-fatal warning.
 */

import type { CommunityPromptEntry } from '../types';

export class CommunityEntryParseError extends Error {
  public readonly entryId: string;
  public readonly cause: unknown;
  constructor(entryId: string, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`muses: failed to parse community entry "${entryId}": ${detail}`);
    this.name = 'CommunityEntryParseError';
    this.entryId = entryId;
    this.cause = cause;
  }
}

const REQUIRED_STRING_FIELDS = [
  'id',
  'title',
  'description',
  'category',
  'author',
  'version',
  'locale',
  'body',
] as const;

function isString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isStringArray(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isVariableArray(
  value: unknown,
): value is ReadonlyArray<CommunityPromptEntry['variables'][number]> {
  if (!Array.isArray(value)) return false;
  return value.every(
    (v) =>
      v !== null &&
      typeof v === 'object' &&
      isString((v as Record<string, unknown>).name) &&
      isString((v as Record<string, unknown>).label) &&
      isString((v as Record<string, unknown>).type) &&
      typeof (v as Record<string, unknown>).required === 'boolean',
  );
}

export function parseCommunityEntry(raw: unknown, index: number): CommunityPromptEntry {
  if (raw === null || typeof raw !== 'object') {
    throw new CommunityEntryParseError(`#${index}`, new Error('entry is not an object'));
  }
  const r = raw as Record<string, unknown>;
  const id = isString(r.id) ? r.id : `#${index}`;
  for (const field of REQUIRED_STRING_FIELDS) {
    if (!isString(r[field])) {
      throw new CommunityEntryParseError(id, new Error(`missing or empty field: ${field}`));
    }
  }
  if (!isVariableArray(r.variables)) {
    throw new CommunityEntryParseError(
      id,
      new Error('variables must be an array of {name,label,type,required}'),
    );
  }
  if (!isStringArray(r.tags)) {
    throw new CommunityEntryParseError(id, new Error('tags must be an array of strings'));
  }
  if (!isString(r.checksum)) {
    throw new CommunityEntryParseError(id, new Error('missing checksum'));
  }
  return {
    id: r.id as string,
    title: r.title as string,
    description: r.description as string,
    category: r.category as CommunityPromptEntry['category'],
    author: r.author as string,
    version: r.version as string,
    locale: r.locale as string,
    variables: r.variables as CommunityPromptEntry['variables'],
    body: r.body as string,
    tags: r.tags as CommunityPromptEntry['tags'],
    checksum: r.checksum as string,
  };
}
