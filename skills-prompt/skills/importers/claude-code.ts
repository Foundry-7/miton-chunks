/**
 * Claude Code importer — reads from `~/.claude/commands/` and `~/.claude/skills/`
 * and converts them to Miton Command + Skill definitions.
 */

import type { Skill } from '../shared-types';
import type { ImportResult, ImportDirectoryReader } from './types';

/**
 * Claude Code commands are simple markdown files with optional frontmatter.
 * Each file becomes a Miton Command.
 */
export async function importClaudeCode(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const commandsPath = '.claude/commands/';
  const skillsPath = '.claude/skills/';

  if (!(await reader.exists(commandsPath)) && !(await reader.exists(skillsPath))) {
    result.warnings.push('No Claude Code directories found.');
    return result;
  }

  if (await reader.exists(commandsPath)) {
    const files = await reader.readDir(commandsPath);
    for (const file of files) {
      if (!file.name.endsWith('.md')) continue;
      const commandName = file.name.replace(/\.md$/, '');
      result.commands.push({
        name: `claude-${commandName}`,
        description: `Imported Claude Code command: ${commandName}`,
        systemPrompt: file.content,
        tags: ['imported', 'claude-code'],
      });
    }
  }

  if (await reader.exists(skillsPath)) {
    const files = await reader.readDir(skillsPath);
    for (const file of files) {
      if (!file.name.endsWith('.md')) continue;
      const skillName = file.name.replace(/\.md$/, '');
      const skill: Skill = {
        meta: {
          name: `claude-skill-${skillName}`,
          description: `Imported Claude Code skill: ${skillName}`,
          slashCommand: `claude-${skillName}`,
          tags: ['imported', 'claude-code'],
        },
        body: file.content,
      };
      result.skills.push(skill);
    }
  }

  return result;
}
