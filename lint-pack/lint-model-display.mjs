#!/usr/bin/env node
// scripts/lint-model-display.mjs
//
// Lint rule: per ADR-0230 and AGENTS.md §"Design invariants →
// User-visible model names", user-visible chrome renders the model
// display name (resolved via `useModelDisplay()` from
// `apps/desktop/src/lib/modelDisplay.ts`). Raw model ids are routing
// keys, store fields, and explicitly-technical surfaces only.
//
// This script enforces that on a fixed conformance set: any covered
// file that renders a raw model id expression in JSX fails the build.
// React keys (`key={...}`) and prop pass-throughs (`modelId={...}`)
// are not render sites and are excluded.
//
// Allow-listed files are intentionally raw-id surfaces and are exempt
// by name with an ADR-0230 cite in this script header.
//
// Sanctioned technical slots: a raw model id may render where the slot is
// explicitly technical and labelled for provenance (e.g. ModelDetailDrawer's
// "Model id" line inside the route card). Mark the render with a comment
// line containing `ADR-0230 technical slot` immediately above it; the scan
// exempts exactly the next source line.
//
// Exit codes: 0 = clean, 1 = violations, 2 = script error.

import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');
const REPO_ROOT = resolve(__dirname, '..');

// Conformance set: components that render model identity to end users
// and must call `useModelDisplay()` before rendering. New surfaces
// belong here; remove only when the surface is deleted.
const CONFORMANCE_SET = [
  'apps/desktop/src/components/BudgetConfirmDialog.tsx',
  'apps/desktop/src/components/chat/ModelChangeDialog.tsx',
  'apps/desktop/src/components/chat/RecapView.tsx',
  'apps/desktop/src/components/chat/SpecialistCard.tsx',
  'apps/desktop/src/components/chat/ComposerTelemetryPopover.tsx',
  // ADR-0368 — Generate message names the model that writes the commit message.
  'apps/desktop/src/components/git/CommitComposer.tsx',
  'apps/desktop/src/components/codex/tabs/WikiTab.tsx',
  'apps/desktop/src/components/onboarding/ModelConnectChat.tsx',
  // 2026-11-02 — provider health summary resolves the configured model name.
  'apps/desktop/src/components/onboarding/LLMHealthBar.tsx',
  'apps/desktop/src/components/settings/ProviderInventoryPanel.tsx',
  'apps/desktop/src/components/settings/QuickActionModelPanel.tsx',
  'apps/desktop/src/components/settings/ModelGroupsPanel.tsx',
  'apps/desktop/src/components/settings/SubagentsSettings.tsx',
  'apps/desktop/src/components/settings/ModelUseDashboard.tsx',
  'apps/desktop/src/components/settings/DesignSettingsPanel.tsx',
  'apps/desktop/src/components/settings/modelUse/ModelBreakdownChart.tsx',
  'apps/desktop/src/components/settings/modelUse/ModelUseTables.tsx',
  'apps/desktop/src/components/settings/costs/CostSupportingTables.tsx',
  'apps/desktop/src/components/settings/BudgetsSettings.tsx',
  'apps/desktop/src/components/dashboard/FederationCompareCard.tsx',
  'apps/desktop/src/components/funStats/FavouriteModelCard.tsx',
  'apps/desktop/src/components/funStats/RoutingSavingsCard.tsx',
  'apps/desktop/src/components/funStats/YearInReviewCard.tsx',
  'apps/desktop/src/components/funStats/ShareCardLayout.tsx',
  // ADR-0269 / ADR-0230 — surfaces that adopted the resolver after the set was
  // last written. Each renders a model's identity to the user.
  'apps/desktop/src/components/agent/SpecialistsDock.tsx',
  'apps/desktop/src/components/chat/BuildCompletionCard.tsx',
  'apps/desktop/src/components/layout/ContextDock.tsx',
  'apps/desktop/src/components/settings/ProviderHealthDashboard.tsx',
  'apps/desktop/src/components/settings/costs/costSelectors.ts',
  'apps/desktop/src/components/roster/chips/CascadeChip.tsx',
  'apps/desktop/src/components/roster/chips/ModelChip.tsx',
  // ADR-0256 — the picker body moved out of `ModelChip.tsx` into its own
  // directory, and reasoning/auto-routing into `ReasoningChip`. These are the
  // render sites; `ModelPickerPanel.tsx` is deliberately absent because it
  // renders no model identity of its own — it groups `AvailableModel` values
  // and hands them to the row and the dock, which is a prop pass-through
  // under ADR-0230, not a render.
  'apps/desktop/src/components/roster/chips/ReasoningChip.tsx',
  'apps/desktop/src/components/roster/modelPicker/ModelPickerRow.tsx',
  'apps/desktop/src/components/roster/modelPicker/ModelOverviewDock.tsx',
  // ADR-0241 drift pass — consumers added 2026-08-07 after the
  // completeness check surfaced them as unlisted resolver users.
  'apps/desktop/src/components/chat/AgentSetup.tsx',
  'apps/desktop/src/components/chat/DownshiftNotice.tsx',
  'apps/desktop/src/components/chat/FreeGatewayExhaustedNotice.tsx',
  'apps/desktop/src/components/chat/ModelRouteNotice.tsx',
  'apps/desktop/src/components/layout/StatusBar.tsx',
  'apps/desktop/src/components/worktree/WorktreeReviewDialog.tsx',
  'apps/desktop/src/components/git/WalkthroughPanel.tsx',
  'apps/desktop/src/components/layout/RunInspector.tsx',
  'apps/desktop/src/components/eval/BlindComparePane.tsx',
  'apps/desktop/src/lib/slashCommands.ts',
  'apps/desktop/src/lib/executionActivity.ts',
  // ADR-0241 drift pass — chat roster approval, native execution
  // projections, and companion adapter now resolve model identity before presenting it.
  'apps/desktop/src/components/chat/RosterProposalCard.tsx',
  'apps/desktop/src/lib/executionKernelClient.ts',
  'apps/desktop/src/lib/companion/adapter.ts',
  'apps/desktop/src/lib/companion/canonicalPorts.ts',
  'apps/desktop/src/components/matchmaker/ModelDetailsDrawer.tsx',
  'apps/desktop/src/components/workflow/WorkflowNodePanel.tsx',
  'apps/desktop/src/components/pulse/PulsePanel.tsx',
  'apps/desktop/src/components/pulse/ChangeSetsPanel.tsx',
  // ADR-0388 §4 — the Command Bar inspector names a session's model.
  'apps/desktop/src/components/olympus/PaletteInspector.tsx',
  // 2026-10-19 drift pass — the cohesion-gap exports record (ExportButton,
  // ArtefactsPanel) and the plan-run projection resolve model identity before
  // presenting it.
  'apps/desktop/src/components/chat/ExportButton.tsx',
  'apps/desktop/src/components/layout/ArtefactsPanel.tsx',
  'apps/desktop/src/lib/planRunPresentation.ts',
  'apps/desktop/src/lib/codeFusion/runCodeFusion.ts',
  // Wave 7f (2026-10-20) — the modelDashboard family. Names resolve at the
  // view edge (`resolveModelDisplay` in ModelDashboardView) and every render
  // surface consumes the `displayName` field; the raw route id survives only
  // in ModelDetailDrawer's explicitly labelled "Model id" technical slot.
  'apps/desktop/src/components/modelDashboard/ModelDashboardView.tsx',
  'apps/desktop/src/components/modelDashboard/ModelCard.tsx',
  'apps/desktop/src/components/modelDashboard/ModelList.tsx',
  'apps/desktop/src/components/modelDashboard/ModelRankTable.tsx',
  'apps/desktop/src/components/modelDashboard/ModelComparePane.tsx',
  'apps/desktop/src/components/modelDashboard/ModelDetailDrawer.tsx',
  // ADR-0331 (2026-10-26) — fuzzy model resolver and executionRegistry
  // capability snapshot resolve display names via `resolveModelDisplay()`.
  'apps/desktop/src/lib/executionRegistry.ts',
  'apps/desktop/src/lib/models/resolveModelRef.ts',
  // 2026-10-31 drift pass — the chat composer and telemetry lens now resolve
  // model identity before showing it in the send controls and telemetry.
  'apps/desktop/src/components/chat/ChatComposer.tsx',
  'apps/desktop/src/components/chat/MessageBubble.tsx',
  'apps/desktop/src/components/chat/PlanPanel.tsx',
  'apps/desktop/src/components/chat/ComposerTelemetryLens.tsx',
  // 2026-11-16 drift pass — the provider-model shortlist hook resolves model
  // identity before ranking its top-5.
  'apps/desktop/src/hooks/useProviderModelShortlist.ts',
];

