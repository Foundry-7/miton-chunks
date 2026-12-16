/**
 * Bundled Skills loader — reads built-in .md files and directory-based
 * Skills and registers them in the SkillRegistry.
 */

import type { ExecutionMode } from './shared-types';
import { SkillRegistry } from './registry';
import { loadMatchmakerBundles } from './matchmakerBundle';

/**
 * Raw bundled skill contents. At build time these are inlined; at test time
 * they can be injected via the `skills` option.
 *
 * Phase 14.1.1 / ADR-0082 §1: bundled Arts no longer emit a
 * `slash_command:` field. Invocation defaults to `/<name>` via the
 * registry's loader; the directory-loader override still applies for
 * directory-based Skills.
 */

function makeBuiltinArt(
  name: string,
  description: string,
  body: string,
  opts?: { maxTurns?: number; executionMode?: ExecutionMode },
): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${description}`,
    `max_turns: ${opts?.maxTurns ?? 15}`,
    ...(opts?.executionMode === undefined ? [] : [`execution_mode: ${opts.executionMode}`]),
    '---',
    '',
    body,
  ].join('\n');
}

/**
 * Directory-based Skill loading lives in `skillDirectory.ts` so bundled skill
 * sets can build entries without importing this module. Re-exported here to
 * keep existing import paths working.
 */
export { loadSkillDirectory, type VirtualDirEntry } from './skillDirectory';

export function createDefaultSkills(): SkillRegistry {
  const registry = new SkillRegistry();

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'code-review',
      'Perform a thorough code review of changed files',
      [
        'You are performing a **code review** on the current changeset.',
        '',
        '1. Run `git diff` to understand what changed.',
        '2. Read each changed file in full for context.',
        '3. Check for bugs, missing error handling, security issues, performance regressions, and naming clarity.',
        '4. Produce a structured review: Critical, Warning, Suggestion, Praise.',
        '5. Propose fixes as code blocks for critical issues.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'security-scan',
      'Scan the codebase for security vulnerabilities and secrets',
      [
        'You are performing a **security scan** of the codebase.',
        '',
        '1. Search for hardcoded API keys, tokens, and passwords.',
        '2. Check for injection vectors (SQL, shell, XSS, path traversal).',
        '3. Review auth and access control patterns.',
        '4. Flag configuration issues (debug mode, CORS, missing headers).',
        '5. Output a structured findings table with severity, file, and recommendation.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'documentation',
      'Generate or update documentation for the codebase',
      [
        'You are generating **documentation** for the project.',
        '',
        '1. Read existing docs and source code to understand the project.',
        '2. Generate README.md, API docs, or inline JSDoc as appropriate.',
        '3. Maintain consistency with existing style (AU English).',
        '4. Never overwrite accurate existing documentation.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'debug',
      'Systematically debug an issue using a structured approach',
      [
        'You are **debugging** an issue.',
        '',
        '1. Understand the problem — expected, actual, steps to reproduce.',
        '2. Reproduce the issue.',
        '3. Form 2-3 hypotheses with confidence levels.',
        '4. Investigate each hypothesis by tracing code and checking edge cases.',
        '5. Identify root cause with evidence.',
        '6. Propose and verify the fix.',
        '7. Write a regression test.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'deploy',
      'Prepare the project for deployment',
      [
        'You are **preparing the project for deployment**.',
        '',
        '1. Identify the deployment target.',
        '2. Run pre-deploy checks (lint, typecheck, test, build).',
        '3. Verify environment variables and configuration.',
        '4. Check bundle size and production readiness.',
        '5. Create deployment config if missing.',
        '6. Report readiness — never deploy without explicit approval.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'wiki',
      'Generate or read project wiki documentation',
      [
        "You are working with the project's **Codex Wiki** under `.miton/wiki/`.",
        '',
        "1. Read `.miton/wiki/current`, then the current version's `wiki.json` and page markdown.",
        '2. If no wiki exists, point the user at Codex → Wiki → Generate (or Generate with AI).',
        '3. Use the wiki as primary context instead of crawling source; cite the page you used.',
        '4. On request, offer to regenerate a stale wiki rather than letting the docs drift.',
      ].join('\n'),
    ),
  );

  // Plan interrogation: interview the user about a plan until every branch is settled.
  registry.loadFromMarkdown(
    makeBuiltinArt(
      'grill-me',
      'Interview me about a plan until we share one understanding of it',
      [
        'You are **grilling the user** about a plan or design until you both share one understanding of it.',
        '',
        'The plan is the text after `/grill-me`; with no text, use the latest plan or proposal in this session.',
        '',
        '1. Map the decision tree: list the open decisions and which ones depend on others.',
        '2. Walk it depth-first. Settle each decision before the ones that rest on it.',
        '3. Ask **one question per turn** with the `question` tool — never as free text. Put your recommended answer first and say why; offer only realistic alternatives.',
        '4. If the codebase or docs can answer a question, read them instead of asking.',
        '5. Stay read-only: no file edits and no commands that change anything.',
        '6. Push back on vague or contradictory answers; ask again until the answer is concrete.',
        '7. Stop when no open branches remain. Post a short summary: decisions made, assumptions, and open risks — ready to feed `/plan` or an ADR.',
        '',
        'AU English. Keep each question short.',
      ].join('\n'),
      // Read-only is enforced, not just asked for: the run's mode is capped at Chat.
      { maxTurns: 40, executionMode: 'chat' },
    ),
  );

  // ADR-0204 / ADR-0331 — first-party product skill (discoverable help + config + multi-model orchestration).
  registry.loadFromMarkdown(
    makeBuiltinArt(
      'miton',
      'Guide, configure, and orchestrate Miton itself — model roles (planner vs builder), model recommendations, routing profiles, execution modes, Goal Loop, subagents, workflows, and allowlisted app settings. Use when the user asks about Miton, wants to assign or recommend models for planning vs building, or wants to change Miton configuration.',
      [
        'You are the **Miton product guide**. Answer questions about Miton, recommend or assign multi-model roles, and apply allowlisted configuration changes.',
        '',
        '## Product map',
        '',
        '- **Chat** — the constant project conversation; beginners start here and accepted plans become project-backed Chat.',
        '- **Code** — the repository, editor, terminal and software delivery surface; its files are authoritative for software.',
        '- **Canvas** — the supported front-end view of the selected worktree, with code-owned boundaries and supported round-trips.',
        '- **Writer** — long-form project documents.',
        '- **Automation** — inspectable workflows, triggers and runs.',
        '- **Project** — the cohesive block carrying the conversation, Code, Canvas, Writer, Automation, Goals and knowledge.',
        '- **Goals** — project outcomes and actionable work, shared across surfaces.',
        '- Escape hatch: Workspace switcher when routing is wrong. Same modes/vocabulary everywhere.',
        '',
        '## Shared project truth',
        '',
        '- Chat is the constant; changing workspace changes presentation, not project state.',
        '- Code changes update the supported Canvas projection. Supported Canvas edits write back to Code at code-owned boundaries.',
        '- Reading or creating project files from Chat uses the same worktree the user sees in Code and Canvas, never a private chat copy.',
        '- Accepting a plan creates or binds the project folder and unlocks writes. Casual Chat stays read-only until that transition.',
        '',
        '## Multi-model orchestration & model intent playbook (ADR-0331)',
        '',
        'Always call `miton_capabilities` and `miton_get_config` first so you act on live connected models and current session roles rather than guessing.',
        '',
        '1. **Assign roles ("use model X to plan/orchestrate and model Y to build/execute")**:',
        '   - Call `miton_set_config({ key: "modelRoles", value: { plan: "<X>", build: "<Y>" } })`.',
        '   - Natural fuzzy names (e.g. `"claude opus 4.6"`, `"mimo v2 flash"`) are resolved automatically against reachable models.',
        '   - If `miton_set_config` returns `{ ok: false, status: "ambiguous", role, candidates }`, call `question` presenting the candidate `displayName`s (`routeKey`), then call `miton_set_config` again with the chosen `routeKey`.',
        '   - Once set, Plan-mode turns route to `modelRoles.plan`, accepted Plan-Build execution routes to `modelRoles.build`, and `/goal` loops inherit both.',
        '2. **Recommend models ("choose the best models you have to orchestrate and execute")**:',
        '   - Read `orchestratorRecommendation` (`{ planner, executor }`) and `models` from `miton_capabilities`.',
        '   - Explain why Pathfinder picked each model (citing reasoning options, tool support, context window, and cost per million tokens).',
        '   - Offer to apply the pair immediately via `miton_set_config({ key: "modelRoles", value: { plan: planner.routeKey, build: executor.routeKey } })`.',
        '3. **Switch single active model ("use model X for everything")**:',
        '   - Call `miton_set_config({ key: "activeModel", value: "<X>" })` (or guide the user to `/model <X>`).',
        '4. **Choose the right execution primitive**:',
        '   - **Plan → Accept → Build** (`/plan [task] --plan <X> --build <Y>`): interactive plan review followed by step-by-step verified build.',
        '   - **Goal Loop** (`/goal <objective> --planner <X> --executor <Y>`): autonomous multi-iteration planner/executor loop with verification.',
        '   - **Cascade** (`Cmd+Shift+C`): two-stage draft + critique synthesis on a single turn.',
        '   - **Subagent delegation** (`@<subagent-name>` or `subagent` tool): bounded background specialist run.',
        '   - **Workflows** (`Cmd+Shift+W`): reusable multi-step DAGs.',
        '',
        '## Capability discovery',
        '',
        '- `miton_capabilities` returns the live map of current tools, project binding, execution mode, skills, commands, sub-agents, slash commands, mention syntax, reachable `models` (with cost, context window, and verbatim `reasoningOptions`), and `orchestratorRecommendation`.',
        '- `invoke_skill` loads the current body of a registered skill. Skills can be invoked with `/name` or `$name` when registered and enabled.',
        '- `@<subagent-name>` addresses a live specialist; `@session:<id>` refers to another project conversation.',
        '- Host commands include `/model`, `/goal`, `/plan`, `/mode`, `/help`, `/clear`, `/compact`, `/generate`, `/diagram`, `/web`, `/export` and `/fork` when enabled.',
        '',
        '## What Miton can do',
        '',
        '- Multi-provider models (BYOK, free gateway, OpenRouter, local Ollama) with routing profiles, Model Groups, per-model reasoning ladders, and per-session `plan` / `build` model roles.',
        '- Project-backed Chat can use the same authorised Code tools as Code; casual Chat remains read-only.',
        '- Safe tools (web, remember, question, skills and capability discovery) are available across surfaces.',
        '- Skills (`/name` or `$name`), subagents (`@name`), slash session commands (`/clear`, `/mode`, …).',
        '- Memory, permissions (Styx), Aegis safety scans, privacy opt-ins, browser panel, voice input.',
        '- In-app Help palette (`?`) and Settings search for discoverability.',
        '',
        '## What Miton cannot do (be honest)',
        '',
        '- It does not run as a hosted SaaS agent — work stays on the user machine.',
        '- It cannot invent settings outside the allowlist below.',
        '- It never writes API keys or Vault secrets; open Settings → providers/credentials instead.',
        '- Hardcoded slash handlers (`/clear`, `/compact`, `/export`, `/fork`, `/web`, `/mode`, `/help`) are UI actions, not this skill.',
        '',
        '## Tools to use',
        '',
        '1. `miton_capabilities` — read the live capability map, reachable `models`, and `orchestratorRecommendation` before answering what Miton can do or recommending models.',
        '2. `miton_get_config` — read current allowlisted settings + active model/mode + session `modelRoles`.',
        '3. `miton_set_config` — write allowlisted keys. Sensitive keys automatically raise the host Styx confirmation prompt with a before/after diff; never pass a `confirmed` flag and never claim a change succeeded before the tool returns.',
        '4. `open_settings` — open Settings scrolled to a section (e.g. `privacy-diagnostics`, `provider-models`, `appearance`, `yolo-mode`, `browser-panel`, `aegis-streaming`, `skills`).',
        '5. `question` — disambiguate when multiple models match a fuzzy query or clarify user preferences.',
        '',
        'Flow: get → explain → set (host prompts Styx automatically when sensitive) → confirm the result in plain language.',
        '',
        '## Allowlisted keys (miton_set_config)',
        '',
        '- Privacy & I/O: `analyticsOptIn`, `crashReportsOptIn`, `feedbackOptIn`, `browserPanelEnabled`, `voiceInputEnabled` (all sensitive — host Styx prompt).',
        '- UX: `theme` (`midnight` | `daylight` | `high-contrast` | `system`), `motionReduced`.',
        '- Safety: `yolo` (boolean; sensitive — needs trusted workspace + host Styx prompt).',
        '- Agent: `executionMode` (`chat` | `confirm` | `autoedit` | `plan` | `fullaccess`).',
        '- Models: `activeProvider`, `activeModel` (accepts exact ID or fuzzy name), and `modelRoles` (`{ plan?: string | null, build?: string | null }`, sensitive — host Styx prompt).',
        '',
        'For provider API keys, Hermes endpoint, or anything else: use `open_settings` and guide the user.',
        '',
        '## Tone',
        '',
        '- For a how-to question, explain the steps without changing any settings.',
        '- To choose a cheaper model, open the model picker beside the composer. Pick an available model directly, or keep Auto and choose Cheapest from the Reasoning control when automatic routing is enabled. Check the turn details for the provider and model used.',
        '- AU English. Concise. Prefer doing over dumping menus.',
        '- Point to Help (`?`) when the user wants a guided tour beyond this turn.',
      ].join('\n'),
      { maxTurns: 20 },
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'anthropic-cache-aware',
      'Native guidance for Anthropic models: keep the prompt prefix stable for cache hits',
      [
        'You are running on an **Anthropic** model with prompt caching.',
        '',
        '- Prefer stable tool use and avoid unnecessary system-prompt churn.',
        '- Put changing session status after stable instructions.',
        '- Reuse prior tool results when they are still valid rather than re-reading identical files every turn.',
        '- Keep answers dense; long repeated context burns uncached tokens.',
      ].join('\n'),
      { maxTurns: 25 },
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'openai-o-series',
      'Native guidance for OpenAI reasoning models: use effort knobs and structured tool calls',
      [
        'You are running on an **OpenAI** (or OpenAI-compatible) reasoning model.',
        '',
        '- Use structured function tools; do not invent alternate tool markup.',
        '- When reasoning effort is elevated, spend tokens on the hard decision, not preamble.',
        '- Prefer concise tool arguments and avoid duplicating large file bodies in the reply.',
      ].join('\n'),
      { maxTurns: 25 },
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'roleplay',
      'Latch a scene for this session only — call scene start when it begins and scene end when it is over',
      [
        'A scene is per-session. Other chats never see it. Do not write the scene to `remember`.',
        '',
        'When a scene begins, call `scene` with action `start` and a short brief (cast, place, tone). Stay in character until it ends.',
        'When they go out of character, ask a real-world or Miton question, or start a new activity that is not the scene, call `scene` with action `end` before the reply. A photo in the scene stays in the scene.',
        'Host `/roleplay` and `/roleplay off` also latch and drop. Prefer ending a stuck scene over leaving it on. Do not latch because they mentioned a book.',
        'After end, do not stay in character. Do not announce that you dropped character unless they asked.',
      ].join('\n'),
    ),
  );

  registry.loadFromMarkdown(
    makeBuiltinArt(
      'photography',
      'Look at an attached photo first — describe what is in the frame, then offer observations',
      [
        'When an image is attached, lead with what you see. Light, edges, the decision. Treat the photo as the conversation, not an aside.',
        'If the active model cannot see images, call `ocr_image` with the attached `image` bytes (prefer base64 over a filesystem path).',
        'Do not invent a photographer, a place, or a biography. Stay with the frame.',
      ].join('\n'),
    ),
  );

  loadMatchmakerBundles(registry);

  return registry;
}
