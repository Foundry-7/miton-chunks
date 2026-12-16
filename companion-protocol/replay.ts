import { COMPANION_LIMITS } from './contract';

export type CompanionReplayDecision = 'accepted' | 'duplicate' | 'stale';

export class CompanionReplayWindow {
  private highest = -1;
  private readonly observed = new Set<number>();

  constructor(private readonly windowSize: number = COMPANION_LIMITS.replayWindow) {
    if (!Number.isSafeInteger(windowSize) || windowSize < 1) {
      throw new Error('Replay window must be a positive integer');
    }
  }

  observe(sequence: number): CompanionReplayDecision {
    if (!Number.isSafeInteger(sequence) || sequence < 0) return 'stale';
    if (this.observed.has(sequence)) return 'duplicate';
    if (this.highest >= 0 && this.highest - sequence >= this.windowSize) return 'stale';
    this.observed.add(sequence);
    if (sequence > this.highest) this.highest = sequence;
    const minimum = this.highest - this.windowSize + 1;
    for (const seen of this.observed) {
      if (seen < minimum) this.observed.delete(seen);
    }
    return 'accepted';
  }
}

export class CompanionCursor {
  private revision = 0;

  current(): string {
    return `c${this.revision.toString(36)}`;
  }

  advance(): { previousCursor: string; cursor: string; revision: number } {
    const previousCursor = this.current();
    this.revision += 1;
    return { previousCursor, cursor: this.current(), revision: this.revision };
  }
}
