import { describe, it, expect } from 'vitest';
import { SkillRegistry } from '../registry';
import { loadMatchmakerBundles, MATCHMAKER_SKILLS } from '../matchmakerBundle';
import { validateAgentskillsIoFile } from '../adapters/agentskills';
import { parseFrontmatter } from '../frontmatter';

describe('matchmaker skill bundle (Phase 5.28.6, ADR-0162)', () => {
  it('loads every bundled skill into the registry', () => {
    const registry = new SkillRegistry();
    loadMatchmakerBundles(registry);
    expect(registry.size).toBe(MATCHMAKER_SKILLS.length);
    for (const spec of MATCHMAKER_SKILLS) {
      expect(registry.has(spec.directoryName)).toBe(true);
    }
  });

  it('each SKILL.md parses and validates against agentskills.io rules', () => {
    const registry = new SkillRegistry();
    loadMatchmakerBundles(registry);
    for (const spec of MATCHMAKER_SKILLS) {
      const skill = registry.list().find((s) => s.meta.name === spec.directoryName);
      expect(skill).toBeDefined();
      const body = [
        '---',
        `name: ${spec.directoryName}`,
        `description: ${spec.description}`,
        '---',
        skill?.body ?? '',
      ].join('\n');
      const result = validateAgentskillsIoFile({
        directoryName: spec.directoryName,
        skillMarkdown: body,
      });
      expect(result.ok, result.warnings.join('; ')).toBe(true);
      const parsed = parseFrontmatter(body);
      expect(parsed.body).toMatch(/Wire to Miton/i);
      expect(parsed.body).toMatch(/Test in chat/i);
    }
  });

  it('tags skills as matchmaker for discoverability', () => {
    const registry = new SkillRegistry();
    loadMatchmakerBundles(registry);
    const ollamaLlama = registry.list().find((s) => s.meta.name === 'ollama-llama');
    expect(ollamaLlama?.meta.tags).toContain('matchmaker');
    expect(ollamaLlama?.meta.slashCommand).toBe('ollama-llama');
  });
});
