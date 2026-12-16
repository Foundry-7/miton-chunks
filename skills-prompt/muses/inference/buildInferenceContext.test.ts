import { describe, it, expect } from 'vitest';
import { buildInferenceContext, buildInferenceSystemPrompt } from './buildInferenceContext';

const NOW = 1_700_000_000_000;

const fullInput = {
  projectTitle: 'Miton',
  projectSummary: 'A chat-first IDE for non-prompt-engineers.',
  rules: [
    'AU English in all user-facing copy.',
    'No secrets in code; Vault only.',
    'Strict mode TypeScript; no `any`.',
  ],
  recentSignals: [
    { title: 'high cyclomatic complexity in lib/foo.ts', body: 'Refactor opportunity' },
    { title: 'docs coverage at 62%', body: 'Below 80% target' },
  ],
  recentDrift: [
    { title: 'stale doc', body: "docs/active_context.md hasn't been updated in 4 days" },
  ],
  recentChat: [
    { role: 'user' as const, content: 'what should we work on next?' },
    { role: 'assistant' as const, content: 'Phase 4.6 carry-over: Skills Settings UI.' },
  ],
  now: NOW,
};

describe('buildInferenceContext', () => {
  it('truncates large summaries', () => {
    const big = 'x'.repeat(2_000);
    const ctx = buildInferenceContext({ ...fullInput, projectSummary: big, now: NOW });
    expect(ctx.projectSummary.length).toBeLessThanOrEqual(1_200);
  });

  it('caps rules, signals, drift, chat', () => {
    const huge = {
      ...fullInput,
      rules: Array.from({ length: 100 }, (_, i) => `rule-${i}`),
      recentSignals: Array.from({ length: 50 }, (_, i) => ({
        title: `s${i}`,
        body: 'x'.repeat(400),
      })),
      recentDrift: Array.from({ length: 50 }, (_, i) => ({
        title: `d${i}`,
        body: 'x'.repeat(400),
      })),
      recentChat: Array.from({ length: 30 }, () => ({
        role: 'user' as const,
        content: 'x'.repeat(2_000),
      })),
      now: NOW,
    };
    const ctx = buildInferenceContext(huge);
    expect(ctx.rules.length).toBeLessThanOrEqual(12);
    expect(ctx.recentSignals.length).toBeLessThanOrEqual(5);
    expect(ctx.recentDrift.length).toBeLessThanOrEqual(5);
    expect(ctx.recentChat.length).toBeLessThanOrEqual(6);
  });

  it('buildInferenceSystemPrompt contains the project title and rules', () => {
    const ctx = buildInferenceContext(fullInput);
    const sys = buildInferenceSystemPrompt(ctx);
    expect(sys).toContain('Miton');
    expect(sys).toContain('AU English');
    expect(sys).toContain('stale doc');
    expect(sys).toContain('what should we work on next?');
  });
});
