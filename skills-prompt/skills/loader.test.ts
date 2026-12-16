import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';
import { createDefaultSkills, loadSkillDirectory } from './loader';
import type { VirtualDirEntry } from './loader';
import { SkillRegistry } from './registry';

describe('createDefaultSkills', () => {
  it('returns a registry with 20 bundled skills (12 core + 8 matchmaker)', () => {
    const registry = createDefaultSkills();
    expect(registry.size).toBe(20);
  });

  it('registers all expected slash commands (defaults to skill name)', () => {
    const registry = createDefaultSkills();
    // Phase 14.1.1 / ADR-0082 §1 — invocation now defaults to the skill's
    // `name`; there is no separate `slash_command` field.
    expect(registry.hasSlashCommand('code-review')).toBe(true);
    expect(registry.hasSlashCommand('security-scan')).toBe(true);
    expect(registry.hasSlashCommand('documentation')).toBe(true);
    expect(registry.hasSlashCommand('debug')).toBe(true);
    expect(registry.hasSlashCommand('deploy')).toBe(true);
    // Phase 5.26.5 (ADR-0148) — Codex Wiki agent skill.
    expect(registry.hasSlashCommand('wiki')).toBe(true);
    // ADR-0204 — Miton product skill.
    expect(registry.hasSlashCommand('miton')).toBe(true);
    // Plan interrogation skill.
    expect(registry.hasSlashCommand('grill-me')).toBe(true);
    // ADR-0220 — model-family native skill packs.
    expect(registry.hasSlashCommand('anthropic-cache-aware')).toBe(true);
    expect(registry.hasSlashCommand('openai-o-series')).toBe(true);
    expect(registry.hasSlashCommand('roleplay')).toBe(true);
    expect(registry.hasSlashCommand('photography')).toBe(true);
    // Phase 5.28.6 (ADR-0162) — Matchmaker setup skills.
    expect(registry.hasSlashCommand('ollama-llama')).toBe(true);
    expect(registry.hasSlashCommand('vllm-llama')).toBe(true);
  });

  it('grill-me asks one structured question at a time and stays read-only', () => {
    const art = createDefaultSkills().getBySlashCommand('grill-me');
    expect(art).toBeDefined();
    expect(art?.body).toContain('`question` tool');
    expect(art?.body).toContain('one question per turn');
    expect(art?.body).toContain('read-only');
  });

  it('each skill has a non-empty body', () => {
    const registry = createDefaultSkills();
    for (const art of registry.list()) {
      expect(art.body.length).toBeGreaterThan(0);
    }
  });

  it('each skill has a description', () => {
    const registry = createDefaultSkills();
    for (const art of registry.list()) {
      expect(art.meta.description.length).toBeGreaterThan(0);
    }
  });

  it('listSlashCommands returns 20 entries', () => {
    const registry = createDefaultSkills();
    const commands = registry.listSlashCommands();
    expect(commands).toHaveLength(20);
    for (const cmd of commands) {
      expect(cmd.command.length).toBeGreaterThan(0);
      expect(cmd.description.length).toBeGreaterThan(0);
    }
  });

  it('caps grill-me at read-only Chat and keeps its reference copy in step', () => {
    const skill = createDefaultSkills().findSkill('grill-me');
    expect(skill?.meta.executionMode).toBe('chat');
    const reference = readFileSync(
      fileURLToPath(new URL('../arts/grill-me.md', import.meta.url)),
      'utf8',
    );
    const [, , referenceBody] = reference.split(/^---\r?$/m);
    const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();
    expect(normalise(referenceBody ?? '')).toBe(normalise(skill?.body ?? ''));
    expect(reference).toContain('execution_mode: chat');
  });

  it('bundled arts do not emit a migration log (no legacy frontmatter)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      createDefaultSkills();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('loadSkillDirectory', () => {
  it('loads a directory skill with SKILL.md', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [
      {
        path: 'SKILL.md',
        content: [
          '---',
          'name: my-skill',
          'description: A directory-based skill',
          '---',
          '',
          'Directory skill body.',
        ].join('\n'),
      },
    ];

    loadSkillDirectory(registry, 'my-skill', entries);
    const skill = registry.get('my-skill');
    expect(skill).toBeDefined();
    expect(skill!.meta.slashCommand).toBe('my-skill');
    expect(skill!.body).toBe('Directory skill body.');
  });

  it('migrates legacy slash_command field and warns once', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [
      {
        path: 'SKILL.md',
        content: [
          '---',
          'name: legacy-skill',
          'description: Pre-14.1.1 skill',
          'slash_command: legacy',
          '---',
          '',
          'Use $legacy to invoke.',
        ].join('\n'),
      },
    ];

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      loadSkillDirectory(registry, 'legacy-skill', entries);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const skill = registry.get('legacy-skill');
      expect(skill).toBeDefined();
      expect(skill!.meta.slashCommand).toBe('legacy-skill');
      expect(skill!.body).toBe('Use /legacy to invoke.');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('defaults slash command to directory name when frontmatter omits slash_command', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [
      {
        path: 'SKILL.md',
        content: [
          '---',
          'name: no-cmd-skill',
          'description: Skill without explicit slash_command',
          '---',
          '',
          'Body text.',
        ].join('\n'),
      },
    ];

    loadSkillDirectory(registry, 'no-cmd-skill', entries);
    const skill = registry.get('no-cmd-skill');
    expect(skill).toBeDefined();
    expect(skill!.meta.slashCommand).toBe('no-cmd-skill');
  });

  it('collects scripts, references, and assets', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [
      {
        path: 'SKILL.md',
        content: [
          '---',
          'name: resource-skill',
          'description: Has resources',
          '---',
          '',
          'Body.',
        ].join('\n'),
      },
      { path: 'scripts/run.sh', content: 'echo hello' },
      { path: 'scripts/build.sh', content: 'cargo build' },
      { path: 'references/api.md', content: '# API' },
      { path: 'assets/icon.png', content: 'binary' },
    ];

    loadSkillDirectory(registry, 'resource-skill', entries);
    const skill = registry.get('resource-skill');
    expect(skill).toBeDefined();
    expect(skill!.resources).toBeDefined();
    expect(skill!.resources!.scripts).toHaveLength(2);
    expect(skill!.resources!.references).toHaveLength(1);
    expect(skill!.resources!.assets).toHaveLength(1);
    expect(skill!.resources!.scripts).toContain('scripts/run.sh');
  });

  it('throws when SKILL.md is missing', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [];

    expect(() => {
      loadSkillDirectory(registry, 'bad-dir', entries);
    }).toThrow('SKILL.md');
  });

  it('does not set resources when no extra files are present', () => {
    const registry = new SkillRegistry();
    const entries: VirtualDirEntry[] = [
      {
        path: 'SKILL.md',
        content: ['---', 'name: slim', 'description: No extras', '---', '', 'Just body.'].join(
          '\n',
        ),
      },
    ];

    loadSkillDirectory(registry, 'slim', entries);
    const skill = registry.get('slim');
    expect(skill).toBeDefined();
    expect(skill!.resources).toBeUndefined();
  });
});
