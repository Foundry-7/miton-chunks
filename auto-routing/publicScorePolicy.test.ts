import { describe, expect, it } from 'vitest';
import {
  PUBLIC_SCORE_SOURCE_POLICY,
  PUBLIC_SCORE_REFRESH_INTERVAL_MS,
  publicScorePublisher,
  publicScoreTier,
  publicScoreWeight,
} from './publicScorePolicy';

describe('public score evidence policy', () => {
  it('makes Artificial Analysis the Tier 1 public source', () => {
    expect(publicScoreTier('artificial-analysis')).toBe(1);
    expect(publicScoreWeight('artificial-analysis')).toBe(1);
    expect(publicScoreWeight('artificial-analysis')).toBeGreaterThan(
      publicScoreWeight('livebench'),
    );
  });

  it('keeps the secondary source weights explicit and ordered', () => {
    expect(publicScoreTier('livebench')).toBe(2);
    expect(publicScoreTier('lmarena')).toBe(2);
    expect(publicScoreTier('miton-eval')).toBe(3);
    expect(publicScoreWeight('livebench')).toBeGreaterThan(publicScoreWeight('lmarena'));
    expect(publicScoreWeight('lmarena')).toBeGreaterThan(publicScoreWeight('miton-eval'));
    expect(PUBLIC_SCORE_SOURCE_POLICY.lmarena.rationale).toContain('preference');
  });

  it('keeps publisher class separate from evidence authority', () => {
    expect(publicScorePublisher('artificial-analysis')).toBe('lab');
    expect(publicScorePublisher('livebench')).toBe('benchmark');
    expect(publicScorePublisher('miton-eval')).toBe('local');
    expect(PUBLIC_SCORE_REFRESH_INTERVAL_MS).toBe(24 * 60 * 60 * 1000);
  });
});
