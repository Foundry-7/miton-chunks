import {
  COMPANION_CAPABILITIES,
  COMPANION_LIMITS,
  COMPANION_PLATFORMS,
  type CompanionCapability,
  type CompanionPlatform,
} from './contract';

function isCompanionPlatform(value: unknown): value is CompanionPlatform {
  return typeof value === 'string' && (COMPANION_PLATFORMS as readonly string[]).includes(value);
}

const DEVICE_RECORDS_KEY = 'miton:companion:devices:v1';
const DEVICE_SECRET_PREFIX = 'miton:companion:device-secret:';

export interface CompanionSecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<boolean>;
}

/**
 * ADR-0367 §3 — where a paired device may connect from. `home` admits only the
 * direct route on the local network; `anywhere` also admits a relay.
 */
export type CompanionNetworkScope = 'home' | 'anywhere';

export const COMPANION_NETWORK_SCOPES = Object.freeze([
  'home',
  'anywhere',
] as const satisfies readonly CompanionNetworkScope[]);

export function isCompanionNetworkScope(value: unknown): value is CompanionNetworkScope {
  return value === 'home' || value === 'anywhere';
}

export interface PairedCompanionDevice {
  readonly id: string;
  readonly name: string;
  readonly platform: CompanionPlatform;
  readonly publicKey: string;
  readonly capabilities: readonly CompanionCapability[];
  readonly pairedAt: number;
  readonly lastSeenAt: number | null;
  readonly revokedAt: number | null;
  readonly networkScope: CompanionNetworkScope;
}

/** A new pairing is home-only unless the person chose Anywhere (ADR-0367 §3). */
export type NewCompanionDevice = Omit<PairedCompanionDevice, 'revokedAt' | 'networkScope'> & {
  readonly networkScope?: CompanionNetworkScope;
};

function boundedString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

function decodeDevice(value: unknown): PairedCompanionDevice | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    !boundedString(record.id) ||
    !boundedString(record.name) ||
    !isCompanionPlatform(record.platform) ||
    !boundedString(record.publicKey) ||
    !Array.isArray(record.capabilities) ||
    !record.capabilities.every(
      (capability): capability is CompanionCapability =>
        typeof capability === 'string' &&
        COMPANION_CAPABILITIES.includes(capability as CompanionCapability),
    ) ||
    typeof record.pairedAt !== 'number' ||
    (record.lastSeenAt !== null && typeof record.lastSeenAt !== 'number') ||
    (record.revokedAt !== null && typeof record.revokedAt !== 'number') ||
    (record.networkScope !== undefined && !isCompanionNetworkScope(record.networkScope))
  ) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    platform: record.platform,
    publicKey: record.publicKey,
    capabilities: [...record.capabilities],
    pairedAt: record.pairedAt,
    lastSeenAt: record.lastSeenAt,
    revokedAt: record.revokedAt,
    // Devices paired before network scope existed keep relay access (owner
    // decision 2026-11-29); only new pairings start home-only.
    networkScope: isCompanionNetworkScope(record.networkScope) ? record.networkScope : 'anywhere',
  };
}

export class CompanionDeviceRegistry {
  constructor(private readonly vault: CompanionSecretStore) {}

