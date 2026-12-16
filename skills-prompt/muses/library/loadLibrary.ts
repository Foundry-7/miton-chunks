/**
 * Muses — Library loader.
 *
 * Merges the built-in catalogue with the user's workspace overlay
 * (`.miton/muses/library.json`) and optionally the read-only community
 * feed. Pure functions, no I/O. The Tauri host reads the overlay file and
 * passes its contents in.
 *
 * Per ADR-0049: workspace overlay wins on `id`. Community entries are
 * read-only and never win over a user-authored template.
 */

import { BUILTIN_TEMPLATES } from './builtinTemplates';
import type {
  LibraryOverlay,
  ListLibraryOptions,
  ListLibraryResult,
  LibraryTab,
  PromptCategory,
  PromptTemplate,
} from '../types';

const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 200;

function clampLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (limit < 1) return 1;
  if (limit > MAX_LIMIT) return MAX_LIMIT;
  return Math.floor(limit);
}

function filterByLocale(
  items: ReadonlyArray<PromptTemplate>,
  locale: string,
): ReadonlyArray<PromptTemplate> {
  return items.filter((t) => t.locale === locale);
}

function matchesCategory(item: PromptTemplate, category: PromptCategory | undefined): boolean {
  if (!category) return true;
  return item.category === category;
}

function matchesAgora(item: PromptTemplate, level: ListLibraryOptions['minAgoraLevel']): boolean {
  if (!level) return true;
  const order: Record<NonNullable<ListLibraryOptions['minAgoraLevel']>, number> = {
    beginner: 0,
    intermediate: 1,
    advanced: 2,
  };
  return order[item.minAgoraLevel] <= order[level];
}

function matchesSearch(item: PromptTemplate, search: string | undefined): boolean {
  if (!search) return true;
  const needle = search.toLowerCase();
  if (item.title.toLowerCase().includes(needle)) return true;
  if (item.description.toLowerCase().includes(needle)) return true;
  for (const tag of item.tags) {
    if (tag.toLowerCase().includes(needle)) return true;
  }
  return false;
}

function mergeCatalogues(
  builtin: ReadonlyArray<PromptTemplate>,
  workspace: ReadonlyArray<PromptTemplate>,
): ReadonlyArray<PromptTemplate> {
  const byId = new Map<string, PromptTemplate>();
  for (const t of builtin) byId.set(t.id, t);
  for (const t of workspace) byId.set(t.id, t);
  return Array.from(byId.values());
}

export interface LoadLibraryInput {
  readonly overlay?: LibraryOverlay;
  readonly locale: string;
  readonly now: number;
}

export function loadCatalogues(input: LoadLibraryInput): ReadonlyArray<PromptTemplate> {
  const builtin = filterByLocale(BUILTIN_TEMPLATES, input.locale);
  const workspace = input.overlay ? filterByLocale(input.overlay.templates, input.locale) : [];
  return mergeCatalogues(builtin, workspace);
}

export function listLibrary(
  input: LoadLibraryInput,
  options: ListLibraryOptions = {},
): ListLibraryResult {
  const locale = options.locale ?? input.locale;
  const all = loadCatalogues({ ...input, locale });
  const filtered = all.filter(
    (t) =>
      matchesCategory(t, options.category) &&
      matchesAgora(t, options.minAgoraLevel) &&
      matchesSearch(t, options.search),
  );
  const ranked = applyUsageRanking(filtered, options.rankByUsage);
  const offset = options.offset ?? 0;
  const limit = clampLimit(options.limit);
  const slice = ranked.slice(offset, offset + limit);
  return {
    tab: options.tab ?? 'builtin',
    templates: slice,
    total: ranked.length,
    locale,
    generatedAt: input.now,
  };
}

export function searchLibrary(
  input: LoadLibraryInput,
  query: string,
  options: ListLibraryOptions = {},
): ListLibraryResult {
  return listLibrary(input, { ...options, search: query });
}

export function getTemplate(
  input: LoadLibraryInput,
  id: string,
  locale?: string,
): PromptTemplate | undefined {
  const all = loadCatalogues({ ...input, locale: locale ?? input.locale });
  return all.find((t) => t.id === id);
}

/**
 * Fill `{{varName}}` placeholders in a prompt body. Unknown variables are
 * left as `{{varName}}` so the author can see malformed catalogue content.
 * Optional declared variables resolve to an empty string when no value or
 * default is supplied, so an optional field can never leak placeholder syntax
 * into an inserted chat message. Triple-stash `{{{name}}}` allows raw
 * HTML/plain-text passthrough.
 */
export function resolveTemplate(
  template: Pick<PromptTemplate, 'body' | 'variables'>,
  values: Readonly<Record<string, string>>,
): { readonly body: string; readonly missing: ReadonlyArray<string> } {
  const optionalDefaults: Readonly<Record<string, string>> = Object.fromEntries(
    template.variables
      .filter((v) => !v.required && v.defaultValue !== undefined)
      .map((v) => [v.name, v.defaultValue as string]),
  );
  const merged: Record<string, string> = { ...optionalDefaults, ...values };
  const missing: string[] = [];
  // A small conditional block is enough for optional guidance in built-in
  // prompts. Resolve it before ordinary placeholders so the template syntax
  // itself can never leak into the inserted chat message.
  const conditional = template.body.replace(
    /\{\{#if\s+(\w+)\}\}([\s\S]*?)\{\{\/if\}\}/g,
    (_match, name: string, body: string) => (merged[name]?.trim() ? body : ''),
  );
  const filled = conditional.replace(
    /\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g,
    (_match, raw: string | undefined, esc: string | undefined) => {
      const name = (raw ?? esc) as string;
      const def = template.variables.find((v) => v.name === name);
      const value = merged[name];
      if (value === undefined || value === '') {
        if (def?.required ?? false) {
          missing.push(name);
          return `{{${name}}}`;
        }
        return def === undefined ? `{{${name}}}` : '';
      }
      return value;
    },
  );
  return { body: filled, missing };
}

function applyUsageRanking(
  items: ReadonlyArray<PromptTemplate>,
  rankByUsage:
    | ReadonlyArray<{
        readonly templateId: string;
        readonly count: number;
        readonly lastUsedAt: number;
      }>
    | undefined,
): ReadonlyArray<PromptTemplate> {
  if (!rankByUsage || rankByUsage.length === 0) return items;
  const usageById = new Map(rankByUsage.map((u) => [u.templateId, u] as const));
  const scored = items.map((t) => {
    const u = usageById.get(t.id);
    return { t, score: u ? u.count * 1000 + (u.lastUsedAt > 0 ? 1 : 0) : 0 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.t);
}

export const _internal = { mergeCatalogues, filterByLocale };
export type { LibraryTab };
