/**
 * Augment importer — reads `~/.augment/rules/` directory and converts
 * rules to Miton Skill definitions.
 */

import type { ImportResult, ImportDirectoryReader } from './types';

export async function importAugment(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const rulesPath = '.augment/rules/';

  if (!(await reader.exists(rulesPath))) {
    result.warnings.push('No Augment rules directory found.');
    return result;
  }

  const files = await reader.readDir(rulesPath);

  for (const file of files) {
    if (!file.name.endsWith('.md')) continue;
    const ruleName = file.name.replace(/\.md$/, '');

    result.skills.push({
      meta: {
        name: `augment-${ruleName}`,
        description: `Imported Augment rule: ${ruleName}`,
        slashCommand: `augment-${ruleName}`,
        mode: 'append',
        tags: ['imported', 'augment'],
      },
      body: file.content,
    });
  }

  return result;
}
