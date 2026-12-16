/**
 * Trajectory-to-skill extraction (Phase 5.14.2, ADR-0115).
 *
 * Extraction produces a reviewable proposal only. It never registers or
 * writes a skill. The workflow host owns the user-confirmation step and must
 * provide the same Aegis and Styx seams as the self-improvement runtime.
 */

import type {
  SkillExecutionContext,
  SkillSafetyFinding,
  SkillSafetyResult,
  SkillSafetyScanner,
  SkillWritePolicy,
  SkillWritePolicyCheck,
} from './selfImprove';
import { parseFrontmatter } from './frontmatter';

export type {
  SkillExecutionContext,
  SkillSafetyFinding,
  SkillSafetyResult,
  SkillSafetyScanner,
  SkillWritePolicy,
  SkillWritePolicyCheck,
} from './selfImprove';

export type TrajectoryStepKind = 'assistant' | 'tool' | 'user' | 'system' | 'result';

/** A summarised event from a headless workflow trajectory. */
export interface TrajectoryStep {
  readonly kind: TrajectoryStepKind;
  readonly summary: string;
  readonly toolName?: string;
  readonly success?: boolean;
  readonly tokens?: number;
}

/** The aggregate input captured by the workflow host after a successful task. */
export interface TaskTrajectory {
  readonly task: string;
  readonly outcome: 'succeeded' | 'failed';
  readonly steps: readonly TrajectoryStep[];
  readonly totalTokens?: number;
}

export interface TrajectoryComplexityThreshold {
  readonly minimumSteps: number;
  readonly minimumToolCalls: number;
  readonly minimumSuccessfulSteps: number;
}

export const DEFAULT_TRAJECTORY_COMPLEXITY_THRESHOLD: TrajectoryComplexityThreshold = {
  minimumSteps: 3,
  minimumToolCalls: 1,
  minimumSuccessfulSteps: 2,
};

export interface TrajectoryComplexityMetrics {
  readonly stepCount: number;
  readonly toolCallCount: number;
  readonly distinctToolCount: number;
  readonly successfulStepCount: number;
  readonly totalTokens: number;
}

export interface TrajectoryComplexityAssessment {
  readonly complex: boolean;
  readonly metrics: TrajectoryComplexityMetrics;
}

export interface SkillTrajectoryProposal {
  readonly id: string;
  readonly context: 'workflow';
  readonly createdAt: number;
  readonly metrics: TrajectoryComplexityMetrics;
  readonly skillName: string;
  readonly skillMarkdown: string;
  readonly status: 'pending';
  readonly task: string;
}

export type SkillTrajectoryResult =
  | { readonly status: 'proposed'; readonly proposal: SkillTrajectoryProposal }
  | {
      readonly status: 'skipped';
      readonly reason: 'below-complexity-threshold' | 'trajectory-failed';
    }
  | {
      readonly status: 'blocked';
      readonly reason: 'workflow-only' | 'aegis' | 'styx' | 'invalid-proposal';
      readonly findings?: readonly SkillSafetyFinding[];
    };

export interface TrajectorySynthesisInput {
  readonly metrics: TrajectoryComplexityMetrics;
  readonly skillName: string;
  readonly task: string;
  readonly trajectory: TaskTrajectory;
}

export interface SkillFromTrajectoryOptions {
  /** Must be `workflow`; chat trajectories are rejected. */
  readonly context: SkillExecutionContext;
  readonly scan: SkillSafetyScanner;
  readonly policy: SkillWritePolicyCheck;
  readonly synthesise?: (input: TrajectorySynthesisInput) => string | Promise<string>;
  readonly idFactory?: () => string;
  readonly now?: () => number;
  readonly threshold?: TrajectoryComplexityThreshold;
}

let proposalSequence = 0;

function defaultIdFactory(): string {
  proposalSequence += 1;
  return `skill-trajectory-${Date.now()}-${proposalSequence}`;
}

function normalisePolicy(policy: SkillWritePolicy | boolean): SkillWritePolicy {
  if (typeof policy === 'boolean') return policy ? 'allow' : 'deny';
  return policy;
}

function safeSingleLine(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/---/g, '')
    .trim();
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'workflow-skill';
}

function describeStep(step: TrajectoryStep): string {
  const summary = step.summary.trim();
  if (!step.toolName || summary.length === 0) return summary;
  return `Use \`${step.toolName}\` to ${summary.charAt(0).toLowerCase()}${summary.slice(1)}`;
}

