/**
 * Machine fingerprint for the Matchmaker benchmark cache (ADR-0233 Part A, A.4).
 *
 * A benchmark result is only valid for the machine it was measured on, so the
 * cache key includes a fingerprint of the hardware profile. This is a cache
 * discriminator, not a security boundary — it only needs to change when the
 * memory/CPU/GPU class changes enough that a stale throughput number would
 * mislead the fit score. Aggregate capability fields only; nothing identifying.
 */

import type { HardwareProfile } from './shared-types';

export function machineFingerprint(hardware: HardwareProfile): string {
  const platform =
    typeof globalThis.navigator !== 'undefined'
      ? (globalThis.navigator.platform ?? 'unknown')
      : 'unknown';
  return [
    hardware.cpuCores,
    hardware.deviceMemoryGB,
    hardware.gpuTier,
    hardware.vramGB ?? 0,
    hardware.machineClass ?? 'unclassified',
    hardware.operatingSystem ?? 'unknown-os',
    hardware.cpuArchitecture ?? 'unknown-cpu',
    hardware.gpuVendor ?? 'unknown-gpu',
    platform,
  ].join('-');
}
