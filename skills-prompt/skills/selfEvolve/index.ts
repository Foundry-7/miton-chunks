/**
 * Chat-session skill self-evolution (Phase 5.14.5, ADR-0162).
 *
 * This is a sibling to the workflow-only 5.14.2 runtime. A chat caller must
 * pass the global opt-in and current execution mode on every proposal. Aegis
 * is blocking, usefulness is two-axis, drafts are filesystem-backed, and a
 * registry write is paired with a Chronicle audit row.
 */

import type { ExecutionMode } from '../shared-types';
import type { SkillRegistry } from '../registry';
import {
  extractProcedureCandidate,
  type ProcedureCandidate,
  type ProcedureSynthesiser,
  type SelfEvolutionSession,
} from './extractor';
import {
  confidenceAegis,
  confidenceUsefulness,
  mergeAegisSummaries,
  type AegisConfidenceResult,
  type AegisSummary,
  type SelfEvolutionAttachment,
  type SkillUsefulnessEvidence,
} from './confidence';
import type {
  AutoRegisteredSkillAuditRow,
  AutoRegisteredSkillAuditStore,
  SelfEvolutionDraftReason,
  SkillDraft,
  SkillDraftStore,
} from './store';

export type {
  AegisConfidenceResult,
  AegisSummary,
  SelfEvolutionAttachment,
  SkillUsefulnessEvidence,
  UsefulnessConfidenceResult,
} from './confidence';
export { confidenceAegis, confidenceUsefulness } from './confidence';
export {
  DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD,
  assessSelfEvolutionSession,
  extractProcedureCandidate,
  renderProcedureSkill,
  sanitiseSessionForSynthesis,
} from './extractor';
export type {
  ProcedureCandidate,
  ProcedureExtractionOptions,
  ProcedureExtractionResult,
  ProcedureSynthesisInput,
  ProcedureSynthesiser,
  SelfEvolutionMessage,
  SelfEvolutionMessageRole,
  SelfEvolutionSession,
  SelfEvolutionSessionMetrics,
} from './extractor';
export {
  DEFAULT_SELF_EVOLUTION_DRAFT_DIRECTORY,
  createMemoryAutoRegisteredSkillAuditStore,
  createMemorySkillDraftStore,
  createSkillDraftStore,
} from './store';
export type {
  AutoRegisteredSkillAuditRow,
  AutoRegisteredSkillAuditStore,
  SelfEvolutionDraftReason,
  SkillDraft,
  SkillDraftFileSystem,
  SkillDraftStore,
} from './store';

export type SelfEvolutionContext = 'chat' | 'workflow';
export type SelfEvolutionEgressOperation = 'skill-procedure-extraction';
export type WithEgressAccounting = <T>(
  operation: SelfEvolutionEgressOperation,
  action: () => Promise<T>,
) => Promise<T>;
export type SelfEvolutionIdFactory = (prefix: string) => string;

export interface SelfEvolutionRuntimeOptions {
  readonly context: SelfEvolutionContext;
  /** Workspace key for registry and audit isolation. */
  readonly workspacePath: string;
  readonly registry: SkillRegistry;
  readonly drafts: SkillDraftStore;
  readonly audit: AutoRegisteredSkillAuditStore;
  readonly synthesise: ProcedureSynthesiser;
  /** The desktop host supplies the existing Egress Ledger wrapper. */
  readonly withEgressAccounting: WithEgressAccounting;
  readonly dailyCap?: number;
  readonly now?: () => number;
  readonly idFactory?: SelfEvolutionIdFactory;
}

export interface ProposeFromSessionOptions {
  readonly enabled: boolean;
  readonly sessionMode: ExecutionMode;
  readonly explicitModeOptIn?: boolean;
  readonly usefulnessEvidence: readonly SkillUsefulnessEvidence[];
  readonly attachments?: readonly SelfEvolutionAttachment[];
}

export type SelfEvolutionProposalResult =
  | {
      readonly status: 'auto-registered';
      readonly candidate: ProcedureCandidate;
      readonly audit: AutoRegisteredSkillAuditRow;
    }
  | {
      readonly status: 'drafted';
      readonly reason: SelfEvolutionDraftReason;
      readonly draft: SkillDraft;
    }
  | {
      readonly status: 'skipped';
      readonly reason:
        | 'disabled'
        | 'mode-off'
        | 'mode-opt-in-required'
        | 'session-failed'
        | 'below-threshold'
        | 'no-procedure';
    }
  | {
      readonly status: 'blocked';
      readonly reason: 'workflow-only' | 'workspace-mismatch' | 'aegis-source' | 'invalid-proposal';
      readonly aegisSummary?: AegisSummary;
    };

