import type { TaskCategory } from '../shared-types';
import type { EmbeddingClient } from './types';
import { cosineSimilarity } from './client';
import { CATEGORY_EXEMPLARS, ALL_CATEGORIES } from './data/exemplars';

export type ClassifyMethod = 'heuristic' | 'tfidf' | 'embedding' | 'fallback';

export interface ClassifyResult {
  category: TaskCategory;
  confidence: number;
  method: ClassifyMethod;
  signals: string[];
}

const HEURISTIC_FALLBACK: ClassifyResult = {
  category: 'simple_chat',
  confidence: 0,
  method: 'fallback',
  signals: [],
};

const SIMPLE_CHAT_PATTERNS: readonly RegExp[] = [
  /^(hi|hey|hello|yo|g'day|sup)\b/i,
  /^(what is|what's|how are|how's it going|how do you)/i,
  /^(thanks|thank you|cheers|ta|no worries)/i,
  /\?$/m,
];

const CODE_GENERATION_PATTERNS: readonly RegExp[] = [
  /\b(create|build|write|implement|add|scaffold|generate)\b.*\b(function|class|component|module|file|script|endpoint|api|route|service|hook|page|form|widget)\b/i,
  /\b(typescript|javascript|python|rust|react|vue|svelte|html|css|scss|sql|bash)\b/i,
  /```[\w]*\n/m,
];

const DEBUGGING_PATTERNS: readonly RegExp[] = [
  /\b(error|bug|crash|fail|broken|doesn't work|not working|issue|debug|fix|trace|stack trace|exception)\b/i,
  /\b(TypeError|ReferenceError|SyntaxError|ValueError|AttributeError|panic|SEGFAULT)\b/i,
  /Error[:\s]/i,
];

const PLANNING_PATTERNS: readonly RegExp[] = [
  /\b(plan|design|architect|strategy|roadmap|approach|how should I|how should we|what's the best way)\b/i,
  /\b(migrate|refactor|restructure|decide|decision|trade-?off|pros and cons)\b/i,
];

const CREATIVE_WRITING_PATTERNS: readonly RegExp[] = [
  /\b(write|draft|compose|edit|proofread|rewrite|story|essay|blog|article|copy|copywriting|content|brief|report|email|newsletter)\b/i,
  /\b(tone|voice|style|paragraph|sentence|narrative)\b/i,
];

interface HeuristicScore {
  category: TaskCategory;
  score: number;
  signals: string[];
}

function scoreHeuristic(text: string): HeuristicScore[] {
  const lc = text.toLowerCase();
  const candidates: HeuristicScore[] = [
    { category: 'debugging', score: countMatches(lc, DEBUGGING_PATTERNS) * 3, signals: [] },
    {
      category: 'code_generation',
      score: countMatches(lc, CODE_GENERATION_PATTERNS) * 2,
      signals: [],
    },
    { category: 'planning', score: countMatches(lc, PLANNING_PATTERNS) * 2, signals: [] },
    {
      category: 'creative_writing',
      score: countMatches(lc, CREATIVE_WRITING_PATTERNS) * 2,
      signals: [],
    },
    {
      category: 'simple_chat',
      score: countMatches(lc, SIMPLE_CHAT_PATTERNS) * 1,
      signals: [],
    },
  ];
  return candidates;
}

function countMatches(text: string, patterns: readonly RegExp[]): number {
  let hits = 0;
  for (const p of patterns) {
    if (p.test(text)) hits++;
  }
  return hits;
}

function heuristicConfidence(scores: HeuristicScore[]): {
  confidence: number;
  signals: string[];
  top: HeuristicScore | null;
} {
  const sorted = [...scores].sort((a, b) => b.score - a.score);
  const top = sorted[0] ?? null;
  if (!top || top.score === 0) {
    return { confidence: 0, signals: [], top: null };
  }
  const next = sorted[1]?.score ?? 0;
  const gap = top.score - next;
  const confidence = Math.min(1, gap / (top.score * 0.75));
  return { confidence, signals: [`heuristic:${top.category}`], top };
}

export const HEURISTIC_CONFIDENCE_THRESHOLD = 0.6;

export function classifyHeuristic(text: string): ClassifyResult {
  const scores = scoreHeuristic(text);
  const { confidence, signals, top } = heuristicConfidence(scores);
  if (!top) {
    return HEURISTIC_FALLBACK;
  }
  return {
    category: top.category,
    confidence,
    method: 'heuristic',
    signals,
  };
}

let cachedExemplarEmbeddings: Map<TaskCategory, Float32Array> | null = null;

async function getExemplarEmbeddings(
  client: EmbeddingClient,
): Promise<Map<TaskCategory, Float32Array>> {
  if (cachedExemplarEmbeddings !== null) {
    return cachedExemplarEmbeddings;
  }
  const result = new Map<TaskCategory, Float32Array>();
  for (const category of ALL_CATEGORIES) {
    const exemplars = CATEGORY_EXEMPLARS[category];
    const vectors: Float32Array[] = [];
    for (const text of exemplars) {
      vectors.push(await client.embed(text));
    }
    const avg = averageVectors(vectors);
    result.set(category, avg);
  }
  cachedExemplarEmbeddings = result;
  return result;
}

function averageVectors(vectors: Float32Array[]): Float32Array {
  if (vectors.length === 0) {
    return new Float32Array(384);
  }
  const dim = vectors[0]?.length ?? 384;
  const result = new Float32Array(dim);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) {
      result[i] = (result[i] ?? 0) + (v[i] ?? 0);
    }
  }
  for (let i = 0; i < dim; i++) {
    result[i] = (result[i] ?? 0) / vectors.length;
  }
  return result;
}

export async function classifyWithEmbedding(
  text: string,
  client: EmbeddingClient,
): Promise<ClassifyResult> {
  const heuristic = classifyHeuristic(text);
  if (heuristic.confidence >= HEURISTIC_CONFIDENCE_THRESHOLD && heuristic.method === 'heuristic') {
    return heuristic;
  }

  if (client.host === 'none' || client.isDegraded) {
    // A degraded client (e.g. the hash-based fallback with no real
    // semantic content — see `EmbeddingClient.isDegraded`) would
    // compare noise against noise. Prefer the heuristic result
    // rather than a plausible-looking but meaningless embedding
    // classification.
    return heuristic.method === 'heuristic' ? heuristic : HEURISTIC_FALLBACK;
  }

  try {
    const [messageVec, exemplarVecs] = await Promise.all([
      client.embed(text),
      getExemplarEmbeddings(client),
    ]);
    let bestCategory: TaskCategory = 'simple_chat';
    let bestScore = -Infinity;
    for (const [category, vec] of exemplarVecs) {
      const score = cosineSimilarity(messageVec, vec);
      if (score > bestScore) {
        bestScore = score;
        bestCategory = category;
      }
    }
    return {
      category: bestCategory,
      confidence: Math.max(0, Math.min(1, bestScore)),
      method: 'embedding',
      signals: [`embedding:sim=${bestScore.toFixed(3)}`],
    };
  } catch {
    return heuristic.method === 'heuristic' ? heuristic : HEURISTIC_FALLBACK;
  }
}

export function clearExemplarCache(): void {
  cachedExemplarEmbeddings = null;
}