  private async read(): Promise<PairedCompanionDevice[]> {
    const raw = await this.vault.get(DEVICE_RECORDS_KEY);
    if (raw === null) return [];
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw) as unknown;
    } catch {
      throw new Error('Companion device registry is invalid');
    }
    if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) {
      throw new Error('Companion device registry is invalid');
    }
    const devices = (decoded as Record<string, unknown>).devices;
    if (!Array.isArray(devices)) throw new Error('Companion device registry is invalid');
    const records = devices.map(decodeDevice);
    if (records.some((record) => record === null)) {
      throw new Error('Companion device registry is invalid');
    }
    return records.filter((record): record is PairedCompanionDevice => record !== null);
  }

  private async write(devices: readonly PairedCompanionDevice[]): Promise<void> {
    await this.vault.set(DEVICE_RECORDS_KEY, JSON.stringify({ devices }));
  }

  async list(): Promise<PairedCompanionDevice[]> {
    return await this.read();
  }

  async pair(device: NewCompanionDevice, sharedSecret: string): Promise<void> {
    if (!boundedString(sharedSecret) || sharedSecret.length < 32) {
      throw new Error('Companion shared secret is invalid');
    }
    const records = await this.read();
    const active = records.filter((record) => record.revokedAt === null && record.id !== device.id);
    if (active.length >= COMPANION_LIMITS.maxPairedDevices) {
      throw new Error('Companion paired-device limit reached');
    }
    const record: PairedCompanionDevice = {
      ...device,
      networkScope: device.networkScope ?? 'home',
      revokedAt: null,
    };
    const next = [...records.filter((item) => item.id !== device.id), record];
    await this.vault.set(`${DEVICE_SECRET_PREFIX}${device.id}`, sharedSecret);
    try {
      await this.write(next);
    } catch (error) {
      await this.vault.delete(`${DEVICE_SECRET_PREFIX}${device.id}`);
      throw error;
    }
  }

  async revoke(deviceId: string, revokedAt: number): Promise<boolean> {
    const records = await this.read();
    const existing = records.find((record) => record.id === deviceId);
    if (!existing || existing.revokedAt !== null) return false;
    await this.vault.delete(`${DEVICE_SECRET_PREFIX}${deviceId}`);
    await this.write(
      records.map((record) => (record.id === deviceId ? { ...record, revokedAt } : record)),
    );
    return true;
  }

  async authorise(deviceId: string, capability: CompanionCapability): Promise<boolean> {
    const records = await this.read();
    const device = records.find((record) => record.id === deviceId);
    if (!device || device.revokedAt !== null) return false;
    return device.capabilities.includes(capability);
  }

  async rename(deviceId: string, name: string): Promise<boolean> {
    const nextName = name.trim();
    if (!boundedString(nextName)) throw new Error('Companion device name is invalid');
    const records = await this.read();
    const existing = records.find((record) => record.id === deviceId);
    if (!existing || existing.revokedAt !== null) return false;
    await this.write(
      records.map((record) => (record.id === deviceId ? { ...record, name: nextName } : record)),
    );
    return true;
  }

  async setCapabilities(
    deviceId: string,
    capabilities: readonly CompanionCapability[],
  ): Promise<boolean> {
    if (
      capabilities.length === 0 ||
      !capabilities.every((capability) => COMPANION_CAPABILITIES.includes(capability))
    ) {
      throw new Error('Companion device capabilities are invalid');
    }
    const unique = [...new Set(capabilities)];
    const records = await this.read();
    const existing = records.find((record) => record.id === deviceId);
    if (!existing || existing.revokedAt !== null) return false;
    await this.write(
      records.map((record) =>
        record.id === deviceId ? { ...record, capabilities: unique } : record,
      ),
    );
    return true;
  }

  async setNetworkScope(deviceId: string, networkScope: CompanionNetworkScope): Promise<boolean> {
    if (!isCompanionNetworkScope(networkScope)) {
      throw new Error('Companion network scope is invalid');
    }
    const records = await this.read();
    const existing = records.find((record) => record.id === deviceId);
    if (!existing || existing.revokedAt !== null) return false;
    await this.write(
      records.map((record) => (record.id === deviceId ? { ...record, networkScope } : record)),
    );
    return true;
  }

  async markSeen(deviceId: string, lastSeenAt: number): Promise<boolean> {
    const records = await this.read();
    const existing = records.find((record) => record.id === deviceId);
    if (!existing || existing.revokedAt !== null) return false;
    await this.write(
      records.map((record) => (record.id === deviceId ? { ...record, lastSeenAt } : record)),
    );
    return true;
  }

  async credentials(
    deviceId: string,
  ): Promise<{ device: PairedCompanionDevice; sharedSecret: string } | null> {
    const records = await this.read();
    const device = records.find((record) => record.id === deviceId);
    if (!device || device.revokedAt !== null) return null;
    const sharedSecret = await this.vault.get(`${DEVICE_SECRET_PREFIX}${deviceId}`);
    if (!sharedSecret) return null;
    return { device, sharedSecret };
  }
}