export type DraftApprovalResult =
  | { readonly status: 'approved'; readonly audit: AutoRegisteredSkillAuditRow }
  | {
      readonly status: 'blocked';
      readonly reason: 'not-found' | 'aegis' | 'name-conflict' | 'daily-cap';
      readonly draft?: SkillDraft;
      readonly aegisSummary?: AegisSummary;
    };

export type DraftRejectionResult =
  | { readonly status: 'rejected'; readonly draft: SkillDraft }
  | { readonly status: 'not-found'; readonly draftId: string };

export type AutoRegisteredRevokeResult =
  | { readonly status: 'revoked'; readonly audit: AutoRegisteredSkillAuditRow }
  | { readonly status: 'not-found'; readonly auditId: string };

export interface SkillSelfEvolutionRuntime {
  proposeFromSession(
    session: SelfEvolutionSession,
    options: ProposeFromSessionOptions,
  ): Promise<SelfEvolutionProposalResult>;
  approveDraft(draftId: string): Promise<DraftApprovalResult>;
  rejectDraft(draftId: string): Promise<DraftRejectionResult>;
  listAutoRegistered(): Promise<readonly AutoRegisteredSkillAuditRow[]>;
  revokeAutoRegistered(auditId: string): Promise<AutoRegisteredRevokeResult>;
}

