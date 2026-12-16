import type {
  CompanionBackgroundRun,
  CompanionProjectedResource,
  CompanionSnapshot,
} from './contract';

// This protocol package is consumed from an npm tarball by the companion PWA;
// it cannot depend on the private @miton/shared workspace package.
const COMPANION_NEEDS_ATTENTION_STATES: ReadonlySet<string> = new Set([
  'awaiting_user_input',
  'awaiting_permission',
  'stalled',
  'crashed',
]);

export type CompanionTextSize = 'system' | 'compact' | 'small' | 'large';
export type CompanionDensity = 'compact' | 'standard';

export interface CompanionDisplayPreferences {
  readonly textSize: CompanionTextSize;
  readonly density: CompanionDensity;
}

export const DEFAULT_COMPANION_DISPLAY_PREFERENCES: CompanionDisplayPreferences = Object.freeze({
  textSize: 'system',
  density: 'compact',
});

export interface CompanionProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
}

export interface CompanionSessionSummary {
  readonly id: string;
  readonly title: string;
  readonly projectId: string | null;
  readonly status: string;
  readonly runtimeName?: string;
  readonly responding?: boolean;
  readonly historyBefore?: string;
  readonly updatedAt: number;
}

export interface CompanionMessageSummary {
  readonly id: string;
  readonly sessionId: string | null;
  readonly role: string;
  readonly content: string;
  readonly timestamp: number;
  readonly activity?: CompanionMessageActivity;
  readonly streaming?: boolean;
  readonly pendingQuestion?: CompanionPendingQuestion;
}

export interface CompanionActivityStep {
  readonly id: string;
  readonly state: 'working' | 'complete' | 'attention';
  readonly summary: string;
  readonly detail?: string;
  readonly files?: readonly {
    readonly name: string;
    readonly added?: number;
    readonly removed?: number;
  }[];
  readonly output?: { readonly hasText: boolean; readonly imageCount: number };
}

export interface CompanionMessageActivity {
  readonly state: CompanionActivityStep['state'];
  readonly summary: string;
  readonly detail?: string;
  readonly hasDetails?: boolean;
}

export interface CompanionQuestionOption {
  readonly label: string;
  readonly description?: string;
  readonly recommended?: boolean;
  readonly reason?: string;
}

export interface CompanionQuestionItem {
  readonly id: string;
  readonly question: string;
  readonly header?: string;
  readonly options?: readonly CompanionQuestionOption[];
  readonly multiple: boolean;
}

export interface CompanionPlanExecutionChoice {
  readonly kind: 'currentCheckout' | 'newBranch' | 'linkedWorktree';
  readonly branch?: string;
  readonly baseRef?: string;
  readonly initialiseGit?: boolean;
}

export interface CompanionPendingQuestion {
  readonly callId: string;
  readonly questions: readonly CompanionQuestionItem[];
  readonly planApproval?: {
    readonly planId: string;
    readonly title: string;
    readonly questionId: string;
  };
}

export interface CompanionPlanStepSummary {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly index: number;
}

export interface CompanionPlanSummary {
  readonly id: string;
  readonly sessionId: string | null;
  readonly totalSteps: number;
  readonly completedSteps: number;
  readonly cancelled: boolean;
  readonly waitingStep: CompanionPlanStepSummary | null;
  readonly planSteps: readonly CompanionPlanStepSummary[];
  readonly updatedAt: number;
}

export interface CompanionAttentionSummary {
  readonly id: string;
  readonly summary: string;
  readonly state: string;
  readonly updatedAt: number;
}

export interface CompanionGoalSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly status: string;
  readonly mode: string | null;
  readonly updatedAt: number;
}

export interface CompanionTaskSummary {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly milestoneId: string | null;
  readonly milestoneTitle: string | null;
  readonly completed?: boolean;
  readonly updatedAt: number;
}

export interface CompanionRunSummary {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
  readonly error: string | null;
  readonly updatedAt: number;
}

export interface CompanionSpecialistRoleSummary {
  readonly specialistId: string;
  readonly displayName: string;
  readonly jobTitle: string;
  readonly responsibility: string;
  readonly status: string;
  readonly latestUpdate: string | null;
  readonly reportSummary: string | null;
}

