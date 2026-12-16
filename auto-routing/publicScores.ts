import type {
  ModelScoreDimension,
  ModelScoreEvidence,
  ModelScoreEvidenceSource,
  ModelScoreMatch,
  ModelScoreSnapshot,
  QualityScoreSources,
  QualityScores,
  ScoreSource,
} from './shared-types';
import { publicScorePublisher, publicScoreWeight } from './publicScorePolicy';

/** Bump when public-score identity or aggregation semantics change. */
export const PUBLIC_SCORE_MATCHING_VERSION = 2;

export interface PublicScoreTarget {
  routeKey: string;
  model: string;
  displayName: string;
  family: string;
  aliases?: string[];
}

export interface PublicScoreObservation {
  source: ModelScoreEvidenceSource;
  sourceLabel: string;
  sourceUrl: string;
  methodologyUrl: string;
  retrievedAt: string;
  sourceModel: string;
  metric: string;
  dimension: ModelScoreDimension;
  rawScore: number;
  rawScale: string;
  normalisedScore: number;
  sampleSize: number | null;
  /** Composite headline or a directly measured component evaluation. */
  evidenceKind?: 'composite' | 'component';
  /** Publisher class; defaults to the registered source policy. */
  publisher?: ModelScoreEvidence['publisher'];
  /** Stable source-defined id for a direct benchmark component. */
  benchmarkId?: string;
  /** Published contribution weight for a direct component, when available. */
  benchmarkWeight?: number;
  /** Version of the source index/methodology used for the observation. */
  indexVersion?: string;
  /** Lower values win when one public measurement is available through
   * multiple transports. Direct source data outranks a mirrored feed. */
  sourcePriority?: number;
}

/** Evidence source → `ScoreSource` field the blended value lands in. */
const SOURCE_TO_FIELD: Record<ModelScoreEvidenceSource, keyof ScoreSource> = {
  'artificial-analysis': 'artificialAnalysis',
  livebench: 'livebench',
  lmarena: 'lmarena',
  'miton-eval': 'mitonEval',
};

const MATCH_CONFIDENCE: Record<ModelScoreMatch, number> = {
  exact: 1,
  alias: 0.85,
  // A public source names a documented variant (for example, Qwen medium or
  // xhigh) while the provider route exposes one base model with a reasoning
  // knob. Variant evidence is useful, but it is deliberately less confident
  // than an exact route match and is aggregated across the available variants.
  variant: 0.7,
  family: 0.65,
};

const DIMENSIONS: ModelScoreDimension[] = ['code', 'reasoning', 'speed', 'instructionFollowing'];

function clampQuality(value: number): number {
  return Math.max(0, Math.min(10, value));
}

/**
 * Canonical comparison key for names arriving from provider routes and public
 * leaderboards. It removes transport/provider decoration and dated aliases,
 * but deliberately retains size, tier and model-version tokens so `mini`,
 * `pro`, `4o`, `4.1`, and similar variants cannot collapse into one score.
 */
