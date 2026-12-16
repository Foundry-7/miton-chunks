import { describe, expect, it } from 'vitest';
import { buildPublicScoreSnapshots, normalisePublicModelName } from './publicScores';

describe('public score identity and provenance', () => {
  it('normalises provider prefixes and dated aliases without collapsing model tiers', () => {
    expect(normalisePublicModelName('anthropic/example/model-21')).toBe('model-21');
    expect(normalisePublicModelName('example/model-22 Mini')).toBe('model-22-mini');
    expect(normalisePublicModelName('example/model-22')).not.toBe(normalisePublicModelName('example/model-22 Mini'));
    expect(normalisePublicModelName('Qwen3.8-Flash-Next')).toBe(
      normalisePublicModelName('Qwen3.8 Flash'),
    );
  });

  it('keeps dated preview channels separate from their production model', () => {
    expect(normalisePublicModelName('o1-preview-2024-09-12')).toBe('o1-preview');
    expect(normalisePublicModelName('o1-preview-2024-09-12')).not.toBe(
      normalisePublicModelName('o1'),
    );
  });

  it('does not apply preview evidence to a production route', () => {
    const common = {
      source: 'livebench' as const,
      sourceLabel: 'LiveBench',
      sourceUrl: 'https://huggingface.co/datasets/livebench/model_judgment',
      methodologyUrl: 'https://livebench.ai/',
      retrievedAt: '2026-09-09T00:00:00.000Z',
      metric: 'Language reasoning pass rate',
      dimension: 'reasoning' as const,
      rawScale: '0–100% pass rate',
      sampleSize: 100,
    };
    const snapshot = buildPublicScoreSnapshots(
      [{ routeKey: 'openai/o1', model: 'openai/o1', displayName: 'OpenAI: o1', family: '' }],
      [
        {
          ...common,
          sourceModel: 'o1-preview-2024-09-12',
          rawScore: 90,
          normalisedScore: 9,
        },
      ],
      common.retrievedAt,
    )['openai/o1'];

    expect(snapshot).toBeUndefined();
  });

  it('does not mix a specific model with a family sibling once direct evidence exists', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-09-09T00:00:00.000Z',
      metric: 'Artificial Analysis Intelligence Index',
      dimension: 'reasoning' as const,
      rawScale: '0–100 index',
      sampleSize: null,
    };
    const snapshot = buildPublicScoreSnapshots(
      [
        {
          routeKey: 'anthropic/example/model-23',
          model: 'anthropic/example/model-23',
          displayName: 'Claude Fable 5.1',
          family: 'example/model-24',
          // The catalogue currently supplies the family as an alias too.
          aliases: ['Claude Fable 5.1', 'example/model-24'],
        },
      ],
      [
        {
          ...common,
          sourceModel: 'example/model-23',
          rawScore: 81,
          normalisedScore: 8.1,
        },
        {
          ...common,
          sourceModel: 'example/model-24',
          rawScore: 41,
          normalisedScore: 4.1,
        },
      ],
      common.retrievedAt,
    )['anthropic/example/model-23'];

    expect(snapshot?.qualityScores.reasoning).toBe(8.1);
    expect(snapshot?.evidence).toHaveLength(1);
    expect(snapshot?.evidence[0]).toMatchObject({
      sourceModel: 'example/model-23',
      match: 'exact',
    });
  });

  it('uses family evidence only as a fallback for an uncovered model', () => {
    const snapshot = buildPublicScoreSnapshots(
      [
        {
          routeKey: 'provider/new-model',
          model: 'new-model',
          displayName: 'New Model',
          family: 'model-family',
        },
      ],
      [
        {
          source: 'livebench',
          sourceLabel: 'LiveBench',
          sourceUrl: 'https://huggingface.co/datasets/livebench/model_judgment',
          methodologyUrl: 'https://livebench.ai/',
          retrievedAt: '2026-09-09T00:00:00.000Z',
          sourceModel: 'model-family',
          metric: 'Coding pass rate',
          dimension: 'code',
          rawScore: 72,
          rawScale: '0–100%',
          normalisedScore: 7.2,
          sampleSize: 100,
        },
      ],
      '2026-09-09T00:00:00.000Z',
    )['provider/new-model'];

    expect(snapshot?.qualityScores.code).toBe(7.2);
    expect(snapshot?.evidence[0]).toMatchObject({
      sourceModel: 'model-family',
      match: 'family',
    });
  });

  it('aggregates direct benchmark variants for a base route without choosing one effort silently', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-09-08T00:00:00.000Z',
      metric: 'Artificial Analysis Intelligence Index',
      dimension: 'reasoning' as const,
      rawScale: '0–100 index',
      sampleSize: null,
      evidenceKind: 'composite' as const,
    };
    const snapshot = buildPublicScoreSnapshots(
      [
        {
          routeKey: 'openrouter/qwen/qwen3.8-27b',
          model: 'qwen/qwen3.8-27b',
          displayName: 'Qwen3.8 27B',
          family: 'qwen',
        },
      ],
      [
        {
          ...common,
          sourceModel: 'Qwen3.8 27B (medium)',
          rawScore: 31,
          normalisedScore: 3.1,
        },
        {
          ...common,
          sourceModel: 'Qwen3.8 27B (xhigh)',
          rawScore: 34,
          normalisedScore: 3.4,
        },
      ],
      common.retrievedAt,
    )['openrouter/qwen/qwen3.8-27b'];

    expect(snapshot?.qualityScores.reasoning).toBeCloseTo(3.25);
    expect(snapshot?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceModel: 'Qwen3.8 27B (medium)', match: 'variant' }),
        expect.objectContaining({ sourceModel: 'Qwen3.8 27B (xhigh)', match: 'variant' }),
      ]),
    );
    expect(snapshot?.confidence).toBe(70);
  });

  it('prefers an exact base measurement over effort variants', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-09-08T00:00:00.000Z',
      metric: 'Artificial Analysis Intelligence Index',
      dimension: 'reasoning' as const,
      rawScale: '0–100 index',
      sampleSize: null,
      evidenceKind: 'composite' as const,
    };
    const evidence = buildPublicScoreSnapshots(
      [{ routeKey: 'p/qwen', model: 'qwen', displayName: 'Qwen', family: 'qwen' }],
      [
        { ...common, sourceModel: 'qwen', rawScore: 50, normalisedScore: 5 },
        { ...common, sourceModel: 'qwen (high)', rawScore: 90, normalisedScore: 9 },
      ],
      common.retrievedAt,
    )['p/qwen']?.evidence;
    expect(evidence).toHaveLength(1);
    expect(evidence?.[0]).toMatchObject({ sourceModel: 'qwen', match: 'exact' });
  });

  it('scores unused catalogue routes from matching public observations', () => {
    const snapshots = buildPublicScoreSnapshots(
      [
        {
          routeKey: 'openrouter/anthropic/example/model-21',
          model: 'anthropic/example/model-21',
          displayName: 'Claude Sonnet 4',
          family: 'example/model-1',
        },
      ],
      [
        {
          source: 'livebench',
          sourceLabel: 'LiveBench',
          sourceUrl: 'https://huggingface.co/datasets/livebench/model_judgment',
          methodologyUrl: 'https://livebench.ai/',
          retrievedAt: '2026-07-18T00:00:00.000Z',
          sourceModel: 'example/model-1',
          metric: 'Coding pass rate',
          dimension: 'code',
          rawScore: 82,
          rawScale: '0–100%',
          normalisedScore: 8.2,
          sampleSize: 100,
        },
      ],
      '2026-07-18T00:00:00.000Z',
    );

    const snapshot = snapshots['openrouter/anthropic/example/model-21'];
    expect(snapshot?.qualityScores.code).toBe(8.2);
    expect(snapshot?.coveredDimensions).toEqual(['code']);
    expect(snapshot?.evidence[0]?.match).toBe('family');
    expect(snapshot?.evidence[0]?.publisher).toBe('benchmark');
    expect(snapshot?.confidence).toBe(65);
  });

  it('blends sources while retaining each raw measurement', () => {
    const common = {
      sourceUrl: 'https://example.test',
      methodologyUrl: 'https://example.test/method',
      retrievedAt: '2026-07-18T00:00:00.000Z',
      sourceModel: 'model-a',
      metric: 'Score',
      dimension: 'reasoning' as const,
      rawScale: '0–100',
      sampleSize: 20,
    };
    const snapshots = buildPublicScoreSnapshots(
      [{ routeKey: 'p/model-a', model: 'model-a', displayName: 'Model A', family: '' }],
      [
        {
          ...common,
          source: 'livebench',
          sourceLabel: 'LiveBench',
          rawScore: 80,
          normalisedScore: 8,
        },
        {
          ...common,
          source: 'artificial-analysis',
          sourceLabel: 'Artificial Analysis',
          rawScore: 60,
          normalisedScore: 6,
        },
      ],
      common.retrievedAt,
    );
    const snapshot = snapshots['p/model-a'];
    expect(snapshot?.evidence).toHaveLength(2);
    expect(snapshot?.qualityScores.reasoning).toBeCloseTo((8 * 0.75 + 6 * 1) / 1.75);
    expect(snapshot?.confidence).toBe(100);
  });

  it('prefers direct AA evidence over the same AA field mirrored by OpenRouter', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-08-14T00:00:00.000Z',
      sourceModel: 'example/model-25',
      metric: 'Artificial Analysis Intelligence Index',
      dimension: 'reasoning' as const,
      rawScale: '0–100 index',
      sampleSize: null,
    };
    const snapshots = buildPublicScoreSnapshots(
      [
        {
          routeKey: 'openai/example/model-25',
          model: 'example/model-25',
          displayName: 'example/model-14 Terra',
          family: '',
        },
      ],
      [
        {
          ...common,
          sourceUrl: 'https://openrouter.ai/api/v1/models',
          rawScore: 56.6,
          normalisedScore: 5.66,
          sourcePriority: 1,
        },
        {
          ...common,
          sourceUrl: 'https://artificialanalysis.ai/api/v2/language/models/free',
          rawScore: 58.1,
          normalisedScore: 5.81,
        },
      ],
      common.retrievedAt,
    );
    const evidence = snapshots['openai/example/model-25']?.evidence;
    expect(evidence).toHaveLength(1);
    expect(evidence?.[0]?.sourceUrl).toBe(
      'https://artificialanalysis.ai/api/v2/language/models/free',
    );
    expect(evidence?.[0]?.normalisedScore).toBe(5.81);
  });

  it('uses direct AA component evaluations instead of double-counting their composite', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-09-08T00:00:00.000Z',
      sourceModel: 'model-a',
      dimension: 'reasoning' as const,
      sampleSize: null,
    };
    const snapshots = buildPublicScoreSnapshots(
      [{ routeKey: 'p/model-a', model: 'model-a', displayName: 'Model A', family: '' }],
      [
        {
          ...common,
          metric: 'Artificial Analysis Intelligence Index',
          rawScore: 90,
          rawScale: '0–100 index',
          normalisedScore: 9,
          evidenceKind: 'composite' as const,
        },
        {
          ...common,
          metric: 'Artificial Analysis AA-LCR v1.1',
          rawScore: 0.4,
          rawScale: '0–1 score',
          normalisedScore: 4,
          evidenceKind: 'component' as const,
          benchmarkId: 'aa_lcr',
          benchmarkWeight: 0.05,
        },
        {
          ...common,
          metric: "Artificial Analysis Humanity's Last Exam",
          rawScore: 0.8,
          rawScale: '0–1 score',
          normalisedScore: 8,
          evidenceKind: 'component' as const,
          benchmarkId: 'hle',
          benchmarkWeight: 0.1,
        },
      ],
      common.retrievedAt,
    );
    const snapshot = snapshots['p/model-a'];
    expect(snapshot?.evidence).toHaveLength(3);
    expect(snapshot?.qualityScores.reasoning).toBeCloseTo((4 * 0.05 + 8 * 0.1) / 0.15);
    expect(snapshot?.qualityScores.reasoning).not.toBe(9);
  });

  it('keeps supplemental AA evaluations visible without changing the v4.3 weighting', () => {
    const common = {
      source: 'artificial-analysis' as const,
      sourceLabel: 'Artificial Analysis',
      sourceUrl: 'https://artificialanalysis.ai/models',
      methodologyUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
      retrievedAt: '2026-09-08T00:00:00.000Z',
      sourceModel: 'model-a',
      dimension: 'code' as const,
      sampleSize: null,
      evidenceKind: 'component' as const,
    };
    const snapshots = buildPublicScoreSnapshots(
      [{ routeKey: 'p/model-a', model: 'model-a', displayName: 'Model A', family: '' }],
      [
        {
          ...common,
          metric: 'Artificial Analysis Terminal-Bench v4.0',
          rawScore: 0.8,
          rawScale: '0–1 score',
          normalisedScore: 8,
          benchmarkId: 'terminalbench_v4',
          benchmarkWeight: 0.1,
        },
        {
          ...common,
          metric: 'Artificial Analysis Terminal-Bench Hard',
          rawScore: 0.01,
          rawScale: '0–1 score',
          normalisedScore: 0.1,
          benchmarkId: 'terminalbench_hard',
          benchmarkWeight: 0,
        },
      ],
      common.retrievedAt,
    );
    const snapshot = snapshots['p/model-a'];
    expect(snapshot?.evidence).toHaveLength(2);
    expect(snapshot?.qualityScores.code).toBe(8);
    expect(snapshot?.evidence).toEqual(
      expect.arrayContaining([expect.objectContaining({ benchmarkId: 'terminalbench_hard' })]),
    );
  });
});
