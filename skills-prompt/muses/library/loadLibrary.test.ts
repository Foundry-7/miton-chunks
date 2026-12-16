import { describe, it, expect } from 'vitest';
import { listLibrary, searchLibrary, getTemplate, resolveTemplate } from './loadLibrary';
import { BUILTIN_TEMPLATES, BUILTIN_TEMPLATE_IDS } from './builtinTemplates';
import type { LibraryOverlay, PromptTemplate } from '../types';

const NOW = 1_700_000_000_000;

const OVERLAY: PromptTemplate = {
  id: 'muses:code-review:full',
  title: 'Full code review (personalised)',
  description:
    'Review changed files for correctness, style, tests, and security. Personal overlay.',
  category: 'code-review',
  variables: BUILTIN_TEMPLATES.find((t) => t.id === 'muses:code-review:full')?.variables ?? [],
  body: 'Overlay body for {{scope}}',
  tags: ['overlay'],
  author: 'james',
  minAgoraLevel: 'beginner',
  locale: 'en-AU',
  origin: 'workspace',
};

const overlay: LibraryOverlay = {
  workspacePath: '/repo/.miton/muses/library.json',
  templates: [OVERLAY],
  loadedAt: NOW,
};

const input = { locale: 'en-AU', now: NOW, overlay };

describe('loadLibrary', () => {
  it('lists all built-in templates by default', () => {
    const r = listLibrary(input);
    expect(r.templates.length).toBe(BUILTIN_TEMPLATES.length);
    expect(r.total).toBe(BUILTIN_TEMPLATES.length);
    expect(r.locale).toBe('en-AU');
  });

  it('overlay wins on id collision', () => {
    const r = listLibrary(input);
    const found = r.templates.find((t) => t.id === 'muses:code-review:full');
    expect(found?.author).toBe('james');
    expect(found?.origin).toBe('workspace');
  });

  it('filters by category', () => {
    const r = listLibrary(input, { category: 'testing' });
    expect(r.templates.length).toBeGreaterThan(0);
    for (const t of r.templates) expect(t.category).toBe('testing');
  });

  it('filters by minAgoraLevel', () => {
    const r = listLibrary(input, { minAgoraLevel: 'beginner' });
    for (const t of r.templates) expect(t.minAgoraLevel).toBe('beginner');
  });

  it('searches by title and tag', () => {
    const r = searchLibrary(input, 'rollback');
    expect(r.templates.some((t) => t.id === 'muses:release:rollback')).toBe(true);
  });

  it('clamps limit and offset', () => {
    const a = listLibrary(input, { limit: 5, offset: 0 });
    expect(a.templates.length).toBe(5);
    expect(a.total).toBe(BUILTIN_TEMPLATES.length);
    const b = listLibrary(input, { limit: 5, offset: 5 });
    expect(b.templates[0]?.id).not.toBe(a.templates[0]?.id);
  });

  it('getTemplate returns a template by id', () => {
    const t = getTemplate(input, 'muses:debug:bisect');
    expect(t?.id).toBe('muses:debug:bisect');
  });

  it('rankByUsage reorders templates', () => {
    const usage = [
      { templateId: 'muses:docs:readme', count: 12, lastUsedAt: NOW },
      { templateId: 'muses:code-review:full', count: 3, lastUsedAt: NOW - 1 },
    ];
    const r = listLibrary(input, { rankByUsage: usage, limit: 5 });
    expect(r.templates[0]?.id).toBe('muses:docs:readme');
    expect(r.templates[1]?.id).toBe('muses:code-review:full');
  });

  it('ships the documented number of built-in templates', () => {
    expect(BUILTIN_TEMPLATES.length).toBe(27);
    const categories = new Set(BUILTIN_TEMPLATES.map((t) => t.category));
    expect(categories.size).toBe(8);
  });

  it('every built-in id is registered', () => {
    for (const t of BUILTIN_TEMPLATES) {
      expect(BUILTIN_TEMPLATE_IDS.has(t.id)).toBe(true);
    }
  });

  it('keeps the built-in catalogue structurally safe to resolve', () => {
    const ids = new Set<string>();
    for (const template of BUILTIN_TEMPLATES) {
      expect(ids.has(template.id)).toBe(false);
      ids.add(template.id);

      const variableNames = new Set<string>();
      for (const variable of template.variables) {
        expect(variableNames.has(variable.name)).toBe(false);
        variableNames.add(variable.name);
      }

      const placeholders = template.body.match(/\{\{\{?(\w+)\}?\}\}/g) ?? [];
      for (const placeholder of placeholders) {
        const name = placeholder.replace(/^\{\{\{?/, '').replace(/\}?\}\}$/, '');
        expect(variableNames.has(name)).toBe(true);
      }
    }
    expect(ids.size).toBe(BUILTIN_TEMPLATES.length);
  });
});

