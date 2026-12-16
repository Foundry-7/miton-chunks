import type { RoutingProfile } from './shared-types';

export const ROUTING_PROFILES: readonly RoutingProfile[] = [
  {
    position: 0,
    label: 'Economy',
    weightQuality: 0.2,
    weightCost: 0.65,
    weightSpeed: 0.15,
    preferLocal: true,
    preferReasoning: false,
  },
  {
    position: 1,
    label: 'Cheapest',
    weightQuality: 0.1,
    weightCost: 0.85,
    weightSpeed: 0.05,
    preferLocal: true,
    preferReasoning: false,
  },
  {
    position: 2,
    label: 'Balanced',
    weightQuality: 0.5,
    weightCost: 0.3,
    weightSpeed: 0.2,
    preferLocal: false,
    preferReasoning: false,
  },
  {
    position: 3,
    label: 'Premium',
    weightQuality: 0.75,
    weightCost: 0.05,
    weightSpeed: 0.2,
    preferLocal: false,
    preferReasoning: true,
  },
  {
    position: 4,
    label: 'Max',
    weightQuality: 0.9,
    weightCost: 0.0,
    weightSpeed: 0.1,
    preferLocal: false,
    preferReasoning: true,
  },
];

export function getRoutingProfile(position: number): RoutingProfile {
  const found = ROUTING_PROFILES.find((p) => p.position === position);
  if (found === undefined) {
    throw new Error(`Unknown routing profile position: ${position}. Valid: 0-4.`);
  }
  return found;
}

export const CATEGORY_QUALITY_KEY: Record<
  string,
  'code' | 'reasoning' | 'speed' | 'instructionFollowing'
> = {
  simple_chat: 'speed',
  code_generation: 'code',
  code_review: 'code',
  debugging: 'reasoning',
  planning: 'reasoning',
  architecture_decision: 'reasoning',
  data_analysis: 'reasoning',
  creative_writing: 'instructionFollowing',
  research: 'instructionFollowing',
};

export function getQualityWeight(
  category: string,
): 'code' | 'reasoning' | 'speed' | 'instructionFollowing' {
  const found = CATEGORY_QUALITY_KEY[category];
  if (found === undefined) {
    return 'instructionFollowing';
  }
  return found;
}