export interface CompanionSpecialistTeamSummary {
  readonly id: string;
  readonly teamId: string;
  readonly planId: string;
  readonly objective: string;
  readonly rationale: string;
  readonly projectLabel: string;
  readonly status: string;
  readonly validationStatus: string | null;
  readonly roles: readonly CompanionSpecialistRoleSummary[];
  readonly updatedAt: number;
}

export interface CompanionCostSummary {
  readonly id: string;
  readonly totalCostUsd: number;
  readonly entryCount: number;
  readonly updatedAt: number;
  readonly knownCostUsd?: number;
  readonly unknownPriceCount?: number;
  readonly sessionCostUsd?: number;
  readonly sessionEntryCount?: number;
  readonly mainSessionCostUsd?: number;
  readonly specialistCostUsd?: number;
  readonly unattributedCostUsd?: number;
  readonly mainSessionCostKnown?: boolean;
  readonly specialistCostKnown?: boolean;
  readonly costAttributionKnown?: boolean;
  readonly sessionMainSessionCostUsd?: number;
  readonly sessionSpecialistCostUsd?: number;
  readonly sessionUnattributedCostUsd?: number;
  readonly sessionMainSessionCostKnown?: boolean;
  readonly sessionSpecialistCostKnown?: boolean;
  readonly sessionCostAttributionKnown?: boolean;
  readonly retainedFrom?: number | null;
  readonly retainedThrough?: number | null;
  readonly breakdown?: readonly CompanionCostBreakdown[];
}

export interface CompanionCostBreakdown {
  readonly provider: string;
  readonly model: string;
  readonly calls: number;
  readonly costUsd: number;
  readonly costKnown?: boolean;
  readonly mainSessionCostUsd?: number;
  readonly specialistCostUsd?: number;
  readonly unattributedCostUsd?: number;
  readonly mainSessionCostKnown?: boolean;
  readonly specialistCostKnown?: boolean;
  readonly costAttributionKnown?: boolean;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens?: number;
  readonly cacheWriteTokens?: number;
}

export interface CompanionQuestionOptionSummary {
  readonly id: string;
  readonly label: string;
  readonly recommended?: boolean;
}

export interface CompanionQuestionSummary {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly prompt: string;
  readonly options: readonly CompanionQuestionOptionSummary[];
  readonly allowCustomResponse: boolean;
  readonly multiple?: boolean;
  readonly createdAt: number;
}

export interface CompanionPermissionRequestSummary {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly tool: string;
  readonly description: string;
  readonly inputPreview?: string;
  readonly canAllow?: boolean;
  readonly runtimeName?: string;
  readonly createdAt: number;
}

export interface CompanionActivityItem {
  readonly id: string;
  readonly resource: CompanionProjectedResource['resource'];
  readonly label: string;
  readonly detail: string | null;
  readonly updatedAt: number;
  readonly tone: 'attention' | 'active' | 'quiet';
}

export interface CompanionViewModel {
  readonly revision: number;
  readonly project: CompanionProjectSummary | null;
  readonly projects: readonly CompanionProjectSummary[];
  readonly session: CompanionSessionSummary | null;
  readonly sessions: readonly CompanionSessionSummary[];
  readonly messages: readonly CompanionMessageSummary[];
  readonly plan: CompanionPlanSummary | null;
  readonly attention: CompanionAttentionSummary | null;
  readonly goals: readonly CompanionGoalSummary[];
  readonly tasks: readonly CompanionTaskSummary[];
  readonly runs: readonly CompanionRunSummary[];
  readonly backgroundRuns: readonly CompanionBackgroundRun[];
  readonly specialistTeams: readonly CompanionSpecialistTeamSummary[];
  readonly cost: CompanionCostSummary | null;
  readonly activity: readonly CompanionActivityItem[];
  readonly activeQuestion: CompanionQuestionSummary | null;
  readonly activePermissionRequest: CompanionPermissionRequestSummary | null;
  readonly questions: readonly CompanionQuestionSummary[];
  readonly permissionRequests: readonly CompanionPermissionRequestSummary[];
  readonly needsAttentionCount: number;
}

export type CompanionModelDisplayResolver = (modelKey: string) => string;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

