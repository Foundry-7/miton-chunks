import { describe, it, expect } from 'vitest';
import { dedupeSignals, scanLantern, scoreReadme } from './lantern';
import { defaultBlueprint } from './blueprint';
import type { DriftAlert, LanternScanInput, LanternSignal } from './types';

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function emptyInput(overrides: Partial<LanternScanInput> = {}): LanternScanInput {
  return {
    blueprint: defaultBlueprint('/repo'),
    milestones: [],
    drift: [],
    existingSignals: [],
    now: NOW,
    ...overrides,
  };
}

describe('scanLantern — conversation source', () => {
  it('returns nothing when messageCount is below 10', () => {
    const out = scanLantern(
      emptyInput({
        session: {
          messageCount: 5,
          userMessages: [{ role: 'user', content: 'fix the bug' }],
          assistantMessages: [{ role: 'assistant', content: 'done' }],
        },
      }),
    );
    expect(out).toEqual([]);
  });

  it('emits a refactor signal with multiple corrections', () => {
    const userMessages = Array.from({ length: 8 }, (_, i) => ({
      role: 'user' as const,
      content: i % 2 === 0 ? 'this is broken' : 'fix the bug',
    }));
    const out = scanLantern(
      emptyInput({
        session: {
          messageCount: 16,
          userMessages,
          assistantMessages: userMessages.map(() => ({
            role: 'assistant' as const,
            content: 'trying again',
          })),
        },
      }),
    );
    expect(out.find((s) => s.kind === 'refactor')).toBeDefined();
  });

  it('emits a complexity signal on frustration-then-success', () => {
    const out = scanLantern(
      emptyInput({
        session: {
          messageCount: 10,
          userMessages: [{ role: 'user', content: 'ugh this is so hard' }],
          assistantMessages: [{ role: 'assistant', content: 'it works now' }],
        },
      }),
    );
    expect(out.find((s) => s.kind === 'complexity')).toBeDefined();
  });

  it('emits a test-gap signal on behaviour questions without tests', () => {
    const userMessages = Array.from({ length: 6 }, () => ({
      role: 'user' as const,
      content: 'should this work?',
    }));
    const out = scanLantern(
      emptyInput({
        session: {
          messageCount: 12,
          userMessages,
          assistantMessages: userMessages.map(() => ({
            role: 'assistant' as const,
            content: 'probably',
          })),
        },
      }),
    );
    expect(out.find((s) => s.kind === 'test-gap')).toBeDefined();
  });
});

describe('scanLantern — scan source', () => {
  it('translates a stale-doc drift alert into a doc-stale signal', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'stale-doc',
      message: 'docs/x.md is 60 days old',
      path: 'docs/x.md',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    const out = scanLantern(emptyInput({ drift: [a] }));
    expect(out.find((s) => s.kind === 'doc-stale' && s.source === 'scan')).toBeDefined();
  });

  it('translates an untested drift alert into a test-gap signal', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'no test for x.ts',
      path: 'x.ts',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    const out = scanLantern(emptyInput({ drift: [a] }));
    expect(out.find((s) => s.kind === 'test-gap' && s.source === 'scan')).toBeDefined();
  });

  it('skips dismissed drift alerts', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'x',
      path: 'x.ts',
      severity: 'medium',
      createdAt: NOW,
      dismissedAt: NOW,
      resolved: false,
    };
    const out = scanLantern(emptyInput({ drift: [a] }));
    expect(out).toEqual([]);
  });

  it('removes a scan signal when its drift alert is gone', () => {
    const existing: LanternSignal = {
      id: 'stable-scan',
      kind: 'test-gap',
      message: 'no test for x.ts',
      evidence: 'x.ts',
      source: 'scan',
      priority: 'medium',
      createdAt: NOW,
      actedOn: false,
    };
    const out = scanLantern(emptyInput({ existingSignals: [existing], drift: [] }));
    expect(out).toEqual([]);
  });

  it('keeps scan signal identity and acted-on state while drift remains', () => {
    const existing: LanternSignal = {
      id: 'stable-scan',
      kind: 'test-gap',
      message: 'old wording',
      evidence: 'x.ts',
      source: 'scan',
      priority: 'medium',
      createdAt: NOW,
      actedOn: true,
    };
    const drift: DriftAlert = {
      id: 'new-alert-id',
      kind: 'untested',
      message: 'new wording',
      path: 'x.ts',
      severity: 'medium',
      createdAt: NOW + 1,
      resolved: false,
    };
    const out = scanLantern(emptyInput({ existingSignals: [existing], drift: [drift] }));
    expect(out).toEqual([
      expect.objectContaining({
        id: 'stable-scan',
        evidence: 'x.ts',
        actedOn: true,
        message: 'new wording',
      }),
    ]);
  });
});

describe('scanLantern — readme source', () => {
  it('emits a doc-stale signal when coverage is below 50%', () => {
    const out = scanLantern(
      emptyInput({
        readmeScore: {
          totalFiles: 10,
          documented: 2,
          ratio: 0.2,
          stalePaths: [],
        },
      }),
    );
    expect(out.find((s) => s.kind === 'doc-stale' && s.source === 'readme')).toBeDefined();
  });

  it('does not emit when coverage is at or above 50%', () => {
    const out = scanLantern(
      emptyInput({
        readmeScore: {
          totalFiles: 10,
          documented: 6,
          ratio: 0.6,
          stalePaths: [],
        },
      }),
    );
    expect(out.find((s) => s.source === 'readme')).toBeUndefined();
  });
});

describe('scoreReadme', () => {
  it('returns ratio 1 for an empty file list', () => {
    const score = scoreReadme([], NOW);
    expect(score.ratio).toBe(1);
  });

  it('counts files with JSDoc/rustdoc as documented', () => {
    const files = [
      {
        path: 'a.ts',
        mtimeMs: NOW,
        content: '/** documented */\nexport const a = 1;',
      },
      { path: 'b.ts', mtimeMs: NOW, content: 'export const b = 1;' },
    ];
    const score = scoreReadme(files, NOW);
    expect(score.totalFiles).toBe(2);
    expect(score.documented).toBe(1);
    expect(score.ratio).toBe(0.5);
  });

  it('flags files older than 30 days without docs as stale', () => {
    const files = [
      {
        path: 'old.ts',
        mtimeMs: NOW - 60 * DAY,
        content: 'export const old = 1;',
      },
    ];
    const score = scoreReadme(files, NOW);
    expect(score.stalePaths).toContain('old.ts');
  });

  it('ignores test files and build outputs', () => {
    const files = [
      { path: 'a.test.ts', mtimeMs: NOW, content: '' },
      { path: 'dist/b.ts', mtimeMs: NOW, content: '' },
      { path: 'target/main.rs', mtimeMs: NOW, content: '' },
    ];
    const score = scoreReadme(files, NOW);
    expect(score.totalFiles).toBe(0);
  });
});

describe('dedupeSignals', () => {
  it('collapses signals with the same kind and evidence', () => {
    const a: LanternSignal = {
      id: '1',
      kind: 'refactor',
      message: 'x',
      evidence: 'e',
      source: 'conversation',
      priority: 'low',
      createdAt: NOW,
      actedOn: false,
    };
    const b: LanternSignal = {
      id: '2',
      kind: 'refactor',
      message: 'y',
      evidence: 'e',
      source: 'conversation',
      priority: 'low',
      createdAt: NOW + 1,
      actedOn: false,
    };
    expect(dedupeSignals([a, b])).toHaveLength(1);
  });
});
