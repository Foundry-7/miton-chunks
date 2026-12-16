import { describe, expect, it } from 'vitest';
import fixture from './fixtures/embedding-identity-v1.json';
import { createEmbeddingIdentity, embeddingIdentityKey } from './identity';
import { DEFAULT_EMBEDDING_CONFIG } from './types';

interface FixtureCase {
  name: string;
  input: {
    model: string;
    revision: string | null;
    endpoint: string;
    deployment: string | null;
    dimension: number;
    options: Record<string, unknown>;
  };
  expectedKey: string;
}

describe('embedding identity conformance', () => {
  const cases = fixture.cases as FixtureCase[];

  it('should match the language-neutral canonical identity fixture', () => {
    for (const testCase of cases) {
      const identity = createEmbeddingIdentity(testCase.input);
      expect(embeddingIdentityKey(identity), testCase.name).toBe(testCase.expectedKey);
    }
  });

  it('should keep the shared default embedding configuration aligned with the fixture', () => {
    expect(DEFAULT_EMBEDDING_CONFIG.model).toBe(fixture.defaultModel);
    expect(DEFAULT_EMBEDDING_CONFIG.options).toEqual(fixture.defaultOptions);
  });

  it('should distinguish every compatibility-changing fixture case', () => {
    const keys = cases.map((testCase) =>
      embeddingIdentityKey(createEmbeddingIdentity(testCase.input)),
    );
    expect(new Set(keys).size).toBe(cases.length);
  });

  it('should reject invalid dimensions and endpoints', () => {
    const base = cases[0].input;
    expect(() => createEmbeddingIdentity({ ...base, dimension: 0 })).toThrow(/dimension/);
    expect(() => createEmbeddingIdentity({ ...base, endpoint: 'file:///tmp/model' })).toThrow(
      /endpoint/,
    );
  });
});