const MODEL_BRAND_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  claude: 'Claude',
  deepseek: 'Example Provider',
  gemma: 'Gemma',
  glm: 'GLM',
  gpt: 'GPT',
  llama: 'Example Provider',
  minimax: 'Example Provider',
  mistral: 'Example Provider',
  openai: 'OpenAI',
  qwen: 'Example Provider',
  gemini: 'Example Provider',
};

function fallbackCompanionModelDisplay(modelKey: string): string {
  const model = modelKey
    .trim()
    .split('/')
    .filter((segment) => segment.length > 0)
    .at(-1)
    ?.replace(/^~/, '')
    .replace(/:free$/i, '')
    .replace(/\s*\(\d+(?:\.\d+)?\s*[x×]\s*usage\)\s*$/i, '')
    .trim();
  if (!model) return 'another model';
  return model
    .split(/[-_:]+/)
    .filter((word) => word.length > 0)
    .map((word) => {
      const branded = MODEL_BRAND_NAMES[word.toLowerCase()];
      if (branded) return branded;
      if (/^\d+(?:\.\d+)?$/.test(word)) return word;
      if (/^[a-z]\d+(?:\.\d+)?$/i.test(word)) {
        return `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`;
      }
      return `${word[0]?.toUpperCase() ?? ''}${word.slice(1).toLowerCase()}`;
    })
    .join(' ');
}

function safeCompanionModelDisplay(
  modelKey: string,
  resolveModelDisplay: CompanionModelDisplayResolver,
): string {
  const resolved = resolveModelDisplay(modelKey).trim();
  return resolved.length > 0 && !resolved.includes('/') && !resolved.startsWith('~')
    ? resolved
    : fallbackCompanionModelDisplay(modelKey);
}

const MODEL_SWITCH_LINE = /^Model switch:\s*(\S+)\s+→\s+(\S+)\s+\(([^)\n]+)\)\./u;

function downshiftReasonCopy(reason: string): string {
  switch (reason.trim().toLowerCase()) {
    case 'cost blow-up':
      return 'The turn was getting expensive, so Miton chose a cheaper model.';
    case 'repeated tool-validation failures':
      return 'The previous model was struggling with tool calls, so Miton chose one that handles them more reliably.';
    case 'forge cache-miss storm':
      return 'The previous model was missing cached context, so Miton chose a steadier model for this turn.';
    default:
      return 'Miton changed models to keep the turn moving.';
  }
}

/**
 * Replace the model-facing downshift hand-off with a useful companion notice.
 * Desktop hides this synthetic message behind DownshiftNotice, but older
 * offline snapshots can still contain it and must not expose routing keys.
 */
export function presentCompanionMessage(
  content: string,
  resolveModelDisplay: CompanionModelDisplayResolver = fallbackCompanionModelDisplay,
): string {
  const match = MODEL_SWITCH_LINE.exec(content.trim());
  if (match === null) return content;
  const fromModel = safeCompanionModelDisplay(match[1] ?? '', resolveModelDisplay);
  const toModel = safeCompanionModelDisplay(match[2] ?? '', resolveModelDisplay);
  return `Miton switched from ${fromModel} to ${toModel}. ${downshiftReasonCopy(match[3] ?? '')} It continued the task from where it left off.`;
}

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function boolean(value: unknown): boolean {
  return value === true;
}

function resourceValue(resource: CompanionProjectedResource): Record<string, unknown> {
  return record(resource.value) ?? {};
}

function projectSummary(resource: CompanionProjectedResource): CompanionProjectSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    name: text(value.name, resource.id),
    updatedAt: number(value.lastOpened, resource.updatedAt),
  };
}

function sessionSummary(resource: CompanionProjectedResource): CompanionSessionSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    title: text(value.title, 'Casual chat'),
    projectId: optionalText(value.projectId),
    status: text(value.status, 'active'),
    ...(typeof value.runtimeName === 'string' ? { runtimeName: value.runtimeName } : {}),
    responding: typeof value.responding === 'boolean' ? value.responding : undefined,
    ...(typeof value.historyBefore === 'string' ? { historyBefore: value.historyBefore } : {}),
    updatedAt: number(value.updatedAt, resource.updatedAt),
  };
}

