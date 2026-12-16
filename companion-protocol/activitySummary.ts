import type { CompanionGoalSummary, CompanionTaskSummary } from './projection';
import type {
  CompanionProjectProgress,
  CompanionProjectedResource,
  CompanionSnapshot,
  CompanionSessionTelemetry,
} from './contract';

export interface ActivityTelemetryCopy {
  readonly selectedModel: string;
  readonly activeModel: string;
  readonly lastUsedModel: string;
  readonly context: string;
}

export interface ActivityTaskGroup {
  readonly goalId: string;
  readonly title: string;
  readonly status: string;
  readonly openTasks: readonly CompanionTaskSummary[];
  readonly completedTasks: readonly CompanionTaskSummary[];
}

function modelLine(model: string | null | undefined, missing: string): string {
  return model?.trim() ? model : missing;
}

function tokenCount(value: number): string {
  return new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 }).format(value);
}

/** Limit displayed cost to three decimals without hiding very small spend. */
export function formatAggregateCostUsd(value: number): string {
  if (!Number.isFinite(value)) return 'Unavailable';
  const magnitude = Math.abs(value);
  if (magnitude === 0) return 'US$0.00';
  if (magnitude < 0.0005) {
    return `${value < 0 ? '-' : ''}<US$0.001`;
  }
  return `US$${new Intl.NumberFormat('en-AU', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(value)}`;
}

export function activityTelemetryCopy(
  telemetry: CompanionSessionTelemetry | null | undefined,
): ActivityTelemetryCopy {
  if (!telemetry) {
    return {
      selectedModel: 'Unavailable in this sync.',
      activeModel: 'No active model was reported.',
      lastUsedModel: 'Unavailable in this sync.',
      context: 'Context usage is unavailable in this snapshot.',
    };
  }
  const context =
    telemetry.context.kind === 'unavailable'
      ? 'Context usage is unavailable.'
      : `${telemetry.context.kind === 'reported' ? 'Reported' : 'Estimated'} · ${tokenCount(telemetry.context.tokens)} of ${tokenCount(telemetry.context.window)} tokens (${telemetry.context.percentage}%).`;
  return {
    selectedModel: modelLine(telemetry.models.selected, 'No model is selected.'),
    activeModel: modelLine(telemetry.models.active, 'No model is running.'),
    lastUsedModel: modelLine(telemetry.models.lastUsed, 'No response model is recorded.'),
    context,
  };
}

export function projectProgressCopy(progress: CompanionProjectProgress): string {
  if (progress.goalCount === 0 && progress.taskCount === 0) {
    return 'There are no goals or tasks recorded for this project yet.';
  }
  const goalCopy =
    progress.goalCount === 0
      ? ''
      : `${progress.completedGoalCount} of ${progress.goalCount} ${progress.goalCount === 1 ? 'goal' : 'goals'} complete`;
  const taskCopy =
    progress.taskCount === 0
      ? ''
      : `${progress.completedTaskCount} of ${progress.taskCount} ${progress.taskCount === 1 ? 'task' : 'tasks'} complete`;
  if (!goalCopy) return `${taskCopy}.`;
  if (!taskCopy) return `${goalCopy}.`;
  return `${goalCopy}; ${taskCopy}.`;
}

export function formatSummaryUpdatedAt(at: number, locale?: string): string {
  return `Updated ${new Date(at).toLocaleTimeString(locale, {
    hour: 'numeric',
    minute: '2-digit',
  })}`;
}

export function formatElapsedDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${remainder}s`;
  return `${remainder}s`;
}

function taskIsComplete(task: CompanionTaskSummary): boolean {
  return task.completed === true || ['complete', 'completed', 'done'].includes(task.status);
}

export function groupActivityTasks(
  goals: readonly CompanionGoalSummary[],
  tasks: readonly CompanionTaskSummary[],
): readonly ActivityTaskGroup[] {
  const groups = goals.map((goal) => {
    const titleMatches = goals.filter((candidate) => candidate.title === goal.title);
    const matches = tasks.filter((task) =>
      task.milestoneId !== null
        ? task.milestoneId === goal.id
        : titleMatches.length === 1 && task.milestoneTitle === goal.title,
    );
    const openTasks = matches
      .filter((task) => !taskIsComplete(task))
      .sort(
        (left, right) => Number(right.status === 'running') - Number(left.status === 'running'),
      );
    const completedTasks = matches.filter(taskIsComplete);
    return {
      goalId: goal.id,
      title: goal.title,
      status: goal.status,
      openTasks,
      completedTasks,
    };
  });
  const assignedIds = new Set(
    groups.flatMap((group) => [...group.openTasks, ...group.completedTasks].map((task) => task.id)),
  );
  const unassigned = tasks.filter((task) => !assignedIds.has(task.id));
  if (unassigned.length > 0) {
    groups.push({
      goalId: 'unassigned',
      title: 'Other tasks',
      status: 'open',
      openTasks: unassigned.filter((task) => !taskIsComplete(task)),
      completedTasks: unassigned.filter(taskIsComplete),
    });
  }
  return groups;
}

/** Keep Activity actions scoped to the project and session shown in its header. */
export function belongsToCurrentActivity(
  resource: CompanionProjectedResource,
  snapshot: CompanionSnapshot,
): boolean {
  if (snapshot.activeProjectId === null) return false;
  const value =
    typeof resource.value === 'object' && resource.value !== null && !Array.isArray(resource.value)
      ? (resource.value as Record<string, unknown>)
      : {};
  switch (resource.resource) {
    case 'attention':
      return (
        snapshot.activeSessionId !== null &&
        value.projectId === snapshot.activeProjectId &&
        value.chronicleId === snapshot.activeSessionId
      );
    case 'plan':
      return snapshot.activeSessionId !== null && value.sessionId === snapshot.activeSessionId;
    case 'run':
      return value.projectId === snapshot.activeProjectId;
    case 'cost':
      return resource.id === snapshot.activeProjectId;
    default:
      return false;
  }
}
