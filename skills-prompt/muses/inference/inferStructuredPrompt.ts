/**
 * Muses — Structured Prompt Inference (SPI) runner.
 *
 * Drives the inference LLM:
 *   1. Build the system prompt from project context (Codex + rules + signals + chat).
 *   2. Call the host-provided `completeJson` callable (typically a Pathfinder-routed
 *      model call) with a strict JSON-instruction user message.
 *   3. Parse the response against the Zod schema. On failure, retry once with
 *      `buildRepairRequest`.
 *   4. Scan the structured prompt, rationale, and clarifying questions for
 *      injection patterns via the host-provided `aegisScan` callable.
 *   5. Return an `InferResult` with `scannedByAegis` / `blockedByAegis` flags.
 *
 * Per ADR-0049 §5.2. The function is pure: it does not import pathfinder,
 * codex, or aegis directly. The desktop host wires those dependencies in.
 */

import { buildInferenceContext, buildInferenceSystemPrompt } from './buildInferenceContext';
import { buildRepairRequest, parseInferResult, type RawInferResult } from './inferenceSchema';
import { aegisScanTargets, type AegisScanField, type AegisScanTarget } from './aegisLabels';
import type {
  ClarifyingQuestion,
  InferContext,
  InferRequest,
  InferResult,
  PromptCategory,
} from '../types';

/**
 * Callable the host provides. Receives the system + user prompt and returns
 * the model's raw text response. A typical implementation routes through
 * Pathfinder to a fast model (haiku-class).
 */
export type CompleteJson = (args: {
  readonly providerId: string;
  readonly modelId: string;
  readonly profileName: string;
  readonly system: string;
  readonly user: string;
  readonly timeoutMs: number;
}) => Promise<{
  readonly text: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}>;

/**
 * Aegis scan callable the host provides. Returns a list of zero or more
 * injection findings. The host typically delegates to
 * `apps/desktop/src/lib/aegisScan.ts` and pushes findings to `aegisStore`.
 */
export type AegisScan = (
  targets: ReadonlyArray<AegisScanTarget>,
) => Promise<ReadonlyArray<AegisFinding>>;

export interface AegisFinding {
  readonly field: AegisScanField;
  readonly patternId: string;
  readonly severity: 'low' | 'medium' | 'high' | 'critical';
  readonly excerpt: string;
}

export interface InferDeps {
  readonly completeJson: CompleteJson;
  readonly aegisScan: AegisScan;
  readonly now: () => number;
}

export const DEFAULT_INFERENCE_MODEL_PROFILE = 'codex-structurer' as const;

const userMessageFor = (
  rawPrompt: string,
  prior: ReadonlyArray<{ readonly questionId: string; readonly answer: string }> | undefined,
): string => {
  if (!prior || prior.length === 0) {
    return [
      "User's ask:",
      rawPrompt,
      '',
      'Respond with a single JSON object matching the schema described in the system prompt. No prose, no code fences.',
    ].join('\n');
  }
  const answers = prior.map((p) => `- Q ${p.questionId}: ${p.answer}`).join('\n');
  return [
    'Original ask:',
    rawPrompt,
    '',
    "User's answers to clarifying questions:",
    answers,
    '',
    "Refine your structured prompt using the user's answers. Respond with a single JSON object matching the schema. No prose, no code fences.",
  ].join('\n');
};

function toInferResult(
  raw: RawInferResult,
  rawModelOutput: string,
  scannedByAegis: boolean,
  blockedByAegis: boolean,
  durationMs: number,
): InferResult {
  const intentCategory: PromptCategory | 'unknown' = BUILTIN_CATEGORIES.has(
    raw.intentCategory as PromptCategory,
  )
    ? (raw.intentCategory as PromptCategory)
    : 'unknown';
  const clarifyingQuestions: ReadonlyArray<ClarifyingQuestion> = raw.clarifyingQuestions.map(
    (q) => ({
      id: q.id,
      question: q.question,
      ...(q.options ? { options: q.options } : {}),
      ...(q.freeTextHint ? { freeTextHint: q.freeTextHint } : {}),
    }),
  );
  return {
    structuredPrompt: raw.structuredPrompt,
    rationale: { whatItDoes: raw.rationale.whatItDoes, why: raw.rationale.why },
    clarifyingQuestions,
    inferredVariables: raw.inferredVariables,
    confidence: raw.confidence,
    intentCategory,
    rawModelOutput,
    scannedByAegis,
    blockedByAegis,
    durationMs,
  };
}

const BUILTIN_CATEGORIES: ReadonlySet<PromptCategory> = new Set([
  'code-review',
  'refactor',
  'testing',
  'docs',
  'debug',
  'feature',
  'release',
  'onboarding',
]);

export interface InferRunnerOptions {
  readonly overrideProfileName?: string;
}

export async function inferStructuredPrompt(
  request: InferRequest,
  deps: InferDeps,
  options: InferRunnerOptions = {},
): Promise<InferResult> {
  const started = deps.now();
  const context: InferContext = buildInferenceContext({
    projectTitle: request.context.projectTitle,
    projectSummary: request.context.projectSummary,
    rules: request.context.rules,
    recentSignals: request.context.recentSignals,
    recentDrift: request.context.recentDrift,
    recentChat: request.context.recentChat,
    now: started,
  });
  const system = buildInferenceSystemPrompt(context);
  const profile = options.overrideProfileName ?? DEFAULT_INFERENCE_MODEL_PROFILE;
  const user = userMessageFor(request.rawPrompt, request.priorRound);

  const first = await deps.completeJson({
    providerId: request.model.providerId,
    modelId: request.model.modelId,
    profileName: profile,
    system,
    user,
    timeoutMs: request.timeoutMs,
  });

  const firstParsed = parseInferResult(first.text);
  let raw: RawInferResult;
  let rawModelOutput: string;
  if (firstParsed.ok) {
    raw = firstParsed.value;
    rawModelOutput = first.text;
  } else {
    const repair = buildRepairRequest(firstParsed.error);
    const second = await deps.completeJson({
      providerId: request.model.providerId,
      modelId: request.model.modelId,
      profileName: profile,
      system,
      user: `${user}\n\n${repair}`,
      timeoutMs: request.timeoutMs,
    });
    const secondParsed = parseInferResult(second.text);
    if (!secondParsed.ok) {
      throw new InferJsonFailure(secondParsed.error, second.text);
    }
    raw = secondParsed.value;
    rawModelOutput = second.text;
  }

  const targets = aegisScanTargets({
    structuredPrompt: raw.structuredPrompt,
    rationale: raw.rationale,
    clarifyingQuestions: raw.clarifyingQuestions,
    round: (request.priorRound?.length ?? 0) + 1,
  });
  const findings = await deps.aegisScan(targets);
  const blocked = findings.some((f) => f.severity === 'high' || f.severity === 'critical');
  const finished = deps.now();
  return toInferResult(raw, rawModelOutput, true, blocked, finished - started);
}

export class InferJsonFailure extends Error {
  public readonly parseError: string;
  public readonly rawModelOutput: string;
  constructor(parseError: string, rawModelOutput: string) {
    super(`muses: inference JSON parse failed after repair: ${parseError}`);
    this.name = 'InferJsonFailure';
    this.parseError = parseError;
    this.rawModelOutput = rawModelOutput;
  }
}
