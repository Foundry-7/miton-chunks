import { describe, it, expect } from 'vitest';
import type { TaskCategory } from './shared-types';
import {
  extractFeatures,
  featureVector,
  trainUserClassifier,
  predictCategory,
  classifyTaskAdaptive,
  serialiseUserClassifier,
  parseUserClassifier,
  FEATURE_COUNT,
  USER_CLASSIFIER_CATEGORIES,
  type TrainingSample,
  type UserClassifierModel,
} from './userClassifier';

const FIXED_AT = '2026-07-13T00:00:00.000Z';

describe('extractFeatures', () => {
  it('extracts the documented signals', () => {
    const f = extractFeatures('Fix the crash — it throws an error in main.ts');
    expect(f.hasErrorKeyword).toBe(true);
    expect(f.hasImperativeVerb).toBe(true);
    expect(f.hasCodeFence).toBe(false);
    expect(f.tokenCount).toBeGreaterThan(0);
    expect(f.heuristicCategory).toBeDefined();
    expect(f.heuristicConfidence).toBeGreaterThan(0);
  });

  it('detects a code fence and question mark', () => {
    const f = extractFeatures('Why does this fail?\n```ts\nconst x = 1;\n```');
    expect(f.hasCodeFence).toBe(true);
    expect(f.hasQuestionMark).toBe(true);
  });

  it('handles an empty message without NaN', () => {
    const f = extractFeatures('');
    expect(f.tokenCount).toBe(0);
    expect(Number.isFinite(f.heuristicConfidence)).toBe(true);
  });
});

describe('featureVector', () => {
  it('produces exactly FEATURE_COUNT numbers in [0,1]-ish range', () => {
    const v = featureVector(extractFeatures('build a react component'));
    expect(v).toHaveLength(FEATURE_COUNT);
    for (const n of v) expect(Number.isFinite(n)).toBe(true);
  });
});

/** Build a synthetic, linearly separable dataset the LR model can learn. */
function syntheticSamples(): TrainingSample[] {
  const rows: { message: string; category: TaskCategory }[] = [
    { message: 'fix the crash in the parser, it throws an error', category: 'debugging' },
    { message: 'this is broken and fails with an exception', category: 'debugging' },
    { message: 'debug the failing test, stack trace attached', category: 'debugging' },
    { message: 'write a function to sort an array', category: 'code_generation' },
    { message: 'build a react component for the header', category: 'code_generation' },
    { message: 'implement an API endpoint in typescript', category: 'code_generation' },
    { message: 'write a blog article about coffee', category: 'creative_writing' },
    { message: 'compose an essay on the sea, a short story', category: 'creative_writing' },
    { message: 'draft newsletter content, narrative tone', category: 'creative_writing' },
  ];
  return rows.map((r) => ({ features: extractFeatures(r.message), category: r.category }));
}

describe('trainUserClassifier', () => {
  it('returns null for an empty training set', () => {
    expect(trainUserClassifier([])).toBeNull();
  });

  it('returns null when all samples belong to a single category (PER-20)', () => {
    const singleClass = [
      { features: extractFeatures('tell me a story'), category: 'creative_writing' as const },
      { features: extractFeatures('write a poem'), category: 'creative_writing' as const },
    ];
    expect(trainUserClassifier(singleClass)).toBeNull();
  });

  it('trains a model that fits a small separable dataset', () => {
    const model = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT });
    expect(model).not.toBeNull();
    const m = model as UserClassifierModel;
    expect(m.weights).toHaveLength(USER_CLASSIFIER_CATEGORIES.length);
    expect(m.weights[0]).toHaveLength(FEATURE_COUNT);
    expect(m.trainingSamples).toBe(9);
    expect(m.trainedAt).toBe(FIXED_AT);

    // Predicts the training labels back with high accuracy.
    let correct = 0;
    for (const s of syntheticSamples()) {
      if (predictCategory(m, s.features).category === s.category) correct++;
    }
    expect(correct / 9).toBeGreaterThanOrEqual(0.8);
  });

  it('is deterministic — same input yields identical weights', () => {
    const a = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT });
    const b = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT });
    expect(a).toEqual(b);
  });
});

describe('predictCategory', () => {
  it('returns a confidence in (0,1]', () => {
    const m = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT })!;
    const { confidence } = predictCategory(m, extractFeatures('write a function'));
    expect(confidence).toBeGreaterThan(0);
    expect(confidence).toBeLessThanOrEqual(1);
  });
});

describe('classifyTaskAdaptive', () => {
  it('falls back to the heuristic when no model is supplied', () => {
    const r = classifyTaskAdaptive('fix the crash');
    expect(r.source).toBe('heuristic');
    expect(r.category).toBe('debugging');
  });

  it('does not override the heuristic when confidence is at or below the threshold', () => {
    const m = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT })!;
    // Threshold of 1.1 can never be exceeded → heuristic always stands.
    const r = classifyTaskAdaptive('write a function to sort', {
      userClassifierModel: m,
      userClassifierThreshold: 1.1,
    });
    expect(r.source).toBe('heuristic');
  });

  it('overrides with the user classifier when it is confident', () => {
    const m = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT })!;
    // Threshold of 0 → any prediction overrides.
    const r = classifyTaskAdaptive('write a react component', {
      userClassifierModel: m,
      userClassifierThreshold: 0,
    });
    expect(r.source).toBe('user-classifier');
    expect(USER_CLASSIFIER_CATEGORIES).toContain(r.category);
  });
});

describe('serialise / parse round-trip', () => {
  it('round-trips a bundle', () => {
    const model = trainUserClassifier(syntheticSamples(), { trainedAt: FIXED_AT })!;
    const json = serialiseUserClassifier({
      model,
      retrainTrigger: 'every-50-messages',
      lastRetrainAt: FIXED_AT,
    });
    const parsed = parseUserClassifier(json);
    expect(parsed?.model.trainedAt).toBe(FIXED_AT);
    expect(parsed?.model.weights).toEqual(model.weights);
  });

  it('returns null on corrupt JSON', () => {
    expect(parseUserClassifier('{not json')).toBeNull();
  });

  it('returns null on a shape mismatch', () => {
    expect(parseUserClassifier(JSON.stringify({ model: { weights: 'nope' } }))).toBeNull();
    expect(parseUserClassifier(JSON.stringify({ nothing: true }))).toBeNull();
  });
});
