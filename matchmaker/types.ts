/**
 * Matchmaker install audit row (ADR-0162 / Phase 5.28.7).
 *
 * Bounded FIFO log in `chronicleStore.matchmakerInstalls[]` — metadata
 * only, no model weights or paths with user content.
 */

import type { LocalAdapterKind } from './shared-types';

export interface MatchmakerInstallAuditRow {
  readonly id: string;
  readonly modelId: string;
  readonly sourceAdapter: LocalAdapterKind;
  readonly sizeGB: number;
  readonly sha256: string;
  readonly installedAt: number;
  readonly by: 'matchmaker';
}
