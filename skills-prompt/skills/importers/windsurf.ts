/**
 * Windsurf importer — reads `~/.windsurf/rules/` (global and workspace)
 * and converts them to Miton Skill definitions.
 */

import type { Skill } from '../shared-types';
import type { ImportResult, ImportDirectoryReader } from './types';

export async function importWindsurf(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const rulesPaths = ['.windsurf/rules/', '.windsurfrules'];

  const files: { name: string; content: string }[] = [];

  for (const path of rulesPaths) {
    if (await reader.exists(path)) {
      const entries = await reader.readDir(path);
      files.push(...entries);
    }
  }

  if (files.length === 0) {
    result.warnings.push('No Windsurf rules directories found.');
    return result;
  }

  for (const file of files) {
    if (!file.name.endsWith('.md') || file.name === 'README.md') continue;
    const skillName = file.name.replace(/\.md$/, '');

    const skill: Skill = {
      meta: {
        name: `windsurf-${skillName}`,
        description: `Imported Windsurf rule: ${skillName}`,
        slashCommand: `windsurf-${skillName}`,
        mode: 'append',
        tags: ['imported', 'windsurf'],
      },
      body: file.content,
    };
    result.skills.push(skill);
  }

  return result;
}