export function readCompanionActivitySteps(value: unknown): readonly CompanionActivityStep[] {
  return Array.isArray(value)
    ? value.flatMap((entry): CompanionActivityStep[] => {
        const step = record(entry);
        const id = optionalText(step?.id);
        const summary = optionalText(step?.summary);
        const state = step?.state;
        if (
          !step ||
          !id ||
          !summary ||
          (state !== 'working' && state !== 'complete' && state !== 'attention')
        )
          return [];
        const detail = optionalText(step.detail);
        const files = Array.isArray(step.files)
          ? step.files.flatMap((candidate) => {
              const file = record(candidate);
              const name = optionalText(file?.name);
              if (!file || !name) return [];
              return [
                {
                  name,
                  ...(typeof file.added === 'number' ? { added: file.added } : {}),
                  ...(typeof file.removed === 'number' ? { removed: file.removed } : {}),
                },
              ];
            })
          : [];
        const output = record(step.output);
        const imageCount = output?.imageCount;
        return [
          {
            id,
            state,
            summary,
            ...(detail ? { detail } : {}),
            ...(files.length > 0 ? { files } : {}),
            ...(typeof imageCount === 'number' &&
            Number.isInteger(imageCount) &&
            imageCount >= 0 &&
            imageCount <= 8
              ? { output: { hasText: output?.hasText === true, imageCount } }
              : {}),
          },
        ];
      })
    : [];
}

function messageSummary(resource: CompanionProjectedResource): CompanionMessageSummary | null {
  const value = resourceValue(resource);
  const role = typeof value.role === 'string' ? value.role.trim().toLowerCase() : '';
  const content = typeof value.content === 'string' ? value.content : null;
  const activityValue = record(value.activity);
  const activityState = activityValue?.state;
  const activitySummary = optionalText(activityValue?.summary);
  const activityDetail = optionalText(activityValue?.detail);
  const questionValue = record(value.pendingQuestion);
  const pendingQuestion = parsePendingQuestion(questionValue);
  let activity: CompanionMessageActivity | undefined;
  if (
    (activityState === 'working' ||
      activityState === 'complete' ||
      activityState === 'attention') &&
    activitySummary !== null
  ) {
    activity = {
      state: activityState,
      summary: activitySummary,
      ...(activityDetail === null ? {} : { detail: activityDetail }),
      ...(activityValue?.hasDetails === true ? { hasDetails: true } : {}),
    };
  }
  if (
    (role !== 'user' && role !== 'assistant') ||
    content === null ||
    (content.trim().length === 0 && activity === undefined && pendingQuestion === null) ||
    typeof value.timestamp !== 'number'
  )
    return null;
  return {
    id: resource.id,
    sessionId: optionalText(value.sessionId),
    role,
    content: presentCompanionMessage(content),
    timestamp: value.timestamp,
    ...(value.streaming === true ? { streaming: true } : {}),
    ...(activity === undefined ? {} : { activity }),
    ...(pendingQuestion === null ? {} : { pendingQuestion }),
  };
}

export function readCompanionHistoryPage(value: unknown, sessionId: string) {
  const page = record(value);
  if (
    !page ||
    !Array.isArray(page.resources) ||
    (page.before !== null && typeof page.before !== 'string')
  )
    return null;
  const messages = page.resources.flatMap((candidate): CompanionMessageSummary[] => {
    const resource = record(candidate);
    if (
      resource?.resource !== 'message' ||
      typeof resource.id !== 'string' ||
      typeof resource.revision !== 'number' ||
      typeof resource.updatedAt !== 'number'
    )
      return [];
    const message = messageSummary({
      resource: 'message',
      id: resource.id,
      revision: resource.revision,
      updatedAt: resource.updatedAt,
      value: resource.value,
    });
    return message?.sessionId === sessionId ? [message] : [];
  });
  return { messages, before: page.before };
}

