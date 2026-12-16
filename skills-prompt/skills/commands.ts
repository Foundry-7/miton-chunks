/**
 * Command subsystem — lightweight slash commands that inject a system prompt
 * into the conversation context.
 *
 * Commands are simpler than Skills:
 * - No frontmatter parser needed (inline programmatic creation).
 * - No resource bundle or file directory.
 * - No model auto-invoke — always user-triggered.
 * - Optional argument hint shown in autocomplete.
 *
 * Phase 10.11.2: extends PluginRegistry<CommandDefinition> for the shared
 * register/unregister/get/has/list/enable/disable/isEnabled/size API surface
 * (ADR-0087).
 */

import type { CommandDefinition, RegistrySource } from './shared-types';
import { PluginRegistry } from './pluginRegistry';

export class CommandRegistry extends PluginRegistry<CommandDefinition> {
  constructor() {
    super((cmd) => cmd.name);
  }
  /** List all registered commands — alias of `list()`, used by settings panels. */
  listAll(): CommandDefinition[] {
    return this.list();
  }

  /** List commands filtered by source. */
  listBySource(source: RegistrySource): CommandDefinition[] {
    const result: CommandDefinition[] = [];
    for (const [name, cmd] of this.items) {
      if (this.sources.get(name)?.source === source) {
        result.push(cmd);
      }
    }
    return result;
  }
}

/**
 * Create the default built-in commands.
 *
 * These match the ADR-0027 spec and ADR-0025 goal-mode, plus Phase 7.8.8
 * `/generate`:
 *  - goal  — discover the host goal-loop command in palettes
 *  - plan  — decompose into an actionable plan
 *  - explain  — explain selected code or architecture
 *  - summarise — summarise conversation or file
 *  - translate — translate to a different language
 *  - generate — draft a structured starting prompt (ADR-0036)
 */
export function createDefaultCommands(): CommandRegistry {
  const registry = new CommandRegistry();
  const opts = { source: 'builtin' as const };

  registry.register(
    {
      name: 'goal',
      description: 'Start the host long-horizon goal loop',
      argumentHint: '<your goal> [--planner <model>] [--executor <model>]',
      systemPrompt:
        "The host owns /goal execution (including optional --planner and --executor model roles or session modelRoles). Preserve the user's long-horizon objective in context " +
        'while the goal loop runs; do not replace the host goal state with a private prompt shim.',
      tags: ['planning'],
    },
    opts,
  );

  registry.register(
    {
      name: 'plan',
      description: 'Decompose the current task into a step-by-step plan',
      argumentHint: '[task description] [--plan <model>] [--build <model>]',
      systemPrompt:
        'Produce a structured, actionable plan for the task described. ' +
        'Each step must be concrete and verifiable. Number the steps. ' +
        'When session modelRoles.build is configured, accepting the plan executes the Build phase on that builder model. ' +
        'After the plan is shown, ask whether to proceed step-by-step or in batch.',
      tags: ['planning'],
    },
    opts,
  );

  registry.register(
    {
      name: 'explain',
      description: 'Explain selected code, file, or architecture',
      argumentHint: '[what to explain]',
      systemPrompt:
        'Provide a clear, concise explanation of the selected item. ' +
        'Focus on intent, data flow, and key design decisions. ' +
        'Use examples where helpful. Avoid unnecessary detail.',
      tags: ['analysis'],
    },
    opts,
  );

  registry.register(
    {
      name: 'summarise',
      description: 'Summarise the current conversation or a file',
      argumentHint: '[optional scope]',
      systemPrompt:
        'Produce a concise summary of the requested scope. ' +
        'Prioritise decisions made, open questions, and action items. ' +
        'Keep the summary under 10 bullet points unless the scope is very large.',
      tags: ['analysis'],
    },
    opts,
  );

  registry.register(
    {
      name: 'translate',
      description: 'Translate code comments or docs to another language',
      argumentHint: '<target-language>',
      systemPrompt:
        'Translate the selected text into the requested target language. ' +
        'Preserve technical accuracy and code references. ' +
        'If the target is a programming language, produce idiomatic equivalents.',
      tags: ['utility'],
    },
    opts,
  );

  // Phase 7.8.8 / ADR-0036 — manual prompt generator entry.
  registry.register(
    {
      name: 'generate',
      description: 'Draft a structured starting prompt for a new task',
      argumentHint: '<task description>',
      systemPrompt:
        'The user asked Miton to draft a starting prompt. Help them refine the generated draft ' +
        'without sending tool calls until they confirm the plan.',
      tags: ['planning', 'prompt'],
    },
    opts,
  );

  return registry;
}
