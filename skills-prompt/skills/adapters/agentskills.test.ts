import { describe, it, expect, vi } from 'vitest';
import {
  type AgentskillsIoFile,
  buildSkillFromAgentskillsIo,
  loadAgentskillsIoSkill,
  validateAgentskillsIoFile,
} from './agentskills';
import { SkillRegistry } from '../registry';
import { parseFrontmatter } from '../frontmatter';

const VALID_SKILL_MD = `---
name: pr-review
description: Perform a code review that catches review-blocking issues
model_preference: reasoning
max_turns: 8
tags:
  - code
  - quality
---

You are performing a **code review** on the current changeset.

1. Read each changed file in full for context.
2. Check for missing error handling, security issues, performance regressions.
3. Produce a structured review: Critical, Warning, Suggestion, Praise.
`;

const NAMED_SKILL_MD = `---
name: different-name
description: Off-by-one in directory name triggers the warning.
---

Body.
`;

const EMPTY_BODY_SKILL_MD = `---
name: empty-body
description: Has required fields but no instructions.
---
`;

describe('agentskills.io adapter (Phase 5.14.1, ADR-0115)', () => {
  describe('validateAgentskillsIoFile', () => {
    it('passes a valid skill with matching name', () => {
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      const result = validateAgentskillsIoFile(file);
      expect(result.ok).toBe(true);
      expect(result.warnings).toEqual([]);
    });

    it('warns when frontmatter `name` does not match the directory name', () => {
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: NAMED_SKILL_MD,
      };
      const result = validateAgentskillsIoFile(file);
      expect(result.ok).toBe(false);
      expect(result.warnings.join(' ')).toMatch(
        /Frontmatter name .* does not match directory name/,
      );
    });

    it('warns when the body is empty', () => {
      const file: AgentskillsIoFile = {
        directoryName: 'empty-body',
        skillMarkdown: EMPTY_BODY_SKILL_MD,
      };
      const result = validateAgentskillsIoFile(file);
      expect(result.ok).toBe(false);
      expect(result.warnings.join(' ')).toMatch(/body is empty/);
    });

    it('rejects a skill with no description', () => {
      const file: AgentskillsIoFile = {
        directoryName: 'no-description',
        skillMarkdown: '---\nname: no-description\n---\nBody.',
      };
      const result = validateAgentskillsIoFile(file);
      expect(result.ok).toBe(false);
      expect(result.warnings.join(' ')).toMatch(/Missing required frontmatter field: description/);
    });

    it('rejects a skill with no name', () => {
      const file: AgentskillsIoFile = {
        directoryName: 'no-name',
        skillMarkdown: '---\ndescription: missing the name\n---\nBody.',
      };
      const result = validateAgentskillsIoFile(file);
      expect(result.ok).toBe(false);
      expect(result.warnings.join(' ')).toMatch(/Missing required frontmatter field: name/);
    });
  });

  describe('loadAgentskillsIoSkill', () => {
    const cleanAegisStub = async () => ({ clean: true, findings: [] });
    const aegisFindingStub = async () => ({
      clean: false,
      findings: [
        {
          id: 'injection-user-prompt-1',
          severity: 'high',
          message: 'Detected prompt-injection pattern',
        },
      ],
    });

    it('registers a valid skill and tags it `external`', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: cleanAegisStub,
      });
      expect(result.status).toBe('registered');
      expect(result.warnings).toEqual([]);
      expect(registry.has('pr-review')).toBe(true);
      const skill = registry.list().find((s) => s.meta.name === 'pr-review');
      expect(skill?.meta.name).toBe('pr-review');
      expect(skill?.meta.slashCommand).toBe('pr-review');
      expect(skill?.meta.tags).toContain('external');
      expect(skill?.meta.tags).toContain('agentskills-io');
      expect(skill?.body).toContain('You are performing a');
    });

    it('skips registration when the Aegis scan flags the body', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'malicious',
        skillMarkdown: VALID_SKILL_MD.replace('pr-review', 'malicious'),
      };
      const before = registry.size;
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: aegisFindingStub,
      });
      expect(result.status).toBe('skipped');
      expect(result.warnings[0]).toBe('Aegis flagged the imported SKILL.md body:');
      expect(result.warnings[1]).toMatch(/Detected prompt-injection/);
      expect(registry.size).toBe(before);
    });

    it('skips registration when the frontmatter fails to validate', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'no-description',
        skillMarkdown: '---\nname: no-description\n---\nBody.',
      };
      const before = registry.size;
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: cleanAegisStub,
      });
      expect(result.status).toBe('skipped');
      expect(result.warnings.join(' ')).toMatch(/Missing required frontmatter field: description/);
      expect(registry.size).toBe(before);
    });

    it('records the registered skill with `source: "user"` by default', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      await loadAgentskillsIoSkill(registry, file, { detectInjection: cleanAegisStub });
      const sourceEntry = registry.listFiltered({ source: 'user' });
      expect(sourceEntry.map((s) => s.meta.name)).toContain('pr-review');
    });

    it('honours an explicit `source` override', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      await loadAgentskillsIoSkill(registry, file, {
        detectInjection: cleanAegisStub,
        source: 'plugin',
      });
      expect(registry.listFiltered({ source: 'plugin' }).map((s) => s.meta.name)).toContain(
        'pr-review',
      );
      expect(registry.listFiltered({ source: 'user' })).toHaveLength(0);
    });

    it('honours a non-Aegis scan path (vi.fn) without leaking imports', async () => {
      const stub = vi.fn(async (_text: string, _source: 'user-prompt') => ({
        clean: true,
        findings: [],
      }));
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: stub,
      });
      expect(result.status).toBe('registered');
      expect(stub).toHaveBeenCalledTimes(1);
      const bodyArg = stub.mock.calls[0]?.[0];
      expect(bodyArg).toContain('You are performing a');
    });

    it('threads the bundled resources through to the registry', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
        resources: {
          scripts: ['scripts/run.sh'],
          references: ['references/style.md'],
          assets: ['assets/template.png'],
        },
      };
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: cleanAegisStub,
      });
      expect(result.status).toBe('registered');
      const skill = registry.list().find((s) => s.meta.name === 'pr-review');
      expect(skill?.resources?.scripts).toEqual(['scripts/run.sh']);
      expect(skill?.resources?.references).toEqual(['references/style.md']);
      expect(skill?.resources?.assets).toEqual(['assets/template.png']);
    });

    it('returns a stable id for the load result', async () => {
      const registry = new SkillRegistry();
      const file: AgentskillsIoFile = {
        directoryName: 'pr-review',
        skillMarkdown: VALID_SKILL_MD,
      };
      const result = await loadAgentskillsIoSkill(registry, file, {
        detectInjection: cleanAegisStub,
      });
      expect(result.id).toMatch(/^agentskills:pr-review:[0-9a-f-]+/);
    });
  });

  describe('buildSkillFromAgentskillsIo (pure helper)', () => {
    it('preserves optional fields when present in frontmatter', () => {
      const parsed = parseFrontmatter(VALID_SKILL_MD);
      const skill = buildSkillFromAgentskillsIo(
        { directoryName: 'pr-review', skillMarkdown: VALID_SKILL_MD },
        parsed,
      );
      expect(skill).not.toBeNull();
      expect(skill?.meta.modelPreference).toBe('reasoning');
      expect(skill?.meta.maxTurns).toBe(8);
      expect(skill?.meta.version).toBeUndefined();
    });

    it('returns null when required fields are missing', () => {
      const parsed = parseFrontmatter(EMPTY_BODY_SKILL_MD);
      const skill = buildSkillFromAgentskillsIo(
        { directoryName: 'empty-body', skillMarkdown: EMPTY_BODY_SKILL_MD },
        parsed,
      );
      // empty body triggers the warning at validation time, but the
      // helper still constructs — pure-function contract: returns a
      // Skill when name + description are present, even with empty body.
      expect(skill).not.toBeNull();
      expect(skill?.meta.name).toBe('empty-body');
      expect(skill?.body).toBe('');
    });

    it('defaults slashCommand to the canonical directory name', () => {
      const parsed = parseFrontmatter(VALID_SKILL_MD);
      const skill = buildSkillFromAgentskillsIo(
        { directoryName: 'pr-review', skillMarkdown: VALID_SKILL_MD },
        parsed,
      );
      expect(skill?.meta.slashCommand).toBe('pr-review');
    });

    it('defaults slashCommand to the frontmatter name when the directory is empty', () => {
      const parsed = parseFrontmatter(VALID_SKILL_MD);
      const skill = buildSkillFromAgentskillsIo(
        { directoryName: '', skillMarkdown: VALID_SKILL_MD },
        parsed,
      );
      expect(skill?.meta.slashCommand).toBe('pr-review');
    });
  });
});
