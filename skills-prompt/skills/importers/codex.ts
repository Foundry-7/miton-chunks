/**
 * OpenAI Codex CLI importer — reads from `~/.codex/agents/` and
 * `~/.codex/skills/`, converting to Subagent and Skill definitions.
 */

import type { ImportResult, ImportDirectoryReader } from './types';

export async function importCodex(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const agentsPath = '.codex/agents/';
  const skillsPath = '.codex/skills/';

  if (!(await reader.exists(agentsPath)) && !(await reader.exists(skillsPath))) {
    result.warnings.push('No Codex directories found.');
    return result;
  }

  if (await reader.exists(agentsPath)) {
    const files = await reader.readDir(agentsPath);
    for (const file of files) {
      if (!file.name.endsWith('.toml')) continue;
      const parsed = parseCodexToml(file.content);
      const subagentName = file.name.replace(/\.toml$/, '');
      result.subagents.push({
        name: `codex-${subagentName}`,
        displayName: parsed.name ?? subagentName,
        description: parsed.description ?? `Imported Codex agent: ${subagentName}`,
        model: parsed.model,
        toolsAllowed: parsed.tools,
        systemPromptTemplate: parsed.instructions,
        tags: ['imported', 'codex'],
      });
    }
  }

  if (await reader.exists(skillsPath)) {
    const files = await reader.readDir(skillsPath);
    for (const file of files) {
      if (!file.name.endsWith('.md')) continue;
      const skillName = file.name.replace(/\.md$/, '');
      result.skills.push({
        meta: {
          name: `codex-skill-${skillName}`,
          description: `Imported Codex skill: ${skillName}`,
          slashCommand: `codex-${skillName}`,
          tags: ['imported', 'codex'],
        },
        body: file.content,
      });
    }
  }

  return result;
}

interface CodexAgentConfig {
  name?: string;
  description?: string;
  model?: string;
  instructions: string;
  tools?: string[];
}

function parseCodexToml(content: string): CodexAgentConfig {
  const result: CodexAgentConfig = { instructions: '' };
  let inInstructions = false;
  const instructionsLines: string[] = [];

  for (const line of content.split('\n')) {
    const trimmed = line.trim();

    if (trimmed.startsWith('#')) continue;
    if (trimmed === '') continue;

    if (trimmed.startsWith('instructions') && trimmed.includes('"""')) {
      const after = trimmed.slice(trimmed.indexOf('"""') + 3);
      instructionsLines.push(after);
      inInstructions = true;
      continue;
    }

    if (inInstructions) {
      if (trimmed.includes('"""')) {
        const before = trimmed.slice(0, trimmed.indexOf('"""'));
        instructionsLines.push(before);
        inInstructions = false;
      } else {
        instructionsLines.push(trimmed);
      }
      continue;
    }

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) {
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) continue;
      continue;
    }

    const key = trimmed.slice(0, eqIndex).trim();
    const rawValue = trimmed.slice(eqIndex + 1).trim();

    let value: string | string[] = rawValue;
    if (
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
    ) {
      value = rawValue.slice(1, -1);
    } else if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      value = rawValue
        .slice(1, -1)
        .split(',')
        .map((v) => {
          const s = v.trim();
          if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
            return s.slice(1, -1);
          }
          return s;
        })
        .filter((v) => v.length > 0);
    }

    switch (key) {
      case 'name':
        result.name = value as string;
        break;
      case 'description':
        result.description = value as string;
        break;
      case 'model':
        result.model = value as string;
        break;
      case 'tools':
        result.tools = value as string[];
        break;
    }
  }

  result.instructions = instructionsLines.join('\n').trim();
  return result;
}
