import { describe, expect, it } from 'vitest';
import type { CompanionProjectedResource, CompanionSnapshot } from './contract';
import { applySnapshotDelta, computeSnapshotDelta } from './deltas';

describe('snapshot deltas', () => {
  const resourceA: CompanionProjectedResource = {
    resource: 'session',
    id: 's-1',
    revision: 1,
    updatedAt: 1000,
    value: { title: 'First session' },
  };

  const resourceB: CompanionProjectedResource = {
    resource: 'message',
    id: 'm-1',
    revision: 1,
    updatedAt: 1001,
    value: { text: 'Hello' },
  };

  const resourceBUpdated: CompanionProjectedResource = {
    ...resourceB,
    revision: 2,
    updatedAt: 1002,
    value: { text: 'Hello world' },
  };

  const resourceC: CompanionProjectedResource = {
    resource: 'task',
    id: 't-1',
    revision: 1,
    updatedAt: 1003,
    value: { title: 'Do task' },
  };

  const snapshotInitial: CompanionSnapshot = {
    cursor: 'c-1',
    revision: 1,
    activeProjectId: 'p-1',
    activeSessionId: 's-1',
    resources: [resourceA, resourceB],
  };

  it('computes empty delta when snapshots have identical resources', () => {
    const delta = computeSnapshotDelta(snapshotInitial, {
      ...snapshotInitial,
      cursor: 'c-2',
      revision: 2,
    });

    expect(delta.previousCursor).toBe('c-1');
    expect(delta.cursor).toBe('c-2');
    expect(delta.revision).toBe(2);
    expect(delta.changes).toHaveLength(0);
    expect(delta.activeProjectId).toBeUndefined();
    expect(delta.activeSessionId).toBeUndefined();
  });

  it('detects upserts for added and modified resources', () => {
    const nextSnapshot: CompanionSnapshot = {
      cursor: 'c-2',
      revision: 2,
      activeProjectId: 'p-1',
      activeSessionId: 's-1',
      resources: [resourceA, resourceBUpdated, resourceC],
    };

    const delta = computeSnapshotDelta(snapshotInitial, nextSnapshot);
    expect(delta.changes).toHaveLength(2);

    const upsertB = delta.changes.find(
      (c) => c.resource.resource === 'message' && c.resource.id === 'm-1',
    );
    expect(upsertB).toEqual({
      operation: 'upsert',
      resource: resourceBUpdated,
    });

    const upsertC = delta.changes.find(
      (c) => c.resource.resource === 'task' && c.resource.id === 't-1',
    );
    expect(upsertC).toEqual({
      operation: 'upsert',
      resource: resourceC,
    });
  });

  it('detects removals for dropped resources', () => {
    const nextSnapshot: CompanionSnapshot = {
      cursor: 'c-2',
      revision: 2,
      activeProjectId: 'p-1',
      activeSessionId: 's-1',
      resources: [resourceA],
    };

    const delta = computeSnapshotDelta(snapshotInitial, nextSnapshot);
    expect(delta.changes).toHaveLength(1);
    expect(delta.changes[0]).toEqual({
      operation: 'remove',
      resource: resourceB,
    });
  });

  it('records project and session switches when changed', () => {
    const nextSnapshot: CompanionSnapshot = {
      cursor: 'c-2',
      revision: 2,
      activeProjectId: 'p-2',
      activeSessionId: 's-2',
      resources: [resourceA],
    };

    const delta = computeSnapshotDelta(snapshotInitial, nextSnapshot);
    expect(delta.activeProjectId).toBe('p-2');
    expect(delta.activeSessionId).toBe('s-2');
  });

  it('applies delta accurately to reconstruct target snapshot', () => {
    const targetSnapshot: CompanionSnapshot = {
      cursor: 'c-2',
      revision: 2,
      activeProjectId: 'p-2',
      activeSessionId: 's-2',
      resources: [resourceA, resourceBUpdated, resourceC],
    };

    const delta = computeSnapshotDelta(snapshotInitial, targetSnapshot);
    const reconstructed = applySnapshotDelta(snapshotInitial, delta);

    expect(reconstructed.cursor).toBe(targetSnapshot.cursor);
    expect(reconstructed.revision).toBe(targetSnapshot.revision);
    expect(reconstructed.activeProjectId).toBe(targetSnapshot.activeProjectId);
    expect(reconstructed.activeSessionId).toBe(targetSnapshot.activeSessionId);
    expect(reconstructed.resources).toHaveLength(3);
    expect(reconstructed.resources).toEqual(
      expect.arrayContaining([resourceA, resourceBUpdated, resourceC]),
    );
  });

  it('preserves companion permissions and activity projections through deltas', () => {
    const initial: CompanionSnapshot = {
      ...snapshotInitial,
      capabilities: ['conversation.read', 'questions.answer'],
      sessionTelemetry: {
        sessionId: 's-1',
        models: { selected: 'Example Mid', active: null, lastUsed: null },
        context: { kind: 'estimated', tokens: 2400, window: 32000, percentage: 7.5 },
      },
      projectActivity: {
        projectId: 'p-1',
        sessionId: 's-1',
        progress: {
          goalCount: 1,
          completedGoalCount: 0,
          taskCount: 2,
          completedTaskCount: 1,
          openTaskCount: 1,
        },
        recap: 'A project summary',
        recapUpdatedAt: 1000,
        recapUpdating: false,
        build: null,
      },
    };
    const target: CompanionSnapshot = {
      ...initial,
      cursor: 'c-2',
      revision: 2,
      capabilities: ['conversation.read'],
      sessionTelemetry: {
        ...initial.sessionTelemetry!,
        context: { kind: 'unavailable' },
      },
      projectActivity: { ...initial.projectActivity!, recap: null, recapUpdatedAt: null },
    };

    const delta = computeSnapshotDelta(initial, target);
    const reconstructed = applySnapshotDelta(initial, delta);

    expect(reconstructed.capabilities).toEqual(['conversation.read']);
    expect(reconstructed.sessionTelemetry).toEqual(target.sessionTelemetry);
    expect(reconstructed.projectActivity).toEqual(target.projectActivity);
  });

  it('clears a previous permission or activity projection when the host removes it', () => {
    const initial: CompanionSnapshot = {
      ...snapshotInitial,
      capabilities: ['conversation.read'],
      sessionTelemetry: {
        sessionId: 's-1',
        models: { selected: null, active: null, lastUsed: null },
        context: { kind: 'unavailable' },
      },
    };
    const target: CompanionSnapshot = { ...snapshotInitial, cursor: 'c-2', revision: 2 };
    const reconstructed = applySnapshotDelta(initial, computeSnapshotDelta(initial, target));

    expect(reconstructed.capabilities).toBeUndefined();
    expect(reconstructed.sessionTelemetry).toBeUndefined();
  });

  it('throws when applying delta to snapshot with mismatched cursor', () => {
    const delta = computeSnapshotDelta(snapshotInitial, {
      ...snapshotInitial,
      cursor: 'c-2',
    });

    const foreignSnapshot: CompanionSnapshot = {
      ...snapshotInitial,
      cursor: 'c-unknown',
    };

    expect(() => applySnapshotDelta(foreignSnapshot, delta)).toThrow(/Cannot apply delta/);
  });

  it('computes and applies backgroundRuns through deltas', () => {
    const withRuns: CompanionSnapshot = {
      ...snapshotInitial,
      cursor: 'c-2',
      revision: 2,
      backgroundRuns: [
        {
          id: 'task-1',
          sessionId: 's-1',
          runId: 'run-1',
          command: 'pnpm test',
          state: 'interrupted',
          startedAtMs: 100,
          daemon: false,
          reason: 'Desktop restarted while task was running',
        },
      ],
    };
    const delta = computeSnapshotDelta(snapshotInitial, withRuns);
    expect(delta.backgroundRuns).toHaveLength(1);
    const reconstructed = applySnapshotDelta(snapshotInitial, delta);
    expect(reconstructed.backgroundRuns).toEqual(withRuns.backgroundRuns);
  });
  it('carries where the desktop is and keeps the host range across deltas (ADR-0367 §1)', () => {
    const base: CompanionSnapshot = {
      cursor: 'v-1',
      revision: 1,
      activeProjectId: 'phone-project',
      activeSessionId: 'phone-session',
      desktopProjectId: 'desk-project',
      desktopSessionId: 'desk-session',
      hostProtocolRange: { minimum: 1, maximum: 2 },
      resources: [],
    };
    const next: CompanionSnapshot = {
      ...base,
      cursor: 'v-2',
      revision: 2,
      desktopSessionId: 'desk-2',
    };
    const delta = computeSnapshotDelta(base, next);
    expect(delta.desktopSessionId).toBe('desk-2');
    expect(delta).not.toHaveProperty('desktopProjectId');
    expect(applySnapshotDelta(base, delta)).toMatchObject({
      activeSessionId: 'phone-session',
      desktopProjectId: 'desk-project',
      desktopSessionId: 'desk-2',
      hostProtocolRange: { minimum: 1, maximum: 2 },
    });
  });
});
