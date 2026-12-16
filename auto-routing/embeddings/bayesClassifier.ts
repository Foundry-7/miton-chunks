import type { TaskCategory } from '../shared-types';
import { CATEGORY_EXEMPLARS, ALL_CATEGORIES } from './data/exemplars';

export interface BayesResult {
  category: TaskCategory;
  confidence: number;
  method: 'naive-bayes' | 'logistic-regression';
}

const STOP = new Set([
  'a',
  'an',
  'the',
  'is',
  'are',
  'was',
  'were',
  'be',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'with',
  'by',
  'from',
  'or',
  'and',
  'as',
  'it',
  'this',
  'that',
  'i',
  'we',
  'you',
  'do',
  'does',
  'did',
  'how',
  'can',
]);

function tokenise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0 && !STOP.has(token));
}

interface Trained {
  vocab: string[];
  classLogPrior: Map<TaskCategory, number>;
  tokenLogProb: Map<TaskCategory, Map<string, number>>;
  logReg: Map<TaskCategory, Map<string, number>>;
  bias: Map<TaskCategory, number>;
}

let trained: Trained | null = null;

function train(): Trained {
  const docs: Array<{ category: TaskCategory; tokens: string[] }> = [];
  for (const category of ALL_CATEGORIES) {
    for (const text of CATEGORY_EXEMPLARS[category]) {
      docs.push({ category: category as TaskCategory, tokens: tokenise(text) });
    }
  }
  const vocabSet = new Set<string>();
  for (const doc of docs) for (const token of new Set(doc.tokens)) vocabSet.add(token);
  const vocab = [...vocabSet].sort();

  const classCounts = new Map<TaskCategory, number>();
  const tokenCounts = new Map<TaskCategory, Map<string, number>>();
  const tokenTotals = new Map<TaskCategory, number>();
  for (const doc of docs) {
    classCounts.set(doc.category, (classCounts.get(doc.category) ?? 0) + 1);
    const perClass = tokenCounts.get(doc.category) ?? new Map<string, number>();
    for (const token of doc.tokens) {
      perClass.set(token, (perClass.get(token) ?? 0) + 1);
      tokenTotals.set(doc.category, (tokenTotals.get(doc.category) ?? 0) + 1);
    }
    tokenCounts.set(doc.category, perClass);
  }
  const totalDocs = docs.length;
  const classLogPrior = new Map<TaskCategory, number>();
  const tokenLogProb = new Map<TaskCategory, Map<string, number>>();
  for (const category of ALL_CATEGORIES as TaskCategory[]) {
    const count = classCounts.get(category) ?? 0;
    classLogPrior.set(category, Math.log((count + 1) / (totalDocs + ALL_CATEGORIES.length)));
    const perClass = tokenCounts.get(category) ?? new Map<string, number>();
    const total = tokenTotals.get(category) ?? 0;
    const probs = new Map<string, number>();
    for (const token of vocab) {
      const seen = perClass.get(token) ?? 0;
      probs.set(token, Math.log((seen + 1) / (total + vocab.length)));
    }
    tokenLogProb.set(category, probs);
  }

  // Logistic regression: softmax over token counts, gradient descent.
  const logReg = new Map<TaskCategory, Map<string, number>>();
  const bias = new Map<TaskCategory, number>();
  for (const category of ALL_CATEGORIES as TaskCategory[]) {
    logReg.set(category, new Map(vocab.map((token) => [token, 0])));
    bias.set(category, 0);
  }
  const epochs = 60;
  const lr = 0.1;
  const numClasses = ALL_CATEGORIES.length;
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    for (const doc of docs) {
      const counts = new Map<string, number>();
      for (const token of doc.tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
      const logits = new Map<TaskCategory, number>();
      for (const category of ALL_CATEGORIES as TaskCategory[]) {
        let sum = bias.get(category) ?? 0;
        const weights = logReg.get(category) ?? new Map<string, number>();
        for (const [token, count] of counts) {
          sum += (weights.get(token) ?? 0) * count;
        }
        logits.set(category, sum);
      }
      const maxLogit = Math.max(...logits.values());
      const exponentials = new Map<TaskCategory, number>();
      let denominator = 0;
      for (const [category, logit] of logits) {
        const value = Math.exp(logit - maxLogit);
        exponentials.set(category, value);
        denominator += value;
      }
      for (const category of ALL_CATEGORIES as TaskCategory[]) {
        const prob =
          denominator === 0 ? 1 / numClasses : (exponentials.get(category) ?? 0) / denominator;
        const target = category === doc.category ? 1 : 0;
        const error = prob - target;
        bias.set(category, (bias.get(category) ?? 0) - lr * error);
        const weights = logReg.get(category) ?? new Map<string, number>();
        for (const [token, count] of counts) {
          weights.set(token, (weights.get(token) ?? 0) - lr * error * count);
        }
      }
    }
  }
  return { vocab, classLogPrior, tokenLogProb, logReg, bias };
}

