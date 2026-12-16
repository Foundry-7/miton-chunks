import type { TaskCategory } from '../shared-types';
import { CATEGORY_EXEMPLARS, ALL_CATEGORIES } from './data/exemplars';

export type TfidfMethod = 'tfidf';

export interface TfidfResult {
  category: TaskCategory;
  confidence: number;
  method: TfidfMethod;
}

const TFIDF_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'or', 'and', 'as', 'it', 'this',
  'that', 'i', 'we', 'you', 'they', 'me', 'us', 'my', 'our', 'do', 'does', 'did', 'how', 'can',
  'could', 'should', 'would', 'what', 'which', 'when', 'where', 'why', 'who',
]);

function tokenise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0 && !TFIDF_STOPWORDS.has(token));
}

function counts(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const token of tokens) map.set(token, (map.get(token) ?? 0) + 1);
  return map;
}

// Build TF centroid vectors per category from the shared exemplars.
// IDF is computed from the exemplar corpus so rare discriminating tokens
// ("typescript", "histogram") weigh more than common ones.
function buildCentroids(): Map<TaskCategory, Map<string, number>> {
  const docs = ALL_CATEGORIES.flatMap((category) =>
    CATEGORY_EXEMPLARS[category].map((text) => ({ category, tokens: tokenise(text) })),
  );
  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const token of new Set(doc.tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const totalDocs = docs.length;
  const idfValue = (token: string) =>
    Math.log((1 + totalDocs) / (1 + (df.get(token) ?? 0))) + 1;
  const centroids = new Map<TaskCategory, Map<string, number>>();
  for (const category of ALL_CATEGORIES) {
    const centroid = new Map<string, number>();
    let total = 0;
    for (const doc of docs.filter((entry) => entry.category === category)) {
      const docCounts = counts(doc.tokens);
      for (const [token, count] of docCounts) {
        centroid.set(token, (centroid.get(token) ?? 0) + count * idfValue(token));
        total += count * idfValue(token);
      }
    }
    if (total > 0) {
      for (const [token, value] of centroid) centroid.set(token, value / total);
    }
    centroids.set(category as TaskCategory, centroid);
  }
  return centroids;
}

let cachedCentroids: Map<TaskCategory, Map<string, number>> | null = null;

export function classifyWithTfidf(text: string): TfidfResult | null {
  cachedCentroids ??= buildCentroids();
  const tokens = tokenise(text);
  if (tokens.length === 0) return null;
  const query = counts(tokens);
  // IDF weighting at query time mirrors centroid building.
  const docs = ALL_CATEGORIES.flatMap((category) =>
    CATEGORY_EXEMPLARS[category].map((entry) => tokenise(entry)),
  );
  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const token of new Set(doc)) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const idfValue = (token: string) =>
    Math.log((1 + docs.length) / (1 + (df.get(token) ?? 0))) + 1;
  const weighted = new Map<string, number>();
  for (const [token, count] of query) weighted.set(token, count * idfValue(token));

  let queryNorm = 0;
  for (const value of weighted.values()) queryNorm += value * value;
  queryNorm = Math.sqrt(queryNorm);
  if (queryNorm === 0) return null;

  let best: TaskCategory | null = null;
  let bestScore = -Infinity;
  for (const [category, centroid] of cachedCentroids) {
    let centroidNorm = 0;
    for (const value of centroid.values()) centroidNorm += value * value;
    centroidNorm = Math.sqrt(centroidNorm);
    if (centroidNorm === 0) continue;
    let dot = 0;
    for (const [token, q] of weighted) {
      const c = centroid.get(token) ?? 0;
      dot += q * c;
    }
    const score = dot / (queryNorm * centroidNorm);
    if (score > bestScore) {
      bestScore = score;
      best = category;
    }
  }
  if (best === null || bestScore < 0.05) return null;
  return { category: best, confidence: Math.min(1, bestScore), method: 'tfidf' };
}
