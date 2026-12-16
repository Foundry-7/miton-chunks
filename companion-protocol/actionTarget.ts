import type { CompanionProjectedResource, CompanionSnapshot } from './contract';

function stableValue(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'undefined';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableValue).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableValue(nested)}`).join(',')}}`;
}

/**
 * Keep a protected action attached to the reviewed project, conversation and item.
 * Snapshot revisions advance for unrelated chat activity, so compare the target's
 * content and update time instead of blocking on the global revision counter.
 */
export function protectedActionSnapshotIsCurrent(
  reviewed: CompanionSnapshot,
  current: CompanionSnapshot | null,
  resource: CompanionProjectedResource,
): boolean {
  if (
    !current ||
    current.activeProjectId !== reviewed.activeProjectId ||
    current.activeSessionId !== reviewed.activeSessionId
  ) {
    return false;
  }

  const reviewedResource = reviewed.resources.find(
    (candidate) => candidate.resource === resource.resource && candidate.id === resource.id,
  );
  const currentResource = current.resources.find(
    (candidate) => candidate.resource === resource.resource && candidate.id === resource.id,
  );
  return Boolean(
    reviewedResource &&
    currentResource &&
    reviewedResource.updatedAt === resource.updatedAt &&
    currentResource.updatedAt === reviewedResource.updatedAt &&
    stableValue(reviewedResource.value) === stableValue(resource.value) &&
    stableValue(currentResource.value) === stableValue(reviewedResource.value),
  );
}
