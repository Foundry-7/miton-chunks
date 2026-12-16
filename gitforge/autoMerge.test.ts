import { describe, expect, it } from 'vitest';
import { decideAutoMerge } from './autoMerge';

const READY = {
  optedIn: true,
  prState: 'open' as const,
  checksStarted: true,
  method: 'SQUASH' as const,
};

describe('decideAutoMerge (ADR-0348)', () => {
  it('enqueues an opted-in open pull request once its checks have started', () => {
    expect(decideAutoMerge(READY)).toEqual({ action: 'enqueue', method: 'SQUASH' });
  });

  it('is off by default: a repo without an explicit opt-in never enqueues', () => {
    expect(decideAutoMerge({ ...READY, optedIn: false })).toEqual({
      action: 'refuse',
      reason: 'not-opted-in',
    });
  });

  it('refuses drafts, closed and merged pull requests', () => {
    expect(decideAutoMerge({ ...READY, prState: 'draft' })).toEqual({
      action: 'refuse',
      reason: 'pr-not-open',
    });
    expect(decideAutoMerge({ ...READY, prState: 'closed' })).toEqual({
      action: 'refuse',
      reason: 'pr-not-open',
    });
    expect(decideAutoMerge({ ...READY, prState: 'merged' })).toEqual({
      action: 'refuse',
      reason: 'pr-not-open',
    });
  });

  it('waits until the checks have started before enqueuing', () => {
    expect(decideAutoMerge({ ...READY, checksStarted: false })).toEqual({
      action: 'refuse',
      reason: 'checks-not-started',
    });
  });

  it('checks the opt-in before anything else, so a disabled repo gives one clear reason', () => {
    expect(
      decideAutoMerge({ ...READY, optedIn: false, prState: 'merged', checksStarted: false }),
    ).toEqual({ action: 'refuse', reason: 'not-opted-in' });
  });
});
