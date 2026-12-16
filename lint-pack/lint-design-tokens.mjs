#!/usr/bin/env node
/**
 * lint-design-tokens.mjs — canonical token vocabulary guard.
 *
 * Phase 10.13 / ADR-0142, from the 2026-07-02 UI audit (C2 step 2).
 * The desktop app once carried ~380 class instances referencing design
 * tokens that were never defined — Tailwind silently generated nothing,
 * leaving invisible buttons and missing hover states. The names were
 * codemodded to one canonical vocabulary; this guard fails CI when a
 * retired (or never-defined) token name reappears.
 *
 * Canonical vocabulary (defined in apps/desktop/src/styles/globals.css):
 *   surface / surface-raised / surface-overlay / surface-inset /
 *   surface-inverse / surface-danger · text / text-secondary /
 *   text-muted / text-inverse · accent / accent-hover / accent-active /
 *   accent-muted / accent-foreground / focus / live-progress · border /
 *   border-subtle · danger / success / warning · danger-foreground · brand
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = [join(ROOT, 'apps/desktop/src'), join(ROOT, 'apps/studio/src')];

/** Retired / phantom token fragments. Each entry is a RegExp so guards
 *  can carve out allowed longer names where needed. */
const BANNED = [
  { re: /\bsurface-base\b/, hint: 'use surface' },
  { re: /\bsurface-default\b/, hint: 'use surface' },
  { re: /\bsurface-elevated\b/, hint: 'use surface-overlay' },
  { re: /\bsurface-hover\b/, hint: 'use surface-overlay' },
  { re: /\bsurface-active\b/, hint: 'use surface-overlay' },
  { re: /\bsurface-muted\b/, hint: 'use surface-raised' },
  { re: /\btext-text-primary\b/, hint: 'use text-text' },
  { re: /\btext-text-tertiary\b/, hint: 'use text-text-muted' },
  { re: /\btext-text-subtle\b/, hint: 'use text-text-muted' },
  { re: /\btext-text-danger\b/, hint: 'use text-danger' },
  { re: /\baccent-primary\b/, hint: 'use accent (accent-foreground for on-accent text)' },
  { re: /\baccent-soft\b/, hint: 'use accent-muted' },
  { re: /\bon-accent\b/, hint: 'use accent-foreground (on-accent was never defined in @theme)' },
  { re: /\bborder-border-default\b/, hint: 'use border-border' },
  { re: /\bborder-border-strong\b/, hint: 'use border-border' },
  { re: /\bborder-border-muted\b/, hint: 'use border-border-subtle' },
  { re: /\bbg-bg-[a-z-]+/, hint: 'bg-* scale never existed; use surface tokens' },
  { re: /\btext-bg-base\b/, hint: 'use text-accent-foreground' },
  { re: /\btext-error\b/, hint: 'use text-danger' },
  // 2026-07-02 UI/UX audit followup (CC1) — non-chat panel sweep.
  { re: /\btext-foreground\b/, hint: 'use text-text' },
  { re: /\btext-muted-foreground\b/, hint: 'use text-text-muted' },
  { re: /\bbg-destructive\b/, hint: 'use surface-danger' },
  { re: /\btext-destructive\b/, hint: 'use text-danger' },
  { re: /\bhover:bg-destructive\b/, hint: 'use hover:bg-surface-danger' },
  { re: /\bhover:text-destructive\b/, hint: 'use hover:text-danger' },
  // 2026-07-07 UI audit (C1) — shadcn-default phantom vocabulary.
  { re: /\btext-fg\b(?!-)/, hint: 'use text-text' },
  { re: /\btext-fg-muted\b/, hint: 'use text-text-secondary' },
  { re: /\btext-fg-subtle\b/, hint: 'use text-text-muted' },
  { re: /\bborder-line-subtle\b/, hint: 'use border-border-subtle' },
  { re: /\bbg-line-subtle\b/, hint: 'use bg-border-subtle' },
  { re: /\bbg-bg\b(?!-)/, hint: 'use bg-surface' },
  { re: /\bring-fg-muted\b/, hint: 'use ring-text-muted' },
  { re: /\bbg-muted\b(?!-)/, hint: 'use bg-surface-overlay' },
  { re: /\bbg-muted-foreground\b/, hint: 'use bg-surface-overlay' },
  // Phase 10.15.1 / ADR-0150 — radius scale + type ladder discipline.
];

/** Phase 10.15.1 / ADR-0150 — radius scale + arbitrary type sizes. Scoped to
 *  .tsx/.css only (never .ts) because `rounded` alone is a valid bare JS
 *  identifier and would false-positive in plain TypeScript modules. */