describe('resolveTemplate', () => {
  it('fills placeholders and reports missing', () => {
    const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'muses:code-review:full');
    expect(tpl).toBeDefined();
    if (!tpl) return;
    const { body, missing } = resolveTemplate(tpl, {
      scope: 'src/foo.ts',
      focus: 'performance, security, naming',
    });
    expect(body).toContain('src/foo.ts');
    expect(body).not.toContain('{{#if');
    expect(body).toContain('Pay particular attention to: performance, security, naming.');
    expect(missing.length).toBe(0);
  });

  it('removes optional conditional guidance when the value is empty', () => {
    const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'muses:code-review:full');
    expect(tpl).toBeDefined();
    if (!tpl) return;
    const { body } = resolveTemplate(tpl, { scope: 'src/foo.ts', focus: '' });
    expect(body).not.toContain('{{#if');
    expect(body).not.toContain('Pay particular attention to:');
  });

  it('reports missing variables when partial input', () => {
    const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'muses:debug:stack-trace');
    if (!tpl) return;
    const { body, missing } = resolveTemplate(tpl, { stack: 'TypeError: foo' });
    expect(missing).toContain('context');
    expect(body).toContain('TypeError: foo');
    expect(body).toContain('{{context}}');
  });

  it('accepts community-shaped prompts and omits blank optional values', () => {
    const { body, missing } = resolveTemplate(
      {
        variables: [
          { name: 'module', label: 'Module', type: 'path', required: true },
          { name: 'note', label: 'Note', type: 'string', required: false },
        ],
        body: 'Check {{module}}. {{note}}',
      },
      { module: 'src/lib.rs' },
    );
    expect(missing).toEqual([]);
    expect(body).toBe('Check src/lib.rs. ');
    expect(body).not.toContain('{{');
  });

  it('resolves built-in optional defaults without leaking placeholder syntax', () => {
    const cases = [
      {
        id: 'muses:code-review:full',
        values: { scope: 'src/foo.ts' },
        expected: 'thorough',
      },
      {
        id: 'muses:code-review:security',
        values: { scope: 'src/' },
        expected: 'untrusted user input, server-side',
      },
      {
        id: 'muses:code-review:perf',
        values: { scope: 'src/' },
        expected: '100 ms',
      },
      {
        id: 'muses:refactor:types',
        values: { scope: 'src/' },
        expected: 'TypeScript',
      },
      {
        id: 'muses:test:unit',
        values: { module: 'src/lib.rs' },
        expected: 'using vitest',
      },
      {
        id: 'muses:docs:changelog',
        values: { from_ref: 'v0.1.0', to_ref: 'HEAD' },
        expected: 'for end-users',
      },
      {
        id: 'muses:code-review:boundaries',
        values: { scope: 'src/' },
        expected: 'at the IPC, HTTP, filesystem, database, or plugin boundary',
      },
      {
        id: 'muses:docs:adr',
        values: {
          title: 'Use a local cache',
          context: 'The current lookup is slow.',
          decision: 'Add a bounded cache.',
        },
        expected: 'Status: proposed',
      },
      {
        id: 'muses:feature:delivery-plan',
        values: {
          feature_name: 'Saved views',
          problem: 'Users need to return to a filtered view.',
        },
        expected: 'Create a delivery plan for Saved views.',
      },
    ] as const;

    for (const testCase of cases) {
      const template = BUILTIN_TEMPLATES.find((item) => item.id === testCase.id);
      expect(template).toBeDefined();
      if (!template) continue;
      const { body, missing } = resolveTemplate(template, testCase.values);
      expect(missing).toHaveLength(0);
      expect(body).toContain(testCase.expected);
      expect(body).not.toContain('{{');
    }
  });
});
