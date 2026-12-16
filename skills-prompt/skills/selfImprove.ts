/**
 * Headless skill self-improvement (Phase 5.14.2, ADR-0115).
 *
 * This module is deliberately a policy-and-review runtime rather than a
 * filesystem adapter. The headless workflow host supplies the Aegis scan,
 * Styx decision, edit generator, and SKILL.md writer. Keeping those seams
 * injected means the package cannot accidentally reach the live chat path or
 * acquire a second persistence implementation.
 */

import type { TaskTrajectory } from './skillFromTrajectory';
import { parseFrontmatter } from './frontmatter';

/** The only execution contexts accepted by the learning-loop APIs. */
export type SkillExecutionContext = 'workflow' | 'chat';

/** A compact finding shape shared by injected Aegis implementations. */
export interface SkillSafetyFinding {
  readonly severity: string;
  readonly message: string;
}

/** Result returned by the injected Aegis scanner. */
export interface SkillSafetyResult {
  readonly clean: boolean;
  readonly findings: readonly SkillSafetyFinding[];
}

/** Aegis seam used by the headless host. */
export type SkillSafetyScanner = (
  skillMarkdown: string,
) => SkillSafetyResult | Promise<SkillSafetyResult>;

/** Styx's effective decision for a proposed skill operation. */
export type SkillWritePolicy = 'allow' | 'ask' | 'deny';

/** Operation being checked by the injected Styx seam. */
export type SkillWriteOperation = 'propose' | 'write';

/** Input supplied to Styx for every skill mutation decision. */
export interface SkillWritePolicyRequest {
  readonly context: SkillExecutionContext;
  readonly operation: SkillWriteOperation;
  readonly skillName: string;
}

/** Styx seam used by the headless host. Boolean results support simple test hosts. */
export type SkillWritePolicyCheck = (
  request: SkillWritePolicyRequest,
) => SkillWritePolicy | boolean | Promise<SkillWritePolicy | boolean>;

/** A failed or successful invocation of an existing skill. */
export interface SkillRun {
  readonly skillName: string;
  readonly skillMarkdown: string;
  readonly outcome: 'failed' | 'succeeded';
  readonly error?: string;
  readonly trajectory?: TaskTrajectory;
}

/** Input passed to the host's edit proposer. */
export interface SkillEditGeneratorInput {
  readonly currentSkillMarkdown: string;
  readonly failureReason: string;
  readonly skillName: string;
  readonly trajectory?: TaskTrajectory;
}

/** Edit-generation seam, normally backed by the workflow's LLM node. */
export type SkillEditGenerator = (input: SkillEditGeneratorInput) => string | Promise<string>;

/** Payload passed to the host's explicit SKILL.md writer after confirmation. */
export interface SkillWriteInput {
  readonly proposalId: string;
  readonly skillName: string;
  readonly skillMarkdown: string;
}

/** Filesystem seam; the runtime never receives or constructs an arbitrary path. */
export type SkillWriter = (input: SkillWriteInput) => void | Promise<void>;

/** A reviewable edit waiting for the user to confirm or reject it. */
export interface SkillImprovementProposal {
  readonly id: string;
  readonly context: 'workflow';
  readonly createdAt: number;
  readonly currentSkillMarkdown: string;
  readonly failureReason: string;
  readonly proposedSkillMarkdown: string;
  readonly skillName: string;
  status: 'pending' | 'approved' | 'rejected';
}

export type SkillImprovementResult =
  | { readonly status: 'proposed'; readonly proposal: SkillImprovementProposal }
  | {
      readonly status: 'skipped';
      readonly reason: 'run-succeeded' | 'no-change';
    }
  | {
      readonly status: 'blocked';
      readonly reason: 'workflow-only' | 'aegis' | 'styx' | 'invalid-proposal';
      readonly findings?: readonly SkillSafetyFinding[];
    };

export type SkillImprovementResolution =
  | { readonly status: 'approved'; readonly proposal: SkillImprovementProposal }
  | { readonly status: 'rejected'; readonly proposal: SkillImprovementProposal }
  | {
      readonly status: 'blocked';
      readonly reason: 'aegis' | 'styx';
      readonly proposal: SkillImprovementProposal;
      readonly findings?: readonly SkillSafetyFinding[];
    }
  | { readonly status: 'not-found'; readonly proposalId: string };

export interface SkillSelfImproveOptions {
  /** Must be `workflow`; `chat` is rejected before any generator is called. */
  readonly context: SkillExecutionContext;
  /** Aegis scanner for the complete proposed SKILL.md. */
  readonly scan: SkillSafetyScanner;
  /** Styx policy seam for both proposal and final write. */
  readonly policy: SkillWritePolicyCheck;
  /** Generates a complete SKILL.md, including frontmatter. */
  readonly generateEdit: SkillEditGenerator;
  /** Persists only after `approve()` has completed all safety checks. */
  readonly writeSkill: SkillWriter;
  readonly idFactory?: () => string;
  readonly now?: () => number;
}

