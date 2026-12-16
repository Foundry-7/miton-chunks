import { describe, it, expect } from 'vitest';
import { MUSES_AEGIS_SOURCE, aegisScanTargets } from './aegisLabels';

describe('aegisLabels', () => {
  it('MUSES_AEGIS_SOURCE is stable', () => {
    expect(MUSES_AEGIS_SOURCE).toBe('muses-inference');
  });

  it('aegisScanTargets emits one entry per field + per option', () => {
    const targets = aegisScanTargets({
      structuredPrompt: 'sp',
      rationale: { whatItDoes: 'wd', why: 'why' },
      clarifyingQuestions: [
        { id: 'q1', question: 'Q?', options: ['a', 'b'] },
        { id: 'q2', question: 'Q2?' },
      ],
      round: 1,
    });
    expect(targets.length).toBe(2 + 1 + 2 + 1);
    expect(targets.filter((t) => t.field === 'clarifyingQuestion').length).toBe(4);
    expect(targets.every((t) => t.round === 1)).toBe(true);
  });
});
