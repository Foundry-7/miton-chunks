import type { ProjectIntel, TaskCategory } from './shared-types';
import { classifyTaskWithConfidence } from './classifier';

/**
 * Per-user classifier fine-tuning (ADR-0140, Phase 5.24).
 *
 * `classifyTask()` uses a static heuristic bank shared by every user. A user
 * who consistently classifies a message differently from the heuristic (e.g.
 * "this code is broken" → `debugging` when the heuristic says `code_generation`)
 * gets no benefit. This module learns the user's `(message, category)` pairs
 * with a small multinomial logistic-regression model that *overlays* the
 * heuristic: when the model is confident (> threshold) it overrides; otherwise
 * the heuristic result stands. The heuristic is never weakened.
 *
 * Everything here is pure TypeScript — no native ML dependency, no IO, no
 * clock beyond an injectable timestamp. Training is batch gradient descent
 * (100 iterations, learning rate 0.1) over an 11-feature vector. The model
 * bundle is a handful of small number arrays (<10KB), serialised by
 * {@link serialiseUserClassifier}. The desktop store (Phase 5.24.4/5.24.5,
 * Sonnet) owns where the bundle lives and when to retrain.
 */

// ---------------------------------------------------------------------------
// Categories — fixed label order (mirrors the TaskCategory union)
// ---------------------------------------------------------------------------

export const USER_CLASSIFIER_CATEGORIES: readonly TaskCategory[] = [
  'debugging',
  'code_generation',
  'code_review',
  'planning',
  'architecture_decision',
  'data_analysis',
  'creative_writing',
  'research',
  'simple_chat',
];

/** Number of features in the vector. Keep in sync with {@link featureVector}. */
export const FEATURE_COUNT = 11;

/** Confidence at or below which the heuristic result stands (locked choice 3). */
export const DEFAULT_USER_CLASSIFIER_THRESHOLD = 0.7;

// ---------------------------------------------------------------------------
// Feature extraction
// ---------------------------------------------------------------------------

export interface UserClassifierFeatures {
  readonly tokenCount: number;
  readonly hasCodeFence: boolean;
  readonly hasQuestionMark: boolean;
  readonly hasImperativeVerb: boolean;
  readonly hasErrorKeyword: boolean;
  readonly hasPlanningKeyword: boolean;
  readonly hasCreativeKeyword: boolean;
  readonly hasResearchKeyword: boolean;
  readonly hasArchitectureKeyword: boolean;
  readonly heuristicConfidence: number;
  readonly heuristicCategory: TaskCategory;
}

const IMPERATIVE_VERBS =
  /\b(create|build|write|implement|add|make|generate|refactor|fix|update|remove|delete|explain|review|analyse|analyze|design|plan)\b/i;
const ERROR_KEYWORDS = /\b(error|bug|crash|fail|broken|exception|stack trace|panic|traceback)\b/i;
const PLANNING_KEYWORDS =
  /\b(plan|design|architect|strategy|roadmap|approach|migrate|restructure)\b/i;
const CREATIVE_KEYWORDS = /\b(story|essay|blog|article|copy|content|poem|narrative|newsletter)\b/i;
const RESEARCH_KEYWORDS =
  /\b(research|investigate|find|search|look up|compare|documentation|paper)\b/i;
const ARCHITECTURE_KEYWORDS =
  /\b(architecture|adr|trade-?off|design decision|rfc|system design)\b/i;

/**
 * Extract the 11 signals the model trains on. Pure; no model calls. The last
 * two features are the heuristic's own confidence and category, so the model
 * can learn *when to override the heuristic* rather than re-deriving it.
 */
