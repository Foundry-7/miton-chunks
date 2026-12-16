import type { RoutingDecision, TaskCategory } from './shared-types';

export interface SkillUsageSignal {
  readonly skillId: string;
  readonly sessionId: string;
  readonly routingDecision: RoutingDecision;
  readonly preferredModel?: string;
  readonly preferredCategory?: TaskCategory;
  readonly timestamp: string;
}

export interface SkillUsageSignalMetadata {
  readonly preferredModel?: string;
  readonly category?: TaskCategory;
}

export function emitSkillUsageSignal(
  skillId: string,
  sessionId: string,
  routingDecision: RoutingDecision,
  metadata?: SkillUsageSignalMetadata,
): SkillUsageSignal {
  if (skillId.trim().length === 0) {
    throw new Error('skillId must not be empty');
  }
  if (sessionId.trim().length === 0) {
    throw new Error('sessionId must not be empty');
  }
  return {
    skillId,
    sessionId,
    routingDecision,
    preferredModel: metadata?.preferredModel,
    preferredCategory: metadata?.category,
    timestamp: new Date().toISOString(),
  };
}
