/**
 * Map a Sentinel drift alert kind to a global skill suggestion identifier.
 *
 * @param driftKind - The kind of drift alert detected.
 * @returns The skill shortcut name, or null if no mapping exists.
 */
export function mapDriftToSkill(driftKind: string): string | null {
  switch (driftKind) {
    case 'cve-found':
    case 'supply-chain-risk':
    case 'dep-drift':
      return 'audit-dependencies';
    case 'untested':
    case 'test-regression':
      return 'add-missing-tests';
    case 'broken-import':
    case 'api-break':
      return 'update-api-contracts';
    case 'wiki-stale':
      return 'wiki';
    default:
      return null;
  }
}