function parsePendingQuestion(
  value: Record<string, unknown> | null,
): CompanionPendingQuestion | null {
  if (value === null) return null;
  const callId = optionalText(value.callId);
  if (!callId || !Array.isArray(value.questions)) return null;
  const planApprovalValue = record(value.planApproval);
  const planId = optionalText(planApprovalValue?.planId);
  const planTitle = optionalText(planApprovalValue?.title);
  const planQuestionId = optionalText(planApprovalValue?.questionId);
  const questions = value.questions.flatMap((candidate): CompanionQuestionItem[] => {
    const item = record(candidate);
    const id = optionalText(item?.id);
    const question = optionalText(item?.question);
    if (!item || !id || !question) return [];
    const options = Array.isArray(item.options)
      ? item.options.flatMap((candidateOption): CompanionQuestionOption[] => {
          const option = record(candidateOption);
          const label = optionalText(option?.label);
          if (!label) return [];
          const description = optionalText(option?.description);
          const reason = optionalText(option?.reason);
          return [
            {
              label,
              ...(description === null ? {} : { description }),
              ...(option?.recommended === true ? { recommended: true } : {}),
              ...(reason === null ? {} : { reason }),
            },
          ];
        })
      : [];
    const header = optionalText(item.header);
    return [
      {
        id,
        question,
        ...(header === null ? {} : { header }),
        ...(options.length === 0 ? {} : { options }),
        multiple: item.multiple === true,
      },
    ];
  });
  if (questions.length === 0) return null;
  return {
    callId,
    questions,
    ...(planId === null || planTitle === null || planQuestionId === null
      ? {}
      : { planApproval: { planId, title: planTitle, questionId: planQuestionId } }),
  };
}

function planSummary(resource: CompanionProjectedResource): CompanionPlanSummary {
  const value = resourceValue(resource);
  const state = record(value.state) ?? {};
  const steps = Array.isArray(state.steps) ? state.steps : [];
  const decisions = record(state.decisions) ?? {};
  const parsedSteps = steps.flatMap((step, index): CompanionPlanStepSummary[] => {
    const item = record(step);
    const id = optionalText(item?.id);
    if (!id) return [];
    const status = text(decisions[id], 'waiting');
    return [
      {
        id,
        title: text(item?.title ?? item?.name ?? item?.description, `Step ${index + 1}`),
        status,
        index,
      },
    ];
  });
  return {
    id: resource.id,
    sessionId: optionalText(value.sessionId),
    totalSteps: parsedSteps.length,
    completedSteps: parsedSteps.filter(
      (step) => step.status === 'approved' || step.status === 'complete',
    ).length,
    cancelled: boolean(state.cancelled),
    waitingStep: parsedSteps.find((step) => step.status === 'waiting') ?? null,
    planSteps: parsedSteps,
    updatedAt: resource.updatedAt,
  };
}

function attentionSummary(resource: CompanionProjectedResource): CompanionAttentionSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    summary: text(value.summary ?? value.text ?? value.title, 'Miton needs your attention'),
    state: text(value.state ?? value.status, 'waiting'),
    updatedAt: resource.updatedAt,
  };
}

function goalSummary(resource: CompanionProjectedResource): CompanionGoalSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    title: text(value.title ?? value.name ?? value.content, resource.id),
    description: optionalText(value.description),
    status: text(value.status, 'open'),
    mode: optionalText(value.mode),
    updatedAt: resource.updatedAt,
  };
}

function taskSummary(resource: CompanionProjectedResource): CompanionTaskSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    title: text(value.title ?? value.name ?? value.content, resource.id),
    status: text(value.status, 'open'),
    milestoneId: optionalText(value.milestoneId),
    milestoneTitle: optionalText(value.milestoneTitle),
    ...(typeof value.completed === 'boolean' ? { completed: value.completed } : {}),
    updatedAt: resource.updatedAt,
  };
}

function runSummary(resource: CompanionProjectedResource): CompanionRunSummary {
  const value = resourceValue(resource);
  return {
    id: resource.id,
    title: text(value.presetTitle ?? value.title ?? value.presetId, 'Active run'),
    status: text(value.status, 'queued'),
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : null,
    finishedAt: typeof value.finishedAt === 'number' ? value.finishedAt : null,
    error: optionalText(value.error),
    updatedAt: resource.updatedAt,
  };
}

