import type { TaskCategory } from '../shared-types';
import { CATEGORY_EXEMPLARS, ALL_CATEGORIES } from './data/exemplars';

export interface FastTextResult {
  category: TaskCategory;
  confidence: number;
  method: 'fasttext';
}

// Supervised char-subword softmax (FastText in pure TS): character n-grams
// (3-5) hashed into buckets, averaged into one document vector, linear
// softmax over categories. Catches morphology ("crashes" ~ "crash")
// without a native binary or download.

const BUCKETS = 4096;
const NGRAM_MIN = 3;
const NGRAM_MAX = 5;

function charNgrams(token: string): string[] {
  const padded = `<${token}>`;
  const grams: string[] = [];
  for (let n = NGRAM_MIN; n <= NGRAM_MAX; n += 1) {
    for (let i = 0; i + n <= padded.length; i += 1) {
      grams.push(padded.slice(i, i + n));
    }
  }
  return grams;
}

function hashGram(gram: string): number {
  let hash = 2166136261;
  for (let i = 0; i < gram.length; i += 1) {
    hash ^= gram.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % BUCKETS;
}

function tokenise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function docVector(text: string): Float32Array {
  const vector = new Float32Array(BUCKETS);
  let count = 0;
  for (const token of tokenise(text)) {
    for (const gram of charNgrams(token)) {
      vector[hashGram(gram)] = (vector[hashGram(gram)] ?? 0) + 1;
      count += 1;
    }
    // Include the word itself so rare words still carry signal.
    vector[hashGram(`=${token}`)] = (vector[hashGram(`=${token}`)] ?? 0) + 1;
    count += 1;
  }
  if (count > 0) {
    for (let i = 0; i < BUCKETS; i += 1) vector[i] = (vector[i] ?? 0) / count;
  }
  return vector;
}

interface TrainedFastText {
  embeddings: Map<TaskCategory, Float32Array>;
  weights: Float32Array[]; // [classes][BUCKETS]
  bias: number[];
}

let trained: TrainedFastText | null = null;

function train(): TrainedFastText {
  const classes = (ALL_CATEGORIES as TaskCategory[]).filter(
    (category) => category !== 'inline_completion',
  );
  const classIndex = new Map(classes.map((category, index) => [category, index]));
  const embeddings = new Map<TaskCategory, Float32Array>();
  for (const category of classes) {
    const docs = CATEGORY_EXEMPLARS[category];
    const sum = new Float32Array(BUCKETS);
    for (const doc of docs) {
      const vec = docVector(doc);
      for (let i = 0; i < BUCKETS; i += 1) sum[i] = (sum[i] ?? 0) + (vec[i] ?? 0);
    }
    for (let i = 0; i < BUCKETS; i += 1) sum[i] = (sum[i] ?? 0) / docs.length;
    embeddings.set(category, sum);
  }
  // Linear softmax over the doc vectors (60 epochs, tiny corpus).
  const weights = classes.map(() => new Float32Array(BUCKETS));
  const bias = classes.map(() => 0);
  const epochs = 200;
  const lr = 0.5;
  const corpus = classes.flatMap((category) =>
    CATEGORY_EXEMPLARS[category].map((text) => ({ category, vec: docVector(text) })),
  );
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    for (const doc of corpus) {
      const logits = classes.map((_, classId) => {
        let sum = bias[classId] ?? 0;
        const row = weights[classId] ?? new Float32Array(BUCKETS);
        for (let i = 0; i < BUCKETS; i += 1) sum += (row[i] ?? 0) * (doc.vec[i] ?? 0);
        return sum;
      });
      const maxLogit = Math.max(...logits);
      const exponentials = logits.map((logit) => Math.exp(logit - maxLogit));
      const denominator = exponentials.reduce((sum, value) => sum + value, 0);
      for (let classId = 0; classId < classes.length; classId += 1) {
        const prob =
          denominator === 0 ? 1 / classes.length : (exponentials[classId] ?? 0) / denominator;
        const target = classIndex.get(doc.category) === classId ? 1 : 0;
        const error = prob - target;
        bias[classId] = (bias[classId] ?? 0) - lr * error;
        const row = weights[classId] ?? new Float32Array(BUCKETS);
        for (let i = 0; i < BUCKETS; i += 1) {
          row[i] = (row[i] ?? 0) - lr * error * (doc.vec[i] ?? 0);
        }
      }
    }
  }
  return { embeddings, weights, bias };
}

function ensureTrained(): TrainedFastText {
  trained ??= train();
  return trained;
}

let trainingPromise: Promise<TrainedFastText> | null = null;

/**
 * Async trainer for the main-thread offload: trains in chunks with macrotask
 * yields so the first low-confidence turn does not freeze the renderer for
 * ~900 ms. Subsequent classifications reuse the cached weights.
 */
