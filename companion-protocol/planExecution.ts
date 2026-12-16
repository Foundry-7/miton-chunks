import type { CompanionPlanExecutionChoice } from './projection';

export type PlanExecutionKind = CompanionPlanExecutionChoice['kind'];

export function companionPlanHasStarted(executionPhase: string | null | undefined): boolean {
  return (
    executionPhase !== null &&
    executionPhase !== undefined &&
    executionPhase !== 'review' &&
    executionPhase !== 'awaiting_execution_target'
  );
}

export function suggestedCompanionPlanBranch(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `miton/${slug || 'plan-build'}`;
}

export function companionPlanExecutionChoice(
  kind: PlanExecutionKind,
  branch: string,
): CompanionPlanExecutionChoice | null {
  if (kind === 'currentCheckout') return { kind };
  const trimmedBranch = branch.trim();
  if (!trimmedBranch) return null;
  return { kind, branch: trimmedBranch, initialiseGit: true };
}
