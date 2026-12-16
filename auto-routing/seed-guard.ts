import type {
  SeedModelEntry,
  Strength,
  ModelCapabilities,
  CostProfile,
  ModelNativeProfile,
  ToolWireDialect,
  ThinkingMode,
  CacheBreakpointPolicy,
} from './shared-types';
import type { ProviderType } from './shared-types';

const REQUIRED_SEED_KEYS: readonly (keyof SeedModelEntry)[] = [
  'provider',
  'model',
  'displayName',
  'providerType',
  'releaseDate',
  'contextWindow',
  'maxOutput',
  'capabilities',
  'cost',
  'strengths',
  'summary',
];

const REQUIRED_CAP_KEYS: readonly (keyof ModelCapabilities)[] = [
  'contextWindow',
  'maxOutput',
  'supportsTools',
  'supportsThinking',
  'supportsImages',
  'supportsJsonMode',
  'supportsPromptCache',
];

const REQUIRED_COST_KEYS: readonly (keyof CostProfile)[] = [
  'costPerMillionInput',
  'costPerMillionOutput',
  'costPerMillionCacheRead',
  'costPerMillionCacheWrite',
];

const VALID_PROVIDER_TYPES: readonly ProviderType[] = [
  'anthropic',
  'openai',
  'gemini',
  'openrouter',
  'ollama',
  'opencode_go',
  'opencode_zen',
  'managed_proxy',
];

const VALID_STRENGTHS: readonly Strength[] = [
  'long_context',
  'code',
  'multilingual',
  'vision',
  'reasoning',
  'tool_use',
  'fast',
  'cheap',
  'local',
  'thinking',
  'json_mode',
  'prompt_cache',
  'free',
];

const VALID_TOOL_DIALECTS: readonly ToolWireDialect[] = [
  'anthropic_tool_use',
  'openai_function',
  'gemini_function',
  'ollama_native',
  'ollama_prompt_fence',
  'openrouter_passthrough',
];

const VALID_THINKING_MODES: readonly ThinkingMode[] = [
  'none',
  'effort',
  'budget_tokens',
  'adaptive',
];

const VALID_CACHE_POLICIES: readonly CacheBreakpointPolicy[] = [
  'system_only',
  'system_and_tools',
  'system_tools_last_stable_turn',
];

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function hasAllKeys(obj: Record<string, unknown>, keys: readonly string[]): boolean {
  return keys.every((k) => k in obj);
}

function isPositiveNumber(val: unknown): val is number {
  return typeof val === 'number' && val > 0 && Number.isFinite(val);
}

function isNonNegativeNumber(val: unknown): val is number {
  return typeof val === 'number' && val >= 0 && Number.isFinite(val);
}

function isBoolean(val: unknown): val is boolean {
  return typeof val === 'boolean';
}

function isString(val: unknown): val is string {
  return typeof val === 'string' && val.length > 0;
}

export function isValidSeedModelEntry(val: unknown): val is SeedModelEntry {
  if (!isRecord(val) || !hasAllKeys(val, REQUIRED_SEED_KEYS as unknown as string[])) {
    return false;
  }
  if (!isString(val['provider']) || !isString(val['model']) || !isString(val['displayName'])) {
    return false;
  }
  if (!VALID_PROVIDER_TYPES.includes(val['providerType'] as ProviderType)) {
    return false;
  }
  if (!isString(val['releaseDate'])) {
    return false;
  }
  if (!isPositiveNumber(val['contextWindow']) || !isPositiveNumber(val['maxOutput'])) {
    return false;
  }
  if (
    !isRecord(val['capabilities']) ||
    !hasAllKeys(
      val['capabilities'] as Record<string, unknown>,
      REQUIRED_CAP_KEYS as unknown as string[],
    )
  ) {
    return false;
  }
  if (
    val['usageMultiplier'] !== undefined &&
    (!isPositiveNumber(val['usageMultiplier']) || val['usageMultiplier'] < 1)
  ) {
    return false;
  }
  const caps = val['capabilities'] as Record<string, unknown>;
  if (
    !isPositiveNumber(caps['contextWindow']) ||
    !isPositiveNumber(caps['maxOutput']) ||
    !isBoolean(caps['supportsTools']) ||
    !isBoolean(caps['supportsThinking']) ||
    !isBoolean(caps['supportsImages']) ||
    !isBoolean(caps['supportsJsonMode']) ||
    !isBoolean(caps['supportsPromptCache'])
  ) {
    return false;
  }
  if (
    !isRecord(val['cost']) ||
    !hasAllKeys(val['cost'] as Record<string, unknown>, REQUIRED_COST_KEYS as unknown as string[])
  ) {
    return false;
  }
  const cost = val['cost'] as Record<string, unknown>;
  if (
    !isNonNegativeNumber(cost['costPerMillionInput']) ||
    !isNonNegativeNumber(cost['costPerMillionOutput']) ||
    !isNonNegativeNumber(cost['costPerMillionCacheRead']) ||
    !isNonNegativeNumber(cost['costPerMillionCacheWrite'])
  ) {
    return false;
  }
  if (!Array.isArray(val['strengths'])) {
    return false;
  }
  for (const s of val['strengths'] as unknown[]) {
    if (!VALID_STRENGTHS.includes(s as Strength)) {
      return false;
    }
  }
  if (!isString(val['summary']) || (val['summary'] as string).length > 140) {
    return false;
  }
  if (val['native'] !== undefined && !isValidNativeProfile(val['native'])) {
    return false;
  }
  return true;
}

function isValidNativeProfile(val: unknown): val is ModelNativeProfile {
  if (!isRecord(val)) return false;
  if (!VALID_TOOL_DIALECTS.includes(val['toolDialect'] as ToolWireDialect)) return false;
  if (!VALID_THINKING_MODES.includes(val['thinkingMode'] as ThinkingMode)) return false;
  if (
    val['cacheBreakpointPolicy'] !== undefined &&
    !VALID_CACHE_POLICIES.includes(val['cacheBreakpointPolicy'] as CacheBreakpointPolicy)
  ) {
    return false;
  }
  if (val['cacheTtl'] !== undefined && val['cacheTtl'] !== '5m' && val['cacheTtl'] !== '1h') {
    return false;
  }
  if (
    val['defaultThinkingBudget'] !== undefined &&
    !isPositiveNumber(val['defaultThinkingBudget'])
  ) {
    return false;
  }
  if (val['defaultSkillPack'] !== undefined && typeof val['defaultSkillPack'] !== 'string') {
    return false;
  }
  if (val['preferTools'] !== undefined && !Array.isArray(val['preferTools'])) return false;
  if (val['avoidTools'] !== undefined && !Array.isArray(val['avoidTools'])) return false;
  if (val['supportedKnobs'] !== undefined && !Array.isArray(val['supportedKnobs'])) return false;
  return true;
}

export function validateSeedArray(data: unknown): SeedModelEntry[] {
  if (!Array.isArray(data)) {
    throw new Error('Seed file must be a JSON array');
  }
  const valid: SeedModelEntry[] = [];
  for (let i = 0; i < data.length; i++) {
    const entry = data[i] as unknown;
    if (!isValidSeedModelEntry(entry)) {
      throw new Error(`Invalid seed entry at index ${i}: ${JSON.stringify(data[i])}`);
    }
    valid.push(entry);
  }
  if (valid.length === 0) {
    throw new Error('Seed file must contain at least one model entry');
  }
  return valid;
}
