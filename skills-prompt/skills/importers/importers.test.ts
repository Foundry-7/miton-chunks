import { describe, it, expect } from 'vitest';
import { importClaudeCode } from './claude-code';
import { importCodex } from './codex';
import { importWindsurf } from './windsurf';
import { importOpenClaw } from './openclaw';
import { importAugment } from './augment';
import { importCursor } from './cursor';
import { importContinueDev } from './continue-dev';
import type { ImportDirectoryReader, ImportFile } from './types';

function mockReader(files: Record<string, ImportFile[]>): ImportDirectoryReader {
  return {
    exists: async (path: string) => path in files,
    readDir: async (path: string) => files[path] ?? [],
  };
}

const EMPTY_READER = mockReader({});

describe('importClaudeCode', () => {
  it('returns empty result when no directories exist', async () => {
    const result = await importClaudeCode(EMPTY_READER);
    expect(result.commands).toHaveLength(0);
    expect(result.skills).toHaveLength(0);
    expect(result.warnings).toHaveLength(1);
  });

  it('imports commands from .claude/commands/', async () => {
    const reader = mockReader({
      '.claude/commands/': [
        { name: 'review.md', content: 'Review this code.' },
        { name: 'test.md', content: 'Run the tests.' },
      ],
    });
    const result = await importClaudeCode(reader);
    expect(result.commands).toHaveLength(2);
    expect(result.commands[0]!.name).toBe('claude-review');
    expect(result.commands[0]!.systemPrompt).toBe('Review this code.');
    expect(result.commands[1]!.name).toBe('claude-test');
  });

  it('imports skills from .claude/skills/', async () => {
    const reader = mockReader({
      '.claude/skills/': [{ name: 'security.md', content: '# Security audit\n\nCheck for vulns.' }],
    });
    const result = await importClaudeCode(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.name).toBe('claude-skill-security');
    expect(result.skills[0]!.meta.slashCommand).toBe('claude-security');
  });

  it('skips non-.md files', async () => {
    const reader = mockReader({
      '.claude/commands/': [
        { name: 'notes.txt', content: 'not a command' },
        { name: 'review.md', content: 'Review.' },
      ],
    });
    const result = await importClaudeCode(reader);
    expect(result.commands).toHaveLength(1);
  });
});

describe('importCodex', () => {
  it('imports agents from .codex/agents/', async () => {
    const reader = mockReader({
      '.codex/agents/': [
        {
          name: 'reviewer.toml',
          content: [
            'name = "Reviewer"',
            'description = "Code review agent"',
            'model = "example/model-17"',
            'tools = ["read", "grep"]',
            'instructions = """',
            'Review the code carefully.',
            '"""',
          ].join('\n'),
        },
      ],
    });
    const result = await importCodex(reader);
    expect(result.subagents).toHaveLength(1);
    const agent = result.subagents[0]!;
    expect(agent.name).toBe('codex-reviewer');
    expect(agent.displayName).toBe('Reviewer');
    expect(agent.model).toBe('example/model-17');
    expect(agent.toolsAllowed).toEqual(['read', 'grep']);
    expect(agent.systemPromptTemplate).toBe('Review the code carefully.');
  });
});

describe('importWindsurf', () => {
  it('imports rules from .windsurf/rules/', async () => {
    const reader = mockReader({
      '.windsurf/rules/': [{ name: 'coding-style.md', content: 'Use tabs.' }],
    });
    const result = await importWindsurf(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.slashCommand).toBe('windsurf-coding-style');
    expect(result.skills[0]!.meta.mode).toBe('append');
  });

  it('skips README.md', async () => {
    const reader = mockReader({
      '.windsurf/rules/': [
        { name: 'README.md', content: 'readme' },
        { name: 'real-rule.md', content: 'real content' },
      ],
    });
    const result = await importWindsurf(reader);
    expect(result.skills).toHaveLength(1);
  });
});

describe('importOpenClaw', () => {
  it('imports agents from .openclaw/agents/', async () => {
    const reader = mockReader({
      '.openclaw/agents/': [
        {
          name: 'test-agent.json',
          content: JSON.stringify({
            name: 'Test Agent',
            description: 'Tests things',
            model: 'example/model-18',
            tools: ['bash', 'read'],
            system_prompt: 'You are a test agent.',
          }),
        },
      ],
    });
    const result = await importOpenClaw(reader);
    expect(result.subagents).toHaveLength(1);
    const agent = result.subagents[0]!;
    expect(agent.displayName).toBe('Test Agent');
    expect(agent.systemPromptTemplate).toBe('You are a test agent.');
  });

  it('parses YAML agents', async () => {
    const reader = mockReader({
      '.openclaw/agents/': [
        {
          name: 'builder.yaml',
          content: [
            'name: Builder',
            'description: Build automation',
            'tools: [npm, cargo, make]',
            'system_prompt: Build and verify projects.',
          ].join('\n'),
        },
      ],
    });
    const result = await importOpenClaw(reader);
    expect(result.subagents).toHaveLength(1);
    expect(result.subagents[0]!.toolsAllowed).toEqual(['npm', 'cargo', 'make']);
  });
});

describe('importAugment', () => {
  it('imports rules from .augment/rules/', async () => {
    const reader = mockReader({
      '.augment/rules/': [{ name: 'conventions.md', content: 'Always use semicolons.' }],
    });
    const result = await importAugment(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.tags).toContain('augment');
  });
});

describe('importCursor', () => {
  it('imports rules from .cursor/rules/', async () => {
    const reader = mockReader({
      '.cursor/rules/': [{ name: 'typescript.mdc', content: 'Use strict mode.' }],
    });
    const result = await importCursor(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.name).toBe('cursor-typescript');
  });

  it('imports .cursorrules file', async () => {
    const reader = mockReader({
      '.cursorrules': [{ name: '.cursorrules', content: 'Global rules here.' }],
    });
    const result = await importCursor(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.name).toBe('cursor-global-rules');
  });
});

describe('importContinueDev', () => {
  it('imports custom commands from config.json', async () => {
    const reader = mockReader({
      '.continue/config.json': [
        {
          name: '.continue/config.json',
          content: JSON.stringify({
            customCommands: [{ name: 'test', description: 'Run tests', prompt: 'Run vitest.' }],
          }),
        },
      ],
    });
    const result = await importContinueDev(reader);
    expect(result.commands).toHaveLength(1);
    expect(result.commands[0]!.name).toBe('continue-test');
    expect(result.commands[0]!.systemPrompt).toBe('Run vitest.');
  });

  it('imports rules from config', async () => {
    const reader = mockReader({
      '.continue/config.json': [
        {
          name: '.continue/config.json',
          content: JSON.stringify({
            rules: 'Never use var. Use const or let.',
          }),
        },
      ],
    });
    const result = await importContinueDev(reader);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.meta.name).toBe('continue-global-rules');
  });
});
