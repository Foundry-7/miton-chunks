import { describe, it, expect } from 'vitest';
import type { HardwareProfile } from './shared-types';
import { machineFingerprint } from './machineFingerprint';

const BASE: HardwareProfile = {
  cpuCores: 8,
  deviceMemoryGB: 16,
  gpuTier: 'integrated',
};

describe('machineFingerprint', () => {
  it('is stable for identical hardware', () => {
    expect(machineFingerprint(BASE)).toBe(machineFingerprint({ ...BASE }));
  });

  it('changes when memory, cores, or GPU class change', () => {
    const base = machineFingerprint(BASE);
    expect(machineFingerprint({ ...BASE, deviceMemoryGB: 32 })).not.toBe(base);
    expect(machineFingerprint({ ...BASE, cpuCores: 12 })).not.toBe(base);
    expect(machineFingerprint({ ...BASE, gpuTier: 'discrete', vramGB: 24 })).not.toBe(base);
  });

  it('changes when the machine class is classified', () => {
    // A stale benchmark taken before the OS probe classified the machine must
    // not be reused once the class is known.
    expect(machineFingerprint({ ...BASE, machineClass: 'unified' })).not.toBe(
      machineFingerprint(BASE),
    );
  });
});