// Allow-listed files: raw ids are intentional here.
const ALLOWLIST = new Set([
  // Pathfinder debug popover — code id is the meaningful identifier.
  'apps/desktop/src/components/roster/RosterTrace.tsx',
  // Local Ollama rows — the user pulled the model by that id.
  'apps/desktop/src/components/matchmaker/MatchmakerPane.tsx',
  'apps/desktop/src/components/matchmaker/RecommendationTable.tsx',
  // Container only: every model identity it shows is rendered by
  // `SettingsModelPicker`, which reads `displayName` itself. Requiring the
  // resolver here would mean resolving a name this panel never displays.
  'apps/desktop/src/components/settings/QuickActionModelPanel.tsx',
]);

// Patterns that flag a raw model id render in JSX text content. We
// explicitly skip React keys (`key={...}`), JSX attributes
// (`modelId={...}`, `provider={...}`), and other non-render contexts.
// Match against a single source line (after stripping quoted strings).
//
// Render sites are JSX text children: the `{...}` expression appears
// between a tag open (`>`) and a tag close (`<`) or end-of-tag (`<`).
// React keys and prop values sit *inside* tag attributes, not between
// tags. We only flag render sites that look like model identifiers —
// not every `{x}` JSX expression is a model.
const RENDER_RE = [
  // {modelId} / {row.modelId} when appearing as a JSX text child.
  {
    re: />([^<>]*?)\{([A-Za-z_$][\w$]*\.?modelId|[A-Za-z_$][\w$]*\.modelId)\}([^<>]*?)</g,
    reason: 'bare {modelId} JSX render — call useModelDisplay() first',
  },
  // {top.model} / {entry.model} / {recap.model} / etc. — only known
  // row-shape `.<field>` model references. This list is the
  // conformance-set vocabulary.
  {
    re: />([^<>]*?)\{([A-Za-z_$][\w$]*\.(?:model|defaultModel))\}([^<>]*?)</g,
    reason: 'row-shape .{model} render — render the resolved displayName field',
  },
  // {telemetry.model.selected} / {telemetry.model.active} /
  // {telemetry.model.lastResponse} — session telemetry slots.
  {
    re: />([^<>]*?)\{telemetry\.model\.(?:selected|active|lastResponse)\}([^<>]*?)</g,
    reason: 'telemetry.{model.*} render — call useModelDisplay() per slot',
  },
  // aria-label={`…${modelId}…`} — JSX attribute template literal.
  // We only flag template-literal interpolations, not bare attribute
  // values.
  {
    re: /\$\{\s*modelId\s*\}/,
    reason: '${modelId} interpolation — use the displayName',
  },
  {
    re: /\$\{\s*(?:top|entry|row|pin|cooldown|recap|winner|definition|lane|config|federationModel|scope|review)\.model\s*\}/,
    reason: '${row.model} interpolation — use the resolved displayName',
  },
  {
    re: /\$\{\s*definition\.defaultModel\s*\}/,
    reason: '${definition.defaultModel} interpolation — use the displayName',
  },
  // Bare `{row.model}` / `{row.modelId}` JSX expression children — including
  // multi-line renders (`<p>{route.modelId}</p>` split across lines) that the
  // single-line `>…{…}<` rule cannot see. Prop pass-throughs
  // (`modelId={row.model}`, `key={row.model}`) sit behind a `=` and are
  // excluded, matching the render-site definition above.
  {
    re: /(^|[^=\w])\{[A-Za-z_$][\w$]*\.(?:model|modelId|defaultModel)\}/,
    reason: 'bare {row.model} render — call useModelDisplay() first',
  },
];

