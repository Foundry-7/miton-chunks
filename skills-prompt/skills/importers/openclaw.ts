/**
 * OpenClaw importer — reads `~/.openclaw/agents/` directory and converts
 * agent definitions to Subagent definitions.
 */

import type { SubagentDefinition } from '../shared-types';
import type { ImportResult, ImportDirectoryReader } from './types';

export async function importOpenClaw(reader: ImportDirectoryReader): Promise<ImportResult> {
  const result: ImportResult = {
    skills: [],
    commands: [],
    subagents: [],
    warnings: [],
  };

  const agentsPath = '.openclaw/agents/';

  if (!(await reader.exists(agentsPath))) {
    result.warnings.push('No OpenClaw agents directory found.');
    return result;
  }

  const files = await reader.readDir(agentsPath);

  for (const file of files) {
    const ext = file.name.endsWith('.yaml')
      ? 'yaml'
      : file.name.endsWith('.yml')
        ? 'yml'
        : file.name.endsWith('.json')
          ? 'json'
          : null;

    if (!ext) continue;

    const baseName = file.name.replace(/\.(yaml|yml|json)$/, '');

    try {
      let config: OpenClawAgentConfig;
      if (ext === 'json') {
        config = JSON.parse(file.content);
      } else {
        config = parseSimpleYaml(file.content);
      }

      const subagent: SubagentDefinition = {
        name: `openclaw-${baseName}`,
        displayName: config.name ?? baseName,
        description: config.description ?? `Imported OpenClaw agent: ${baseName}`,
        model: config.model,
        toolsAllowed: config.tools,
        systemPromptTemplate: config.system_prompt ?? config.instructions ?? '',
        tags: ['imported', 'openclaw'],
      };
      result.subagents.push(subagent);
    } catch {
      result.warnings.push(`Failed to parse OpenClaw agent: ${file.name}`);
    }
  }

  return result;
}

interface OpenClawAgentConfig {
  name?: string;
  description?: string;
  model?: string;
  tools?: string[];
  system_prompt?: string;
  instructions?: string;
}

function parseSimpleYaml(content: string): OpenClawAgentConfig {
  const config: OpenClawAgentConfig = {};
  const lines = content.split('\n');

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim();
    const rawValue = trimmed.slice(colonIdx + 1).trim();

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
        .map((v) => v.trim().replace(/^["']|["']$/g, ''))
        .filter((v) => v.length > 0);
    }

    switch (key) {
      case 'name':
        config.name = value as string;
        break;
      case 'description':
        config.description = value as string;
        break;
      case 'model':
        config.model = value as string;
        break;
      case 'tools':
        config.tools = value as string[];
        break;
      case 'system_prompt':
      case 'instructions':
        config.system_prompt = value as string;
        break;
    }
  }

  return config;
}
