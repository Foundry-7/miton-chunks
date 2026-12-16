/**
 * Cursor importer — reads `~/.cursorrules` and `~/.cursor/rules/`
 * directory, converting both to Miton Skill definitions.
 */

import type { ImportResult, ImportDirectoryReader } from './types';

export async function importCursor(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const rulesDir = '.cursor/rules/';
  const cursorRulesFile = '.cursorrules';

  if (!(await reader.exists(rulesDir)) && !(await reader.exists(cursorRulesFile))) {
    result.warnings.push('No Cursor rules found.');
    return result;
  }

  if (await reader.exists(rulesDir)) {
    const files = await reader.readDir(rulesDir);
    for (const file of files) {
      if (!file.name.endsWith('.mdc')) continue;
      const ruleName = file.name.replace(/\.mdc$/, '');

      result.skills.push({
        meta: {
          name: `cursor-${ruleName}`,
          description: `Imported Cursor rule: ${ruleName}`,
          slashCommand: `cursor-${ruleName}`,
          mode: 'append',
          tags: ['imported', 'cursor'],
        },
        body: file.content,
      });
    }
  }

  if (await reader.exists(cursorRulesFile)) {
    const files = await reader.readDir(cursorRulesFile);
    for (const file of files) {
      if (file.name === cursorRulesFile) {
        result.skills.push({
          meta: {
            name: 'cursor-global-rules',
            description: 'Imported Cursor global rules (.cursorrules)',
            slashCommand: 'cursor-global',
            mode: 'append',
            tags: ['imported', 'cursor'],
          },
          body: file.content,
        });
        break;
      }
    }
  }

  return result;
}
