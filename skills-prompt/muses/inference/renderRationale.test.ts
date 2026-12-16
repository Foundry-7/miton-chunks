import { describe, it, expect } from 'vitest';
import { renderRationale } from './renderRationale';
import type { InferResult } from '../types';

const base: InferResult = {
  structuredPrompt: 'Run a code review.',
  rationale: {
    whatItDoes: 'Reviews the staged changes for correctness, tests, and security.',
    why: "Matches the user's intent and the project rules.",
  },
  clarifyingQuestions: [],
  inferredVariables: {},
  confidence: 'high',
  intentCategory: 'code-review',
  rawModelOutput: '{}',
  scannedByAegis: true,
  blockedByAegis: false,
  durationMs: 1200,
};

describe('renderRationale', () => {
  it("emits a 'what' and 'why' section", () => {
    const out = renderRationale(base, 'en-AU');
    expect(out.title).toBe('Improved prompt');
    expect(out.sections.find((s) => s.id === 'what')).toBeDefined();
    expect(out.sections.find((s) => s.id === 'why')).toBeDefined();
  });

  it('renders clarifying questions when present', () => {
    const withQuestions: InferResult = {
      ...base,
      clarifyingQuestions: [{ id: 'q1', question: 'Which files?' }],
    };
    const out = renderRationale(withQuestions, 'en-AU');
    expect(out.sections.find((s) => s.id === 'questions')?.body).toContain('Which files?');
  });

  it('adds aegis section when blocked', () => {
    const blocked: InferResult = { ...base, blockedByAegis: true };
    const out = renderRationale(blocked, 'en-AU');
    expect(out.sections.find((s) => s.id === 'aegis')?.tone).toBe('warn');
  });

  it('localises for es-ES', () => {
    const out = renderRationale(base, 'es-ES');
    expect(out.title).toBe('Prompt mejorado');
  });

  it('localises for ja-JP', () => {
    const out = renderRationale(base, 'ja-JP');
    expect(out.title).toBe('改善されたプロンプト');
  });
});
