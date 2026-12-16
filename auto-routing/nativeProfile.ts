/**
 * Native protocol profile lookup (ADR-0220).
 *
 * Seed wins on facts. Discovered / unknown models inherit provider-type
 * defaults so adapters always have a closed dialect to honour.
 */

import type {
  EditToolDialect,
  ModelNativeProfile,
  ModelProfile,
  ProviderType,
  SeedModelEntry,
  ToolWireDialect,
  ThinkingMode,
  CacheBreakpointPolicy,
} from './shared-types';

const PROVIDER_DEFAULTS: Record<
  ProviderType,
  Pick<ModelNativeProfile, 'toolDialect' | 'thinkingMode'> &
    Partial<Pick<ModelNativeProfile, 'cacheBreakpointPolicy' | 'cacheTtl' | 'defaultSkillPack'>>
> = {
  anthropic: {
    toolDialect: 'anthropic_tool_use',
    // ADR-0259 — current Claude generations default to adaptive thinking;
    // `effort` was never an Anthropic wire field. Extended-thinking-only
    // models carry a seed `native` override with `budget_tokens`.
    thinkingMode: 'adaptive',
    cacheBreakpointPolicy: 'system_and_tools',
    cacheTtl: '5m',
    defaultSkillPack: 'anthropic-cache-aware',
  },
  openai: {
    toolDialect: 'openai_function',
    thinkingMode: 'effort',
    cacheBreakpointPolicy: 'system_only',
    defaultSkillPack: 'openai-o-series',
  },
  gemini: {
    toolDialect: 'gemini_function',
    thinkingMode: 'adaptive',
    cacheBreakpointPolicy: 'system_and_tools',
  },
  openrouter: {
    toolDialect: 'openrouter_passthrough',
    thinkingMode: 'effort',
    cacheBreakpointPolicy: 'system_only',
  },
  ollama: {
    toolDialect: 'ollama_native',
    thinkingMode: 'none',
  },
  opencode_go: {
    toolDialect: 'openai_function',
    thinkingMode: 'none',
  },
  opencode_zen: {
    toolDialect: 'openai_function',
    thinkingMode: 'effort',
    defaultSkillPack: 'openai-o-series',
  },
  managed_proxy: {
    toolDialect: 'openai_function',
    thinkingMode: 'adaptive',
  },
};

export function defaultNativeForProvider(providerType: ProviderType): ModelNativeProfile {
  const d = PROVIDER_DEFAULTS[providerType];
  return {
    toolDialect: d.toolDialect,
    thinkingMode: d.thinkingMode,
    ...(d.cacheBreakpointPolicy !== undefined
      ? { cacheBreakpointPolicy: d.cacheBreakpointPolicy }
      : {}),
    ...(d.cacheTtl !== undefined ? { cacheTtl: d.cacheTtl } : {}),
    ...(d.defaultSkillPack !== undefined ? { defaultSkillPack: d.defaultSkillPack } : {}),
  };
}

/**
 * Resolve native profile for a seed/profile row. Seed `native` wins;
 * otherwise provider-type defaults apply.
 */
export function getNativeProfile(
  entry: Pick<SeedModelEntry | ModelProfile, 'providerType' | 'native'>,
): ModelNativeProfile {
  if (entry.native !== undefined) {
    return entry.native;
  }
  return defaultNativeForProvider(entry.providerType);
}

/**
 * Model families trained on the `apply_patch` diff format (the same set
 * OpenCode serves its Patch tool to). models.dev carries no edit-dialect
 * fact, so this is a family heuristic by model id — the same pattern as the
 * providers package's `heuristicSupportsNativeTools`. A seed
 * `native.editDialect` always wins over this (see {@link resolveEditDialect}).
 */
const APPLY_PATCH_MODEL_RE = /(^|[\/\s:])(?:example[/-]model-\d+|codex|o3(?:-|$)|o4(?:-|$))/i;

export function editDialectForModel(modelId: string): EditToolDialect | undefined {
  return APPLY_PATCH_MODEL_RE.test(modelId) ? 'apply-patch' : undefined;
}

/**
 * One owner for "which mutation primitive does this turn advertise":
 * explicit seed/profile override, then family heuristic, then `replace`.
 */
export function resolveEditDialect(args: {
  readonly modelId: string;
  readonly native?: Pick<ModelNativeProfile, 'editDialect'>;
}): EditToolDialect {
  return args.native?.editDialect ?? editDialectForModel(args.modelId) ?? 'replace';
}

/** Tiny routing bias when native dialect matches tool-heavy tasks (≤ +0.10). */
export function nativeRoutingBias(args: {
  readonly native: ModelNativeProfile;
  readonly needsTools: boolean;
  readonly needsThinking: boolean;
}): number {
  let bias = 0;
  if (args.needsTools && args.native.toolDialect !== 'ollama_prompt_fence') {
    bias += 0.05;
  }
  if (
    args.needsThinking &&
    (args.native.thinkingMode === 'effort' ||
      args.native.thinkingMode === 'budget_tokens' ||
      args.native.thinkingMode === 'adaptive')
  ) {
    bias += 0.05;
  }
  return Math.min(0.1, bias);
}

export type { ToolWireDialect, ThinkingMode, CacheBreakpointPolicy, ModelNativeProfile };