// Plain-text leading-literal patterns: `Default model: ${modelId}` and
// similar copy that hard-codes the prefix without a displayName slot.
const LITERAL_PREFIX_PATTERNS = [
  {
    re: /\bDefault\s+model\s*:\s*\$\{\s*[A-Za-z_$][\w$]*\s*\}/i,
    reason: '`Default model: ${…}` literal — render the displayName',
  },
  {
    re: /\bProvider\s+cost\s+comparison\s+for\s+\$\{\s*[A-Za-z_$][\w$]*\s*\}/i,
    reason: '`Provider cost comparison for ${…}` literal — render the displayName',
  },
];

function parseArgs(argv) {
  const out = { allow: new Set(), help: false, error: null };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--allow') {
      const value = argv[++i];
      if (!value) {
        out.error = '--allow requires a value';
        return out;
      }
      out.allow.add(value);
    } else if (arg === '--help' || arg === '-h') {
      out.help = true;
    } else {
      out.error = `Unknown arg: ${arg}`;
    }
  }
  return out;
}

function help() {
  console.log(`Usage: node scripts/lint-model-display.mjs [--allow <relpath>]...

Enforces ADR-0230: components in the conformance set must render the
displayName (resolved via useModelDisplay from lib/modelDisplay.ts) and
not raw model id variables in JSX.

Allow-list paths are excluded from the scan (use for one-off
raw-id surfaces; new allow-list entries should carry an ADR-0230 cite).`);
}

function isImportLine(line) {
  return /^\s*import\b/.test(line);
}

function isCommentLine(trimmed) {
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed === '*/'
  );
}

/**
 * Strip string literals from a single line so the regex scan only
 * sees identifiers / JSX / template placeholders. Template-literal
 * `${...}` interpolations are preserved because the rules match them
 * directly.
 */
function stripStrings(line) {
  return line
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

function scanLine(line) {
  const cleaned = stripStrings(line);
  for (const { re, reason } of RENDER_RE) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      return reason;
    }
  }
  for (const { re, reason } of LITERAL_PREFIX_PATTERNS) {
    if (re.test(cleaned)) return reason;
  }
  return null;
}