export interface SkillSelfImproveRuntime {
  proposeEdit(run: SkillRun): Promise<SkillImprovementResult>;
  approve(proposalId: string): Promise<SkillImprovementResolution>;
  reject(proposalId: string): SkillImprovementResolution;
  getProposal(proposalId: string): SkillImprovementProposal | undefined;
}

let proposalSequence = 0;

function defaultIdFactory(): string {
  proposalSequence += 1;
  return `skill-improvement-${Date.now()}-${proposalSequence}`;
}

function normalisePolicy(policy: SkillWritePolicy | boolean): SkillWritePolicy {
  if (typeof policy === 'boolean') return policy ? 'allow' : 'deny';
  return policy;
}

function validateGeneratedSkill(skillName: string, skillMarkdown: string): boolean {
  const parsed = parseFrontmatter(skillMarkdown);
  return (
    parsed.meta.name === skillName &&
    typeof parsed.meta.description === 'string' &&
    parsed.meta.description.trim().length > 0 &&
    parsed.body.trim().length > 0
  );
}

function failureReason(run: SkillRun): string {
  const error = run.error?.trim();
  return error && error.length > 0 ? error : 'The workflow run failed without an error message.';
}

/** Create the review-gated self-improvement runtime for a headless workflow host. */
export function createSkillSelfImproveRuntime(
  options: SkillSelfImproveOptions,
): SkillSelfImproveRuntime {
  const proposals = new Map<string, SkillImprovementProposal>();
  const now = options.now ?? Date.now;
  const idFactory = options.idFactory ?? defaultIdFactory;

  const proposeEdit = async (run: SkillRun): Promise<SkillImprovementResult> => {
    if (run.outcome === 'succeeded') {
      return { status: 'skipped', reason: 'run-succeeded' };
    }

    // This guard is intentionally before both the LLM seam and the policy
    // seam. A live chat caller cannot use this runtime as an edit backdoor.
    if (options.context !== 'workflow') {
      return { status: 'blocked', reason: 'workflow-only' };
    }

    const proposalPolicy = normalisePolicy(
      await options.policy({
        context: 'workflow',
        operation: 'propose',
        skillName: run.skillName,
      }),
    );
    if (proposalPolicy === 'deny') {
      return { status: 'blocked', reason: 'styx' };
    }

    const proposedSkillMarkdown = await options.generateEdit({
      currentSkillMarkdown: run.skillMarkdown,
      failureReason: failureReason(run),
      skillName: run.skillName,
      trajectory: run.trajectory,
    });

    if (proposedSkillMarkdown.trim() === run.skillMarkdown.trim()) {
      return { status: 'skipped', reason: 'no-change' };
    }
    if (!validateGeneratedSkill(run.skillName, proposedSkillMarkdown)) {
      return { status: 'blocked', reason: 'invalid-proposal' };
    }

    const safety = await options.scan(proposedSkillMarkdown);
    if (!safety.clean) {
      return { status: 'blocked', reason: 'aegis', findings: safety.findings };
    }

    const proposal: SkillImprovementProposal = {
      id: idFactory(),
      context: 'workflow',
      createdAt: now(),
      currentSkillMarkdown: run.skillMarkdown,
      failureReason: failureReason(run),
      proposedSkillMarkdown,
      skillName: run.skillName,
      status: 'pending',
    };
    proposals.set(proposal.id, proposal);
    return { status: 'proposed', proposal };
  };

  const approve = async (proposalId: string): Promise<SkillImprovementResolution> => {
    const proposal = proposals.get(proposalId);
    if (!proposal) return { status: 'not-found', proposalId };
    if (proposal.status !== 'pending') {
      return { status: proposal.status, proposal };
    }

    const writePolicy = normalisePolicy(
      await options.policy({
        context: 'workflow',
        operation: 'write',
        skillName: proposal.skillName,
      }),
    );
    if (writePolicy === 'deny') {
      return { status: 'blocked', reason: 'styx', proposal };
    }

    const safety = await options.scan(proposal.proposedSkillMarkdown);
    if (!safety.clean) {
      return { status: 'blocked', reason: 'aegis', proposal, findings: safety.findings };
    }

    await options.writeSkill({
      proposalId: proposal.id,
      skillName: proposal.skillName,
      skillMarkdown: proposal.proposedSkillMarkdown,
    });
    proposal.status = 'approved';
    return { status: 'approved', proposal };
  };

  const reject = (proposalId: string): SkillImprovementResolution => {
    const proposal = proposals.get(proposalId);
    if (!proposal) return { status: 'not-found', proposalId };
    if (proposal.status === 'pending') proposal.status = 'rejected';
    return { status: 'rejected', proposal };
  };

  return {
    proposeEdit,
    approve,
    reject,
    getProposal: (proposalId) => proposals.get(proposalId),
  };
}

/** Alias matching the learning-loop name used by the workflow host. */
export const skillSelfImprove = createSkillSelfImproveRuntime;
