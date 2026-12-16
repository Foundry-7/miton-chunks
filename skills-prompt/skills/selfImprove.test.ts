import { describe, expect, it, vi } from 'vitest';
import {
  createSkillSelfImproveRuntime,
  type SkillSafetyResult,
  type SkillWritePolicy,
} from './selfImprove';

const CURRENT_SKILL = `---
name: release-check
description: Prepare a release safely
---

1. Run the release checks.
`;

function cleanScan(): SkillSafetyResult {
  return { clean: true, findings: [] };
}

function allowPolicy(): SkillWritePolicy {
  return 'allow';
}

describe('createSkillSelfImproveRuntime', () => {
  it('should propose an edit after a failed workflow run and write after confirmation', async () => {
    const generateEdit = vi.fn(async () => `${CURRENT_SKILL}\n2. Record the failed check.\n`);
    const writeSkill = vi.fn(async () => {});
    const runtime = createSkillSelfImproveRuntime({
      context: 'workflow',
      scan: cleanScan,
      policy: allowPolicy,
      generateEdit,
      writeSkill,
    });

    const result = await runtime.proposeEdit({
      skillName: 'release-check',
      skillMarkdown: CURRENT_SKILL,
      outcome: 'failed',
      error: 'The release check did not record its result.',
    });

    expect(result.status).toBe('proposed');
    if (result.status !== 'proposed') return;
    expect(generateEdit).toHaveBeenCalledOnce();
    expect(writeSkill).not.toHaveBeenCalled();

    const approval = await runtime.approve(result.proposal.id);

    expect(approval.status).toBe('approved');
    expect(writeSkill).toHaveBeenCalledOnce();
    expect(writeSkill).toHaveBeenCalledWith({
      proposalId: result.proposal.id,
      skillName: 'release-check',
      skillMarkdown: expect.stringContaining('Record the failed check'),
    });
  });

  it('should reject a proposed edit without writing the skill', async () => {
    const writeSkill = vi.fn(async () => {});
    const runtime = createSkillSelfImproveRuntime({
      context: 'workflow',
      scan: cleanScan,
      policy: allowPolicy,
      generateEdit: async () => `${CURRENT_SKILL}\n2. Record the failed check.\n`,
      writeSkill,
    });

    const result = await runtime.proposeEdit({
      skillName: 'release-check',
      skillMarkdown: CURRENT_SKILL,
      outcome: 'failed',
      error: 'The release check failed.',
    });
    expect(result.status).toBe('proposed');
    if (result.status !== 'proposed') return;

    const rejection = runtime.reject(result.proposal.id);

    expect(rejection.status).toBe('rejected');
    expect(writeSkill).not.toHaveBeenCalled();
  });

  it('should skip a successful run without generating or writing an edit', async () => {
    const generateEdit = vi.fn(async () => CURRENT_SKILL);
    const runtime = createSkillSelfImproveRuntime({
      context: 'workflow',
      scan: cleanScan,
      policy: allowPolicy,
      generateEdit,
      writeSkill: async () => {},
    });

    const result = await runtime.proposeEdit({
      skillName: 'release-check',
      skillMarkdown: CURRENT_SKILL,
      outcome: 'succeeded',
    });

    expect(result).toEqual({ status: 'skipped', reason: 'run-succeeded' });
    expect(generateEdit).not.toHaveBeenCalled();
  });

  it('should block chat-session calls before invoking the generator', async () => {
    const generateEdit = vi.fn(async () => CURRENT_SKILL);
    const runtime = createSkillSelfImproveRuntime({
      context: 'chat',
      scan: cleanScan,
      policy: allowPolicy,
      generateEdit,
      writeSkill: async () => {},
    });

    const result = await runtime.proposeEdit({
      skillName: 'release-check',
      skillMarkdown: CURRENT_SKILL,
      outcome: 'failed',
      error: 'The run failed.',
    });

    expect(result).toEqual({ status: 'blocked', reason: 'workflow-only' });
    expect(generateEdit).not.toHaveBeenCalled();
  });

  it('should block an unsafe proposal and a denied Styx policy', async () => {
    const unsafe = createSkillSelfImproveRuntime({
      context: 'workflow',
      scan: () => ({
        clean: false,
        findings: [{ severity: 'high', message: 'prompt injection' }],
      }),
      policy: allowPolicy,
      generateEdit: async () => `${CURRENT_SKILL}\n2. Unsafe.\n`,
      writeSkill: async () => {},
    });
    await expect(
      unsafe.proposeEdit({
        skillName: 'release-check',
        skillMarkdown: CURRENT_SKILL,
        outcome: 'failed',
        error: 'The run failed.',
      }),
    ).resolves.toMatchObject({ status: 'blocked', reason: 'aegis' });

    const denied = createSkillSelfImproveRuntime({
      context: 'workflow',
      scan: cleanScan,
      policy: () => 'deny',
      generateEdit: async () => `${CURRENT_SKILL}\n2. Denied.\n`,
      writeSkill: async () => {},
    });
    await expect(
      denied.proposeEdit({
        skillName: 'release-check',
        skillMarkdown: CURRENT_SKILL,
        outcome: 'failed',
        error: 'The run failed.',
      }),
    ).resolves.toMatchObject({ status: 'blocked', reason: 'styx' });
  });
});
