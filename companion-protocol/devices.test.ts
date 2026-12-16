import { describe, expect, it } from 'vitest';

import { COMPANION_LIMITS, CompanionDeviceRegistry, type CompanionSecretStore } from '../index';

class MemorySecretStore implements CompanionSecretStore {
  readonly values = new Map<string, string>();

  async get(name: string): Promise<string | null> {
    return this.values.get(name) ?? null;
  }

  async set(name: string, value: string): Promise<void> {
    this.values.set(name, value);
  }

  async delete(name: string): Promise<boolean> {
    return this.values.delete(name);
  }
}

function device(id: string) {
  return {
    id,
    name: `Phone ${id}`,
    platform: 'ios' as const,
    publicKey: `public-${id}`,
    capabilities: ['conversation.read', 'conversation.send'] as const,
    pairedAt: 100,
    lastSeenAt: null,
  };
}

describe('CompanionDeviceRegistry', () => {
  it('stores records and per-device secrets through the injected Vault boundary', async () => {
    const vault = new MemorySecretStore();
    const registry = new CompanionDeviceRegistry(vault);

    const secret = 'secret-one'.repeat(4);
    await registry.pair(device('one'), secret);

    expect(await registry.list()).toEqual([
      { ...device('one'), revokedAt: null, networkScope: 'home' },
    ]);
    expect(vault.values.get('miton:companion:device-secret:one')).toBe(secret);
    expect(vault.values.get('miton:companion:devices:v1')).not.toContain(secret);
    await expect(registry.credentials('one')).resolves.toMatchObject({
      device: { id: 'one' },
      sharedSecret: secret,
    });
  });

  it('enforces three active devices and revocation deletes the device secret', async () => {
    const vault = new MemorySecretStore();
    const registry = new CompanionDeviceRegistry(vault);
    for (let index = 0; index < COMPANION_LIMITS.maxPairedDevices; index += 1) {
      await registry.pair(device(`device-${index}`), `secret-${index}`.repeat(4));
    }
    await expect(registry.pair(device('four'), 'secret-four'.repeat(4))).rejects.toThrow(
      'paired-device limit',
    );

    await registry.revoke('device-0', 500);
    expect(vault.values.has('miton:companion:device-secret:device-0')).toBe(false);
    expect((await registry.list()).find((item) => item.id === 'device-0')?.revokedAt).toBe(500);
    await expect(registry.authorise('device-0', 'conversation.read')).resolves.toBe(false);
    await registry.pair(device('four'), 'secret-four'.repeat(4));
  });

  it('fails closed on a malformed Vault record', async () => {
    const vault = new MemorySecretStore();
    vault.values.set('miton:companion:devices:v1', '{"devices":[{"id":7}]}');
    await expect(new CompanionDeviceRegistry(vault).list()).rejects.toThrow(
      'device registry is invalid',
    );
  });

  it('renames, scopes and records presence without exposing the device secret', async () => {
    const vault = new MemorySecretStore();
    const registry = new CompanionDeviceRegistry(vault);
    await registry.pair(device('one'), 'secret-one'.repeat(4));

    await expect(registry.rename('one', 'James’s iPad')).resolves.toBe(true);
    await expect(
      registry.setCapabilities('one', ['conversation.read', 'costs.read']),
    ).resolves.toBe(true);
    await expect(registry.markSeen('one', 900)).resolves.toBe(true);

    expect(await registry.list()).toEqual([
      expect.objectContaining({
        id: 'one',
        name: 'James’s iPad',
        capabilities: ['conversation.read', 'costs.read'],
        lastSeenAt: 900,
      }),
    ]);
    expect(vault.values.get('miton:companion:devices:v1')).not.toContain('secret-one');
  });
  it('starts new pairings home-only and keeps devices paired before scope on Anywhere', async () => {
    const vault = new MemorySecretStore();
    const registry = new CompanionDeviceRegistry(vault);
    await registry.pair(device('new'), 'secret-new'.repeat(4));
    await registry.pair({ ...device('chosen'), networkScope: 'anywhere' }, 'secret-cho'.repeat(4));
    vault.values.set(
      'miton:companion:devices:v1',
      JSON.stringify({
        devices: [
          ...JSON.parse(vault.values.get('miton:companion:devices:v1') ?? '{}').devices,
          { ...device('legacy'), revokedAt: null },
        ],
      }),
    );
    const scopes = Object.fromEntries(
      (await registry.list()).map((record) => [record.id, record.networkScope]),
    );
    expect(scopes).toEqual({ new: 'home', chosen: 'anywhere', legacy: 'anywhere' });

    await expect(registry.setNetworkScope('new', 'anywhere')).resolves.toBe(true);
    expect((await registry.list()).find((record) => record.id === 'new')?.networkScope).toBe(
      'anywhere',
    );
    await expect(registry.setNetworkScope('missing', 'home')).resolves.toBe(false);
  });

  it('fails closed on an unknown network scope', async () => {
    const vault = new MemorySecretStore();
    vault.values.set(
      'miton:companion:devices:v1',
      JSON.stringify({
        devices: [{ ...device('odd'), revokedAt: null, networkScope: 'everywhere' }],
      }),
    );
    await expect(new CompanionDeviceRegistry(vault).list()).rejects.toThrow('invalid');
  });
});
