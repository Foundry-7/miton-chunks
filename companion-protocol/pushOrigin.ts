/**
 * Hosted companion environments (hardcoding follow-up). Each pairs the relay
 * that issues grants with the push broker that accepts them: the push Worker
 * verifies a grant with its own environment's key, so the broker must follow
 * the relay a device actually paired through, never a build profile.
 * `ops/fleet.json` owns the hosts; `scripts/lint-fleet-manifest.mjs` holds this
 * table and the desktop Rust mirror to it.
 */
export const COMPANION_SERVICE_ORIGINS = Object.freeze({
  production: Object.freeze({ relayHost: 'relay.example.com', push: 'https://push.example.com' }),
  staging: Object.freeze({
    relayHost: 'relay-staging.example.com',
    push: 'https://push-staging.example.com',
  }),
});

export type CompanionServiceEnvironment = keyof typeof COMPANION_SERVICE_ORIGINS;

/**
 * The push broker for a paired relay endpoint (`wss://relay.example.com/...`), or
 * `null` when the endpoint is not a Miton relay — such a pairing gets no wake.
 */
export function companionPushOriginForRelay(relayEndpoint: string): string | null {
  let host: string;
  try {
    const url = new URL(relayEndpoint);
    if (url.protocol !== 'wss:') return null;
    host = url.hostname;
  } catch {
    return null;
  }
  for (const service of Object.values(COMPANION_SERVICE_ORIGINS)) {
    if (service.relayHost === host) return service.push;
  }
  return null;
}
