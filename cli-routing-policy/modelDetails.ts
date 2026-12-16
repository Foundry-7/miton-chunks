import type { LLMProvider, ModelFactSource, ProviderModel } from './shared-types';
import {
  MODELS_DEV_URL,
  modelsDevModelFor,
  providerModelFromRow,
  vendoredModelsDevCatalogue,
  type ModelsDevCatalogue,
} from '../catalogue-client/modelsDevCatalogue';

interface LegacyPricedModel extends ProviderModel {
  readonly costPerMillionInput?: unknown;
  readonly costPerMillionOutput?: unknown;
  readonly costPerMillionCacheRead?: unknown;
  readonly costPerMillionCacheWrite?: unknown;
}

export interface CacheUsageTotals {
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

export interface ModelContextDetails {
  readonly providerId: string;
  readonly providerName: string;
  readonly model: string;
  readonly displayName: string;
  readonly contextWindow: number | null;
  readonly maxOutput: number | null;
  readonly availableInput: number | null;
  readonly contextSource: ModelFactSource;
  readonly contextSourceUrl?: string;
  readonly contextVerifiedAt?: string;
  readonly cacheSupported: boolean;
  readonly cacheReadPerMillion: number | null;
  readonly cacheWritePerMillion: number | null;
  readonly inputPerMillion: number | null;
  readonly outputPerMillion: number | null;
  readonly usageMultiplier: number;
  readonly rateSource: ModelFactSource | 'unknown';
  readonly rateSourceUrl?: string;
  readonly rateVerifiedAt?: string;
}

const OFFICIAL_CONTEXT_URLS: Readonly<Record<string, string>> = {
  anthropic: 'https://platform.claude.com/docs/en/about-claude/models',
  openai: 'https://platform.openai.com/docs/models',
  gemini: 'https://ai.google.dev/example/model-60/docs/models',
  google: 'https://ai.google.dev/example/model-60/docs/models',
  openrouter: 'https://openrouter.ai/docs/guides/overview/models',
  'opencode-go': 'https://opencode.ai/docs/console/go/',
  'opencode-zen': 'https://opencode.ai/docs/console/models/',
};

const OFFICIAL_RATE_URLS: Readonly<Record<string, string>> = {
  anthropic: 'https://platform.claude.com/docs/en/about-claude/pricing',
  openai: 'https://developers.openai.com/api/docs/models',
  gemini: 'https://ai.google.dev/example/model-60/docs/pricing',
  google: 'https://ai.google.dev/example/model-60/docs/pricing',
  openrouter: 'https://openrouter.ai/docs/guides/overview/models',
  'opencode-go': 'https://opencode.ai/docs/console/go/',
  'opencode-zen': 'https://opencode.ai/docs/console/models/',
};

function officialProviderId(providerId: string): string {
  switch (providerId) {
    case 'gemini':
      return 'google';
    case 'opencode_go':
      return 'opencode-go';
    case 'opencode_zen':
      return 'opencode-zen';
    default:
      return providerId;
  }
}

function validNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function legacyRate(value: unknown): number | null {
  return validNonNegative(value);
}

function labelledUsageMultiplier(value: string | undefined): number {
  if (value === undefined) return 1;
  const match = /(\d+(?:\.\d+)?)\s*[x×]\s*usage\b/i.exec(value);
  const parsed = match === null ? 1 : Number.parseFloat(match[1] ?? '');
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

export function cacheHitPercent(usage: CacheUsageTotals): number | null {
  const totalInput = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  return totalInput > 0 ? (usage.cacheReadTokens / totalInput) * 100 : null;
}

export function totalPromptTokens(usage: CacheUsageTotals): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

export function formatCacheHitPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

export function formatTokenCount(value: number | null): string {
  if (value === null) return '—';
  return value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
    : value >= 1_000
      ? `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`
      : String(value);
}

export function resolveModelContext(
  provider: LLMProvider,
  model: string,
  catalogue: ModelsDevCatalogue = vendoredModelsDevCatalogue(),
): ModelContextDetails {
  const advertisedModel = provider.info.models.find((candidate) => candidate.id === model) as
    LegacyPricedModel | undefined;
  const catalogueRow = modelsDevModelFor(catalogue, provider.info.id, model);
  const catalogueModel =
    catalogueRow === undefined
      ? undefined
      : (providerModelFromRow(catalogueRow, new Date().toISOString()) as LegacyPricedModel);
  const advertisedContextKnown =
    advertisedModel !== undefined &&
    advertisedModel.contextSource !== 'unknown' &&
    advertisedModel.contextWindow > 0;
  const advertisedOutputKnown = advertisedModel !== undefined && advertisedModel.maxOutput > 0;
  const advertisedPricingKnown =
    advertisedModel?.rateCard !== undefined ||
    (legacyRate(advertisedModel?.costPerMillionInput) !== null &&
      legacyRate(advertisedModel?.costPerMillionOutput) !== null);
  const contextModel =
    advertisedModel?.contextSource === 'user' || advertisedContextKnown
      ? advertisedModel
      : (catalogueModel ?? advertisedModel);
  const outputModel =
    advertisedModel?.contextSource === 'user' || advertisedOutputKnown
      ? advertisedModel
      : (catalogueModel ?? advertisedModel);
  const pricingModel =
    advertisedModel?.contextSource === 'user' || advertisedPricingKnown
      ? advertisedModel
      : (catalogueModel ?? advertisedModel);
  const contextWindow =
    contextModel?.contextWindow !== undefined && contextModel.contextWindow > 0
      ? contextModel.contextWindow
      : null;
  const maxOutput =
    outputModel?.maxOutput !== undefined && outputModel.maxOutput > 0
      ? outputModel.maxOutput
      : null;
  const rateCard = pricingModel?.rateCard;
  const usageMultiplier =
    rateCard?.usageMultiplier ??
    (typeof pricingModel?.usageMultiplier === 'number' && pricingModel.usageMultiplier >= 1
      ? pricingModel.usageMultiplier
      : labelledUsageMultiplier(pricingModel?.displayName));
  const baseInputPerMillion =
    rateCard?.inputPerMillion ?? legacyRate(pricingModel?.costPerMillionInput) ?? null;
  const baseOutputPerMillion =
    rateCard?.outputPerMillion ?? legacyRate(pricingModel?.costPerMillionOutput) ?? null;
  const baseCacheReadPerMillion =
    rateCard !== undefined
      ? (rateCard.cacheReadPerMillion ?? null)
      : (legacyRate(pricingModel?.costPerMillionCacheRead) ?? null);
  const baseCacheWritePerMillion =
    rateCard !== undefined
      ? (rateCard.cacheWritePerMillion ?? null)
      : (legacyRate(pricingModel?.costPerMillionCacheWrite) ?? null);
  const cacheReadPerMillion =
    baseCacheReadPerMillion === null ? null : baseCacheReadPerMillion / usageMultiplier;
  const cacheWritePerMillion =
    baseCacheWritePerMillion === null ? null : baseCacheWritePerMillion / usageMultiplier;
  const contextSource =
    contextModel?.contextSource ??
    (contextModel === catalogueModel && catalogueModel !== undefined ? 'curated' : 'unknown');
  const contextSourceUrl =
    contextModel?.contextSourceUrl ??
    (catalogueModel !== undefined
      ? MODELS_DEV_URL
      : OFFICIAL_CONTEXT_URLS[officialProviderId(provider.info.id)]);
  const rateSource =
    rateCard?.source ??
    (pricingModel === catalogueModel && catalogueModel !== undefined
      ? 'provider-catalogue'
      : 'unknown');
  const rateSourceUrl =
    rateCard?.sourceUrl ??
    (catalogueModel !== undefined
      ? MODELS_DEV_URL
      : OFFICIAL_RATE_URLS[officialProviderId(provider.info.id)]);
  return {
    providerId: provider.info.id,
    providerName: provider.info.name,
    model,
    displayName: advertisedModel?.displayName ?? pricingModel?.displayName ?? model,
    contextWindow,
    maxOutput,
    availableInput:
      contextWindow === null || maxOutput === null ? null : Math.max(0, contextWindow - maxOutput),
    contextSource,
    ...(contextSourceUrl === undefined ? {} : { contextSourceUrl }),
    ...(contextModel?.contextVerifiedAt === undefined
      ? {}
      : { contextVerifiedAt: contextModel.contextVerifiedAt }),
    cacheSupported:
      pricingModel?.supportsPromptCache === true ||
      cacheReadPerMillion !== null ||
      cacheWritePerMillion !== null,
    cacheReadPerMillion,
    cacheWritePerMillion,
    inputPerMillion: baseInputPerMillion === null ? null : baseInputPerMillion / usageMultiplier,
    outputPerMillion: baseOutputPerMillion === null ? null : baseOutputPerMillion / usageMultiplier,
    usageMultiplier,
    rateSource,
    ...(rateSourceUrl === undefined ? {} : { rateSourceUrl }),
    ...(rateCard?.verifiedAt === undefined ? {} : { rateVerifiedAt: rateCard.verifiedAt }),
  };
}
