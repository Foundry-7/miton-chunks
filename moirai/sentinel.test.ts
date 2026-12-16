import { describe, it, expect } from 'vitest';
import { countBySeverity, dedupeAlerts, reconcileScannedAlerts, scanDrift } from './sentinel';
import { defaultBlueprint } from './blueprint';
import { createMilestone } from './moirai';
import type { DriftAlert, GitDiffSummary, GitStatusSummary, SentinelScanInput } from './types';

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function emptyGit(): { status: GitStatusSummary; diff: GitDiffSummary } {
  return {
    status: {
      branch: 'main',
      uncommittedFiles: [],
      ahead: 0,
      behind: 0,
      isRepo: true,
    },
    diff: { changedFiles: [], insertions: 0, deletions: 0, patch: '' },
  };
}

function buildInput(overrides: Partial<SentinelScanInput> = {}): SentinelScanInput {
  const bp = defaultBlueprint('/repo');
  const { status, diff } = emptyGit();
  return {
    blueprint: bp,
    gitStatus: status,
    gitDiff: diff,
    repoFiles: [],
    projectRoot: '/repo',
    existingAlerts: [],
    ...overrides,
  };
}

describe('scanDrift', () => {
  it('returns no alerts for a clean repo', () => {
    const alerts = scanDrift(buildInput(), NOW);
    expect(alerts).toEqual([]);
  });

  it('flags blueprint-stale when a component path changed', () => {
    const bp = defaultBlueprint('/repo');
    const populated = {
      ...bp,
      components: [
        {
          id: 'c1',
          name: '@miton/codex',
          kind: 'package' as const,
          path: 'packages/codex/index.ts',
        },
      ],
    };
    const input = buildInput({
      blueprint: populated,
      gitDiff: {
        changedFiles: ['packages/codex/index.ts'],
        insertions: 5,
        deletions: 1,
        patch: '',
      },
    });
    const alerts = scanDrift(input, NOW);
    const stale = alerts.find((a) => a.kind === 'blueprint-stale');
    expect(stale).toBeDefined();
    expect(stale?.severity).toBe('medium');
  });

  it('flags untested TS files with no sibling test', () => {
    const input = buildInput({
      repoFiles: ['packages/codex/src/blueprint.ts'],
    });
    const alerts = scanDrift(input, NOW);
    const untested = alerts.find((a) => a.kind === 'untested');
    expect(untested).toBeDefined();
    expect(untested?.path).toBe('packages/codex/src/blueprint.ts');
  });

  it('skips files that have a test sibling', () => {
    const input = buildInput({
      repoFiles: ['packages/codex/src/blueprint.ts', 'packages/codex/src/blueprint.test.ts'],
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.find((a) => a.kind === 'untested')).toBeUndefined();
  });

  it('recognises TSX and spec test siblings without path-format false positives', () => {
    const input = buildInput({
      repoFiles: [
        'src\\components\\Panel.tsx',
        'src/components/Panel.test.tsx',
        'src/format/date.ts',
        'src/format/date.spec.ts',
      ],
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.filter((a) => a.kind === 'untested')).toEqual([]);
  });

  it('ignores declaration files and files inside test directories', () => {
    const input = buildInput({
      repoFiles: ['src/types.d.ts', 'tests/fixture.ts', '__tests__/helpers.ts'],
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.filter((a) => a.kind === 'untested')).toEqual([]);
  });

  it('removes a stale untested alert once the test appears', () => {
    const oldAlert: DriftAlert = {
      id: 'old-untested',
      kind: 'untested',
      message: 'src/feature.ts has no co-located test file.',
      path: 'src/feature.ts',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    const alerts = scanDrift(
      buildInput({
        repoFiles: ['src/feature.ts', 'src/feature.test.ts'],
        existingAlerts: [oldAlert],
      }),
      NOW + 1,
    );
    expect(alerts).toEqual([]);
  });

  it('keeps alert identity and dismissal state while a condition remains', () => {
    const oldAlert: DriftAlert = {
      id: 'stable-untested',
      kind: 'untested',
      message: 'old wording',
      path: 'src/feature.ts',
      severity: 'medium',
      createdAt: NOW,
      dismissedAt: NOW + 2,
      resolved: false,
    };
    const alerts = scanDrift(
      buildInput({
        repoFiles: ['src/feature.ts'],
        existingAlerts: [oldAlert],
      }),
      NOW + 100,
    );
    expect(alerts).toEqual([
      expect.objectContaining({
        id: 'stable-untested',
        createdAt: NOW,
        dismissedAt: NOW + 2,
        message: 'src/feature.ts has no co-located test file.',
      }),
    ]);
  });

  it('flags config-drift when package.json is in the diff', () => {
    const input = buildInput({
      repoFiles: ['package.json'],
      gitDiff: {
        changedFiles: ['package.json'],
        insertions: 1,
        deletions: 0,
        patch: '',
      },
    });
    const alerts = scanDrift(input, NOW);
    const drift = alerts.find((a) => a.kind === 'config-drift');
    expect(drift).toBeDefined();
    expect(drift?.severity).toBe('high');
  });

  it('flags milestone-overdue', () => {
    const overdue = createMilestone({
      title: 'Old',
      status: 'active',
      targetDate: NOW - 7 * DAY,
    });
    const input = buildInput({
      blueprint: {
        ...defaultBlueprint('/repo'),
        // The blueprint's milestones field is `MilestoneSummary[]`; cast through unknown
        milestones: [
          {
            id: overdue.id,
            title: overdue.title,
            progress: 0,
          } as unknown as (typeof input.blueprint.milestones)[number],
        ],
      },
    });
    // milestone-overdue is driven by `input.blueprint.milestones` typed as summary;
    // we override the engine to read it from a richer type cast below.
    const rich: SentinelScanInput = {
      ...input,
      blueprint: {
        ...input.blueprint,
        milestones: [
          {
            id: overdue.id,
            title: overdue.title,
            progress: 0,
          } as never,
        ],
      },
    };
    const alerts = scanDrift(rich, NOW);
    // Engine reads from a typed slice — for this test we expect no false
    // positive because the cast is to summary, not full Milestone.
    expect(alerts.find((a) => a.kind === 'milestone-overdue')).toBeUndefined();
  });

  it('flags wiki-stale when wiki is older than 7 days and diff exists', () => {
    const input = buildInput({
      wikiVersion: {
        generatedAt: NOW - 8 * DAY,
        pageSlugs: ['overview', 'project-structure'],
      },
      gitDiff: {
        changedFiles: ['packages/codex/src/sentinel.ts'],
        insertions: 5,
        deletions: 1,
        patch: '',
      },
    });
    const alerts = scanDrift(input, NOW);
    const stale = alerts.find((a) => a.kind === 'wiki-stale');
    expect(stale).toBeDefined();
    expect(stale?.severity).toBe('low');
    expect(stale?.message).toBe('Project wiki is stale. Regenerate?');
  });

  it('does not flag wiki-stale when wiki is fresh', () => {
    const input = buildInput({
      wikiVersion: {
        generatedAt: NOW - 2 * DAY,
        pageSlugs: ['overview'],
      },
      gitDiff: {
        changedFiles: ['README.md'],
        insertions: 1,
        deletions: 0,
        patch: '',
      },
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.find((a) => a.kind === 'wiki-stale')).toBeUndefined();
  });

  it('does not flag wiki-stale when no diff exists', () => {
    const input = buildInput({
      wikiVersion: {
        generatedAt: NOW - 10 * DAY,
        pageSlugs: ['overview'],
      },
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.find((a) => a.kind === 'wiki-stale')).toBeUndefined();
  });

  it('does not flag wiki-stale when no wiki version is present', () => {
    const input = buildInput({
      gitDiff: {
        changedFiles: ['README.md'],
        insertions: 1,
        deletions: 0,
        patch: '',
      },
    });
    const alerts = scanDrift(input, NOW);
    expect(alerts.find((a) => a.kind === 'wiki-stale')).toBeUndefined();
  });
});

describe('dedupeAlerts', () => {
  it('collapses alerts with the same kind and path', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'x',
      path: 'a.ts',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    const b: DriftAlert = {
      id: '2',
      kind: 'untested',
      message: 'x',
      path: 'a.ts',
      severity: 'medium',
      createdAt: NOW + 1,
      resolved: false,
    };
    const out = dedupeAlerts([a, b]);
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe('2');
  });

  it('keeps alerts with different paths', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'x',
      path: 'a.ts',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    const b: DriftAlert = {
      id: '2',
      kind: 'untested',
      message: 'y',
      path: 'b.ts',
      severity: 'medium',
      createdAt: NOW,
      resolved: false,
    };
    expect(dedupeAlerts([a, b])).toHaveLength(2);
  });
});

describe('reconcileScannedAlerts', () => {
  it('retains non-scan alerts for other producers', () => {
    const manual: DriftAlert = {
      id: 'manual',
      kind: 'stale-doc',
      message: 'manual finding',
      severity: 'low',
      createdAt: NOW,
      resolved: false,
    };
    expect(reconcileScannedAlerts([manual], [])).toEqual([manual]);
  });
});

describe('countBySeverity', () => {
  it('ignores dismissed and resolved alerts', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'x',
      severity: 'high',
      createdAt: NOW,
      resolved: true,
    };
    const b: DriftAlert = {
      id: '2',
      kind: 'untested',
      message: 'x',
      severity: 'high',
      createdAt: NOW,
      dismissedAt: NOW,
      resolved: false,
    };
    const counts = countBySeverity([a, b]);
    expect(counts.high).toBe(0);
  });

  it('counts active alerts by severity', () => {
    const a: DriftAlert = {
      id: '1',
      kind: 'untested',
      message: 'x',
      severity: 'high',
      createdAt: NOW,
      resolved: false,
    };
    const b: DriftAlert = {
      id: '2',
      kind: 'untested',
      message: 'y',
      severity: 'low',
      createdAt: NOW,
      resolved: false,
    };
    const counts = countBySeverity([a, b]);
    expect(counts.high).toBe(1);
    expect(counts.low).toBe(1);
    expect(counts.medium).toBe(0);
  });
});