/** Inline marker for an ADR-0230 sanctioned technical slot (see header). */
const TECHNICAL_SLOT_MARKER = 'ADR-0230 technical slot';

function main() {
  const args = parseArgs(process.argv);
  if (args.error) {
    console.error(args.error);
    process.exit(2);
  }
  if (args.help) {
    help();
    process.exit(0);
  }

  const violations = [];

  for (const rel of CONFORMANCE_SET) {
    const abs = join(REPO_ROOT, rel);
    if (ALLOWLIST.has(rel) || args.allow.has(rel)) continue;
    if (!existsSync(abs)) {
      violations.push(
        `${rel}:0: lint-model-display(conformance file missing): expected file at ${abs}`,
      );
      continue;
    }
    const stat = statSync(abs);
    if (!stat.isFile()) continue;

    const content = readFileSync(abs, 'utf8');
    const lines = content.split('\n');

    let sanctioned = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed.includes(TECHNICAL_SLOT_MARKER)) {
        sanctioned = true;
        continue;
      }
      if (isImportLine(line)) continue;
      if (isCommentLine(trimmed)) continue;

      const reason = scanLine(line);
      if (reason) {
        if (sanctioned) {
          sanctioned = false;
          continue;
        }
        violations.push(`${rel}:${i + 1}: lint-model-display(${reason}): ${trimmed}`);
      } else {
        sanctioned = false;
      }
    }
  }

  // Coverage check: every conformance file must either call the
  // resolver OR consume a `displayName` field through its row/entry
  // shape (e.g. ModelBreakdownChart, ModelRankTable, ModelList).
  // This catches the failure mode where a file deletes its
  // `useModelDisplay()` call and falls back to a raw render without a
  // lint hit on a regex.
  for (const rel of CONFORMANCE_SET) {
    if (ALLOWLIST.has(rel) || args.allow.has(rel)) continue;
    const abs = join(REPO_ROOT, rel);
    if (!existsSync(abs)) continue;
    const content = readFileSync(abs, 'utf8');
    const usesResolver =
      /\buseModelDisplay\s*\(/.test(content) ||
      /\bresolveModelDisplay\s*\(/.test(content) ||
      /\buseResolvedModelDisplay\b/.test(content);
    const consumesDisplayNameField =
      /displayName\s*:\s*string/.test(content) ||
      (/\bdisplayName\b/.test(content) && /\{\s*[\w.]*\.displayName\s*\}/.test(content));
    if (!usesResolver && !consumesDisplayNameField) {
      violations.push(
        `${rel}:0: lint-model-display(conformance file does not call useModelDisplay / resolveModelDisplay nor consume a displayName field): add a resolver call or remove this file from the conformance set`,
      );
    }
  }

  // Completeness check (ADR-0241 drift guard): every production file that
  // consumes the resolver must be listed in the conformance set or the
  // allowlist. A new surface that renders model identity without being
  // listed could never drift into a raw model-id render — the check below
  // would not see it. This closes that hole.
  const KNOWN = new Set([...CONFORMANCE_SET, ...ALLOWLIST]);
  const MODEL_DISPLAY_DEF = 'apps/desktop/src/lib/modelDisplay.ts';
  const sourceRoot = join(REPO_ROOT, 'apps/desktop/src');
  const consumerFiles = [];
  const walkConsumers = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walkConsumers(abs);
        continue;
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
      if (/\.(?:test|spec)\./.test(entry.name)) continue;
      if (abs.includes('/test/fixtures/')) continue;
      const rel = relative(REPO_ROOT, abs).replaceAll('\\', '/');
      if (rel === MODEL_DISPLAY_DEF) continue;
      const content = readFileSync(abs, 'utf8');
      if (
        /\buseModelDisplay\s*\(/.test(content) ||
        /\bresolveModelDisplay\s*\(/.test(content) ||
        /\buseResolvedModelDisplay\b/.test(content)
      ) {
        consumerFiles.push(rel);
      }
    }
  };
  walkConsumers(sourceRoot);
  const unlistedConsumers = [...new Set(consumerFiles)].filter((rel) => !KNOWN.has(rel)).sort();
  for (const rel of unlistedConsumers) {
    violations.push(
      `${rel}:0: lint-model-display(ADR-0230 drift): consumes useModelDisplay/resolveModelDisplay but is not in the conformance set or allowlist — add it to CONFORMANCE_SET (it renders model identity) or ALLOWLIST with a reason`,
    );
  }

  if (violations.length === 0) {
    process.exit(0);
  }

  for (const v of violations) console.log(v);
  console.error(`\nlint-model-display: ${violations.length} violation(s) (per ADR-0230)`);
  process.exit(1);
}

main();