export function normalisePublicModelName(value: string): string {
  // Model ids are protocol identifiers, not user-facing prose. Locale-aware
  // case conversion repeatedly initialises ICU in WebKit and can dominate a
  // large catalogue refresh, while the ASCII comparison key is intentionally
  // locale-independent.
  const tail = value.trim().toLowerCase().split('/').at(-1) ?? value;
  const normalisedTail = tail
    .normalize('NFKD')
    .replace(/[.:_\s]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const hasDatedRelease = /-20\d{2}-?\d{2}-?\d{2}$/.test(normalisedTail);
  return (
    normalisedTail
      .replace(/-20\d{2}-?\d{2}-?\d{2}$/g, '')
      .replace(/-20\d{6}$/g, '')
      // Release-channel suffixes are transport/source aliases, not model
      // capability variants. A dated preview/experimental channel is a distinct
      // model identity, so retain its channel marker after removing only its date.
      // Reasoning effort suffixes are handled separately.
      .replace(/-(latest|preview|experimental|next)$/g, (suffix) => (hasDatedRelease ? suffix : ''))
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
  );
}

const MODEL_VARIANT_SUFFIXES = [
  'non-reasoning',
  'reasoning',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

function variantBase(value: string): string {
  const normalised = normalisePublicModelName(value);
  for (const suffix of MODEL_VARIANT_SUFFIXES) {
    const marker = `-${suffix}`;
    if (normalised.endsWith(marker)) return normalised.slice(0, -marker.length);
  }
  return normalised;
}

function aliasesForTarget(target: PublicScoreTarget): Set<string> {
  const family = normalisePublicModelName(target.family);
  return new Set(
    [target.model, target.displayName, ...(target.aliases ?? [])]
      .map(normalisePublicModelName)
      // A family is a fallback identity, not an alias for every specific
      // model in that family. Treating it as an alias lets a sibling model's
      // evidence look exact and is especially damaging when one sibling has
      // only a single public dimension.
      .filter((alias) => alias.length > 0 && alias !== family),
  );
}

interface IndexedObservation {
  observation: PublicScoreObservation;
  source: string;
  variant: string;
}

interface PublicScoreObservationIndex {
  bySource: Map<string, IndexedObservation[]>;
  byVariant: Map<string, IndexedObservation[]>;
}

/**
 * Build the source-name indexes once per import. The old matcher scanned every
 * observation for every route and rebuilt the target alias Set inside that
 * loop. That was acceptable for a small hand-written feed, but the signed
 * catalogue now contains thousands of routes and the explicit refresh must
 * remain safe even when a fallback feed is larger than expected.
 */
function indexObservations(observations: PublicScoreObservation[]): PublicScoreObservationIndex {
  const bySource = new Map<string, IndexedObservation[]>();
  const byVariant = new Map<string, IndexedObservation[]>();
  for (const observation of observations) {
    const source = normalisePublicModelName(observation.sourceModel);
    if (source.length === 0) continue;
    // Re-run the raw source name through normalisation here. Passing the already-normalised
    // value would lose the dated-release context and turn `o1-preview-2024-09-12` into the
    // production `o1` variant on the second pass.
    const indexed = { observation, source, variant: variantBase(observation.sourceModel) };
    const sourceBucket = bySource.get(source) ?? [];
    sourceBucket.push(indexed);
    bySource.set(source, sourceBucket);
    const variantBucket = byVariant.get(indexed.variant) ?? [];
    variantBucket.push(indexed);
    byVariant.set(indexed.variant, variantBucket);
  }
  return { bySource, byVariant };
}

function matchRank(match: ModelScoreMatch): number {
  return MATCH_CONFIDENCE[match];
}

function selectEvidence(
  target: PublicScoreTarget,
  index: PublicScoreObservationIndex,
): ModelScoreEvidence[] {
  const targetModel = normalisePublicModelName(target.model);
  const aliases = aliasesForTarget(target);
  const targetVariant = variantBase(target.model);
  const family = normalisePublicModelName(target.family);
  const matches = new Map<PublicScoreObservation, ModelScoreMatch>();

  const add = (entries: readonly IndexedObservation[], match: ModelScoreMatch): void => {
    for (const entry of entries) {
      const previous = matches.get(entry.observation);
      if (previous === undefined || matchRank(match) > matchRank(previous)) {
        matches.set(entry.observation, match);
      }
    }
  };

  add(index.bySource.get(targetModel) ?? [], 'exact');
  for (const alias of aliases) {
    if (alias !== targetModel) add(index.bySource.get(alias) ?? [], 'alias');
  }
  // A route may expose one model id with a configurable reasoning effort,
  // while a benchmark names each evaluated effort as its own model. Treat
  // those as a bounded variant match. The selection code below keeps all
  // distinct variants so the resulting score is an explicit aggregate rather
  // than whichever row happened to arrive first.
  for (const entry of index.byVariant.get(targetVariant) ?? []) {
    if (entry.source !== targetVariant) {
      const previous = matches.get(entry.observation);
      if (previous === undefined || matchRank('variant') > matchRank(previous)) {
        matches.set(entry.observation, 'variant');
      }
    }
  }
  // Family evidence is useful for a new or otherwise uncovered model, but it
  // must never be mixed into a target that already has direct, alias, or
  // reasoning-variant evidence. Otherwise a family sibling can silently
  // change the target's score.
  if (matches.size === 0 && family.length > 0) {
    add(index.bySource.get(family) ?? [], 'family');
  }

  const grouped = new Map<string, ModelScoreEvidence[]>();
  for (const [observation, match] of matches) {
    const evidenceKind = observation.evidenceKind ?? 'composite';
    const componentKey = observation.benchmarkId ?? observation.metric;
    const key = `${observation.source}/${observation.dimension}/${evidenceKind}/${componentKey}`;
    const candidate = toEvidence(observation, match);
    const bucket = grouped.get(key) ?? [];
    bucket.push(candidate);
    grouped.set(key, bucket);
  }

  const selected: ModelScoreEvidence[] = [];
  for (const candidates of grouped.values()) {
    const bestConfidence = Math.max(
      ...candidates.map((candidate) => MATCH_CONFIDENCE[candidate.match]),
    );
    const best = candidates.filter(
      (candidate) => MATCH_CONFIDENCE[candidate.match] === bestConfidence,
    );
    if (best[0]?.match !== 'variant') {
      const winner = [...best].sort(
        (left, right) =>
          (left.sourcePriority ?? 0) - (right.sourcePriority ?? 0) ||
          (right.sampleSize ?? 0) - (left.sampleSize ?? 0),
      )[0];
      if (winner !== undefined) selected.push(winner);
      continue;
    }

    // Direct AA commonly exposes both a slug and display-name row for the
    // same variant. Deduplicate those, but retain medium/xhigh/low/etc. as
    // separate evidence so a base route receives their transparent average.
    const variants = new Map<string, ModelScoreEvidence>();
    for (const candidate of best) {
      const variantKey = normalisePublicModelName(candidate.sourceModel);
      const existing = variants.get(variantKey);
      if (
        existing === undefined ||
        (candidate.sourcePriority ?? 0) < (existing.sourcePriority ?? 0) ||
        ((candidate.sourcePriority ?? 0) === (existing.sourcePriority ?? 0) &&
          (candidate.sampleSize ?? 0) > (existing.sampleSize ?? 0))
      ) {
        variants.set(variantKey, candidate);
      }
    }
    selected.push(...variants.values());
  }

  return selected.sort((left, right) => {
    const dimensionOrder = DIMENSIONS.indexOf(left.dimension) - DIMENSIONS.indexOf(right.dimension);
    return dimensionOrder !== 0 ? dimensionOrder : left.source.localeCompare(right.source);
  });
}

function defaultSources(): QualityScoreSources {
  const source = { userDelta: 0 };
  return {
    code: { ...source },
    reasoning: { ...source },
    speed: { ...source },
    instructionFollowing: { ...source },
  };
}

function toEvidence(
  observation: PublicScoreObservation,
  match: ModelScoreMatch,
): ModelScoreEvidence {
  return {
    ...observation,
    normalisedScore: clampQuality(observation.normalisedScore),
    publisher: observation.publisher ?? publicScorePublisher(observation.source),
    match,
  };
}

function snapshotFromEvidence(
  evidence: ModelScoreEvidence[],
  retrievedAt: string,
): ModelScoreSnapshot {
  const qualityScores: QualityScores = {
    code: 5,
    reasoning: 5,
    speed: 5,
    instructionFollowing: 5,
  };
  const qualitySources = defaultSources();
  const coveredDimensions: ModelScoreDimension[] = [];

  for (const dimension of DIMENSIONS) {
    const dimensionEvidence = evidence.filter((item) => item.dimension === dimension);
    if (dimensionEvidence.length === 0) continue;
    coveredDimensions.push(dimension);

    // A source's direct component results are more specific than its
    // headline composite. Once components exist for a dimension, do not
    // double-count the composite that those components already produced.
    const sourceEvidence = new Map<ModelScoreEvidence['source'], ModelScoreEvidence[]>();
    for (const item of dimensionEvidence) {
      const bucket = sourceEvidence.get(item.source) ?? [];
      bucket.push(item);
      sourceEvidence.set(item.source, bucket);
    }

    let weightedTotal = 0;
    let totalWeight = 0;
    for (const [source, items] of sourceEvidence) {
      const components = items.filter((item) => item.evidenceKind === 'component');
      const usable = components.length > 0 ? components : items;
      let sourceTotal = 0;
      let sourceWeight = 0;
      for (const item of usable) {
        const componentWeight = item.benchmarkWeight ?? 1;
        sourceTotal += item.normalisedScore * componentWeight;
        sourceWeight += componentWeight;
      }
      if (sourceWeight <= 0) continue;
      const sourceScore = sourceTotal / sourceWeight;
      const sourcePolicyWeight = publicScoreWeight(source);
      weightedTotal += sourceScore * sourcePolicyWeight;
      totalWeight += sourcePolicyWeight;
      const field = SOURCE_TO_FIELD[source];
      qualitySources[dimension][field] = sourceScore;
    }
    if (totalWeight > 0) qualityScores[dimension] = clampQuality(weightedTotal / totalWeight);
  }

  const evidenceBySource = new Map<ModelScoreEvidence['source'], ModelScoreEvidence[]>();
  for (const item of evidence) {
    const bucket = evidenceBySource.get(item.source) ?? [];
    bucket.push(item);
    evidenceBySource.set(item.source, bucket);
  }
  const confidence = Math.round(
    ([...evidenceBySource.values()].reduce((total, items) => {
      const components = items.filter((item) => item.evidenceKind === 'component');
      const usable = components.length > 0 ? components : items;
      const sourceWeight = publicScoreWeight(usable[0]?.source ?? 'miton-eval');
      const match =
        usable.reduce((sum, item) => sum + MATCH_CONFIDENCE[item.match], 0) / usable.length;
      return total + match * sourceWeight;
    }, 0) /
      [...evidenceBySource.values()].reduce(
        (total, items) => total + publicScoreWeight(items[0]?.source ?? 'miton-eval'),
        0,
      )) *
      100,
  );

  return {
    qualityScores,
    qualitySources,
    lastUpdated: retrievedAt,
    evidence,
    confidence,
    coveredDimensions,
  };
}

/** Match public observations to every catalogue/provider route with provenance. */
export function buildPublicScoreSnapshots(
  targets: PublicScoreTarget[],
  observations: PublicScoreObservation[],
  retrievedAt: string,
): Record<string, ModelScoreSnapshot> {
  const index = indexObservations(observations);
  const result: Record<string, ModelScoreSnapshot> = {};
  for (const target of targets) {
    const evidence = selectEvidence(target, index);
    if (evidence.length === 0) continue;
    result[target.routeKey] = snapshotFromEvidence(evidence, retrievedAt);
  }
  return result;
}
