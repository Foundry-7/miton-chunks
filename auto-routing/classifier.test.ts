import { describe, expect, it } from 'vitest';
import { classifyTaskWithConfidence } from './classifier';

const PROMPT_CASES = [
  {
    category: 'debugging',
    message: 'Fix the TypeError crash in this request handler and explain the regression.',
  },
  {
    category: 'code_generation',
    message: 'Implement a typed TypeScript service with tests and error handling.',
  },
  {
    category: 'code_review',
    message: 'Review this implementation for security, correctness, and performance issues.',
  },
  {
    category: 'planning',
    message: 'Plan the migration steps, risks, rollback, and acceptance checks.',
  },
  {
    category: 'architecture_decision',
    message:
      'Compare event sourcing versus a relational transaction log for this system and recommend one.',
  },
  {
    category: 'data_analysis',
    message: 'Analyse this dataset, identify trends, and propose the clearest chart.',
  },
  {
    category: 'creative_writing',
    message: 'Draft a concise launch announcement in a warm, confident voice.',
  },
  {
    category: 'research',
    message: 'Research the relevant standard and cite the primary documentation.',
  },
  {
    category: 'simple_chat',
    message: 'What is the capital of Australia?',
  },
] as const;

describe('classifyTaskWithConfidence', () => {
  it('covers every prompt-routed chat category with a representative request', () => {
    for (const testCase of PROMPT_CASES) {
      const result = classifyTaskWithConfidence(testCase.message);
      expect(result.category, testCase.message).toBe(testCase.category);
      expect(result.confidence, testCase.message).toBeGreaterThan(0.5);
    }
  });

  it('does not let implementation error handling override code generation', () => {
    expect(
      classifyTaskWithConfidence('Implement a Rust service with retries and error handling.')
        .category,
    ).toBe('code_generation');
  });

  it('keeps architecture comparisons distinct from general research', () => {
    expect(
      classifyTaskWithConfidence(
        'Evaluate event sourcing versus a relational transaction log and recommend one.',
      ).category,
    ).toBe('architecture_decision');
  });

  it('treats regression tests as code work rather than statistical analysis', () => {
    expect(
      classifyTaskWithConfidence('Write a parser and add regression tests for malformed input.')
        .category,
    ).toBe('code_generation');
  });

  it('keeps statistical regression analysis in the data category', () => {
    expect(
      classifyTaskWithConfidence('Analyse the regression between spend and conversion rate.')
        .category,
    ).toBe('data_analysis');
  });

  it('does not infer a complex task from answer formatting, a noun, or negated tools', () => {
    const prompt =
      'In one sentence, say whether this project already has a plan and name its next step; do not edit files or run tools.';
    expect(classifyTaskWithConfidence(prompt).category).toBe('simple_chat');
  });
});
