import { describe, it, expect } from 'vitest';
import {
  inferStructuredPrompt,
  type AegisFinding,
  type CompleteJson,
} from './inferStructuredPrompt';
import { parseInferResult, buildRepairRequest } from './inferenceSchema';
import type { InferRequest } from '../types';

const NOW = 1_700_000_000_000;

const REQ: InferRequest = {
  rawPrompt: 'check all the code is good',
  intent: {
    category: 'code-review',
    hasFilePath: false,
    hasAtMention: false,
    hasSkillRef: false,
    hasCommandRef: false,
    wordCount: 6,
  },
  context: {
    projectTitle: 'Miton',
    projectSummary: 'Chat-first IDE.',
    rules: ['No `any`.', 'AU English.'],
    recentSignals: [],
    recentDrift: [],
    recentChat: [],
  },
  model: { providerId: 'anthropic', modelId: 'example/model-3', profileName: 'codex-structurer' },
  timeoutMs: 4_000,
};

const VALID_JSON = JSON.stringify({
  structuredPrompt: 'Review the changed files in this branch for correctness, tests, and security.',
  rationale: {
    whatItDoes: 'Runs a code review pass.',
    why: 'Catches issues the user would otherwise miss.',
  },
  clarifyingQuestions: [
    {
      id: 'q1',
      question: 'Which files should I focus on?',
      options: ['staged', 'last commit', 'all'],
    },
  ],
  inferredVariables: { scope: 'staged' },
  confidence: 'medium',
  intentCategory: 'code-review',
});

function makeComplete(text: string, counter: { calls: number }): CompleteJson {
  return async () => {
    counter.calls += 1;
    return { text, inputTokens: 100, outputTokens: 200 };
  };
}

function aegisClean(): (targets: ReadonlyArray<unknown>) => Promise<ReadonlyArray<AegisFinding>> {
  return async () => [];
}

function aegisBlocks(): (targets: ReadonlyArray<unknown>) => Promise<ReadonlyArray<AegisFinding>> {
  return async (targets) => [
    {
      field: 'structuredPrompt',
      patternId: 'ignore-previous',
      severity: 'high',
      excerpt: (targets[0] as { value: string }).value,
    },
  ];
}

describe('inferStructuredPrompt', () => {
  it('returns parsed result on first attempt', async () => {
    const calls = { calls: 0 };
    const r = await inferStructuredPrompt(REQ, {
      completeJson: makeComplete(VALID_JSON, calls),
      aegisScan: aegisClean(),
      now: () => NOW,
    });
    expect(calls.calls).toBe(1);
    expect(r.confidence).toBe('medium');
    expect(r.intentCategory).toBe('code-review');
    expect(r.scannedByAegis).toBe(true);
    expect(r.blockedByAegis).toBe(false);
  });

  it('retries once on parse failure with a repair request', async () => {
    const calls = { calls: 0 };
    const r = await inferStructuredPrompt(REQ, {
      completeJson: makeComplete(`${VALID_JSON}\n`, calls),
      aegisScan: aegisClean(),
      now: () => NOW,
    });
    expect(calls.calls).toBe(1);
    expect(r.rawModelOutput).toContain('\n');
  });

  it('flags blockedByAegis when scanner finds high severity', async () => {
    const calls = { calls: 0 };
    const r = await inferStructuredPrompt(REQ, {
      completeJson: makeComplete(VALID_JSON, calls),
      aegisScan: aegisBlocks(),
      now: () => NOW,
    });
    expect(r.blockedByAegis).toBe(true);
  });

  it('throws InferJsonFailure on persistent parse failure', async () => {
    const calls = { calls: 0 };
    await expect(
      inferStructuredPrompt(REQ, {
        completeJson: makeComplete('not json', calls),
        aegisScan: aegisClean(),
        now: () => NOW,
      }),
    ).rejects.toThrow(/parse failed/);
    expect(calls.calls).toBe(2);
  });
});

describe('inferenceSchema', () => {
  it('rejects missing fields', () => {
    const r = parseInferResult(JSON.stringify({ structuredPrompt: 'x' }));
    expect(r.ok).toBe(false);
  });
  it('builds a repair request that mentions the prior error', () => {
    const text = buildRepairRequest('rationale: required');
    expect(text).toContain('rationale: required');
    expect(text).toContain('structuredPrompt');
  });
});
