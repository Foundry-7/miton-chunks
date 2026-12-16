import { describe, it, expect } from 'vitest';
import {
  composeStaticContext,
  hashStaticContext,
  SCHEMA_VERSION,
  type StaticContextPayload,
} from './static-context';

const SAMPLE_PAYLOAD: StaticContextPayload = {
  sessionId: 'sess-abc-123',
  projectRoot: '/home/user/projects/example',
  activeSurface: 'canvas',
  lastRouteDecision: 'anthropic/example/model-9',
  healthScore: 87,
  healthTier: 'healthy',
  recentStalls: [
    { timestamp: '2026-06-15T10:00:00Z', provider: 'openai', model: 'example/model-20' },
    { timestamp: '2026-06-15T10:05:00Z', provider: 'anthropic', model: 'example/model-9' },
  ],
};

describe('composeStaticContext', () => {
  it('should produce stable output for the same input', () => {
    const first = composeStaticContext(SAMPLE_PAYLOAD);
    const second = composeStaticContext(SAMPLE_PAYLOAD);
    expect(first).toBe(second);
  });

  it('should include the SCHEMA_VERSION and stable marker in the output', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain(SCHEMA_VERSION);
    expect(output).toContain('stable');
  });

  it('should contain the session ID and project root', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain('Session: sess-abc-123');
    expect(output).toContain('Project: /home/user/projects/example');
  });

  it('should default optional fields when not provided', () => {
    const minimal: StaticContextPayload = {
      sessionId: 's1',
      projectRoot: '/tmp',
      activeSurface: 'project',
    };
    const output = composeStaticContext(minimal);
    expect(output).toContain('Last route: none');
    expect(output).toContain('Health: unknown/100 (unknown)');
    expect(output).toContain('Recent stalls (0):');
    expect(output).toContain('(none)');
  });

  it('should list stall entries when present', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain('Recent stalls (2):');
    expect(output).toContain('openai/example/model-20');
    expect(output).toContain('anthropic/example/model-9');
  });

  it('should show health score and tier', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain('Health: 87/100 (healthy)');
  });

  it('should show active surface', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain('Active surface: canvas');
  });

  it('should show last route decision', () => {
    const output = composeStaticContext(SAMPLE_PAYLOAD);
    expect(output).toContain('Last route: anthropic/example/model-9');
  });
});

describe('hashStaticContext', () => {
  it('should produce the same hash for the same input', () => {
    const hash1 = hashStaticContext(SAMPLE_PAYLOAD);
    const hash2 = hashStaticContext(SAMPLE_PAYLOAD);
    expect(hash1).toBe(hash2);
  });

  it('should produce a different hash when any field changes', () => {
    const base = hashStaticContext(SAMPLE_PAYLOAD);
    const changedSession = hashStaticContext({
      ...SAMPLE_PAYLOAD,
      sessionId: 'different-session',
    });
    expect(changedSession).not.toBe(base);

    const changedHealth = hashStaticContext({
      ...SAMPLE_PAYLOAD,
      healthScore: 12,
    });
    expect(changedHealth).not.toBe(base);

    const changedSurface = hashStaticContext({
      ...SAMPLE_PAYLOAD,
      activeSurface: 'document',
    });
    expect(changedSurface).not.toBe(base);
  });

  it('should produce a string prefixed with sc:', () => {
    const hash = hashStaticContext(SAMPLE_PAYLOAD);
    expect(hash).toMatch(/^sc:/);
  });
});