function specialistTeamSummary(
  resource: CompanionProjectedResource,
): CompanionSpecialistTeamSummary {
  const value = resourceValue(resource);
  const roles = Array.isArray(value.roles)
    ? value.roles.flatMap((candidate) => {
        const role = record(candidate);
        if (role === null) return [];
        const specialistId = text(role.specialistId, 'specialist');
        return [
          {
            specialistId,
            displayName: text(role.displayName, specialistId),
            jobTitle: text(role.jobTitle, text(role.displayName, specialistId)),
            responsibility: text(role.responsibility, 'Assigned project job'),
            status: text(role.status, 'unknown'),
            latestUpdate: optionalText(role.latestUpdate),
            reportSummary: optionalText(role.reportSummary),
          },
        ];
      })
    : [];
  return {
    id: resource.id,
    teamId: text(value.teamId, resource.id),
    planId: text(value.planId, 'unknown-plan'),
    objective: text(value.objective, 'Specialist team'),
    rationale: text(value.rationale, 'Project-specific specialist work'),
    projectLabel: text(value.projectLabel, 'Current project'),
    status: text(value.status, 'unknown'),
    validationStatus: optionalText(value.validationStatus),
    roles,
    updatedAt: resource.updatedAt,
  };
}

function costSummary(resource: CompanionProjectedResource): CompanionCostSummary {
  const value = resourceValue(resource);
  const breakdown = Array.isArray(value.breakdown)
    ? value.breakdown.flatMap((candidate): CompanionCostBreakdown[] => {
        const item = record(candidate);
        if (item === null) return [];
        return [
          {
            provider: text(item.provider, 'Other provider'),
            model: text(item.model, 'Other model'),
            calls: number(item.calls, 0),
            costUsd: number(item.costUsd, 0),
            ...(typeof item.costKnown === 'boolean' ? { costKnown: item.costKnown } : {}),
            ...(typeof item.mainSessionCostUsd === 'number'
              ? { mainSessionCostUsd: item.mainSessionCostUsd }
              : {}),
            ...(typeof item.specialistCostUsd === 'number'
              ? { specialistCostUsd: item.specialistCostUsd }
              : {}),
            ...(typeof item.unattributedCostUsd === 'number'
              ? { unattributedCostUsd: item.unattributedCostUsd }
              : {}),
            ...(typeof item.mainSessionCostKnown === 'boolean'
              ? { mainSessionCostKnown: item.mainSessionCostKnown }
              : {}),
            ...(typeof item.specialistCostKnown === 'boolean'
              ? { specialistCostKnown: item.specialistCostKnown }
              : {}),
            ...(typeof item.costAttributionKnown === 'boolean'
              ? { costAttributionKnown: item.costAttributionKnown }
              : {}),
            inputTokens: number(item.inputTokens, 0),
            outputTokens: number(item.outputTokens, 0),
            ...(typeof item.cacheReadTokens === 'number'
              ? { cacheReadTokens: item.cacheReadTokens }
              : {}),
            ...(typeof item.cacheWriteTokens === 'number'
              ? { cacheWriteTokens: item.cacheWriteTokens }
              : {}),
          },
        ];
      })
    : undefined;
  return {
    id: resource.id,
    totalCostUsd: number(value.totalCostUsd, 0),
    entryCount: number(value.entryCount, 0),
    updatedAt: resource.updatedAt,
    ...(typeof value.knownCostUsd === 'number' ? { knownCostUsd: value.knownCostUsd } : {}),
    ...(typeof value.unknownPriceCount === 'number'
      ? { unknownPriceCount: value.unknownPriceCount }
      : {}),
    ...(typeof value.sessionCostUsd === 'number' ? { sessionCostUsd: value.sessionCostUsd } : {}),
    ...(typeof value.sessionEntryCount === 'number'
      ? { sessionEntryCount: value.sessionEntryCount }
      : {}),
    ...(typeof value.mainSessionCostUsd === 'number'
      ? { mainSessionCostUsd: value.mainSessionCostUsd }
      : {}),
    ...(typeof value.specialistCostUsd === 'number'
      ? { specialistCostUsd: value.specialistCostUsd }
      : {}),
    ...(typeof value.unattributedCostUsd === 'number'
      ? { unattributedCostUsd: value.unattributedCostUsd }
      : {}),
    ...(typeof value.mainSessionCostKnown === 'boolean'
      ? { mainSessionCostKnown: value.mainSessionCostKnown }
      : {}),
    ...(typeof value.specialistCostKnown === 'boolean'
      ? { specialistCostKnown: value.specialistCostKnown }
      : {}),
    ...(typeof value.costAttributionKnown === 'boolean'
      ? { costAttributionKnown: value.costAttributionKnown }
      : {}),
    ...(typeof value.sessionMainSessionCostUsd === 'number'
      ? { sessionMainSessionCostUsd: value.sessionMainSessionCostUsd }
      : {}),
    ...(typeof value.sessionSpecialistCostUsd === 'number'
      ? { sessionSpecialistCostUsd: value.sessionSpecialistCostUsd }
      : {}),
    ...(typeof value.sessionUnattributedCostUsd === 'number'
      ? { sessionUnattributedCostUsd: value.sessionUnattributedCostUsd }
      : {}),
    ...(typeof value.sessionMainSessionCostKnown === 'boolean'
      ? { sessionMainSessionCostKnown: value.sessionMainSessionCostKnown }
      : {}),
    ...(typeof value.sessionSpecialistCostKnown === 'boolean'
      ? { sessionSpecialistCostKnown: value.sessionSpecialistCostKnown }
      : {}),
    ...(typeof value.sessionCostAttributionKnown === 'boolean'
      ? { sessionCostAttributionKnown: value.sessionCostAttributionKnown }
      : {}),
    ...(value.retainedFrom === null || typeof value.retainedFrom === 'number'
      ? { retainedFrom: value.retainedFrom }
      : {}),
    ...(value.retainedThrough === null || typeof value.retainedThrough === 'number'
      ? { retainedThrough: value.retainedThrough }
      : {}),
    ...(breakdown === undefined ? {} : { breakdown }),
  };
}

