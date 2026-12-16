/**
 * Two-axis confidence for Phase 5.14.5 (ADR-0162).
 *
 * The Aegis axis is intentionally binary: zero means a clean scan and any
 * signal is non-zero. Raw findings never enter drafts or audit rows; the host
 * may route them to `aegisStore` through its own scan bridge.
 */

import {
  detectInjection,
  findPii,
  redactPii,
  scanMultiModalAttachment,
  type MultiModalFinding,
} from '../aegis-shim';

export interface SelfEvolutionAttachment {
  readonly bytes?: ArrayBuffer | Uint8Array;
  readonly filename?: string;
  readonly text?: string;
}

export interface AegisSummary {
  readonly signalCount: number;
  readonly byCategory: Readonly<Record<string, number>>;
}

export interface AegisConfidenceResult {
  readonly confidenceAegis: number;
  readonly clean: boolean;
  readonly redactedMarkdown: string;
  readonly summary: AegisSummary;
  readonly tags: readonly string[];
}

export interface SkillUsefulnessEvidence {
  readonly sessionId: string;
  readonly outcome: 'succeeded' | 'failed';
  readonly useCase: string;
  readonly schemaMatches: boolean;
}

export interface UsefulnessConfidenceResult {
  readonly confidenceUsefulness: number;
  readonly eligible: boolean;
  readonly successfulInvocationCount: number;
  readonly distinctUseCaseCount: number;
  readonly schemaMismatchCount: number;
}

export const DEFAULT_USEFULNESS_THRESHOLD = 0.7;

function increment(counts: Record<string, number>, category: string, amount = 1): void {
  counts[category] = (counts[category] ?? 0) + amount;
}

function summaryFromSignals(
  piiCategories: readonly string[],
  injectionCount: number,
  multimodalFindings: readonly MultiModalFinding[],
): AegisSummary {
  const byCategory: Record<string, number> = {};
  for (const category of piiCategories) increment(byCategory, `pii:${category}`);
  if (injectionCount > 0) increment(byCategory, 'injection', injectionCount);
  for (const finding of multimodalFindings) increment(byCategory, `multimodal:${finding.category}`);
  return {
    signalCount: Object.values(byCategory).reduce((total, count) => total + count, 0),
    byCategory,
  };
}

/** Scan a candidate through the text, injection, G0 PII, and attachment gates. */
export function confidenceAegis(
  markdown: string,
  attachments: readonly SelfEvolutionAttachment[] = [],
): AegisConfidenceResult {
  const pii = findPii(markdown);
  const redacted = redactPii(markdown);
  const injection = detectInjection(markdown, 'user-prompt');
  const multimodalFindings = attachments.flatMap(
    (attachment) => scanMultiModalAttachment(attachment).findings,
  );
  const summary = summaryFromSignals(
    pii.map((redaction) => redaction.category),
    injection.findings.length,
    multimodalFindings,
  );
  const tags: string[] = [];
  if (pii.length > 0) tags.push('G0 redaction tripped');
  if (injection.findings.length > 0) tags.push('Aegis injection signal');
  if (multimodalFindings.length > 0) tags.push('Aegis multimodal signal');

  return {
    confidenceAegis: summary.signalCount === 0 ? 0 : 1,
    clean: summary.signalCount === 0,
    redactedMarkdown: redacted.text,
    summary,
    tags,
  };
}

/**
 * Deterministic usefulness rubric: two successful sessions, one distinct use
 * case, and no schema mismatch are all required for the 0.7 threshold.
 */
export function confidenceUsefulness(
  evidence: readonly SkillUsefulnessEvidence[],
): UsefulnessConfidenceResult {
  const successfulSessionIds = new Set(
    evidence.filter((item) => item.outcome === 'succeeded').map((item) => item.sessionId),
  );
  const useCases = new Set(
    evidence
      .filter((item) => item.outcome === 'succeeded' && item.useCase.trim().length > 0)
      .map((item) => item.useCase.trim().toLowerCase()),
  );
  const schemaMismatchCount = evidence.filter(
    (item) => item.outcome === 'succeeded' && !item.schemaMatches,
  ).length;
  const successfulInvocationCount = successfulSessionIds.size;
  const distinctUseCaseCount = useCases.size;
  const cleanSchema = schemaMismatchCount === 0;
  const confidenceUsefulness = cleanSchema
    ? Math.min(successfulInvocationCount / 2, 1) * 0.5 +
      Math.min(distinctUseCaseCount, 1) * 0.3 +
      (successfulInvocationCount >= 2 && distinctUseCaseCount >= 1 ? 0.2 : 0)
    : 0;

  return {
    confidenceUsefulness,
    eligible:
      cleanSchema &&
      successfulInvocationCount >= 2 &&
      distinctUseCaseCount >= 1 &&
      confidenceUsefulness >= DEFAULT_USEFULNESS_THRESHOLD,
    successfulInvocationCount,
    distinctUseCaseCount,
    schemaMismatchCount,
  };
}

export function mergeAegisSummaries(first: AegisSummary, second: AegisSummary): AegisSummary {
  const byCategory: Record<string, number> = { ...first.byCategory };
  for (const [category, count] of Object.entries(second.byCategory)) {
    increment(byCategory, category, count);
  }
  return {
    signalCount: first.signalCount + second.signalCount,
    byCategory,
  };
}
