// Re-export shim: Miton's @miton/pathfinder barrel, rewired to the
// auto-routing chunk in this repo (extracted Dec 2026). Copy both
// folders together, or point these at your own routing core.
export { buildPublicScoreSnapshots } from '../auto-routing/publicScores';
export { computeSessionMix } from '../auto-routing/adaptive';
export { estimateQualityScores } from '../auto-routing/scoring';
export { getRoutingProfile, ROUTING_PROFILES } from '../auto-routing/data/scoring-weights';
export { recommendRoutingProfile } from '../auto-routing/recommend';
export { route, routeWithFallback } from '../auto-routing/routing';
export { RouteCache } from '../auto-routing/routeCache';
export { MODELS_SEED } from '../auto-routing/data/index';
export { seedToProfile } from '../auto-routing/merge';
export { computeHealth } from '../auto-routing/health';
export type { RoutingDecision } from '../auto-routing/shared-types';
export type { PublicScoreObservation } from '../auto-routing/publicScores';