function questionSummary(resource: CompanionProjectedResource): CompanionQuestionSummary {
  const value = resourceValue(resource);
  return {
    id: typeof value.id === 'string' ? value.id : resource.id,
    projectId: typeof value.projectId === 'string' ? value.projectId : '',
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
    prompt: typeof value.prompt === 'string' ? value.prompt : '',
    options: Array.isArray(value.options)
      ? value.options
          .filter(
            (opt): opt is Record<string, unknown> =>
              typeof opt === 'object' &&
              opt !== null &&
              typeof (opt as Record<string, unknown>).label === 'string',
          )
          .map((opt) => ({
            id: typeof opt.id === 'string' ? opt.id : String(opt.label),
            label: String(opt.label),
            recommended: Boolean(opt.recommended),
          }))
      : [],
    allowCustomResponse: Boolean(value.allowCustomResponse),
    multiple: Boolean(value.multiple),
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : resource.updatedAt,
  };
}

function permissionRequestSummary(
  resource: CompanionProjectedResource,
): CompanionPermissionRequestSummary {
  const value = resourceValue(resource);
  return {
    id: typeof value.id === 'string' ? value.id : resource.id,
    projectId: typeof value.projectId === 'string' ? value.projectId : '',
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : '',
    tool: typeof value.tool === 'string' ? value.tool : '',
    description: typeof value.description === 'string' ? value.description : '',
    inputPreview: typeof value.inputPreview === 'string' ? value.inputPreview : undefined,
    ...(typeof value.canAllow === 'boolean' ? { canAllow: value.canAllow } : {}),
    ...(typeof value.runtimeName === 'string' ? { runtimeName: value.runtimeName } : {}),
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : resource.updatedAt,
  };
}

