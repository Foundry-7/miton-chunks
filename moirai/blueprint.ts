/**
 * Codex — Blueprint engine.
 *
 * Pure functions for loading, parsing, and serialising a `ProjectBlueprint`
 * from/to a human-editable markdown file. The format is permissive:
 *
 *   ---
 *   title: My Project
 *   status: active
 *   ---
 *
 *   # My Project
 *
 *   ## Components
 *   - [package] @miton/tempest · packages/tempest/
 *     The agent runtime loop.
 *   - [module] tools · packages/tempest/src/tools/
 *
 *   ## Decisions
 *   - ADR-0008 Pathfinder capability data
 *   - ADR-0007 Monetisation model
 *
 *   ## Milestones
 *   - Phase 4 (Arts & Subagents) — complete
 *   - Phase 5 (Project Intelligence) — in progress
 *
 * The file can be edited by hand in any editor. A missing frontmatter or
 * section just yields empty defaults — the engine never throws on a partial
 * file.
 */

import type {
  BlueprintStatus,
  ComponentKind,
  ComponentNode,
  DesignDecision,
  MilestoneSummary,
  ProjectBlueprint,
  Relationship,
} from './types';

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export function defaultBlueprint(projectPath: string): ProjectBlueprint {
  return {
    id: `bp-${slugify(projectPath)}-${Date.now()}`,
    projectPath,
    title: deriveTitleFromPath(projectPath),
    status: 'draft',
    lastUpdated: Date.now(),
    components: [],
    relationships: [],
    decisions: [],
    milestones: [],
    rawMarkdown: '',
  };
}

// ---------------------------------------------------------------------------
// Markdown → Blueprint
// ---------------------------------------------------------------------------

export function loadBlueprintFromMarkdown(md: string, projectPath: string): ProjectBlueprint {
  const base = defaultBlueprint(projectPath);
  base.rawMarkdown = md;

  const { frontmatter, body } = splitFrontmatter(md);

  if (frontmatter) {
    if (frontmatter.title) base.title = frontmatter.title;
    if (frontmatter.status) base.status = normaliseStatus(frontmatter.status);
  }

  base.components = parseComponents(body);
  base.decisions = parseDecisions(body);
  base.milestones = parseMilestoneSummary(body);
  base.relationships = parseRelationships(body);
  base.lastUpdated = Date.now();

  return base;
}

interface Frontmatter {
  title?: string;
  status?: string;
}

function splitFrontmatter(md: string): { frontmatter: Frontmatter; body: string } {
  const trimmed = md.trimStart();
  if (!trimmed.startsWith('---')) {
    return { frontmatter: {}, body: md };
  }
  const end = trimmed.indexOf('\n---', 3);
  if (end === -1) {
    return { frontmatter: {}, body: md };
  }
  const raw = trimmed.slice(3, end).trim();
  const body = trimmed.slice(end + 4).replace(/^\s*\n/, '');
  return { frontmatter: parseFrontmatter(raw), body };
}

function parseFrontmatter(raw: string): Frontmatter {
  const out: Frontmatter = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    if (key === 'title') out.title = value;
    else if (key === 'status') out.status = value;
  }
  return out;
}

function normaliseStatus(s: string): BlueprintStatus {
  const lc = s.toLowerCase();
  if (lc === 'draft' || lc === 'active' || lc === 'shipped' || lc === 'archived') {
    return lc;
  }
  return 'draft';
}

function parseComponents(body: string): ComponentNode[] {
  return parseSection(body, 'Components').map((line, i) => {
    const m = line.match(/^-\s*\[(\w+)\]\s*([^\s·]+)\s*(?:·\s*(.+))?$/);
    if (m) {
      return {
        id: `comp-${i}`,
        name: m[2] ?? '',
        kind: normaliseComponentKind(m[1] ?? 'module'),
        path: m[3]?.trim(),
        description: undefined,
      };
    }
    const fallback = line.match(/^-\s*(.+)$/);
    return {
      id: `comp-${i}`,
      name: fallback?.[1]?.trim() ?? line,
      kind: 'module',
    };
  });
}

function normaliseComponentKind(s: string): ComponentKind {
  const lc = s.toLowerCase();
  if (lc === 'package' || lc === 'module' || lc === 'service' || lc === 'external') {
    return lc;
  }
  return 'module';
}

