/**
 * Opt-in GitHub auto-merge decision (ADR-0348, P2 build).
 *
 * Merging stays human unless a repo has been explicitly opted in. The check
 * order is fixed so a disabled repo always reports `not-opted-in`, whatever the
 * pull request looks like. Pure: the adapter performs the mutation.
 */
import type { PrState } from './types';

export type AutoMergeMethod = 'MERGE' | 'SQUASH' | 'REBASE';

export type AutoMergeRefusal = 'not-opted-in' | 'pr-not-open' | 'checks-not-started';

export interface AutoMergeRequest {
  readonly optedIn: boolean;
  readonly prState: PrState;
  readonly checksStarted: boolean;
  readonly method: AutoMergeMethod;
}

export type AutoMergeDecision =
  | { readonly action: 'enqueue'; readonly method: AutoMergeMethod }
  | { readonly action: 'refuse'; readonly reason: AutoMergeRefusal };

export function decideAutoMerge(request: AutoMergeRequest): AutoMergeDecision {
  if (!request.optedIn) return { action: 'refuse', reason: 'not-opted-in' };
  if (request.prState !== 'open') return { action: 'refuse', reason: 'pr-not-open' };
  if (!request.checksStarted) return { action: 'refuse', reason: 'checks-not-started' };
  return { action: 'enqueue', method: request.method };
}
