import type { ModelScoreEvidencePublisher, ModelScoreEvidenceSource } from './shared-types';

export const PUBLIC_SCORE_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ArtificialAnalysisBenchmarkDimension = 'code' | 'reasoning' | 'instructionFollowing';
export type ArtificialAnalysisBenchmarkScale = '0–1 score' | '0–100 score';

/**
 * Direct evaluations exposed by Artificial Analysis. The weights on the
 * current v4.3 components are the published index weights, not Pathfinder
 * weights. Supplemental evaluations are retained as evidence but have a zero
 * index weight: they must not silently change the published composite merely
 * because the API exposes them alongside the index inputs.
 */
export interface ArtificialAnalysisBenchmarkDefinition {
  readonly id: string;
  readonly label: string;
  readonly dimension: ArtificialAnalysisBenchmarkDimension;
  /** Published v4.3 contribution; zero means supplemental direct evidence. */
  readonly weight: number;
  readonly rawScale: ArtificialAnalysisBenchmarkScale;
}

export const ARTIFICIAL_ANALYSIS_BENCHMARKS: readonly ArtificialAnalysisBenchmarkDefinition[] = [
  {
    id: 'aa_briefcase',
    label: 'AA-Briefcase',
    dimension: 'instructionFollowing',
    weight: 0.15,
    rawScale: '0–1 score',
  },
  {
    id: 'gdpval_aa_normalized',
    label: 'GDPval-AA v2',
    dimension: 'instructionFollowing',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'automationbench_aa',
    label: 'AutomationBench-AA',
    dimension: 'instructionFollowing',
    weight: 0.05,
    rawScale: '0–1 score',
  },
  {
    id: 'terminalbench_v4',
    label: 'Terminal-Bench v4.0',
    dimension: 'code',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'terminalbench_v2_1',
    label: 'Terminal-Bench v2.1',
    dimension: 'code',
    weight: 0,
    rawScale: '0–1 score',
  },
  {
    id: 'terminalbench_hard',
    label: 'Terminal-Bench Hard',
    dimension: 'code',
    weight: 0,
    rawScale: '0–1 score',
  },
  {
    id: 'scicode',
    label: 'SciCode',
    dimension: 'code',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'aa_lcr',
    label: 'AA-LCR v1.1',
    dimension: 'reasoning',
    weight: 0.05,
    rawScale: '0–1 score',
  },
  {
    id: 'aa_omniscience_accuracy',
    label: 'AA-Omniscience accuracy',
    dimension: 'reasoning',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'aa_omniscience_non_hallucination_rate',
    label: 'AA-Omniscience non-hallucination',
    dimension: 'reasoning',
    weight: 0.05,
    rawScale: '0–1 score',
  },
  {
    id: 'gdp_pdf',
    label: 'GDP.pdf',
    dimension: 'reasoning',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'hle',
    label: "Humanity's Last Exam",
    dimension: 'reasoning',
    weight: 0.1,
    rawScale: '0–1 score',
  },
  {
    id: 'critpt',
    label: 'CritPt',
    dimension: 'reasoning',
    weight: 0.1,
    rawScale: '0–1 score',
  },
];

const ARTIFICIAL_ANALYSIS_BENCHMARK_BY_ID = new Map(
  ARTIFICIAL_ANALYSIS_BENCHMARKS.map((benchmark) => [benchmark.id, benchmark]),
);

export function artificialAnalysisBenchmarkDefinition(
  id: string,
): ArtificialAnalysisBenchmarkDefinition | undefined {
  return ARTIFICIAL_ANALYSIS_BENCHMARK_BY_ID.get(id);
}

/** Convert the source score to Pathfinder's 0–10 quality scale. */
export function normaliseArtificialAnalysisBenchmark(
  benchmark: ArtificialAnalysisBenchmarkDefinition,
  score: number,
): number | null {
  if (!Number.isFinite(score)) return null;
  const normalised = benchmark.rawScale === '0–1 score' ? score * 10 : score / 10;
  return Number.isFinite(normalised) ? Math.max(0, Math.min(10, normalised)) : null;
}

/**
 * Evidence policy for public model rankings.
 *
 * Artificial Analysis is the Tier 1 anchor because its Intelligence Index is
 * a disclosed multi-benchmark composite with category weighting, repeated
 * evaluation runs and published confidence estimates. LiveBench is a strong
 * refreshed task benchmark, but narrower. LMArena adds a broad human
 * preference signal, while Miton eval measures local workload fit rather than
 * independent public evidence.
 *
 * `sourcePriority` on an observation is a transport tie-breaker only. It must
 * not change the evidence tier or weight of Artificial Analysis when the same
 * AA measurement arrives directly or through OpenRouter.
 */
export interface PublicScoreSourcePolicy {
  readonly tier: 1 | 2 | 3;
  readonly publisher: ModelScoreEvidencePublisher;
  readonly weight: number;
  readonly rationale: string;
}

export const PUBLIC_SCORE_SOURCE_POLICY: Readonly<
  Record<ModelScoreEvidenceSource, PublicScoreSourcePolicy>
> = {
  'artificial-analysis': {
    tier: 1,
    publisher: 'lab',
    weight: 1,
    rationale:
      'Disclosed multi-benchmark composite with category weighting and confidence estimates.',
  },
  livebench: {
    tier: 2,
    publisher: 'benchmark',
    weight: 0.75,
    rationale: 'Refreshed contamination-resistant task benchmark with narrower coverage.',
  },
  lmarena: {
    tier: 2,
    publisher: 'benchmark',
    weight: 0.65,
    rationale: 'Large human-preference signal with known preference and style bias.',
  },
  'miton-eval': {
    tier: 3,
    publisher: 'local',
    weight: 0.5,
    rationale: 'Local workload evidence, not an independent public benchmark.',
  },
};

export function publicScoreWeight(source: ModelScoreEvidenceSource): number {
  return PUBLIC_SCORE_SOURCE_POLICY[source].weight;
}

export function publicScoreTier(source: ModelScoreEvidenceSource): number {
  return PUBLIC_SCORE_SOURCE_POLICY[source].tier;
}

export function publicScorePublisher(
  source: ModelScoreEvidenceSource,
): ModelScoreEvidencePublisher {
  return PUBLIC_SCORE_SOURCE_POLICY[source].publisher;
}