function parseDecisions(body: string): DesignDecision[] {
  return parseSection(body, 'Decisions').map((line, i) => {
    const stripped = line.replace(/^-\s*/, '');
    const adrMatch = stripped.match(/^ADR[- ]?(\d+)(?:\s*[:\-—]?\s*(.*))?$/i);
    if (adrMatch) {
      const adrNum = adrMatch[1] ?? `${i}`;
      const adrTitle = adrMatch[2]?.trim() || stripped;
      return {
        id: `dec-${adrNum}`,
        title: adrTitle,
        summary: '',
        date: 0,
        adrPath: `docs/decisions/${adrNum.padStart(4, '0')}-${slugify(adrTitle)}.md`,
      };
    }
    return {
      id: `dec-${i}`,
      title: stripped,
      summary: '',
      date: 0,
    };
  });
}

function parseMilestoneSummary(body: string): MilestoneSummary[] {
  return parseSection(body, 'Milestones').map((line, i) => {
    const completed = /✓|complete|done/i.test(line);
    const m = line.match(/^-\s*([^—\-]+?)(?:\s*[—\-]\s*(.+))?$/);
    const title = m?.[1]?.trim() ?? line;
    return {
      id: `ms-bp-${i}`,
      title,
      progress: completed ? 1 : 0,
    };
  });
}

function parseRelationships(body: string): Relationship[] {
  return parseSection(body, 'Relationships').map((line, i) => {
    const m = line.match(/^-\s*(\S+)\s+(depends-on|calls|imports|owns)\s+(\S+)$/);
    if (m) {
      return {
        from: m[1] ?? '',
        to: m[3] ?? '',
        kind: (m[2] as Relationship['kind']) ?? 'depends-on',
      };
    }
    return {
      from: `unknown-${i}`,
      to: 'unknown',
      kind: 'depends-on',
    };
  });
}

/**
 * Extract lines that appear under a `## <Heading>` section. Stops at the
 * next heading or end of file. Skips code fences.
 */
function parseSection(body: string, heading: string): string[] {
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  let inSection = false;
  let inFence = false;
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    const h = line.match(/^#{1,3}\s+(.+?)\s*$/);
    if (h) {
      inSection = h[1]?.toLowerCase() === heading.toLowerCase();
      continue;
    }
    if (inSection && !inFence && line.trim() !== '') {
      out.push(line);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Blueprint → Markdown
// ---------------------------------------------------------------------------

export function serialiseBlueprint(bp: ProjectBlueprint): string {
  const lines: string[] = [];
  lines.push('---');
  lines.push(`title: ${bp.title}`);
  lines.push(`status: ${bp.status}`);
  lines.push('---');
  lines.push('');
  lines.push(`# ${bp.title}`);
  lines.push('');

  if (bp.components.length > 0) {
    lines.push('## Components');
    lines.push('');
    for (const c of bp.components) {
      const desc = c.description ? ` — ${c.description}` : '';
      lines.push(`- [${c.kind}] ${c.name}${c.path ? ` · ${c.path}` : ''}${desc}`);
    }
    lines.push('');
  }

  if (bp.relationships.length > 0) {
    lines.push('## Relationships');
    lines.push('');
    for (const r of bp.relationships) {
      lines.push(`- ${r.from} ${r.kind} ${r.to}`);
    }
    lines.push('');
  }

  if (bp.decisions.length > 0) {
    lines.push('## Decisions');
    lines.push('');
    for (const d of bp.decisions) {
      const adr = d.adrPath ? d.adrPath.match(/(\d{4})-/)?.[1] : null;
      const id = adr ?? d.id;
      lines.push(`- ADR-${id}: ${d.title}`);
    }
    lines.push('');
  }

  if (bp.milestones.length > 0) {
    lines.push('## Milestones');
    lines.push('');
    for (const m of bp.milestones) {
      const status = m.progress >= 1 ? ' — complete' : '';
      lines.push(`- ${m.title}${status}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Pure mutators
// ---------------------------------------------------------------------------

export function upsertComponent(bp: ProjectBlueprint, c: ComponentNode): ProjectBlueprint {
  const idx = bp.components.findIndex((x) => x.id === c.id || x.name === c.name);
  const components =
    idx === -1
      ? [...bp.components, c]
      : bp.components.map((x, i) => (i === idx ? { ...x, ...c } : x));
  return { ...bp, components, lastUpdated: Date.now() };
}

export function upsertDecision(bp: ProjectBlueprint, d: DesignDecision): ProjectBlueprint {
  const idx = bp.decisions.findIndex((x) => x.id === d.id || x.title === d.title);
  const decisions =
    idx === -1
      ? [...bp.decisions, d]
      : bp.decisions.map((x, i) => (i === idx ? { ...x, ...d } : x));
  return { ...bp, decisions, lastUpdated: Date.now() };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'untitled'
  );
}

function deriveTitleFromPath(projectPath: string): string {
  const parts = projectPath.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] ?? 'Untitled Project';
}
