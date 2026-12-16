import { describe, expect, it } from 'vitest';
import {
  assessTrajectoryComplexity,
  skillFromTrajectory,
  type SkillSafetyResult,
  type TaskTrajectory,
} from './skillFromTrajectory';

const COMPLEX_TRAJECTORY: TaskTrajectory = {
  task: 'Prepare and verify a release candidate',
  outcome: 'succeeded',
  steps: [
    { kind: 'assistant', summary: 'Inspect the release configuration.', success: true },
    {
      kind: 'tool',
      toolName: 'read_file',
      summary: 'Read the release configuration.',
      success: true,
      tokens: 120,
    },
    { kind: 'assistant', summary: 'Run the release checks.', success: true, tokens: 180 },
    {
      kind: 'tool',
      toolName: 'run_command',
      summary: 'Verify the generated artefact.',
      success: true,
    },
  ],
};

function cleanScan(): SkillSafetyResult {
  return { clean: true, findings: [] };
}

describe('assessTrajectoryComplexity', () => {
  it('should report a complex multi-step trajectory when the threshold is met', () => {
    const assessment = assessTrajectoryComplexity(COMPLEX_TRAJECTORY);

    expect(assessment.complex).toBe(true);
    expect(assessment.metrics.stepCount).toBe(4);
    expect(assessment.metrics.toolCallCount).toBe(2);
  });

  it('should report a short trajectory as below the threshold', () => {
    const assessment = assessTrajectoryComplexity({
      task: 'Read one file',
      outcome: 'succeeded',
      steps: [{ kind: 'tool', toolName: 'read_file', summary: 'Read the file.', success: true }],
    });

    expect(assessment.complex).toBe(false);
  });
});

describe('skillFromTrajectory', () => {
  it('should propose a SKILL.md for a complex successful workflow trajectory', async () => {
    const result = await skillFromTrajectory(COMPLEX_TRAJECTORY, {
      context: 'workflow',
      scan: cleanScan,
      policy: () => 'allow',
      now: () => 123,
      idFactory: () => 'trajectory-proposal-1',
    });

    expect(result.status).toBe('proposed');
    if (result.status !== 'proposed') return;
    expect(result.proposal.id).toBe('trajectory-proposal-1');
    expect(result.proposal.skillMarkdown).toContain('name: prepare-and-verify-a-release-candidate');
    expect(result.proposal.skillMarkdown).toContain('Run the release checks.');
    expect(result.proposal.skillMarkdown).toContain('read_file');
    expect(result.proposal.createdAt).toBe(123);
  });

  it('should skip a successful trajectory below the complexity threshold', async () => {
    const result = await skillFromTrajectory(
      {
        task: 'Read one file',
        outcome: 'succeeded',
        steps: [{ kind: 'tool', toolName: 'read_file', summary: 'Read the file.', success: true }],
      },
      { context: 'workflow', scan: cleanScan, policy: () => 'allow' },
    );

    expect(result).toEqual({ status: 'skipped', reason: 'below-complexity-threshold' });
  });

  it('should block a chat trajectory and an Aegis-flagged proposal', async () => {
    await expect(
      skillFromTrajectory(COMPLEX_TRAJECTORY, {
        context: 'chat',
        scan: cleanScan,
        policy: () => 'allow',
      }),
    ).resolves.toEqual({ status: 'blocked', reason: 'workflow-only' });

    await expect(
      skillFromTrajectory(COMPLEX_TRAJECTORY, {
        context: 'workflow',
        scan: () => ({
          clean: false,
          findings: [{ severity: 'high', message: 'unsafe content' }],
        }),
        policy: () => 'allow',
      }),
    ).resolves.toMatchObject({ status: 'blocked', reason: 'aegis' });
  });
});
