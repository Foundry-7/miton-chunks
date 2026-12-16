import { describe, expect, it } from 'vitest';
import { classifyWithTfidf } from './tfidfClassifier';

describe('classifyWithTfidf', () => {
  it('classifies an exemplar-like message to its own category', () => {
    expect(classifyWithTfidf('write a React component that displays a list')).toMatchObject({
      category: 'code_generation',
      confidence: expect.any(Number),
    });
    expect(classifyWithTfidf('why is this throwing a TypeError')).toMatchObject({
      category: 'debugging',
    });
  });

  it('returns null for empty input', () => {
    expect(classifyWithTfidf('   ')).toBeNull();
  });
});
