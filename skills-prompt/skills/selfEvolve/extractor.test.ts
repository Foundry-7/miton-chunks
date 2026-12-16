import { describe, expect, it, vi } from 'vitest';
import {
  assessSelfEvolutionSession,
  extractProcedureCandidate,
  renderProcedureSkill,
  type SelfEvolutionSession,
} from './extractor';

function session(overrides: Partial<SelfEvolutionSession> = {}): SelfEvolutionSession {
  return {
    id: 'session-1',
    workspacePath: '/workspace/project',
    outcome: 'succeeded',
    title: 'Deploy the release',
    messages: [
      { role: 'user', content: 'Deploy the release.' },
      { role: 'tool', toolName: 'shell', content: 'run the release checks', succeeded: true },
    ],
    ...overrides,
  };
}

describe('self-evolution extractor', () => {
  it('uses OR semantics for the locked non-triviality thresholds', () => {
    const assessment = assessSelfEvolutionSession(session());
    expect(assessment.complex).toBe(true);
    expect(assessment.metrics.toolCallCount).toBe(1);
    expect(assessment.metrics.userMessageCount).toBe(1);
  });

  it('extracts a candidate through the synthesiser seam and supplies procedure context', async () => {
    const synthesise = vi.fn(renderProcedureSkill);
    const result = await extractProcedureCandidate(session(), { synthesise });

    expect(result.status).toBe('candidate');
    if (result.status !== 'candidate') return;
    expect(result.candidate.skillName).toBe('deploy-the-release');
    expect(result.candidate.skillMarkdown).toContain('name: deploy-the-release');
    expect(synthesise).toHaveBeenCalledWith(
      expect.objectContaining({ procedureSteps: ['Use shell to run the release checks'] }),
    );
  });

  it('redacts PII before the synthesis seam receives session text', async () => {
    let received = '';
    const result = await extractProcedureCandidate(
      session({
        messages: [
          { role: 'user', content: 'Deploy for jane@example.com.' },
          { role: 'tool', toolName: 'shell', content: 'write the release report', succeeded: true },
        ],
      }),
      {
        synthesise: async (input) => {
          received = input.session.messages[0]?.content ?? '';
          return renderProcedureSkill(input);
        },
      },
    );

    expect(result.status).toBe('candidate');
    expect(received).not.toContain('jane@example.com');
    expect(received).toContain('[REDACTED:email]');
  });

  it('skips failed, trivial, and procedure-free sessions', async () => {
    await expect(
      extractProcedureCandidate(session({ outcome: 'failed' }), {
        synthesise: renderProcedureSkill,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'session-failed' });
    await expect(
      extractProcedureCandidate(session({ messages: [{ role: 'user', content: 'hello' }] }), {
        synthesise: renderProcedureSkill,
      }),
    ).resolves.toEqual({ status: 'skipped', reason: 'below-threshold' });
    await expect(
      extractProcedureCandidate(
        session({
          tokenCount: 2_000,
          messages: [{ role: 'user', content: 'a long successful request' }],
        }),
        { synthesise: renderProcedureSkill },
      ),
    ).resolves.toEqual({ status: 'skipped', reason: 'no-procedure' });
  });
});
