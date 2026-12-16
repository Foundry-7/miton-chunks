import { describe, expect, it } from 'vitest';
import { stripNegatedPromptClauses } from './promptSignals';

describe('stripNegatedPromptClauses', () => {
  it('removes clauses starting with negation cues while preserving affirmative clauses', () => {
    expect(stripNegatedPromptClauses('Explain the router. Do not run tests or edit files.')).toBe(
      'Explain the router.',
    );
  });
});
