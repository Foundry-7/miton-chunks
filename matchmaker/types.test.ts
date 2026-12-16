import { describe, it, expect } from 'vitest';
import type { MatchmakerInstallAuditRow } from './types';

describe('MatchmakerInstallAuditRow', () => {
  it('accepts the closed audit shape', () => {
    const row: MatchmakerInstallAuditRow = {
      id: 'mm-install-1',
      modelId: 'llama3.1:8b',
      sourceAdapter: 'ollama',
      sizeGB: 4.8,
      sha256: 'sha256:abc',
      installedAt: 1_700_000_000_000,
      by: 'matchmaker',
    };
    expect(row.by).toBe('matchmaker');
    expect(row.sourceAdapter).toBe('ollama');
  });
});
