/**
 * Chat-session procedure extraction for Phase 5.14.5 (ADR-0162).
 *
 * This module owns the deterministic session gate and the narrow input seam
 * handed to the host's procedure synthesiser. It never registers or writes a
 * Skill; the self-evolution runtime owns those safety-critical decisions.
 */

import { redactPii } from '../aegis-shim';
import { parseFrontmatter } from '../frontmatter';

export const DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD = {
  minimumToolCalls: 1,
  minimumUserMessages: 10,
  minimumTokens: 2_000,
} as const;

export type SelfEvolutionMessageRole = 'user' | 'assistant' | 'tool' | 'system';

export interface SelfEvolutionMessage {
  readonly role: SelfEvolutionMessageRole;
  readonly content: string;
  readonly toolName?: string;
  readonly succeeded?: boolean;
  readonly tokens?: number;
}

export interface SelfEvolutionSession {
  readonly id: string;
  readonly workspacePath: string;
  readonly title?: string;
  readonly messages: readonly SelfEvolutionMessage[];
  readonly outcome: 'succeeded' | 'failed';
  readonly tokenCount?: number;
}

export interface SelfEvolutionSessionMetrics {
  readonly userMessageCount: number;
  readonly toolCallCount: number;
  readonly tokenCount: number;
  readonly successfulStepCount: number;
}

export interface ProcedureSynthesisInput {
  readonly session: SelfEvolutionSession;
  readonly skillName: string;
  readonly task: string;
  readonly metrics: SelfEvolutionSessionMetrics;
  readonly procedureSteps: readonly string[];
}

export type ProcedureSynthesiser = (input: ProcedureSynthesisInput) => string | Promise<string>;

export interface ProcedureCandidate {
  readonly sessionId: string;
  readonly workspacePath: string;
  readonly skillName: string;
  readonly task: string;
  readonly skillMarkdown: string;
  readonly metrics: SelfEvolutionSessionMetrics;
}

export type ProcedureExtractionResult =
  | { readonly status: 'candidate'; readonly candidate: ProcedureCandidate }
  | {
      readonly status: 'skipped';
      readonly reason: 'session-failed' | 'below-threshold' | 'no-procedure';
    }
  | { readonly status: 'blocked'; readonly reason: 'invalid-proposal' };

export interface ProcedureExtractionOptions {
  readonly synthesise: ProcedureSynthesiser;
  readonly threshold?: Partial<typeof DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD>;
}

function estimateTokens(messages: readonly SelfEvolutionMessage[]): number {
  const characters = messages.reduce((total, message) => total + message.content.length, 0);
  return Math.ceil(characters / 4);
}

export function assessSelfEvolutionSession(
  session: SelfEvolutionSession,
  threshold: Partial<typeof DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD> = {},
): { readonly complex: boolean; readonly metrics: SelfEvolutionSessionMetrics } {
  const metrics: SelfEvolutionSessionMetrics = {
    userMessageCount: session.messages.filter((message) => message.role === 'user').length,
    toolCallCount: session.messages.filter(
      (message) => message.role === 'tool' || message.toolName !== undefined,
    ).length,
    tokenCount: session.tokenCount ?? estimateTokens(session.messages),
    successfulStepCount: session.messages.filter((message) => message.succeeded === true).length,
  };

  return {
    complex:
      session.outcome === 'succeeded' &&
      (metrics.toolCallCount >=
        (threshold.minimumToolCalls ?? DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD.minimumToolCalls) ||
        metrics.userMessageCount >=
          (threshold.minimumUserMessages ??
            DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD.minimumUserMessages) ||
        metrics.tokenCount >=
          (threshold.minimumTokens ?? DEFAULT_SELF_EVOLUTION_SESSION_THRESHOLD.minimumTokens)),
    metrics,
  };
}

/** Remove PII before session text is handed to a procedure synthesiser. */
export function sanitiseSessionForSynthesis(session: SelfEvolutionSession): SelfEvolutionSession {
  return {
    ...session,
    title: session.title === undefined ? undefined : redactPii(session.title).text,
    messages: session.messages.map((message) => ({
      ...message,
      content: redactPii(message.content).text,
    })),
  };
}

function safeSingleLine(value: string, fallback: string): string {
  const singleLine = value.replace(/[\r\n]+/g, ' ').trim();
  return singleLine.length > 0 ? singleLine.slice(0, 160) : fallback;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return slug || 'chat-session-procedure';
}

function taskForSession(session: SelfEvolutionSession): string {
  const firstUserMessage = session.messages.find((message) => message.role === 'user')?.content;
  return safeSingleLine(
    session.title ?? firstUserMessage ?? '',
    'Repeat the successful chat procedure',
  );
}

function procedureStepsForSession(session: SelfEvolutionSession): string[] {
  return session.messages
    .filter((message) => message.role === 'tool' || message.toolName !== undefined)
    .map((message) => {
      const summary = safeSingleLine(message.content, 'complete the tool step');
      return message.toolName === undefined ? summary : `Use ${message.toolName} to ${summary}`;
    })
    .filter((step, index, all) => all.findIndex((candidate) => candidate === step) === index);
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

/** Render a safe deterministic candidate when the host does not need an LLM. */
export function renderProcedureSkill(input: ProcedureSynthesisInput): string {
  const procedure = input.procedureSteps.map((step, index) => `${index + 1}. ${step}`).join('\n');
  return [
    '---',
    `name: ${input.skillName}`,
    `description: Repeatable chat procedure for ${input.task}`,
    'tags: [chat-session, self-evolved]',
    '---',
    '',
    `## Goal\n${input.task}`,
    '',
    '## Procedure',
    procedure,
    '',
    '## Verification',
    '- Confirm each procedure step completed successfully before reporting the result.',
    '',
  ].join('\n');
}

/** Extract a procedure candidate after the locked non-triviality gate passes. */
export async function extractProcedureCandidate(
  session: SelfEvolutionSession,
  options: ProcedureExtractionOptions,
): Promise<ProcedureExtractionResult> {
  if (session.outcome !== 'succeeded') return { status: 'skipped', reason: 'session-failed' };

  const assessment = assessSelfEvolutionSession(session, options.threshold);
  if (!assessment.complex) return { status: 'skipped', reason: 'below-threshold' };

  const safeSession = sanitiseSessionForSynthesis(session);
  const task = taskForSession(safeSession);
  const procedureSteps = procedureStepsForSession(safeSession);
  if (procedureSteps.length === 0) return { status: 'skipped', reason: 'no-procedure' };

  const skillName = slugify(task);
  const skillMarkdown = await options.synthesise({
    session: safeSession,
    skillName,
    task,
    metrics: assessment.metrics,
    procedureSteps,
  });
  if (!isValidSkillMarkdown(skillName, skillMarkdown)) {
    return { status: 'blocked', reason: 'invalid-proposal' };
  }

  return {
    status: 'candidate',
    candidate: {
      sessionId: session.id,
      workspacePath: session.workspacePath,
      skillName,
      task,
      skillMarkdown,
      metrics: assessment.metrics,
    },
  };
}
