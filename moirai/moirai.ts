/**
 * Codex — Moirai engine.
 *
 * Pure milestone and task engine. The store layer wires `auto` mode to
 * `spawnSubagent` from `@miton/subagent`; the engine itself never imports
 * anything except types.
 *
 * Three execution modes (per ADR 0009 §5.2):
 *   - `auto`    — ready tasks automatically spawn a subagent
 *   - `prompt`  — ready tasks show a one-click suggestion chip
 *   - `suggest` — ready tasks are visible only in the Codex sidebar
 */

import type { Milestone, MilestoneMode, Task, TaskStatus } from './types';

let counter = 0;

/** Generates a stable, sortable, human-debuggable id. */
export function newMilestoneId(): string {
  counter += 1;
  return `ms-${Date.now()}-${counter}`;
}

export function newTaskId(): string {
  counter += 1;
  return `task-${Date.now()}-${counter}`;
}

export function createMilestone(
  input: Partial<Omit<Milestone, 'tasks'>> & {
    title: string;
    tasks?: Array<Partial<Task> & Pick<Task, 'id' | 'title' | 'milestoneId'>>;
  },
): Milestone {
  const id = input.id ?? newMilestoneId();
  const rawTasks = input.tasks ?? [];
  const tasks: Task[] = rawTasks.map((t) => ({
    ...t,
    completed: t.completed ?? false,
    status: (t.status as TaskStatus) ?? ('idle' as TaskStatus),
  }));
  return {
    id,
    title: input.title,
    description: input.description ?? '',
    status: input.status ?? 'pending',
    mode: input.mode ?? 'suggest',
    blockedBy: input.blockedBy ?? [],
    tasks,
    createdAt: input.createdAt ?? Date.now(),
    completedAt: input.completedAt,
    targetDate: input.targetDate,
  };
}

export function createTask(input: { title: string; milestoneId: string }): Task {
  return {
    id: newTaskId(),
    title: input.title,
    completed: false,
    milestoneId: input.milestoneId,
    status: 'idle',
  };
}

/** Task completion ratio in [0, 1]. Empty milestones return 0. */
export function progressOf(m: Milestone): number {
  if (m.tasks.length === 0) return m.status === 'completed' ? 1 : 0;
  const done = m.tasks.filter((t) => t.completed).length;
  return done / m.tasks.length;
}

/**
 * True if every milestone referenced in `blockedBy` is `completed`.
 * Empty `blockedBy` always returns true.
 */
export function canStart(m: Milestone, all: Milestone[]): boolean {
  if (m.blockedBy.length === 0) return true;
  const byId = new Map(all.map((x) => [x.id, x]));
  return m.blockedBy.every((id) => byId.get(id)?.status === 'completed');
}

export function isOverdue(m: Milestone, now: number): boolean {
  if (!m.targetDate) return false;
  if (m.status === 'completed') return false;
  return now > m.targetDate;
}

/** Pure: returns a new milestone with one task toggled. */
export function applyTaskToggle(m: Milestone, taskId: string, done: boolean): Milestone {
  const tasks = m.tasks.map((t) => (t.id === taskId ? { ...t, completed: done } : t));
  return { ...m, tasks };
}

/** Pure: returns a new milestone with one task marked as running. */
export function startTask(m: Milestone, taskId: string, now: number): Milestone {
  const tasks = m.tasks.map((t) =>
    t.id === taskId ? { ...t, startedAt: now, status: 'running' as TaskStatus } : t,
  );
  return { ...m, tasks };
}

/** Pure: returns a new milestone with one task marked as completed. */
export function completeTask(m: Milestone, taskId: string, now: number): Milestone {
  const tasks = m.tasks.map((t) =>
    t.id === taskId
      ? { ...t, completed: true, completedAt: now, status: 'completed' as TaskStatus }
      : t,
  );
  return { ...m, tasks };
}

/** Pure: returns a new milestone with a different execution mode. */
export function applyMode(m: Milestone, mode: MilestoneMode): Milestone {
  return { ...m, mode };
}

/** Pure: returns a new milestone marked completed (or back to active). */
export function applyComplete(m: Milestone, done: boolean, now: number): Milestone {
  return done
    ? { ...m, status: 'completed', completedAt: now }
    : { ...m, status: 'active', completedAt: undefined };
}

/**
 * Pick the next milestone the user (or the auto-executor) should focus on.
 * Prefers: (1) active, ready, with progress < 1; (2) pending, ready, with
 * at least one task; (3) anything ready. Returns null if nothing is ready.
 */
export function nextActionable(all: Milestone[]): Milestone | null {
  const ready = all.filter((m) => canStart(m, all) && m.status !== 'completed');
  if (ready.length === 0) return null;
  const sorted = [...ready].sort((a, b) => {
    const aProgress = progressOf(a);
    const bProgress = progressOf(b);
    if (aProgress > 0 && bProgress === 0) return -1;
    if (bProgress > 0 && aProgress === 0) return 1;
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return a.createdAt - b.createdAt;
  });
  return sorted[0] ?? null;
}

/** Recomputes `status` based on the current task state and `blockedBy`. */
export function reconcileStatus(m: Milestone, all: Milestone[], now: number): Milestone {
  if (m.status === 'completed') return m;
  if (!canStart(m, all)) {
    return { ...m, status: 'blocked' };
  }
  const progress = progressOf(m);
  if (progress >= 1) {
    return { ...m, status: 'completed', completedAt: m.completedAt ?? now };
  }
  return { ...m, status: m.tasks.length > 0 ? 'active' : 'pending' };
}

/**
 * Synthesises the prompt text used by the subagent executor when `mode === "auto"`.
 * Includes the milestone title, description, and the first three open tasks.
 */
export function buildDaemonPrompt(m: Milestone): string {
  const open = m.tasks.filter((t) => !t.completed).slice(0, 3);
  const taskList =
    open.length === 0
      ? '- (no open tasks — milestone will be auto-closed)'
      : open.map((t) => `- ${t.title}`).join('\n');
  return [
    `Milestone: ${m.title}`,
    m.description ? `Goal: ${m.description}` : '',
    '',
    'Open tasks:',
    taskList,
    '',
    'Complete the work, then report what changed.',
  ]
    .filter((s) => s !== '')
    .join('\n');
}