async function trainAsync(): Promise<TrainedFastText> {
  const classes = (ALL_CATEGORIES as TaskCategory[]).filter(
    (category) => category !== 'inline_completion',
  );
  const classIndex = new Map(classes.map((category, index) => [category, index]));
  const embeddings = new Map<TaskCategory, Float32Array>();
  for (const category of classes) {
    const docs = CATEGORY_EXEMPLARS[category];
    const sum = new Float32Array(BUCKETS);
    for (const doc of docs) {
      const vec = docVector(doc);
      for (let i = 0; i < BUCKETS; i += 1) sum[i] = (sum[i] ?? 0) + (vec[i] ?? 0);
    }
    for (let i = 0; i < BUCKETS; i += 1) sum[i] = (sum[i] ?? 0) / docs.length;
    embeddings.set(category, sum);
  }
  const weights = classes.map(() => new Float32Array(BUCKETS));
  const bias = classes.map(() => 0);
  const epochs = 200;
  const lr = 0.5;
  const corpus = classes.flatMap((category) =>
    CATEGORY_EXEMPLARS[category].map((text) => ({ category, vec: docVector(text) })),
  );
  const yieldNow = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  for (let epoch = 0; epoch < epochs; epoch += 1) {
    for (const doc of corpus) {
      const logits = classes.map((_, classId) => {
        let sum = bias[classId] ?? 0;
        const row = weights[classId] ?? new Float32Array(BUCKETS);
        for (let i = 0; i < BUCKETS; i += 1) sum += (row[i] ?? 0) * (doc.vec[i] ?? 0);
        return sum;
      });
      const maxLogit = Math.max(...logits);
      const exponentials = logits.map((logit) => Math.exp(logit - maxLogit));
      const denominator = exponentials.reduce((sum, value) => sum + value, 0);
      for (let classId = 0; classId < classes.length; classId += 1) {
        const prob =
          denominator === 0 ? 1 / classes.length : (exponentials[classId] ?? 0) / denominator;
        const target = classIndex.get(doc.category) === classId ? 1 : 0;
        const error = prob - target;
        bias[classId] = (bias[classId] ?? 0) - lr * error;
        const row = weights[classId] ?? new Float32Array(BUCKETS);
        for (let i = 0; i < BUCKETS; i += 1) {
          row[i] = (row[i] ?? 0) - lr * error * (doc.vec[i] ?? 0);
        }
      }
    }
    if (epoch % 20 === 19) await yieldNow();
  }
  return { embeddings, weights, bias };
}

async function ensureTrainedAsync(): Promise<TrainedFastText> {
  if (trained !== null) return trained;
  trainingPromise ??= trainAsync().then((model) => {
    trained = model;
    return model;
  });
  return trainingPromise;
}

/** Async classification that never blocks the first turn on training. */
export async function classifyWithFastTextAsync(text: string): Promise<FastTextResult | null> {
  if (!text.trim()) return null;
  const model = await ensureTrainedAsync();
  const vec = docVector(text);
  const classes = (ALL_CATEGORIES as TaskCategory[]).filter(
    (category) => category !== 'inline_completion',
  );
  let best: TaskCategory | null = null;
  let bestValue = -Infinity;
  const logits: number[] = [];
  for (let classId = 0; classId < classes.length; classId += 1) {
    let sum = model.bias[classId] ?? 0;
    const row = model.weights[classId] ?? new Float32Array(BUCKETS);
    for (let i = 0; i < BUCKETS; i += 1) sum += (row[i] ?? 0) * (vec[i] ?? 0);
    logits.push(sum);
    if (sum > bestValue) {
      bestValue = sum;
      best = classes[classId] ?? null;
    }
  }
  if (best === null) return null;
  const max = Math.max(...logits);
  const total = logits.reduce((sum, value) => sum + Math.exp(value - max), 0);
  const probability = total === 0 ? 0 : Math.exp(bestValue - max) / total;
  return { category: best, confidence: Math.min(1, probability), method: 'fasttext' };
}

export function classifyWithFastText(text: string): FastTextResult | null {
  if (!text.trim()) return null;
  const model = ensureTrained();
  const vec = docVector(text);
  const classes = (ALL_CATEGORIES as TaskCategory[]).filter(
    (category) => category !== 'inline_completion',
  );
  let best: TaskCategory | null = null;
  let bestValue = -Infinity;
  const logits: number[] = [];
  for (let classId = 0; classId < classes.length; classId += 1) {
    let sum = model.bias[classId] ?? 0;
    const row = model.weights[classId] ?? new Float32Array(BUCKETS);
    for (let i = 0; i < BUCKETS; i += 1) sum += (row[i] ?? 0) * (vec[i] ?? 0);
    logits.push(sum);
    if (sum > bestValue) {
      bestValue = sum;
      best = classes[classId] ?? null;
    }
  }
  if (best === null) return null;
  const max = Math.max(...logits);
  const total = logits.reduce((sum, value) => sum + Math.exp(value - max), 0);
  const probability = total === 0 ? 0 : Math.exp(bestValue - max) / total;
  return { category: best, confidence: Math.min(1, probability), method: 'fasttext' };
}

export function clearFastTextCache(): void {
  trained = null;
}
