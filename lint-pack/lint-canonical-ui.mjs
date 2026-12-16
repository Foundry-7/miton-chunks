#!/usr/bin/env node
/**
 * Gate 6 canonical UI guard.
 *
 * Settings is allowed to own domain-specific content, but it must compose the
 * shared empty, feedback, and destructive-control primitives. This is a
 * deliberately narrow structural guard for the Phase 6 remediation boundary;
 * it is not a repository-wide heuristic for every warning or danger surface.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const REQUIREMENTS = [
  {
    file: 'apps/desktop/src/components/onboarding/AgoraPane.tsx',
    patterns: [
      /import \{ EmptyState \} from '@\/components\/ui\/EmptyState';/,
      /<EmptyState\s+title=\{[^{}]*'No settings match'\s*\}/,
      /type-ui-body/,
    ],
    description: 'Settings frame categories and inline no-result state use named/canonical roles',
  },
  {
    file: 'apps/desktop/src/components/funStats/FunStatsPage.tsx',
    patterns: [
      /import \{ EmptyState \} from '@\/components\/ui\/EmptyState';/,
      /<EmptyState\s+title=\{funStatsCopy\.emptyState\.nothing\}/,
    ],
    description: 'Usage empty state uses EmptyState',
  },
  {
    file: 'apps/desktop/src/components/dashboard/DashboardSection.tsx',
    patterns: [
      /import \{ InlineMessage \} from '@\/components\/ui\/InlineMessage';/,
      /<InlineMessage tone="danger" boxed message=\{errorMessage \?\? 'Failed to load data\.'\} \/>/,
    ],
    description: 'dashboard errors use boxed InlineMessage',
  },
  {
    file: 'apps/desktop/src/components/settings/IntegrationsSettings.tsx',
    patterns: [/variant="danger-quiet"/],
    description: 'OAuth disconnect uses quiet-danger Button',
  },
  {
    file: 'apps/desktop/src/components/settings/ProviderInventoryPanel.tsx',
    patterns: [
      /data-testid=\{`inventory-remove-\$\{key\}`\}[\s\S]{0,220}variant="danger-quiet"|variant="danger-quiet"[\s\S]{0,220}data-testid=\{`inventory-remove-\$\{key\}`\}/,
    ],
    description: 'provider key removal uses quiet-danger Button',
  },
  {
    file: 'apps/desktop/src/components/settings/TreasurySettings.tsx',
    patterns: [/variant="danger-quiet"/],
    description: 'Treasury prune uses quiet-danger Button',
  },
  {
    file: 'apps/desktop/src/components/settings/VaultSettings.tsx',
    patterns: [/label="Delete entry"[\s\S]{0,180}variant="danger-quiet"/],
    description: 'Vault deletion uses destructive IconButton',
  },
  {
    file: 'apps/desktop/src/components/settings/MemoryQuarantinePanel.tsx',
    patterns: [/label="Reject entry"[\s\S]{0,220}variant="danger-quiet"/],
    description: 'quarantine rejection uses destructive IconButton',
  },
  {
    file: 'packages/helm/src/components/YoloToggle.tsx',
    patterns: [
      /import \{ Button \} from '@\/components\/ui\/Button';/,
      /<Button\s+variant="danger-quiet"\s+size="sm"/,
    ],
    forbidden: [/<button\b/],
    description: 'YOLO action uses quiet-danger Button rather than a local button recipe',
  },

  // ── Signature UI Phase 10.2 (P10-03) — safety, trust, permission and
  // recovery surfaces. These guard the two failure modes the migration
  // closed: allow/deny pairs hand-rolling `bg-success/10`-style severity
  // recipes, and dialogs hand-rolling an action row or an error band
  // instead of composing the Dialog footer/error slots.
  {
    file: 'apps/desktop/src/components/chat/PermissionDialog.tsx',
    patterns: [/variant="success-quiet"/, /variant="danger-quiet"/],
    forbidden: [/bg-success\/\d/, /bg-danger\/\d/, /<h3\b/],
    description:
      'permission allow/deny uses the quiet success + danger Buttons and does not repeat the dialog heading',
  },
  {
    file: 'apps/desktop/src/components/workspace/TrustDialog.tsx',
    patterns: [/hover:bg-surface-success/, /hover:bg-surface-warning/, /hover:bg-surface-danger/],
    forbidden: [/hover:bg-success\/\d/, /hover:bg-warning\/\d/, /hover:bg-danger\/\d/],
    description: 'trust levels use canonical severity wash tokens',
  },
  {
    file: 'apps/desktop/src/components/workspace/RecoveryDialog.tsx',
    patterns: [/hover:bg-surface-success/, /hover:bg-surface-danger/],
    forbidden: [/hover:bg-success\/\d/, /hover:bg-danger\/\d/],
    description: 'crash-recovery choices use canonical severity wash tokens',
  },
  {
    file: 'apps/desktop/src/components/rewind/RestoreConfirmModal.tsx',
    patterns: [/bg-surface-warning/, /bg-warning text-warning-foreground/],
    forbidden: [/bg-danger/],
    description:
      'destructive restore keeps its warning tone and canonical wash rather than escalating to danger',
  },
  {
    file: 'apps/desktop/src/components/BudgetConfirmDialog.tsx',
    patterns: [/footer=\{/, /variant="primary"/, /hover:bg-surface-warning/],
    forbidden: [/bg-warning\/\d/, /bg-accent\/\d/],
    description: 'budget resolutions compose the Dialog action-footer slot with canonical Buttons',
  },
  {
    file: 'apps/desktop/src/components/surfaces/VaultRecoveryPhrase.tsx',
    patterns: [
      /import \{ InlineMessage \} from '@\/components\/ui\/InlineMessage';/,
      /<InlineMessage\s+tone="warning"/,
    ],
    forbidden: [/bg-warning\/\d/, /bg-success\/\d/],
    description:
      'the unrecoverable-vault warning uses boxed InlineMessage so severity is not colour-only',
  },
  {
    file: 'apps/desktop/src/components/surfaces/VaultRecoveryUpgradePrompt.tsx',
    patterns: [/error=\{/, /footer=\{/, /bg-surface-warning/],
    forbidden: [/bg-danger\/\d/, /role="alert"/],
    description: 'vault upgrade prompt composes the Dialog error + action-footer slots',
  },
  {
    file: 'apps/desktop/src/components/aegis/AegisWarningBanner.tsx',
    patterns: [/bg-surface-danger/, /bg-surface-warning/, /IconButton/],
    forbidden: [/bg-danger\/\d/, /bg-warning\/\d/, /text-danger\/\d/, /text-warning\/\d/],
    description: 'Aegis findings use canonical severity washes and the shared IconButton dismissal',
  },

  // ── Signature UI Phase 10.3 (P10-05) — onboarding and import flows. The
  // recurring defect across the packet was every step hand-rolling its own
  // header, form field, selection card, and action footer instead of
  // composing `OnboardingHeader`/`OnboardingActionFooter`, `ChoiceRow`,
  // `ChoiceCard`, `Input`, and `InlineMessage` — each with a different ad
  // hoc selected-state opacity (`bg-accent/10`, `bg-accent/[0.04]`,
  // `bg-accent/15`) or a copy-pasted dead-hover class
  // (`bg-surface-overlay hover:bg-surface-overlay`, hover identical to the
  // base, so the affordance had no hover state at all).
  {
    file: 'apps/desktop/src/components/onboarding/OnboardingChrome.tsx',
    patterns: [/export function OnboardingActionFooter/, /align === 'left'/],
    description:
      'shared onboarding chrome exposes the canonical action-footer + left-aligned header',
  },
  {
    file: 'apps/desktop/src/components/ui/ChoiceCard.tsx',
    patterns: [/bg-accent-muted/, /border-accent/],
    forbidden: [/bg-accent\/10/, /bg-accent\/\[0\./, /bg-accent\/15/],
    description: 'the choice-card primitive uses the canonical accent-muted selected treatment',
  },
  {
    file: 'apps/desktop/src/components/onboarding/IdentitySetupStep.tsx',
    patterns: [
      /import \{ ChoiceCard \} from '@\/components\/ui\/ChoiceCard';/,
      /import \{ OnboardingHeader, OnboardingActionFooter, StepDots \} from '\.\/OnboardingChrome';/,
    ],
    forbidden: [/bg-accent\/10/, /bg-accent\/15/],
    description: 'the use-case grid uses ChoiceCard and the shared action footer',
  },
  {
    file: 'apps/desktop/src/components/onboarding/ModelSelectionStep.tsx',
    patterns: [
      /import \{ Card \} from '@\/components\/ui\/Card';/,
      /selected=\{active\}/,
      /import \{ OnboardingHeader, OnboardingActionFooter \}/,
    ],
    forbidden: [/bg-accent\/10/, /bg-accent\/\[0\./, /bg-accent-muted/],
    description:
      'the model tiles are ui/Card carrying the canonical selected treatment (ADR-0309), not the tri-state opacity ramp or a hand-drawn wash',
  },
  {
    file: 'apps/desktop/src/components/onboarding/ModelConnectChat.tsx',
    patterns: [
      /import \{ ChoiceRow \} from '@\/components\/ui\/ChoiceRow';/,
      /import \{ OnboardingHeader, OnboardingActionFooter, StepDots \} from '\.\/OnboardingChrome';/,
    ],
    forbidden: [/bg-accent\/10/, /hover:opacity-90/],
    description: 'the model list and step footers use ChoiceRow and the shared action footer',
  },
  {
    file: 'apps/desktop/src/components/onboarding/ImportHub.tsx',
    patterns: [/import \{ ChoiceCard \} from '@\/components\/ui\/ChoiceCard';/],
    forbidden: [/hover:bg-surface-overlay hover:bg-surface-overlay/],
    description: 'the source grid uses ChoiceCard; the dead-hover-class bug does not regress',
  },
  {
    file: 'apps/desktop/src/components/onboarding/OpenFolderStep.tsx',
    patterns: [
      /import \{ OnboardingHeader, OnboardingActionFooter \} from '\.\/OnboardingChrome';/,
    ],
    forbidden: [
      /hover:bg-surface-overlay hover:bg-surface-overlay/,
      /from '@\/components\/ui\/Chip'/,
    ],
    description:
      'open-folder footer uses the shared action footer; the dead-hover-class bug does not regress',
  },
  {
    file: 'apps/desktop/src/components/onboarding/CloneRepoStep.tsx',
    patterns: [/import \{ Progress \} from '@\/components\/ui\/Progress';/, /<Progress\s/],
    forbidden: [/style=\{\{\s*width/],
    description: 'clone progress uses the Progress primitive instead of an inline-styled bar',
  },
  {
    file: 'apps/desktop/src/components/onboarding/ProviderLadder.tsx',
    patterns: [/import \{ ChoiceCard \} from '@\/components\/ui\/ChoiceCard';/],
    forbidden: [/bg-accent\/\[0\./],
    description: 'the four consent options use ChoiceCard instead of the local opacity-ramp recipe',
  },
  // ADR-0336 removed the AgoraLevelPicker (one posture for everyone); its
  // canonical-UI assertion is obsolete.
  {
    file: 'apps/desktop/src/components/onboarding/TechWizard.tsx',
    patterns: [/variant="primary"/],
    forbidden: [/bg-accent text-accent-foreground font-medium/],
    description: 'the advanced-setup CTA uses the canonical primary Button variant',
  },

  // ── Signature UI Phase 10.4 (P10-06) — orientation and coach marks. The
  // panel now shares `Popover`'s portal/z-index/radius tokens and a
  // reduced-motion-aware entrance instead of a hand-rolled fixed-position
  // clone; an anchor highlight ring reuses the app's canonical
  // `ring-accent`/`ring-offset` focus-ring recipe rather than inventing a
  // new one, and the "N of M" step count reads the existing G-01
  // coordinator queue instead of a second counter.
  {
    file: 'apps/desktop/src/components/onboarding/ContextualCoachMark.tsx',
    patterns: [
      /createPortal\(/,
      /rounded-overlay/,
      /ring-2 ring-accent ring-offset-2 ring-offset-surface/,
      /getCoachMarkQueuePosition/,
    ],
    forbidden: [/rounded-container/, /fixed z-40 rounded-overlay/],
    description:
      'coach marks portal through document.body on Popover overlay tokens with an anchor highlight and coordinator-derived step count',
  },
  {
    file: 'apps/desktop/src/components/onboarding/coachMarkCoordinator.ts',
    patterns: [/export function getCoachMarkQueuePosition/, /export function getVisibleCoachMark/],
    forbidden: [],
    description:
      'one coordinator exposes both the visible mark and its queue position — no second queue',
  },

  // ── Signature UI Phase 10.5 (P10-07) — diagnostics: routing log,
  // egress ledger, agent manager. The Routing Log and Sub-agent manager
  // had independently hand-rolled the identical fixed right-docked
  // `aside` chrome; this converges both onto the shared `DockPanel` so
  // the anatomy cannot drift apart again. `DockPanel` is deliberately
  // non-modal (no backdrop / Tab trap) — Drawer's modal contract is the
  // wrong target for a panel meant to stay open alongside ordinary work
  // (Phase 10.13.8 audit MC7).
  {
    file: 'apps/desktop/src/components/pulse/PulsePanel.tsx',
    patterns: [/import \{ DockPanel \} from '\.\.\/ui\/DockPanel';/, /<DockPanel/],
    forbidden: [/fixed right-4 top-20 bottom-20/, /role="complementary"/],
    description:
      'the Routing Log composes the shared non-modal DockPanel instead of a hand-rolled aside',
  },
  {
    file: 'apps/desktop/src/components/egress/EgressLedgerPanel.tsx',
    patterns: [/headerContent=\{/],
    forbidden: [/<h2\b/],
    description:
      'the egress ledger sub-line composes Drawer headerContent without repeating the Drawer title or adding a duplicate close button',
  },

  // Phase 10.6 — small-surface sweep. Three production dropdowns hand-rolled
  // `role="menu"` with their own overlay chrome and no roving tabindex, and
  // the two single-select ones marked the active option with `text-accent`
  // and nothing else. They now compose `Menu` / `MenuList`, whose `selected`
  // variant carries the choice as `aria-checked` plus a glyph — a colour-only
  // state is exactly what Gate 10 forbids.
  //
  // Phase 11 (P11-11): the `ModeBadge` row was removed with the component.
  // It was an ADR-0104 pre-v1 satellite superseded by ADR-0193's Agent Setup
  // disclosure; mode remains reachable through `ModeChip` in both RosterBar
  // and the StatusBar, so the reconciliation ADR-0193 requires before removal
  // was already in place.
  {
    // Phase 11 (P11-14). Persona shipped as a persisted label with two editors
    // and no consumer — it never reached the prompt, and the Custom textbox
    // saved freeform instructions nothing ever read. These pin the wiring, and
    // pin that persona stays editorial: it must not acquire language that
    // reads as permission, since mode and the Styx gates own capability.
    file: 'apps/desktop/src/lib/tempestBridge/composeSystemPrompt.ts',
    patterns: [/PERSONA_PROMPT_BLOCKS/, /buildPersonaBlock/, /resolvePersonaForWorkspace/],
    forbidden: [/persona[\s\S]{0,400}?(without asking|skip confirmation|skip permission)/i],
    description:
      'the selected persona reaches the system prompt and stays editorial rather than granting capability',
  },
  {
    // Phase 11 (P11-12). RosterBar renders inside the Agent Setup disclosure
    // (ADR-0193 §2), where the composer's compact/standard geometry is
    // irrelevant. Re-adding a `composerMode` gate here would make persona
    // unreachable for every user again, since 'standard' is superseded and
    // never set.
    file: 'apps/desktop/src/components/roster/RosterBar.tsx',
    patterns: [/<PersonaChip \/>/],
    // Backtick-scoped so the removal rationale in RosterBar's own comment can
    // still name the retired gate without tripping the guard.
    forbidden: [/(?<!`)\bcomposerMode\b/, /(?<!`)!compact\b/],
    description:
      'RosterBar gates PersonaChip on agora level only — never on composerMode, which no longer leaves compact',
  },
  {
    file: 'apps/desktop/src/components/chat/PersonaChip.tsx',
    patterns: [
      /import \{ Menu, type MenuEntry \} from '@\/components\/ui\/Menu';/,
      /<Menu\b/,
      /selected: opt\.value === effectivePersona/,
      /ariaLabel=\{`Persona for \$\{workspaceLabel\}`\}/,
    ],
    forbidden: [/(?<!`)role="menu"/, /(?<!`)role="menuitemradio"/],
    description:
      'the persona picker composes the shared Menu, marks the active persona with MenuList `selected`, and keeps the per-workspace scope in the menu accessible name',
  },
  {
    file: 'apps/desktop/src/components/notifications/NotificationRow.tsx',
    patterns: [
      /import \{ MenuList, type MenuEntry \} from '@\/components\/ui\/MenuList';/,
      /<MenuList\b/,
    ],
    forbidden: [/(?<!`)role="menu"/, /(?<!`)role="menuitem"/],
    description:
      'the notification row action menu composes MenuList for its item chrome and roving tabindex, while keeping its own capture-phase Escape so dismissing the menu does not dismiss the pane',
  },
  {
    file: 'apps/desktop/src/components/ui/MenuList.tsx',
    patterns: [/menuitemradio/, /aria-checked=/, /<Check\b/],
    description:
      'MenuList offers a single-select variant whose selected state is carried by role, aria-checked, and a glyph — never colour alone',
  },

  // ── Signature UI Phase 10.7 (XR-11) — coach marks must mount through real
  // production anchors, not merely exist as registry definitions. Each of the
  // three production mounts must render `ContextualCoachMark` *and* hand it a
  // `targetRef`, since a mark with no anchor is exactly the helper-only
  // registration XR-11 exists to prevent.
  {
    file: 'apps/desktop/src/components/App.tsx',
    patterns: [/<ContextualCoachMark/, /targetRef=\{/],
    description:
      'the App-level coach-mark slot mounts ContextualCoachMark against a real production anchor',
  },
  {
    file: 'apps/desktop/src/components/chat/ChatPane.tsx',
    patterns: [/<ContextualCoachMark/, /targetRef=\{/],
    description: 'ChatPane mounts ContextualCoachMark against a real production anchor',
  },
  {
    file: 'apps/desktop/src/components/roster/chips/ModeChip.tsx',
    patterns: [/<ContextualCoachMark/, /targetRef=\{/],
    description: 'ModeChip mounts ContextualCoachMark against a real production anchor',
  },

  // ── Signature UI Phase 10.7 (XR-11 / P10-10) — every Agora signal that
  // `evaluateUpgrade` can name in its user-visible reason string must have a
  // production emitter. `tooltipViews` and `manualTestRuns` were removed
  // because they had none; re-adding either without a caller re-opens the
  // "product promises a trigger it cannot observe" defect.
  {
    file: 'apps/desktop/src/stores/agoraSignalsStore.ts',
    // Targets resurrection specifically: the emitter names (gone entirely)
    // and the `signals.*` read shape `evaluateUpgrade` used. The v2 migrate
    // must still name both keys in order to strip them from persisted state,
    // and the docstring must still be able to explain why they went.
    forbidden: [
      /recordTooltipView/,
      /recordManualTestRun/,
      /signals\.tooltipViews/,
      /signals\.manualTestRuns/,
    ],
    patterns: [/recordShortcutUsage/, /recordChatSession/],
    description:
      'Agora upgrade signals are limited to those with a real production emitter (shortcut usage, chat sessions)',
  },

  // ── Signature UI Phase 10.7 (XR-12) — learned memory must not be inferred
  // from chat text. The keyword classifier and its silent `learn()` write are
  // gone; explicit user-driven writes go through echoStore's own actions.
  // Retargeted from the removed provider-loop dispatcher to the live native
  // execution client during the Rust kernel migration.
  {
    file: 'apps/desktop/src/lib/executionKernelClient.ts',
    patterns: [/startExecution/, /execution_start/],
    forbidden: [/(?<!`)\bclassifyCorrection\b/, /source: 'correction'/],
    description:
      'the native chat execution path does not infer or silently persist learned-memory facts from message text',
  },
];

const violations = [];

for (const requirement of REQUIREMENTS) {
  const source = readFileSync(resolve(ROOT, requirement.file), 'utf8');
  // `patterns` is optional so a requirement can be purely negative — Phase
  // 10.7 adds rows whose whole point is that something must stay absent.
  for (const pattern of requirement.patterns ?? []) {
    if (!pattern.test(source)) {
      violations.push(`${requirement.file} — missing ${requirement.description}`);
      break;
    }
  }
  for (const pattern of requirement.forbidden ?? []) {
    if (pattern.test(source)) {
      violations.push(`${requirement.file} — local treatment remains: ${requirement.description}`);
    }
  }
}

// ── ADR-0241 drift guard ────────────────────────────────────────────────
// The REQUIREMENTS list is a conformance register: a file that ships a
// destructive control without being listed is invisible to it. The Phase 6
// boundary statement ("Settings ... must compose the shared empty, feedback,
// and destructive-control primitives") is enforced here for the one class
// that is machine-detectable: a raw `<button>` carrying danger treatment in
// a boundary-domain file that has no REQUIREMENTS row. Current tree verified
// clean on 2026-08-07 (the raw `bg-danger` uses that exist are pills/notice
// boxes, and the raw `<button>`s are segmented/switch controls — none pair
// the two).
const BOUNDARY_DIRS = [
  'apps/desktop/src/components/settings',
  'apps/desktop/src/components/surfaces',
  'apps/desktop/src/components/onboarding',
];
const DESTRUCTIVE_RAW_BUTTON = /<button[\s>][\s\S]*?bg-danger|bg-danger[\s\S]*?<button[\s>]/;

const listedFiles = new Set(REQUIREMENTS.map((requirement) => requirement.file));
for (const dir of BOUNDARY_DIRS) {
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = `${current}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.tsx$/.test(entry.name)) continue;
      const rel = full.slice(ROOT.length + 1);
      if (listedFiles.has(rel)) continue;
      const source = readFileSync(full, 'utf8');
      if (DESTRUCTIVE_RAW_BUTTON.test(source)) {
        violations.push(
          `${rel} — raw destructive control (danger button outside the canonical Button primitive): add a REQUIREMENTS row pinning variant="danger-quiet", or exempt it in the boundary scan with a reason`,
        );
      }
    }
  };
  walk(resolve(ROOT, dir));
}

if (violations.length > 0) {
  console.error('Canonical UI Gate 6 violations:\n');
  for (const violation of violations) console.error(`  ${violation}`);
  console.error(`\n${violations.length} violation(s).`);
  process.exit(1);
}

console.log('Canonical UI: Gate 6 shared primitive contract holds.');
