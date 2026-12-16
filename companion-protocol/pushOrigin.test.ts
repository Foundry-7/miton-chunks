import { describe, expect, it } from 'vitest';
import { COMPANION_SERVICE_ORIGINS, companionPushOriginForRelay } from './pushOrigin';

describe('companionPushOriginForRelay', () => {
  it('follows the relay a device paired through', () => {
    expect(companionPushOriginForRelay('wss://relay.example.com/v1/relay/server-1')).toBe(
      COMPANION_SERVICE_ORIGINS.production.push,
    );
    expect(companionPushOriginForRelay('wss://relay-staging.example.com/v1/relay/server-1')).toBe(
      'https://push-staging.example.com',
    );
  });

  it('gives no broker for a personal relay, an insecure URL or garbage', () => {
    expect(companionPushOriginForRelay('wss://relay.example.com/v1/relay')).toBeNull();
    expect(companionPushOriginForRelay('ws://relay.example.com/v1/relay')).toBeNull();
    expect(companionPushOriginForRelay('not a url')).toBeNull();
  });
});