export function extractFeatures(
  message: string,
  codexContext?: ProjectIntel,
): UserClassifierFeatures {
  const heuristic = classifyTaskWithConfidence(message, codexContext);
  const tokenCount = message.trim().length === 0 ? 0 : message.trim().split(/\s+/).length;
  return {
    tokenCount,
    hasCodeFence: /```/.test(message),
    hasQuestionMark: message.includes('?'),
    hasImperativeVerb: IMPERATIVE_VERBS.test(message),
    hasErrorKeyword: ERROR_KEYWORDS.test(message),
    hasPlanningKeyword: PLANNING_KEYWORDS.test(message),
    hasCreativeKeyword: CREATIVE_KEYWORDS.test(message),
    hasResearchKeyword: RESEARCH_KEYWORDS.test(message),
    hasArchitectureKeyword: ARCHITECTURE_KEYWORDS.test(message),
    heuristicConfidence: heuristic.confidence,
    heuristicCategory: heuristic.category,
  };
}

/**
 * Map features to an 11-element numeric vector. Booleans → 0/1, `tokenCount`
 * is normalised into `[0,1]` (saturating at 100 tokens), the heuristic
 * category is encoded as its index share. Deterministic.
 */
export function featureVector(f: UserClassifierFeatures): number[] {
  const categoryIndex = Math.max(0, USER_CLASSIFIER_CATEGORIES.indexOf(f.heuristicCategory));
  return [
    Math.min(f.tokenCount / 100, 1),
    f.hasCodeFence ? 1 : 0,
    f.hasQuestionMark ? 1 : 0,
    f.hasImperativeVerb ? 1 : 0,
    f.hasErrorKeyword ? 1 : 0,
    f.hasPlanningKeyword ? 1 : 0,
    f.hasCreativeKeyword ? 1 : 0,
    f.hasResearchKeyword ? 1 : 0,
    f.hasArchitectureKeyword ? 1 : 0,
    f.heuristicConfidence,
    categoryIndex / (USER_CLASSIFIER_CATEGORIES.length - 1),
  ];
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/**
 * A multinomial logistic-regression model. `weights[c]` is the 11-element
 * weight row for category `c` (indices align with {@link USER_CLASSIFIER_CATEGORIES}),
 * `bias[c]` its intercept. `predictCategory` takes a softmax over the nine
 * logits.
 *
 * The ADR-0140 sketch typed `weights` as a flat array with a single `bias`;
 * that under-specifies the described nine-way softmax. This shape is the
 * faithful multinomial form — still tiny (9×11 + 9 = 108 numbers, <2KB).
 */
export interface UserClassifierModel {
  readonly categories: readonly TaskCategory[];
  readonly weights: readonly (readonly number[])[];
  readonly bias: readonly number[];
  readonly trainedAt: string;
  readonly trainingSamples: number;
  readonly perCategoryAccuracy: Readonly<Partial<Record<TaskCategory, number>>>;
}

export interface TrainingSample {
  readonly features: UserClassifierFeatures;
  readonly category: TaskCategory;
}

export interface TrainOptions {
  readonly iterations?: number;
  readonly learningRate?: number;
  /** ISO timestamp stamped on the model. Injectable for deterministic tests. */
  readonly trainedAt?: string;
}

const DEFAULT_ITERATIONS = 100;
const DEFAULT_LEARNING_RATE = 0.1;

function softmax(logits: number[]): number[] {
  const max = Math.max(...logits);
  const exps = logits.map((l) => Math.exp(l - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return sum === 0 ? logits.map(() => 1 / logits.length) : exps.map((e) => e / sum);
}

function logitsFor(
  weights: readonly (readonly number[])[],
  bias: readonly number[],
  x: readonly number[],
): number[] {
  return weights.map((row, c) => {
    let z = bias[c] ?? 0;
    for (let i = 0; i < row.length; i++) z += (row[i] ?? 0) * (x[i] ?? 0);
    return z;
  });
}

/**
 * Train the overlay model. Returns `null` for an empty training set (locked
 * choice 5 — with no data the heuristic simply stands). Batch gradient descent
 * on multinomial cross-entropy; deterministic (weights start at zero, samples
 * are processed in order).
 */
export function trainUserClassifier(
  samples: readonly TrainingSample[],
  options?: TrainOptions,
): UserClassifierModel | null {
  if (samples.length === 0) return null;
  if (new Set(samples.map((s) => s.category)).size < 2) return null;

  const iterations = options?.iterations ?? DEFAULT_ITERATIONS;
  const learningRate = options?.learningRate ?? DEFAULT_LEARNING_RATE;
  const numCategories = USER_CLASSIFIER_CATEGORIES.length;

  const weights: number[][] = USER_CLASSIFIER_CATEGORIES.map(() =>
    new Array(FEATURE_COUNT).fill(0),
  );
  const bias: number[] = new Array(numCategories).fill(0);

  const xs = samples.map((s) => featureVector(s.features));
  const ys = samples.map((s) => Math.max(0, USER_CLASSIFIER_CATEGORIES.indexOf(s.category)));

  for (let iter = 0; iter < iterations; iter++) {
    const gradW: number[][] = USER_CLASSIFIER_CATEGORIES.map(() =>
      new Array(FEATURE_COUNT).fill(0),
    );
    const gradB: number[] = new Array(numCategories).fill(0);

    for (let n = 0; n < xs.length; n++) {
      const x = xs[n];
      const y = ys[n];
      const probs = softmax(logitsFor(weights, bias, x));
      for (let c = 0; c < numCategories; c++) {
        const error = probs[c] - (c === y ? 1 : 0);
        gradB[c] += error;
        const row = gradW[c];
        for (let i = 0; i < FEATURE_COUNT; i++) row[i] += error * x[i];
      }
    }

    const scale = learningRate / xs.length;
    for (let c = 0; c < numCategories; c++) {
      bias[c] -= scale * gradB[c];
      const row = weights[c];
      const grow = gradW[c];
      for (let i = 0; i < FEATURE_COUNT; i++) row[i] -= scale * grow[i];
    }
  }

  // Per-category training accuracy.
  const correctByCat: Partial<Record<TaskCategory, number>> = {};
  const totalByCat: Partial<Record<TaskCategory, number>> = {};
  for (let n = 0; n < xs.length; n++) {
    const trueCat = USER_CLASSIFIER_CATEGORIES[ys[n]];
    const probs = softmax(logitsFor(weights, bias, xs[n]));
    let best = 0;
    for (let c = 1; c < probs.length; c++) if (probs[c] > probs[best]) best = c;
    totalByCat[trueCat] = (totalByCat[trueCat] ?? 0) + 1;
    if (best === ys[n]) correctByCat[trueCat] = (correctByCat[trueCat] ?? 0) + 1;
  }
  const perCategoryAccuracy: Partial<Record<TaskCategory, number>> = {};
  for (const cat of USER_CLASSIFIER_CATEGORIES) {
    const total = totalByCat[cat];
    if (total) perCategoryAccuracy[cat] = (correctByCat[cat] ?? 0) / total;
  }

  return {
    categories: [...USER_CLASSIFIER_CATEGORIES],
    weights: weights.map((row) => [...row]),
    bias: [...bias],
    trainedAt: options?.trainedAt ?? new Date().toISOString(),
    trainingSamples: samples.length,
    perCategoryAccuracy,
  };
}

/**
 * Predict a category with a softmax confidence. Uses the model's own category
 * order (so a bundle trained by a prior build still maps correctly).
 */
export function predictCategory(
  model: UserClassifierModel,
  features: UserClassifierFeatures,
): { category: TaskCategory; confidence: number } {
  const x = featureVector(features);
  const probs = softmax(logitsFor(model.weights, model.bias, x));
  let best = 0;
  for (let c = 1; c < probs.length; c++) if (probs[c] > probs[best]) best = c;
  return {
    category: model.categories[best] ?? 'simple_chat',
    confidence: probs[best] ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Adaptive overlay — heuristic + user classifier composition (5.24.3)
// ---------------------------------------------------------------------------

export interface AdaptiveClassifyOptions {
  readonly userClassifierModel?: UserClassifierModel | null;
  /** Override confidence; default {@link DEFAULT_USER_CLASSIFIER_THRESHOLD}. */
  readonly userClassifierThreshold?: number;
  readonly codexContext?: ProjectIntel;
}

export interface AdaptiveClassifierResult {
  readonly category: TaskCategory;
  readonly confidence: number;
  readonly source: 'user-classifier' | 'heuristic';
}

/**
 * Classify a message, letting a confident user-classifier prediction override
 * the heuristic. When no model is supplied, or the model's confidence is at or
 * below the threshold, the heuristic result stands unchanged — so this is a
 * safe drop-in that can only *improve* on the heuristic (locked choice 5).
 */
export function classifyTaskAdaptive(
  message: string,
  options?: AdaptiveClassifyOptions,
): AdaptiveClassifierResult {
  const heuristic = classifyTaskWithConfidence(message, options?.codexContext);
  const model = options?.userClassifierModel;
  if (!model) {
    return { category: heuristic.category, confidence: heuristic.confidence, source: 'heuristic' };
  }
  const threshold = options?.userClassifierThreshold ?? DEFAULT_USER_CLASSIFIER_THRESHOLD;
  const features = extractFeatures(message, options?.codexContext);
  const predicted = predictCategory(model, features);
  if (predicted.confidence > threshold) {
    return {
      category: predicted.category,
      confidence: predicted.confidence,
      source: 'user-classifier',
    };
  }
  return { category: heuristic.category, confidence: heuristic.confidence, source: 'heuristic' };
}

// ---------------------------------------------------------------------------
// Pure persistence — serialise / parse the model bundle (5.24.4)
// ---------------------------------------------------------------------------

export interface UserClassifierBundle {
  readonly model: UserClassifierModel;
  readonly retrainTrigger: string;
  readonly lastRetrainAt: string;
}

export function serialiseUserClassifier(bundle: UserClassifierBundle): string {
  return JSON.stringify(bundle);
}

/**
 * Parse a serialised bundle. Returns `null` on any corruption or shape
 * mismatch — the caller falls back to the heuristic (locked choice 5). Never
 * throws.
 */
export function parseUserClassifier(json: string): UserClassifierBundle | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const model = obj.model as Record<string, unknown> | undefined;
  if (!model) return null;
  if (!Array.isArray(model.weights) || !Array.isArray(model.bias)) return null;
  if (!Array.isArray(model.categories)) return null;
  if (model.weights.length !== model.categories.length) return null;
  if (model.bias.length !== model.categories.length) return null;
  const weightsOk = model.weights.every(
    (row) =>
      Array.isArray(row) && row.length === FEATURE_COUNT && row.every((v) => typeof v === 'number'),
  );
  if (!weightsOk) return null;
  return parsed as UserClassifierBundle;
}