function defaultIdFactory(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.();
  return `${prefix}-${random ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
}

function today(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

function normaliseDailyCap(cap: number | undefined): number {
  if (cap === undefined || !Number.isFinite(cap)) return 5;
  return Math.max(0, Math.floor(cap));
}

function modeAllowed(mode: ExecutionMode, explicitModeOptIn: boolean): boolean {
  if (mode === 'chat') return false;
  if (mode === 'plan' || mode === 'confirm') return explicitModeOptIn;
  return mode === 'autoedit' || mode === 'fullaccess';
}

function hasNonPiiSignal(summary: AegisSummary): boolean {
  return Object.keys(summary.byCategory).some((category) => !category.startsWith('pii:'));
}

function addSourceRedaction(
  candidate: AegisConfidenceResult,
  source: AegisConfidenceResult,
): AegisConfidenceResult {
  if (!source.tags.includes('G0 redaction tripped')) return candidate;
  const sourceSummary: AegisSummary = {
    signalCount: 1,
    byCategory: { 'pii:source-session': 1 },
  };
  return {
    ...candidate,
    confidenceAegis: 1,
    clean: false,
    summary: mergeAegisSummaries(candidate.summary, sourceSummary),
    tags: [...new Set([...candidate.tags, 'G0 redaction tripped'])],
  };
}

function draftTags(safety: AegisConfidenceResult, reason: SelfEvolutionDraftReason): string[] {
  return [
    ...new Set([...safety.tags, reason === 'usefulness' ? 'usefulness below threshold' : reason]),
  ];
}

export function createSkillSelfEvolutionRuntime(
  options: SelfEvolutionRuntimeOptions,
): SkillSelfEvolutionRuntime {
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? defaultIdFactory;
  const dailyCap = normaliseDailyCap(options.dailyCap);

  async function listWorkspaceAudits(): Promise<AutoRegisteredSkillAuditRow[]> {
    const rows = await options.audit.list();
    return rows.filter((row) => row.workspacePath === options.workspacePath);
  }

  /**
   * Serialises registration. The nonce is `max(existing) + 1` read across an
   * `await`, so two proposals resolving concurrently would otherwise compute
   * the same value and the audit's ordering key would stop being unique. The
   * daily-cap count has the same read-then-write shape.
   */
  let registrationChain: Promise<unknown> = Promise.resolve();
  function serialise<T>(action: () => Promise<T>): Promise<T> {
    const next = registrationChain.then(action, action);
    registrationChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function registerSkill(
    draft: SkillDraft,
    enforceDailyCap: boolean,
    /**
     * Whether `draft` is in the draft store. The auto-register path builds one
     * in memory and never `put`s it, so removing it would be a delete of an id
     * that was never written — and a store that throws on an unknown id would
     * roll back a registration that had succeeded.
     */
    draftIsStored: boolean,
  ): Promise<DraftApprovalResult> {
    const safety = confidenceAegis(draft.skillMarkdown);
    if (!safety.clean) {
      return {
        status: 'blocked',
        reason: 'aegis',
        draft,
        aegisSummary: safety.summary,
      };
    }
    if (options.registry.has(draft.skillName)) {
      return { status: 'blocked', reason: 'name-conflict', draft };
    }
    const existing = await listWorkspaceAudits();
    if (
      enforceDailyCap &&
      existing.filter((row) => today(row.registeredAt) === today(now())).length >= dailyCap
    ) {
      return { status: 'blocked', reason: 'daily-cap', draft };
    }

    const skill = options.registry.loadFromMarkdown(draft.skillMarkdown, undefined, {
      source: 'user',
    });
    const audit: AutoRegisteredSkillAuditRow = {
      id: idFactory('skill-auto'),
      name: skill.meta.name,
      workspacePath: draft.workspacePath,
      registeredAt: now(),
      confidenceAegis: safety.confidenceAegis,
      confidenceUsefulness: draft.confidenceUsefulness,
      aegisSummary: safety.summary,
      nonce: existing.reduce((maximum, row) => Math.max(maximum, row.nonce), 0) + 1,
    };
    let auditAppended = false;
    try {
      await options.audit.append(audit);
      auditAppended = true;
      if (draftIsStored) await options.drafts.remove(draft.id);
    } catch (error) {
      options.registry.unregister(skill.meta.name);
      if (auditAppended) await options.audit.remove(audit.id);
      throw error;
    }
    return { status: 'approved', audit };
  }

  const proposeFromSession = async (
    session: SelfEvolutionSession,
    proposalOptions: ProposeFromSessionOptions,
  ): Promise<SelfEvolutionProposalResult> => {
    if (options.context !== 'chat') return { status: 'blocked', reason: 'workflow-only' };
    if (session.workspacePath !== options.workspacePath) {
      return { status: 'blocked', reason: 'workspace-mismatch' };
    }
    if (!proposalOptions.enabled) return { status: 'skipped', reason: 'disabled' };
    if (!modeAllowed(proposalOptions.sessionMode, proposalOptions.explicitModeOptIn === true)) {
      return {
        status: 'skipped',
        reason:
          proposalOptions.sessionMode === 'plan' || proposalOptions.sessionMode === 'confirm'
            ? 'mode-opt-in-required'
            : 'mode-off',
      };
    }
    if (session.outcome !== 'succeeded') return { status: 'skipped', reason: 'session-failed' };

    const sourceText = session.messages.map((message) => message.content).join('\n');
    const sourceSafety = confidenceAegis(sourceText, proposalOptions.attachments);
    if (hasNonPiiSignal(sourceSafety.summary)) {
      return {
        status: 'blocked',
        reason: 'aegis-source',
        aegisSummary: sourceSafety.summary,
      };
    }

    const extraction = await options.withEgressAccounting('skill-procedure-extraction', () =>
      extractProcedureCandidate(session, {
        synthesise: options.synthesise,
      }),
    );
    if (extraction.status === 'skipped') return extraction;
    if (extraction.status === 'blocked') return extraction;

    const candidate = extraction.candidate;
    const usefulness = confidenceUsefulness(proposalOptions.usefulnessEvidence);
    const safety = addSourceRedaction(
      confidenceAegis(candidate.skillMarkdown, proposalOptions.attachments),
      sourceSafety,
    );
    const g0Tripped = safety.tags.includes('G0 redaction tripped');
    const confidenceUsefulnessScore = g0Tripped ? 0 : usefulness.confidenceUsefulness;
    const usefulnessEligible = !g0Tripped && usefulness.eligible;
    const audits = await listWorkspaceAudits();
    const registeredToday = audits.filter((row) => today(row.registeredAt) === today(now())).length;
    const canAutoRegister =
      safety.confidenceAegis === 0 &&
      usefulnessEligible &&
      registeredToday < dailyCap &&
      !options.registry.has(candidate.skillName);

    if (canAutoRegister) {
      const draft: SkillDraft = {
        id: idFactory('skill-draft'),
        workspacePath: candidate.workspacePath,
        sessionId: candidate.sessionId,
        skillName: candidate.skillName,
        skillMarkdown: candidate.skillMarkdown,
        createdAt: now(),
        confidenceAegis: safety.confidenceAegis,
        confidenceUsefulness: confidenceUsefulnessScore,
        aegisSummary: safety.summary,
        tags: [],
        reason: 'usefulness',
      };
      const registration = await serialise(() => registerSkill(draft, true, false));
      if (registration.status !== 'approved') {
        throw new Error(`Auto-register failed: ${registration.reason}`);
      }
      return { status: 'auto-registered', candidate, audit: registration.audit };
    }

    // Reaching here means `canAutoRegister` was false, so exactly one of these
    // four is why. `'usefulness'` is the residual: the three named causes each
    // have their own branch above it.
    const reason: SelfEvolutionDraftReason =
      safety.confidenceAegis !== 0
        ? 'aegis'
        : options.registry.has(candidate.skillName)
          ? 'name-conflict'
          : registeredToday >= dailyCap
            ? 'daily-cap'
            : 'usefulness';
    const draft: SkillDraft = {
      id: idFactory('skill-draft'),
      workspacePath: candidate.workspacePath,
      sessionId: candidate.sessionId,
      skillName: candidate.skillName,
      skillMarkdown: safety.redactedMarkdown,
      createdAt: now(),
      confidenceAegis: safety.confidenceAegis,
      confidenceUsefulness: confidenceUsefulnessScore,
      aegisSummary: safety.summary,
      tags: draftTags(safety, reason),
      reason,
    };
    await options.drafts.put(draft);
    return { status: 'drafted', reason, draft };
  };

  const approveDraft = async (draftId: string): Promise<DraftApprovalResult> => {
    const draft = await options.drafts.get(draftId);
    if (!draft) return { status: 'blocked', reason: 'not-found' };
    if (draft.workspacePath !== options.workspacePath) {
      return { status: 'blocked', reason: 'not-found' };
    }
    return serialise(() => registerSkill(draft, false, true));
  };

  const rejectDraft = async (draftId: string): Promise<DraftRejectionResult> => {
    const draft = await options.drafts.get(draftId);
    if (!draft) return { status: 'not-found', draftId };
    if (draft.workspacePath !== options.workspacePath) return { status: 'not-found', draftId };
    await options.drafts.remove(draftId);
    return { status: 'rejected', draft };
  };

  const listAutoRegistered = async (): Promise<readonly AutoRegisteredSkillAuditRow[]> =>
    listWorkspaceAudits();

  const revokeAutoRegistered = async (auditId: string): Promise<AutoRegisteredRevokeResult> => {
    const rows = await listWorkspaceAudits();
    const audit = rows.find((row) => row.id === auditId);
    if (!audit) return { status: 'not-found', auditId };
    const skill = options.registry.get(audit.name);
    options.registry.unregister(audit.name);
    try {
      await options.audit.remove(auditId);
    } catch (error) {
      if (skill) options.registry.register(skill, { source: 'user' });
      throw error;
    }
    return { status: 'revoked', audit };
  };

  return {
    proposeFromSession,
    approveDraft,
    rejectDraft,
    listAutoRegistered,
    revokeAutoRegistered,
  };
}

export function proposeFromSession(
  runtime: SkillSelfEvolutionRuntime,
  session: SelfEvolutionSession,
  options: ProposeFromSessionOptions,
): Promise<SelfEvolutionProposalResult> {
  return runtime.proposeFromSession(session, options);
}

export function approveDraft(
  runtime: SkillSelfEvolutionRuntime,
  draftId: string,
): Promise<DraftApprovalResult> {
  return runtime.approveDraft(draftId);
}

export function rejectDraft(
  runtime: SkillSelfEvolutionRuntime,
  draftId: string,
): Promise<DraftRejectionResult> {
  return runtime.rejectDraft(draftId);
}

export function listAutoRegistered(
  runtime: SkillSelfEvolutionRuntime,
): Promise<readonly AutoRegisteredSkillAuditRow[]> {
  return runtime.listAutoRegistered();
}

export function revokeAutoRegistered(
  runtime: SkillSelfEvolutionRuntime,
  auditId: string,
): Promise<AutoRegisteredRevokeResult> {
  return runtime.revokeAutoRegistered(auditId);
}
