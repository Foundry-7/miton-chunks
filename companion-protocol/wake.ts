import type { CompanionWakePayload } from './contract';

export function decodeCompanionWakePayload(value: unknown, now = Date.now()): CompanionWakePayload {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Wake payload is invalid');
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.wakeId !== 'string' ||
    record.wakeId.length < 8 ||
    typeof record.deviceId !== 'string' ||
    record.deviceId.length < 8 ||
    typeof record.collapseKey !== 'string' ||
    record.collapseKey.length < 1 ||
    record.collapseKey.length > 64 ||
    typeof record.expiry !== 'number' ||
    record.expiry <= now ||
    record.expiry > now + 3_600_000 ||
    Object.keys(record).some(
      (key) => !['wakeId', 'deviceId', 'collapseKey', 'expiry'].includes(key),
    )
  ) {
    throw new Error('Wake payload is invalid');
  }
  return {
    wakeId: record.wakeId,
    deviceId: record.deviceId,
    collapseKey: record.collapseKey,
    expiry: record.expiry,
  };
}
