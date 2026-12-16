import { describe, it, expect } from 'vitest';
import {
  applyComplete,
  applyMode,
  applyTaskToggle,
  buildDaemonPrompt,
  canStart,
  completeTask,
  createMilestone,
  createTask,
  isOverdue,
  nextActionable,
  progressOf,
  reconcileStatus,
  startTask,
} from './moirai';
import type { Milestone } from './types';

const NOW = 1_700_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

function ms(overrides: Partial<Milestone> & { title: string }): Milestone {
  return createMilestone(overrides);
}

describe('createMilestone', () => {
  it('fills in defaults', () => {
    const m = ms({ title: 'Phase 5' });
    expect(m.status).toBe('pending');
    expect(m.mode).toBe('suggest');
    expect(m.blockedBy).toEqual([]);
    expect(m.tasks).toEqual([]);
    expect(typeof m.id).toBe('string');
  });
});

describe('createTask', () => {
  it('associates the task with its milestone', () => {
    const m = ms({ title: 'Phase 5' });
    const t = createTask({ title: 'Write tests', milestoneId: m.id });
    expect(t.completed).toBe(false);
    expect(t.milestoneId).toBe(m.id);
  });
});

describe('progressOf', () => {
  it('returns 0 for an empty milestone', () => {
    const m = ms({ title: 'x' });
    expect(progressOf(m)).toBe(0);
  });

  it('returns 1 for an empty milestone marked completed', () => {
    const m = ms({ title: 'x', status: 'completed' });
    expect(progressOf(m)).toBe(1);
  });

  it('returns the task completion ratio', () => {
    const m = ms({
      title: 'x',
      tasks: [
        { id: 'a', title: 'a', completed: true, milestoneId: 'm', status: 'idle' },
        { id: 'b', title: 'b', completed: false, milestoneId: 'm', status: 'idle' },
      ],
    });
    expect(progressOf(m)).toBe(0.5);
  });
});

describe('canStart', () => {
  it('returns true with no blockers', () => {
    expect(canStart(ms({ title: 'a' }), [])).toBe(true);
  });

  it('returns true when all blockers are completed', () => {
    const a = ms({ title: 'a', status: 'completed' });
    const b = ms({ title: 'b', blockedBy: [a.id] });
    expect(canStart(b, [a, b])).toBe(true);
  });

  it('returns false when a blocker is not completed', () => {
    const a = ms({ title: 'a', status: 'active' });
    const b = ms({ title: 'b', blockedBy: [a.id] });
    expect(canStart(b, [a, b])).toBe(false);
  });
});

describe('isOverdue', () => {
  it('returns false when no target date is set', () => {
    expect(isOverdue(ms({ title: 'x' }), NOW)).toBe(false);
  });

  it('returns true when past target with no completion', () => {
    const m = ms({ title: 'x', targetDate: NOW - DAY });
    expect(isOverdue(m, NOW)).toBe(true);
  });

  it('returns false when completed even if past target', () => {
    const m = ms({ title: 'x', targetDate: NOW - DAY, status: 'completed' });
    expect(isOverdue(m, NOW)).toBe(false);
  });
});

describe('applyTaskToggle', () => {
  it('toggles the matched task', () => {
    const m = ms({
      title: 'x',
      tasks: [{ id: 'a', title: 'a', completed: false, milestoneId: 'm', status: 'idle' }],
    });
    const next = applyTaskToggle(m, 'a', true);
    expect(next.tasks[0]?.completed).toBe(true);
  });

  it('leaves other tasks alone', () => {
    const m = ms({
      title: 'x',
      tasks: [
        { id: 'a', title: 'a', completed: false, milestoneId: 'm', status: 'idle' },
        { id: 'b', title: 'b', completed: false, milestoneId: 'm', status: 'idle' },
      ],
    });
    const next = applyTaskToggle(m, 'a', true);
    expect(next.tasks[1]?.completed).toBe(false);
  });
});

describe('applyMode', () => {
  it('updates the mode', () => {
    const m = ms({ title: 'x' });
    const next = applyMode(m, 'auto');
    expect(next.mode).toBe('auto');
  });
});

describe('applyComplete', () => {
  it('marks completed and stamps completedAt', () => {
    const m = ms({ title: 'x' });
    const next = applyComplete(m, true, NOW);
    expect(next.status).toBe('completed');
    expect(next.completedAt).toBe(NOW);
  });

  it('reverts to active and clears completedAt', () => {
    const m = ms({ title: 'x', status: 'completed', completedAt: NOW });
    const next = applyComplete(m, false, NOW);
    expect(next.status).toBe('active');
    expect(next.completedAt).toBeUndefined();
  });
});

