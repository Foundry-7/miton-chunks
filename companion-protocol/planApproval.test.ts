import { describe, expect, it } from 'vitest';

import { isPlanAcceptanceQuestion, isPlanCommitAnswer } from './planApproval';

describe('companion plan questions', () => {
  it('recognises a question that asks the user to accept a plan', () => {
    expect(isPlanAcceptanceQuestion('Would you like to accept this plan?', undefined)).toBe(true);
    expect(isPlanAcceptanceQuestion('What should I change?', [{ label: 'Accept plan' }])).toBe(
      true,
    );
    expect(isPlanAcceptanceQuestion('Which release notes should I use?', undefined)).toBe(false);
  });

  it('distinguishes a commitment from a revision or decline', () => {
    expect(isPlanCommitAnswer('Accept plan')).toBe(true);
    expect(isPlanCommitAnswer('Build it')).toBe(true);
    expect(isPlanCommitAnswer('Revise the plan')).toBe(false);
    expect(isPlanCommitAnswer('Not yet')).toBe(false);
  });
});
