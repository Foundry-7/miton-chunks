#!/usr/bin/env node
/**
 * lint-raw-palette.mjs — ban raw Tailwind palette severity colours.
 *
 * Phase A.2 / CC2 (2026-07-02 UI/UX audit followup): settings panels bypass
 * the theme engine with raw palette colours (`text-yellow-400`,
 * `text-green-400`, `text-red-400`, `text-amber-500`, etc.). These render
 * the same in midnight/daylight/high-contrast themes and are therefore the
 * audit's C7 / M9 violation in the settings story.
 *
 * This guard fails CI on any consumer that uses a raw red/green/amber/
 * yellow/orange/emerald/rose utility for severity purposes. Categorical
 * palette (provider logos, chart legends, blueprint kinds) lives in a
 * separate chart-palette helper — Phase E (LC6) is the design home for
 * that, not this guard.
 *
 * Canonical semantic vocabulary (defined in
 * apps/desktop/src/styles/globals.css):
 *   text-danger, text-success, text-warning, text-text, text-text-muted,
 *   bg-danger, bg-success, bg-warning, bg-surface-danger
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = [join(ROOT, 'apps/desktop/src'), join(ROOT, 'apps/studio/src')];

/** Severity palettes that must use the canonical tokens. Each entry is a
 *  RegExp so guards can carve out allowed longer names where needed. */
const BANNED = [
  { re: /\btext-red-/, hint: 'use text-danger (alpha modifiers OK: text-danger/80)' },
  { re: /\btext-green-/, hint: 'use text-success (alpha modifiers OK: text-success/70)' },
  { re: /\btext-amber-/, hint: 'use text-warning (alpha modifiers OK: text-warning/80)' },
  { re: /\btext-yellow-/, hint: 'use text-warning' },
  { re: /\btext-orange-/, hint: 'use text-warning' },
  { re: /\btext-emerald-/, hint: 'use text-success' },
  { re: /\btext-rose-/, hint: 'use text-danger' },
  { re: /\bbg-red-/, hint: 'use bg-danger / bg-surface-danger' },
  { re: /\bbg-green-/, hint: 'use bg-success' },
  { re: /\bbg-amber-/, hint: 'use bg-warning' },
  { re: /\bbg-yellow-/, hint: 'use bg-warning' },
  { re: /\bbg-orange-/, hint: 'use bg-warning' },
  { re: /\bbg-emerald-/, hint: 'use bg-success' },
  { re: /\bhover:bg-red-/, hint: 'use hover:bg-danger / hover:bg-surface-danger' },
  { re: /\bhover:bg-green-/, hint: 'use hover:bg-success' },
  { re: /\bhover:bg-amber-/, hint: 'use hover:bg-warning' },
  { re: /\bhover:text-red-/, hint: 'use hover:text-danger' },
  { re: /\bhover:text-green-/, hint: 'use hover:text-success' },
  { re: /\bhover:text-amber-/, hint: 'use hover:text-warning' },
  { re: /\bborder-red-/, hint: 'use border-danger (alpha modifiers OK: border-danger/30)' },
  { re: /\bborder-amber-/, hint: 'use border-warning' },
  { re: /\bborder-yellow-/, hint: 'use border-warning' },
  { re: /\bborder-orange-/, hint: 'use border-warning' },
  { re: /\bborder-green-/, hint: 'use border-success' },
  { re: /\bborder-emerald-/, hint: 'use border-success' },
  { re: /\bring-red-/, hint: 'use ring-danger' },
  { re: /\bring-yellow-/, hint: 'use ring-warning' },

  // Phase 10.13.13 (audit CC2 remainder) — neutral raw-palette tail.
  // gray-*/zinc-*/slate-* don't respond to data-theme; map onto the
  // surface/text/border scale instead.
  {
    re: /\btext-(gray|zinc|slate)-/,
    hint: 'use text-text / text-text-secondary / text-text-muted',
  },
  {
    re: /\bbg-(gray|zinc|slate)-/,
    hint: 'use bg-surface / bg-surface-raised / bg-surface-overlay',
  },
  { re: /\bborder-(gray|zinc|slate)-/, hint: 'use border-border / border-border-subtle' },
  {
    re: /\bhover:(text|bg)-(gray|zinc|slate)-/,
    hint: 'use hover:text-text / hover:bg-surface-overlay',
  },
  { re: /\bring-(gray|zinc|slate)-/, hint: 'use ring-border' },
  { re: /\bdivide-(gray|zinc|slate)-/, hint: 'use divide-border-subtle' },
  { re: /\bplaceholder-(gray|zinc|slate)-/, hint: 'use placeholder-text-muted' },
];

/** Files exempt from this guard — categorical palette users that aren't
 *  severity indicators (per Phase E LC6 chart palette work). */
const EXEMPT = [
  // Categorical hash distribution: 12 distinct colours distinguish
  // providers when the image fails. Severity is not the intent.
  'apps/desktop/src/components/ui/ProviderLogo.tsx',
  // Document template kinds (blog / research / board / retro / speech)
  // are categorical, not severity.
  'apps/desktop/src/components/document/DocumentTemplatePicker.tsx',
  // BlueprintTab categorical kinds (api / service / external) are
  // distinct from severity colours mapped at the top of the same file.
  'apps/desktop/src/components/codex/tabs/BlueprintTab.tsx',
  // HeatmapCard 5-step activity gradient is sequential, not severity.
  'apps/desktop/src/components/funStats/HeatmapCard.tsx',
  // INTENTIONALLY FIXED (Phase 10.13.11/10.13.13 + Phase 9.5) — share-card
  // image export requires identical rendering across themes. Palette data
  // lives in lib/funStatsSharePalette.ts; the layout component consumes it.
  'apps/desktop/src/components/funStats/ShareCardLayout.tsx',
  'apps/desktop/src/lib/funStatsSharePalette.ts',
  // Canvas live-preview mirrors the *exported site's* own light/dark mode
  // (Tailwind's `dark:` variant), not Miton's data-theme engine — a
  // separate, intentionally decoupled concern from app chrome.
  'apps/desktop/src/components/canvas/LivePreview.tsx',
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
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
    const relative = file.replace(`${ROOT}/`, '');
    if (EXEMPT.includes(relative)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const { re, hint } of BANNED) {
        if (re.test(line)) {
          violations.push(`${relative}:${i + 1} — ${re.source} (${hint})`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error('Raw palette severity colours found (CC2 — use semantic tokens):\n');
  for (const v of violations) console.error(`  ${v}`);
  console.error(`\n${violations.length} violation(s).`);
  process.exit(1);
}

console.log('Raw palette: severity colours all use semantic tokens.');
