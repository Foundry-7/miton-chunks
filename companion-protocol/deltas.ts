import type {
  CompanionDelta,
  CompanionDeltaChange,
  CompanionProjectedResource,
  CompanionSnapshot,
} from './contract';

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Computes the delta between two snapshots.
 */
export function computeSnapshotDelta(
  previous: CompanionSnapshot,
  next: CompanionSnapshot,
): CompanionDelta {
  const previousMap = new Map<string, CompanionProjectedResource>(
    previous.resources.map((r) => [`${r.resource}:${r.id}`, r]),
  );
  const nextMap = new Map<string, CompanionProjectedResource>(
    next.resources.map((r) => [`${r.resource}:${r.id}`, r]),
  );

  const changes: CompanionDeltaChange[] = [];

  // Check for upserts (new or modified)
  for (const [key, nextResource] of nextMap.entries()) {
    const prevResource = previousMap.get(key);
    if (!prevResource || prevResource.revision !== nextResource.revision) {
      changes.push({
        operation: 'upsert',
        resource: nextResource,
      });
    }
  }

  // Check for removals
  for (const [key, prevResource] of previousMap.entries()) {
    if (!nextMap.has(key)) {
      changes.push({
        operation: 'remove',
        resource: prevResource,
      });
    }
  }

  return {
    previousCursor: previous.cursor,
    cursor: next.cursor,
    revision: next.revision,
    activeProjectId:
      next.activeProjectId !== previous.activeProjectId ? next.activeProjectId : undefined,
    activeSessionId:
      next.activeSessionId !== previous.activeSessionId ? next.activeSessionId : undefined,
    ...(next.desktopProjectId !== previous.desktopProjectId && next.desktopProjectId !== undefined
      ? { desktopProjectId: next.desktopProjectId }
      : {}),
    ...(next.desktopSessionId !== previous.desktopSessionId && next.desktopSessionId !== undefined
      ? { desktopSessionId: next.desktopSessionId }
      : {}),
    ...(sameValue(previous.capabilities, next.capabilities)
      ? {}
      : { capabilities: next.capabilities ?? null }),
    ...(sameValue(previous.sessionTelemetry, next.sessionTelemetry)
      ? {}
      : { sessionTelemetry: next.sessionTelemetry ?? null }),
    ...(sameValue(previous.projectActivity, next.projectActivity)
      ? {}
      : { projectActivity: next.projectActivity ?? null }),
    ...(sameValue(previous.backgroundRuns, next.backgroundRuns)
      ? {}
      : { backgroundRuns: next.backgroundRuns ?? null }),
    changes,
  };
}

/**
 * Applies a delta to a base snapshot.
 * Throws if delta.previousCursor does not match base.cursor.
 */
export function applySnapshotDelta(
  base: CompanionSnapshot,
  delta: CompanionDelta,
): CompanionSnapshot {
  if (base.cursor !== delta.previousCursor) {
    throw new Error(
      `Cannot apply delta: base cursor (${base.cursor}) does not match delta previousCursor (${delta.previousCursor})`,
    );
  }

  const resourceMap = new Map<string, CompanionProjectedResource>(
    base.resources.map((r) => [`${r.resource}:${r.id}`, r]),
  );

  for (const change of delta.changes) {
    const key = `${change.resource.resource}:${change.resource.id}`;
    if (change.operation === 'upsert') {
      resourceMap.set(key, change.resource);
    } else if (change.operation === 'remove') {
      resourceMap.delete(key);
    }
  }

  return {
    cursor: delta.cursor,
    revision: delta.revision,
    activeProjectId:
      delta.activeProjectId !== undefined ? delta.activeProjectId : base.activeProjectId,
    activeSessionId:
      delta.activeSessionId !== undefined ? delta.activeSessionId : base.activeSessionId,
    ...(delta.desktopProjectId !== undefined
      ? { desktopProjectId: delta.desktopProjectId }
      : base.desktopProjectId !== undefined
        ? { desktopProjectId: base.desktopProjectId }
        : {}),
    ...(delta.desktopSessionId !== undefined
      ? { desktopSessionId: delta.desktopSessionId }
      : base.desktopSessionId !== undefined
        ? { desktopSessionId: base.desktopSessionId }
        : {}),
    ...(base.hostProtocolRange === undefined ? {} : { hostProtocolRange: base.hostProtocolRange }),
    ...(delta.capabilities === undefined
      ? { capabilities: base.capabilities }
      : { capabilities: delta.capabilities ?? undefined }),
    resources: Array.from(resourceMap.values()),
    ...(delta.sessionTelemetry === undefined
      ? { sessionTelemetry: base.sessionTelemetry }
      : { sessionTelemetry: delta.sessionTelemetry ?? undefined }),
    ...(delta.projectActivity === undefined
      ? { projectActivity: base.projectActivity }
      : { projectActivity: delta.projectActivity ?? undefined }),
    ...(delta.backgroundRuns === undefined
      ? { backgroundRuns: base.backgroundRuns }
      : { backgroundRuns: delta.backgroundRuns ?? undefined }),
  };
}