function ensureTrained(): Trained {
  trained ??= train();
  return trained;
}

export function classifyWithNaiveBayes(text: string): BayesResult | null {
  const tokens = tokenise(text);
  if (tokens.length === 0) return null;
  const model = ensureTrained();
  let best: TaskCategory | null = null;
  let bestScore = -Infinity;
  for (const category of ALL_CATEGORIES as TaskCategory[]) {
    let score = model.classLogPrior.get(category) ?? 0;
    const probs = model.tokenLogProb.get(category) ?? new Map<string, number>();
    for (const token of tokens) {
      score += probs.get(token) ?? Math.log(1 / Math.max(1, model.vocab.length));
    }
    if (score > bestScore) {
      bestScore = score;
      best = category;
    }
  }
  if (best === null) return null;
  const scores: Array<[TaskCategory, number]> = (ALL_CATEGORIES as TaskCategory[]).map(
    (category) => {
      let score = model.classLogPrior.get(category) ?? 0;
      const probs = model.tokenLogProb.get(category) ?? new Map<string, number>();
      for (const token of tokens) score += probs.get(token) ?? 0;
      return [category, score];
    },
  );
  const max = Math.max(...scores.map(([, score]) => score));
  const total = scores.reduce((sum, [, score]) => sum + Math.exp(score - max), 0);
  const confidence = Math.exp(bestScore - max) / (total || 1);
  return { category: best, confidence: Math.min(1, confidence), method: 'naive-bayes' };
}

export function classifyWithLogisticRegression(text: string): BayesResult | null {
  const tokens = tokenise(text);
  if (tokens.length === 0) return null;
  const model = ensureTrained();
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  const logits = new Map<TaskCategory, number>();
  for (const category of ALL_CATEGORIES as TaskCategory[]) {
    let sum = model.bias.get(category) ?? 0;
    const weights = model.logReg.get(category) ?? new Map<string, number>();
    for (const [token, count] of counts) sum += (weights.get(token) ?? 0) * count;
    logits.set(category, sum);
  }
  let best: TaskCategory | null = null;
  let bestValue = -Infinity;
  for (const [category, value] of logits) {
    if (value > bestValue) {
      bestValue = value;
      best = category;
    }
  }
  if (best === null) return null;
  const max = Math.max(...logits.values());
  const total = [...logits.values()].reduce((sum, value) => sum + Math.exp(value - max), 0);
  const probability = total === 0 ? 0 : Math.exp(bestValue - max) / total;
  return { category: best, confidence: Math.min(1, probability), method: 'logistic-regression' };
}

/** Ensemble hook: Naive Bayes and logistic regression vote. */
export function classifyWithBayesHeads(text: string): BayesResult | null {
  const nb = classifyWithNaiveBayes(text);
  const lr = classifyWithLogisticRegression(text);
  const candidates = [nb, lr].filter((entry): entry is BayesResult => entry !== null);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.confidence - a.confidence);
  return candidates[0] ?? null;
}

export function clearBayesCache(): void {
  trained = null;
}
