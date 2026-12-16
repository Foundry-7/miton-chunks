/**
 * continue.dev importer — reads `~/.continue/config.json` or
 * `~/.continue/config.ts` and extracts rules + model configs, converting
 * to Miton Skill and Command definitions.
 */

import type { ImportResult, ImportDirectoryReader } from './types';

export async function importContinueDev(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const configJson = '.continue/config.json';
  const configTs = '.continue/config.ts';

  if (!(await reader.exists(configJson)) && !(await reader.exists(configTs))) {
    result.warnings.push('No continue.dev config found.');
    return result;
  }

  try {
    const files = (await reader.exists(configJson))
      ? await reader.readDir(configJson)
      : await reader.readDir(configTs);

    for (const file of files) {
      if (file.name !== configJson && file.name !== configTs) continue;

      try {
        const config = JSON.parse(file.content);

        if (config.customCommands && Array.isArray(config.customCommands)) {
          for (const cmd of config.customCommands) {
            result.commands.push({
              name: `continue-${cmd.name ?? 'unknown'}`,
              description: cmd.description ?? `Imported continue.dev command`,
              argumentHint: cmd.prompt ? undefined : undefined,
              systemPrompt: cmd.prompt ?? '',
              tags: ['imported', 'continue-dev'],
            });
          }
        }

        if (config.slashCommands && Array.isArray(config.slashCommands)) {
          for (const cmd of config.slashCommands) {
            result.commands.push({
              name: `continue-${cmd.name ?? 'unknown'}`,
              description: cmd.description ?? `Imported continue.dev command`,
              systemPrompt: cmd.prompt ?? '',
              tags: ['imported', 'continue-dev'],
            });
          }
        }

        if (config.rules && typeof config.rules === 'string') {
          result.skills.push({
            meta: {
              name: 'continue-global-rules',
              description: 'Imported continue.dev global rules',
              slashCommand: 'continue-global',
              mode: 'append',
              tags: ['imported', 'continue-dev'],
            },
            body: config.rules,
          });
        }
      } catch {
        result.warnings.push(
          'Failed to parse continue.dev config. It may be a .ts file (not supported).',
        );
      }
    }
  } catch {
    result.warnings.push('Failed to read continue.dev config.');
  }

  return result;
}