export function deriveCompanionViewModel(snapshot: CompanionSnapshot | null): CompanionViewModel {
  if (!snapshot) {
    return {
      revision: 0,
      project: null,
      projects: [],
      session: null,
      sessions: [],
      messages: [],
      plan: null,
      attention: null,
      goals: [],
      tasks: [],
      runs: [],
      backgroundRuns: [],
      specialistTeams: [],
      cost: null,
      activity: [],
      activeQuestion: null,
      activePermissionRequest: null,
      questions: [],
      permissionRequests: [],
      needsAttentionCount: 0,
    };
  }

  const projects = snapshot.resources
    .filter((resource) => resource.resource === 'project')
    .map(projectSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const sessions = snapshot.resources
    .filter((resource) => resource.resource === 'session')
    .map(sessionSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const messages = snapshot.resources
    .filter((resource) => resource.resource === 'message')
    .flatMap((resource) => {
      const parsed = messageSummary(resource);
      return parsed ? [parsed] : [];
    })
    .filter(
      (message) => !snapshot.activeSessionId || message.sessionId === snapshot.activeSessionId,
    )
    .sort((a, b) => a.timestamp - b.timestamp);
  const plans = snapshot.resources
    .filter((resource) => resource.resource === 'plan')
    .map(planSummary)
    .filter((plan) => !snapshot.activeSessionId || plan.sessionId === snapshot.activeSessionId)
    .sort((a, b) => (a.waitingStep ? 0 : 1) - (b.waitingStep ? 0 : 1));
  const attention =
    snapshot.resources
      .filter((resource) => resource.resource === 'attention')
      .filter((resource) => {
        const value = record(resource.value) ?? {};
        const sessionId = value.chronicleId ?? value.sessionId;
        return (
          (!snapshot.activeSessionId ||
            typeof sessionId !== 'string' ||
            sessionId === snapshot.activeSessionId) &&
          (!snapshot.activeProjectId ||
            typeof value.projectId !== 'string' ||
            value.projectId === snapshot.activeProjectId)
        );
      })
      .map(attentionSummary)
      .filter((item) => COMPANION_NEEDS_ATTENTION_STATES.has(item.state))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
  const goals = snapshot.resources
    .filter((resource) => resource.resource === 'goal')
    .map(goalSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const tasks = snapshot.resources
    .filter((resource) => resource.resource === 'task')
    .map(taskSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const runs = snapshot.resources
    .filter((resource) => resource.resource === 'run')
    .map(runSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const specialistTeams = snapshot.resources
    .filter((resource) => resource.resource === 'specialist-team')
    .map(specialistTeamSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const costs = snapshot.resources
    .filter((resource) => resource.resource === 'cost')
    .map(costSummary)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const project = projects.find((item) => item.id === snapshot.activeProjectId) ?? null;
  const session = sessions.find((item) => item.id === snapshot.activeSessionId) ?? null;
  const plan = plans[0] ?? null;

  const activity: CompanionActivityItem[] = [
    ...(attention
      ? [
          {
            id: attention.id,
            resource: 'attention' as const,
            label: attention.summary,
            detail: 'Needs your decision',
            updatedAt: attention.updatedAt,
            tone: 'attention' as const,
          },
        ]
      : []),
    ...runs.slice(0, 3).map((run) => ({
      id: run.id,
      resource: 'run' as const,
      label: run.title,
      detail: run.error ?? run.status,
      updatedAt: run.updatedAt,
      tone: run.status === 'running' ? ('active' as const) : ('quiet' as const),
    })),
    ...(plan?.waitingStep
      ? [
          {
            id: plan.id,
            resource: 'plan' as const,
            label: plan.waitingStep.title,
            detail: 'Plan is waiting for approval',
            updatedAt: plan.updatedAt,
            tone: 'attention' as const,
          },
        ]
      : []),
    ...goals.slice(0, 2).map((goal) => ({
      id: goal.id,
      resource: 'goal' as const,
      label: goal.title,
      detail: goal.status,
      updatedAt: goal.updatedAt,
      tone: 'quiet' as const,
    })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);

  const questions = snapshot.resources
    .filter((resource) => resource.resource === 'question')
    .map(questionSummary);
  const permissionRequests = snapshot.resources
    .filter((resource) => resource.resource === 'permission-request')
    .map(permissionRequestSummary);

  const activeQuestion = questions[0] ?? null;
  const activePermissionRequest = permissionRequests[0] ?? null;

  return {
    revision: snapshot.revision,
    project,
    projects,
    session,
    sessions,
    messages,
    plan,
    attention,
    goals,
    tasks,
    runs,
    backgroundRuns: snapshot.backgroundRuns ? [...snapshot.backgroundRuns] : [],
    specialistTeams,
    cost: costs[0] ?? null,
    activity,
    activeQuestion,
    activePermissionRequest,
    questions,
    permissionRequests,
    needsAttentionCount:
      permissionRequests.length +
      questions.length +
      (plan?.waitingStep ? 1 : 0) +
      (attention ? 1 : 0),
  };
}
