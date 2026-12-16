import { describe, it, expect } from 'vitest';
import {
  defaultBlueprint,
  loadBlueprintFromMarkdown,
  serialiseBlueprint,
  upsertComponent,
  upsertDecision,
} from './blueprint';

describe('defaultBlueprint', () => {
  it('derives a title from the project path', () => {
    const bp = defaultBlueprint('/Users/example/Code/my-app');
    expect(bp.title).toBe('my-app');
  });

  it('defaults to draft status', () => {
    const bp = defaultBlueprint('/x');
    expect(bp.status).toBe('draft');
  });

  it('starts with empty collections', () => {
    const bp = defaultBlueprint('/x');
    expect(bp.components).toEqual([]);
    expect(bp.relationships).toEqual([]);
    expect(bp.decisions).toEqual([]);
    expect(bp.milestones).toEqual([]);
  });
});

describe('loadBlueprintFromMarkdown', () => {
  it('returns a default blueprint for empty input', () => {
    const bp = loadBlueprintFromMarkdown('', '/x');
    expect(bp.components).toEqual([]);
    expect(bp.rawMarkdown).toBe('');
  });

  it('parses frontmatter title and status', () => {
    const md = `---
title: My Project
status: active
---

# My Project
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.title).toBe('My Project');
    expect(bp.status).toBe('active');
  });

  it('falls back to draft for unknown status values', () => {
    const md = `---
status: in-progress
---
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.status).toBe('draft');
  });

  it('parses components with kind and path', () => {
    const md = `## Components
- [package] @miton/tempest · packages/tempest/
- [module] tools · packages/tempest/src/tools/
- bare-name
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.components).toHaveLength(3);
    expect(bp.components[0]?.kind).toBe('package');
    expect(bp.components[0]?.path).toBe('packages/tempest/');
    expect(bp.components[1]?.kind).toBe('module');
    expect(bp.components[2]?.name).toBe('bare-name');
    expect(bp.components[2]?.kind).toBe('module');
  });

  it('parses decisions with ADR ids', () => {
    const md = `## Decisions
- ADR-0008 Pathfinder capability data
- Monetisation model
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.decisions).toHaveLength(2);
    expect(bp.decisions[0]?.adrPath).toBe('docs/decisions/0008-pathfinder-capability-data.md');
    expect(bp.decisions[1]?.title).toBe('Monetisation model');
  });

  it('parses milestone summaries with completed flag', () => {
    const md = `## Milestones
- Phase 0 — Foundation ✓
- Phase 5 — Project Intelligence
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.milestones[0]?.progress).toBe(1);
    expect(bp.milestones[1]?.progress).toBe(0);
  });

  it('parses relationships', () => {
    const md = `## Relationships
- @miton/tempest depends-on @miton/providers
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.relationships[0]).toEqual({
      from: '@miton/tempest',
      to: '@miton/providers',
      kind: 'depends-on',
    });
  });

  it('ignores code fences inside sections', () => {
    const md = `## Components
\`\`\`
this should be skipped
\`\`\`
- [package] @miton/codex
`;
    const bp = loadBlueprintFromMarkdown(md, '/x');
    expect(bp.components).toHaveLength(1);
    expect(bp.components[0]?.name).toBe('@miton/codex');
  });
});

describe('serialiseBlueprint', () => {
  it('round-trips a populated blueprint', () => {
    const original = defaultBlueprint('/x');
    const populated = upsertComponent(original, {
      id: 'c1',
      name: '@miton/tempest',
      kind: 'package',
      path: 'packages/tempest/',
    });
    const withDecision = upsertDecision(populated, {
      id: 'd1',
      title: 'Pathfinder capability data',
      summary: '',
      date: 0,
    });
    const md = serialiseBlueprint(withDecision);
    expect(md).toContain('# ');
    expect(md).toContain('## Components');
    expect(md).toContain('@miton/tempest');
    expect(md).toContain('## Decisions');
    expect(md).toMatch(/ADR-d1: Pathfinder capability data/);

    const reparsed = loadBlueprintFromMarkdown(md, '/x');
    expect(reparsed.components[0]?.name).toBe('@miton/tempest');
    expect(reparsed.decisions).toHaveLength(1);
  });
});

describe('upsert helpers', () => {
  it('upsertComponent adds a new component when id is unique', () => {
    const bp = defaultBlueprint('/x');
    const next = upsertComponent(bp, {
      id: 'c1',
      name: '@miton/codex',
      kind: 'package',
    });
    expect(next.components).toHaveLength(1);
    expect(next.components[0]?.name).toBe('@miton/codex');
  });

  it('upsertComponent merges on matching id', () => {
    const a = defaultBlueprint('/x');
    const b = upsertComponent(a, { id: 'c1', name: 'x', kind: 'package' });
    const c = upsertComponent(b, { id: 'c1', name: 'x', kind: 'package', path: 'p/' });
    expect(c.components).toHaveLength(1);
    expect(c.components[0]?.path).toBe('p/');
  });

  it('upsertDecision dedupes by title', () => {
    const a = defaultBlueprint('/x');
    const b = upsertDecision(a, {
      id: 'd1',
      title: 'Same',
      summary: '',
      date: 0,
    });
    const c = upsertDecision(b, {
      id: 'd2',
      title: 'Same',
      summary: 'different',
      date: 0,
    });
    expect(c.decisions).toHaveLength(1);
    expect(c.decisions[0]?.summary).toBe('different');
  });
});
