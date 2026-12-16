/**
 * Pathfinder entry point for the shared provider-router identity policy.
 * Keeping this import path preserves focused package consumers while
 * catalogue/discovery and CLI code use the same implementation.
 */
export { isRouterModel } from './shared-types';
export type { RouterModelIdentity } from './shared-types';