describe('nextActionable', () => {
  it('returns null when nothing is ready', () => {
    const a = ms({ title: 'a', blockedBy: ['nonexistent-id'] });
    const b = ms({ title: 'b', blockedBy: [a.id] });
    expect(nextActionable([a, b])).toBeNull();
  });

  it('prefers an in-progress milestone over a fresh one', () => {
    const fresh = ms({ title: 'fresh' });
    const inProgress = ms({
      title: 'active',
      tasks: [{ id: 't', title: 't', completed: true, milestoneId: 'm', status: 'idle' }],
    });
    const next = nextActionable([fresh, inProgress]);
    expect(next?.title).toBe('active');
  });

  it('skips completed milestones', () => {
    const done = ms({ title: 'done', status: 'completed' });
    const fresh = ms({ title: 'fresh' });
    const next = nextActionable([done, fresh]);
    expect(next?.title).toBe('fresh');
  });
});

describe('reconcileStatus', () => {
  it('marks blocked when blockers are not done', () => {
    const a = ms({ title: 'a' });
    const b = ms({ title: 'b', blockedBy: [a.id] });
    expect(reconcileStatus(b, [a, b], NOW).status).toBe('blocked');
  });

  it('marks completed when all tasks are done', () => {
    const m = ms({
      title: 'x',
      tasks: [{ id: 't', title: 't', completed: true, milestoneId: 'm', status: 'idle' }],
    });
    expect(reconcileStatus(m, [m], NOW).status).toBe('completed');
  });
});

describe('buildDaemonPrompt', () => {
  it('includes the title and open tasks', () => {
    const m = ms({
      title: 'Phase 5',
      description: 'Build project intelligence.',
      tasks: [
        { id: 'a', title: 'Author spec', completed: false, milestoneId: 'm', status: 'idle' },
        { id: 'b', title: 'Implement engine', completed: false, milestoneId: 'm', status: 'idle' },
      ],
    });
    const prompt = buildDaemonPrompt(m);
    expect(prompt).toContain('Phase 5');
    expect(prompt).toContain('Build project intelligence.');
    expect(prompt).toContain('Author spec');
    expect(prompt).toContain('Implement engine');
  });
});

describe('startTask', () => {
  it('sets status to running and records startedAt', () => {
    const m = ms({
      title: 'Start test',
      tasks: [{ id: 't1', title: 'Task 1', completed: false, milestoneId: 'ms', status: 'idle' }],
    });
    const result = startTask(m, 't1', NOW);
    expect(result.tasks[0]?.status).toBe('running');
    expect(result.tasks[0]?.startedAt).toBe(NOW);
    expect(result.tasks[0]?.completed).toBe(false);
  });

  it('does not modify other tasks', () => {
    const m = ms({
      title: 'Start test',
      tasks: [
        { id: 't1', title: 'Task 1', completed: false, milestoneId: 'ms', status: 'idle' },
        { id: 't2', title: 'Task 2', completed: false, milestoneId: 'ms', status: 'idle' },
      ],
    });
    const result = startTask(m, 't1', NOW);
    expect(result.tasks[1]?.status).toBe('idle');
    expect(result.tasks[1]?.startedAt).toBeUndefined();
  });
});

describe('completeTask', () => {
  it('sets status to completed and records completedAt', () => {
    const m = ms({
      title: 'Complete test',
      tasks: [
        {
          id: 't1',
          title: 'Task 1',
          completed: false,
          milestoneId: 'ms',
          status: 'running',
          startedAt: NOW - 1000,
        },
      ],
    });
    const result = completeTask(m, 't1', NOW);
    expect(result.tasks[0]?.status).toBe('completed');
    expect(result.tasks[0]?.completed).toBe(true);
    expect(result.tasks[0]?.completedAt).toBe(NOW);
  });

  it('does not modify other tasks', () => {
    const m = ms({
      title: 'Complete test',
      tasks: [
        {
          id: 't1',
          title: 'Task 1',
          completed: false,
          milestoneId: 'ms',
          status: 'running',
          startedAt: NOW - 1000,
        },
        {
          id: 't2',
          title: 'Task 2',
          completed: false,
          milestoneId: 'ms',
          status: 'running',
          startedAt: NOW - 500,
        },
      ],
    });
    const result = completeTask(m, 't1', NOW);
    expect(result.tasks[1]?.status).toBe('running');
    expect(result.tasks[1]?.completed).toBe(false);
    expect(result.tasks[1]?.completedAt).toBeUndefined();
  });
});

describe('createTask', () => {
  it('creates a task with idle status', () => {
    const task = createTask({ title: 'New task', milestoneId: 'ms-1' });
    expect(task.status).toBe('idle');
    expect(task.completed).toBe(false);
    expect(task.title).toBe('New task');
    expect(task.milestoneId).toBe('ms-1');
    expect(typeof task.id).toBe('string');
  });
});
