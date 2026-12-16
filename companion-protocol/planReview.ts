import type { CompanionProjectedResource } from './contract';

interface UnknownRecord {
  readonly [key: string]: unknown;
}

export interface CompanionPlanReviewStep {
  readonly key: string;
  readonly title: string;
  readonly status: 'Done' | 'In progress' | 'Next' | 'Needs attention' | null;
}

export interface CompanionPlanReview {
  readonly available: boolean;
  readonly steps: readonly CompanionPlanReviewStep[];
}

/** Return the newest plan for the open conversation, never another session's plan. */
export function activeSessionPlanResource(
  resources: readonly CompanionProjectedResource[] | undefined,
  activeSessionId: string | null,
): CompanionProjectedResource | null {
  if (!resources || !activeSessionId) return null;
  return (
    resources
      .filter((resource) => resource.resource === 'plan')
      .filter((resource) => asRecord(resource.value)?.sessionId === activeSessionId)
      .sort((left, right) => right.updatedAt - left.updatedAt)[0] ?? null
  );
}

function asRecord(value: unknown): UnknownRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function visibleStatus(value: unknown): CompanionPlanReviewStep['status'] {
  const decision = asRecord(value);
  const raw = nonEmptyText(decision?.status ?? decision?.state ?? decision?.decision ?? value);
  if (!raw) return null;
  switch (raw.toLowerCase().replace(/[\s-]+/gu, '_')) {
    case 'approved':
    case 'complete':
    case 'completed':
    case 'done':
    case 'verified':
      return 'Done';
    case 'active':
    case 'in_progress':
    case 'building':
    case 'running':
    case 'verifying':
      return 'In progress';
    case 'pending':
    case 'planned':
    case 'waiting':
      return 'Next';
    case 'blocked':
    case 'paused':
    case 'error':
    case 'failed':
      return 'Needs attention';
    default:
      return null;
  }
}

/** Reads the ordered, user-authored steps from a projected plan without exposing raw state. */
export function readCompanionPlanReview(value: unknown): CompanionPlanReview {
  const envelope = asRecord(value);
  const plan = asRecord(envelope?.state);
  const rawSteps: readonly unknown[] = Array.isArray(plan?.steps) ? plan.steps : [];
  if (rawSteps.length === 0) {
    return { available: false, steps: [] };
  }

  const decisions = asRecord(plan?.decisions);
  const stepStatuses = asRecord(plan?.stepStatuses);
  const steps: CompanionPlanReviewStep[] = [];
  for (const [index, rawStep] of rawSteps.entries()) {
    const step = asRecord(rawStep);
    const id = nonEmptyText(step?.id);
    const title =
      nonEmptyText(step?.title ?? step?.name ?? step?.description ?? step?.text) ??
      (typeof rawStep === 'string' ? nonEmptyText(rawStep) : null);
    if (!title) return { available: false, steps: [] };
    steps.push({
      key: `${id ?? 'step'}-${index}`,
      title,
      status: id ? visibleStatus(stepStatuses?.[id] ?? decisions?.[id]) : null,
    });
  }

  return { available: true, steps };
}

export function hasCompanionPlanReview(
  resources: readonly CompanionProjectedResource[] | undefined,
  planId: string,
): boolean {
  return (
    resources?.some(
      (resource) =>
        resource.resource === 'plan' &&
        resource.id === planId &&
        readCompanionPlanReview(resource.value).available,
    ) ?? false
  );
}