const RADIUS_SIDE = '(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee)';
// Exempt forms are stripped from a line copy before the banned check runs —
// a trailing negative lookahead can't see past the optional side segment
// once it backtracks to empty, so "rounded-l-control" would otherwise
// false-positive as bare "rounded".
const RADIUS_EXEMPT_RE = new RegExp(
  // Phase 3.6 completed the repository-wide migration from `rounded-full` to
  // the explicit semantic pair: pill containers use `rounded-pill`, while
  // geometrically circular 1:1 elements use `rounded-circle`.
  `\\brounded(-${RADIUS_SIDE})?-(?:control|container|overlay|pill|circle)\\b`,
  'g',
);
const BANNED_CLASS_CONTEXT_ONLY = [
  {
    re: new RegExp(`\\brounded(-${RADIUS_SIDE})?(-(?:md|lg|xl|2xl))?\\b`),
    hint: 'use rounded-control / rounded-container / rounded-overlay (UI elevation pass)',
    stripExempt: true,
  },
  {
    re: /\btext-\[\d+px\]/,
    hint: 'use the type ladder (`type-*` roles), not arbitrary text-[Npx]',
  },
  // Phase 2.6 — forbid the simultaneous shadow + border pairs defined in
  // Phase 0.4 §7.12.  Each pair is checked on the same line (class string
  // must not contain both members); no cross-line combinatorial analysis.
  {
    re: /\bshadow-resting\b[\s\S]*\bborder-border-subtle\b|\bborder-border-subtle\b[\s\S]*\bshadow-resting\b/,
    hint: 'forbidden pair: shadow-resting + border-border-subtle (Phase 0.4 §7.12)',
  },
  {
    re: /\bshadow-raised\b[\s\S]*\bborder-border\b(?!-subtle|-strong)|\bborder-border\b(?!-subtle|-strong)[\s\S]*\bshadow-raised\b/,
    hint: 'forbidden pair: shadow-raised + border-border (Phase 0.4 §7.12)',
  },
  {
    re: /\btransition-all\b/,
    hint: 'use transition-opacity or duration-* instead of transition-all (Phase 2.6)',
  },
  {
    re: /\bbackdrop-blur(-sm|-md|-lg|-xl|-2xl|-3xl)?\b/,
    hint: 'use bg-surface-glass (ADR-0280 named glass); ad-hoc backdrop-blur is prohibited',
  },
];

/** Raw hex colours in these dirs must route through a named token
 *  (ADR-0150 §Locked design choices item 5, closes H6). `var(--token, #hex)`
 *  fallbacks are exempt — the token is already the source of truth there. */
const RAW_HEX_PATHS = [
  join(ROOT, 'apps/desktop/src/components/charts'),
  join(ROOT, 'apps/desktop/src/components/roster'),
  join(ROOT, 'apps/desktop/src/components/workflow/WorkflowGraphEditor.tsx'),
];
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;
const VAR_FALLBACK_RE = /var\(--[a-z0-9-]+,\s*#[0-9a-fA-F]{3,8}\)/g;
/** Strip data-* and aria-* attribute values from a line before class
 *  checking — testids like `goals-surface-active` contain substrings
 *  that match retired token names but are not CSS classes. */
const ATTR_VALUE_RE = /(?:data-|aria-)[a-z-]*="[^"]*"/g;

function* walk(path) {
  const st = statSync(path);
  if (st.isFile()) {
    if (/\.(tsx?|css)$/.test(path)) yield path;
    return;
  }
  for (const entry of readdirSync(path)) {
    const full = join(path, entry);
    const entryStat = statSync(full);
    if (entryStat.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue;
      yield* walk(full);
    } else if (/\.(tsx?|css)$/.test(entry)) {
      yield full;
    }
  }
}

const violations = [];
for (const dir of SCAN_DIRS) {
  let files;
  try {
    files = [...walk(dir)];
  } catch {
    continue;
  }
  for (const file of files) {
    // ADR-0150's radius/type-ladder rules are a desktop-only migration;
    // apps/studio hasn't adopted the token vocabulary and isn't in scope.
    const isClassContext = /\.(tsx|css)$/.test(file) && file.includes('/apps/desktop/');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      // Comments may name retired tokens when documenting the migration.
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      // Strip data-*/aria-* attribute values so testids don't false-positive.
      const classLine = line.replace(ATTR_VALUE_RE, '');
      const rules = isClassContext ? [...BANNED, ...BANNED_CLASS_CONTEXT_ONLY] : BANNED;
      for (const { re, hint, stripExempt } of rules) {
        const testLine = stripExempt ? classLine.replace(RADIUS_EXEMPT_RE, '') : classLine;
        if (re.test(testLine)) {
          violations.push(`${file.replace(`${ROOT}/`, '')}:${i + 1} — ${re.source} (${hint})`);
        }
      }
    });
  }
}

for (const path of RAW_HEX_PATHS) {
  let files;
  try {
    files = [...walk(path)];
  } catch {
    continue;
  }
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const withoutFallbacks = line.replace(VAR_FALLBACK_RE, '');
      if (HEX_RE.test(withoutFallbacks)) {
        violations.push(
          `${file.replace(`${ROOT}/`, '')}:${i + 1} — raw hex colour (ADR-0150 H6: route through a --chart-*/--canvas-node-* token)`,
        );
      }
      HEX_RE.lastIndex = 0;
    });
  }
}

/**
 * ADR-0368 / ADR-0362 — inline style colours in TS/TSX (CodeMirror themes,
 * SVG strokes) must name a defined custom property. The Tailwind class names
 * above map to `--color-*`, and the palette lives in `--miton-*`; a bare
 * `var(--accent)` / `var(--success)` / `var(--text-muted)` is defined nowhere,
 * so it silently resolves to nothing (an invisible stroke, a black fill).
 */
const BARE_TOKEN_VAR_RE =
  /var\(--(?:accent|success|warning|danger|text|surface|border|focus|live-progress|brand)(?:-[a-z-]*)?\)/g;
for (const file of [...walk(join(ROOT, 'apps/desktop/src'))]) {
  if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const match of line.matchAll(BARE_TOKEN_VAR_RE)) {
      violations.push(
        `${file.replace(`${ROOT}/`, '')}:${i + 1} — ${match[0]} is not defined (use the --miton-* token, e.g. var(--miton-${match[0].slice(6, -1)}))`,
      );
    }
  });
}

if (violations.length > 0) {
  console.error('Retired design-token names found (ADR-0142 canonical vocabulary):\n');
  for (const v of violations) console.error(`  ${v}`);
  console.error(`\n${violations.length} violation(s).`);
  process.exit(1);
}

console.log('Design tokens: canonical vocabulary only.');
