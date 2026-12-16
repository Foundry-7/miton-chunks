import { describe, it, expect } from 'vitest';
import { mapDriftToSkill } from './suggest';

describe('mapDriftToSkill', () => {
  it('maps vulnerability drift to audit-dependencies', () => {
    expect(mapDriftToSkill('cve-found')).toBe('audit-dependencies');
    expect(mapDriftToSkill('supply-chain-risk')).toBe('audit-dependencies');
    expect(mapDriftToSkill('dep-drift')).toBe('audit-dependencies');
  });

  it('maps test drift to add-missing-tests', () => {
    expect(mapDriftToSkill('untested')).toBe('add-missing-tests');
    expect(mapDriftToSkill('test-regression')).toBe('add-missing-tests');
  });

  it('maps import/contract drift to update-api-contracts', () => {
    expect(mapDriftToSkill('broken-import')).toBe('update-api-contracts');
    expect(mapDriftToSkill('api-break')).toBe('update-api-contracts');
  });

  it('maps wiki-stale to wiki', () => {
    expect(mapDriftToSkill('wiki-stale')).toBe('wiki');
  });

  it('returns null for unknown drift kinds', () => {
    expect(mapDriftToSkill('stale-doc')).toBeNull();
    expect(mapDriftToSkill('config-drift')).toBeNull();
    expect(mapDriftToSkill('unknown-drift')).toBeNull();
  });
});
