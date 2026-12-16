import { describe, it, expect, vi } from 'vitest';
import { SkillRegistry } from './registry';

const SAMPLE_ART = `---
name: code-review
description: Perform a code review
model_preference: reasoning
tools_required: [read, glob]
max_turns: 10
tags: [code]
---

Review the code.`;

const SAMPLE_ART_2 = `---
name: security-scan
description: Scan for vulnerabilities
---

Scan the code.`;

describe('SkillRegistry', () => {
  it('loads an art from markdown with frontmatter', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const registry = new SkillRegistry();
      const art = registry.loadFromMarkdown(SAMPLE_ART);
      expect(art.meta.name).toBe('code-review');
      // Phase 14.1.1 / ADR-0082 §1: slash command now defaults to the
      // skill's name. No legacy frontmatter in this fixture, so no warning.
      expect(art.meta.slashCommand).toBe('code-review');
      expect(art.body).toBe('Review the code.');
      expect(registry.size).toBe(1);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('retrieves an art by name', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    const art = registry.get('code-review');
    expect(art?.meta.description).toBe('Perform a code review');
  });

  it('retrieves an art by slash command (defaults to name)', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    const art = registry.getBySlashCommand('code-review');
    expect(art?.meta.name).toBe('code-review');
  });

  it('hasSlashCommand returns true for the name-derived command', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    expect(registry.hasSlashCommand('code-review')).toBe(true);
    expect(registry.hasSlashCommand('nonexistent')).toBe(false);
  });

  it('lists all registered arts', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    expect(registry.list()).toHaveLength(2);
  });

  it('lists slash commands with descriptions', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    const commands = registry.listSlashCommands();
    expect(commands).toHaveLength(2);
    expect(commands).toContainEqual({
      command: 'code-review',
      description: 'Perform a code review',
    });
    expect(commands).toContainEqual({
      command: 'security-scan',
      description: 'Scan for vulnerabilities',
    });
  });

  it('unregisters an art by name and removes its slash command', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.unregister('code-review');
    expect(registry.get('code-review')).toBeUndefined();
    expect(registry.hasSlashCommand('code-review')).toBe(false);
    expect(registry.size).toBe(0);
  });

  it('overwrites an existing art on re-registration', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    const updated = `---
name: code-review
description: Updated review
---

Updated body.`;
    registry.loadFromMarkdown(updated);
    expect(registry.size).toBe(1);
    expect(registry.get('code-review')?.meta.description).toBe('Updated review');
  });

  it('throws if name is missing', () => {
    const registry = new SkillRegistry();
    expect(() => registry.loadFromMarkdown('---\ndescription: Test\n---\nBody.')).toThrow(
      "missing required 'name'",
    );
  });

  it('throws if description is missing', () => {
    const registry = new SkillRegistry();
    expect(() => registry.loadFromMarkdown('---\nname: test\n---\nBody.')).toThrow(
      "missing required 'description'",
    );
  });

  it('allows an explicit slashCommand override when frontmatter omits it', () => {
    const registry = new SkillRegistry();
    const art = registry.loadFromMarkdown('---\nname: test\ndescription: Test\n---\nBody.', {
      slashCommand: 'provided',
    });
    expect(art.meta.slashCommand).toBe('provided');
    expect(registry.hasSlashCommand('provided')).toBe(true);
  });

  it('loadFromDirectory sets slash_command from directory name', () => {
    const registry = new SkillRegistry();
    const art = registry.loadFromDirectory('my-skill', '---\ndescription: Dir skill\n---\nBody.');
    expect(art.meta.name).toBe('my-skill');
    expect(art.meta.slashCommand).toBe('my-skill');
  });

  it('loadFromDirectory with resources', () => {
    const registry = new SkillRegistry();
    const art = registry.loadFromDirectory('tooled', '---\ndescription: Has tools\n---\nBody.', {
      scripts: ['scripts/foo.sh'],
    });
    expect(art.resources).toBeDefined();
    expect(art.resources!.scripts).toEqual(['scripts/foo.sh']);
  });

  it('listFiltered returns skills matching tags', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    const result = registry.listFiltered({ tags: ['code'] });
    expect(result).toHaveLength(1);
    expect(result[0]!.meta.name).toBe('code-review');
  });

  it('listFiltered returns all skills when no tags given', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    const result = registry.listFiltered();
    expect(result).toHaveLength(2);
  });

  it('findSkill respects disableModelInvocation', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const registry = new SkillRegistry();
      registry.loadFromMarkdown(SAMPLE_ART);
      const restricted = `---
name: restricted
description: Manual only skill
disable_model_invocation: true
---
Restricted body.`;
      registry.loadFromMarkdown(restricted);

      // Invocation now defaults to the skill's name (ADR-0082 §1).
      const skill = registry.findSkill('restricted');
      expect(skill).toBeDefined();

      const autoLookup = registry.findSkill('restricted', { modelAuto: true });
      expect(autoLookup).toBeUndefined();

      const regularAuto = registry.findSkill('code-review', { modelAuto: true });
      expect(regularAuto).toBeDefined();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('all skills are enabled by default', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    expect(registry.isEnabled('code-review')).toBe(true);
    expect(registry.isEnabled('security-scan')).toBe(true);
    expect(registry.isEnabled('nonexistent')).toBe(false);
  });

  it('disable and enable a skill', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    expect(registry.isEnabled('code-review')).toBe(true);
    registry.disable('code-review');
    expect(registry.isEnabled('code-review')).toBe(false);
    registry.enable('code-review');
    expect(registry.isEnabled('code-review')).toBe(true);
  });

  it('disable is no-op for non-existent skill', () => {
    const registry = new SkillRegistry();
    registry.disable('nonexistent');
    expect(registry.isEnabled('nonexistent')).toBe(false);
  });

  it('listEnabled excludes disabled skills', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    registry.loadFromMarkdown(SAMPLE_ART_2);
    expect(registry.listEnabled()).toHaveLength(2);
    registry.disable('security-scan');
    expect(registry.listEnabled()).toHaveLength(1);
    expect(registry.listEnabled()[0].meta.name).toBe('code-review');
  });

  it('findSkill excludes disabled skills', () => {
    const registry = new SkillRegistry();
    registry.loadFromMarkdown(SAMPLE_ART);
    expect(registry.findSkill('code-review')).toBeDefined();
    registry.disable('code-review');
    expect(registry.findSkill('code-review')).toBeUndefined();
  });

  // ── Phase 14.1.1 / ADR-0082 §1: legacy slash_command migration ──────────

  it('migrates legacy slash_command frontmatter and emits a one-line warning', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const registry = new SkillRegistry();
      const legacy = `---
name: legacy-skill
description: Pre-14.1.1 skill
slash_command: legacy
---
Use $legacy to invoke this skill.`;

      const art = registry.loadFromMarkdown(legacy);

      expect(warnSpy).toHaveBeenCalledTimes(1);
      const message = String(warnSpy.mock.calls[0]?.[0] ?? '');
      expect(message).toContain('legacy-skill');
      expect(message).toContain('slash_command');

      // Slash command defaults to the skill's name.
      expect(art.meta.slashCommand).toBe('legacy-skill');
      // Body rewrite: $skill-name → /skill-name
      expect(art.body).toBe('Use /legacy to invoke this skill.');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not rewrite shell-style or non-skill $references in the body', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const registry = new SkillRegistry();
      const legacy = `---
name: env-skill
description: Pre-14.1.1 skill
slash_command: env
---
Export $PATH and read $HOME/.config. Use $env to invoke.`;

      const art = registry.loadFromMarkdown(legacy);
      // $PATH and $HOME remain untouched (uppercase identifiers are not
      // skill invocations). $env is rewritten to /env.
      expect(art.body).toBe('Export $PATH and read $HOME/.config. Use /env to invoke.');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not warn when frontmatter has no legacy fields', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const registry = new SkillRegistry();
      registry.loadFromMarkdown(SAMPLE_ART);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