function defaultSynthesis(input: TrajectorySynthesisInput): string {
  const task = safeSingleLine(input.task);
  const descriptions = input.trajectory.steps
    .map(describeStep)
    .filter((description) => description.length > 0)
    .filter(
      (description, index, all) =>
        all.findIndex((candidate) => candidate.toLowerCase() === description.toLowerCase()) ===
        index,
    );
  const tools = [...new Set(input.trajectory.steps.map((step) => step.toolName).filter(Boolean))];
  const procedure = descriptions
    .map((description, index) => `${index + 1}. ${description}`)
    .join('\n');
  const toolList =
    tools.length > 0
      ? `\n\n## Tools observed\n${tools.map((tool) => `- \`${tool}\``).join('\n')}`
      : '';

  return [
    '---',
    `name: ${input.skillName}`,
    `description: Repeatable workflow for ${task}`,
    'tags: [trajectory, workflow-generated]',
    '---',
    '',
    `## Goal\n${task}`,
    '',
    '## Procedure',
    procedure,
    toolList,
    '',
    '## Verification',
    '- Confirm that each procedure step completed successfully before reporting the result.',
    '',
  ].join('\n');
}

function getMetrics(trajectory: TaskTrajectory): TrajectoryComplexityMetrics {
  const tools = new Set<string>();
  let toolCallCount = 0;
  let successfulStepCount = 0;
  let stepTokens = 0;

  for (const step of trajectory.steps) {
    if (step.kind === 'tool' || step.toolName) toolCallCount += 1;
    if (step.toolName) tools.add(step.toolName);
    if (step.success === true) successfulStepCount += 1;
    stepTokens += step.tokens ?? 0;
  }

  return {
    stepCount: trajectory.steps.length,
    toolCallCount,
    distinctToolCount: tools.size,
    successfulStepCount,
    totalTokens: trajectory.totalTokens ?? stepTokens,
  };
}

function isValidSkillMarkdown(skillName: string, skillMarkdown: string): boolean {
  const parsed = parseFrontmatter(skillMarkdown);
  return (
    parsed.meta.name === skillName &&
    typeof parsed.meta.description === 'string' &&
    parsed.meta.description.trim().length > 0 &&
    parsed.body.trim().length > 0
  );
}

/** Assess the deterministic complexity gate before any synthesis is attempted. */
export function assessTrajectoryComplexity(
  trajectory: TaskTrajectory,
  threshold: TrajectoryComplexityThreshold = DEFAULT_TRAJECTORY_COMPLEXITY_THRESHOLD,
): TrajectoryComplexityAssessment {
  const metrics = getMetrics(trajectory);
  return {
    complex:
      trajectory.outcome === 'succeeded' &&
      metrics.stepCount >= threshold.minimumSteps &&
      metrics.toolCallCount >= threshold.minimumToolCalls &&
      metrics.successfulStepCount >= threshold.minimumSuccessfulSteps,
    metrics,
  };
}

/** Render the default deterministic SKILL.md candidate used when no LLM seam is supplied. */
export function renderTrajectorySkill(input: TrajectorySynthesisInput): string {
  return defaultSynthesis(input);
}

/** Propose a new skill from a complex, successful headless workflow trajectory. */
export async function skillFromTrajectory(
  trajectory: TaskTrajectory,
  options: SkillFromTrajectoryOptions,
): Promise<SkillTrajectoryResult> {
  if (options.context !== 'workflow') {
    return { status: 'blocked', reason: 'workflow-only' };
  }
  if (trajectory.outcome !== 'succeeded') {
    return { status: 'skipped', reason: 'trajectory-failed' };
  }

  const assessment = assessTrajectoryComplexity(trajectory, options.threshold);
  if (!assessment.complex) {
    return { status: 'skipped', reason: 'below-complexity-threshold' };
  }

  const skillName = slugify(trajectory.task);
  const policy = normalisePolicy(
    await options.policy({
      context: 'workflow',
      operation: 'propose',
      skillName,
    }),
  );
  if (policy === 'deny') return { status: 'blocked', reason: 'styx' };

  const skillMarkdown = await (options.synthesise ?? renderTrajectorySkill)({
    metrics: assessment.metrics,
    skillName,
    task: trajectory.task,
    trajectory,
  });
  if (!isValidSkillMarkdown(skillName, skillMarkdown)) {
    return { status: 'blocked', reason: 'invalid-proposal' };
  }
  const safety: SkillSafetyResult = await options.scan(skillMarkdown);
  if (!safety.clean) {
    return { status: 'blocked', reason: 'aegis', findings: safety.findings };
  }

  const proposal: SkillTrajectoryProposal = {
    id: (options.idFactory ?? defaultIdFactory)(),
    context: 'workflow',
    createdAt: (options.now ?? Date.now)(),
    metrics: assessment.metrics,
    skillName,
    skillMarkdown,
    status: 'pending',
    task: trajectory.task,
  };
  return { status: 'proposed', proposal };
}

/** Descriptive alias for hosts that prefer the extractor name. */
export async function extractSkillFromTrajectory(
  trajectory: TaskTrajectory,
  options: SkillFromTrajectoryOptions,
): Promise<SkillTrajectoryResult> {
  return skillFromTrajectory(trajectory, options);
}
