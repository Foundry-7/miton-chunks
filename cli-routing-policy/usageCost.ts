import {
  isPlanConnectionId,
  type LLMProvider,
  type ModelFactSource,
  type ModelRateCard,
  type ModelRateTier,
  type TokenUsage,
  calculateCacheInputCost,
} from './shared-types';
import {
  MODELS_DEV_URL,
  modelsDevModelFor,
  providerModelFromRow,
  vendoredModelsDevCatalogue,
} from '../catalogue-client/modelsDevCatalogue';

interface PricedProviderModel {
  readonly id: string;
  readonly displayName?: unknown;
  readonly costPerMillionInput?: unknown;
  readonly costPerMillionOutput?: unknown;
  readonly costPerMillionCacheRead?: unknown;
  readonly costPerMillionCacheWrite?: unknown;
  readonly usageMultiplier?: unknown;
  readonly rateCard?: ModelRateCard;
  readonly contextSource?: string;
  readonly contextSourceUrl?: string;
}

export type UsageBillingClass = 'payg' | 'free-tier' | 'plan-included' | 'local' | 'unknown';

interface ModelPricing {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number | null;
  readonly cacheWrite: number | null;
  readonly requestUsd: number;
  readonly source: 'catalogue' | 'custom';
  readonly rateSource: ModelFactSource;
  readonly usageMultiplier: number;
  readonly sourceUrl?: string;
}

export interface UsageCostEstimate {
  readonly costUsd: number | null;
  readonly source: 'catalogue' | 'custom' | 'local' | 'unknown';
  readonly billingClass: UsageBillingClass;
  readonly inputCostUsd: number | null;
  readonly outputCostUsd: number | null;
  readonly cacheReadCostUsd: number | null;
  readonly cacheWriteCostUsd: number | null;
  readonly requestCostUsd: number | null;
  readonly rateSource: ModelFactSource | 'local' | 'unknown';
  readonly rateSourceUrl?: string;
}

function findCatalogueModel(provider: LLMProvider, model: string): PricedProviderModel | undefined {
  const row = modelsDevModelFor(vendoredModelsDevCatalogue(), provider.info.id, model);
  return row === undefined
    ? undefined
    : (providerModelFromRow(row, new Date(0).toISOString()) as PricedProviderModel);
}

function findModel(provider: LLMProvider, model: string): PricedProviderModel | undefined {
  const advertised = provider.info.models.find((candidate) => candidate.id === model) as
    PricedProviderModel | undefined;
  const advertisedPricingKnown =
    typeof advertised?.costPerMillionInput === 'number' &&
    Number.isFinite(advertised.costPerMillionInput) &&
    advertised.costPerMillionInput >= 0 &&
    typeof advertised?.costPerMillionOutput === 'number' &&
    Number.isFinite(advertised.costPerMillionOutput) &&
    advertised.costPerMillionOutput >= 0;
  if (
    advertised !== undefined &&
    (advertised.contextSource === 'user' ||
      advertised.rateCard !== undefined ||
      advertisedPricingKnown ||
      isPlanConnectionId(provider.info.id))
  ) {
    return advertised;
  }
  return findCatalogueModel(provider, model) ?? advertised;
}

function selectTier(card: ModelRateCard, usage: TokenUsage): ModelRateTier | null {
  const tiers = card.tiers;
  if (tiers === undefined || tiers.length === 0) return null;
  const totalInput =
    usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  return (
    [...tiers]
      .sort((left, right) => (left.minimumContextTokens ?? 0) - (right.minimumContextTokens ?? 0))
      .filter((tier) => (tier.minimumContextTokens ?? 0) <= totalInput)
      .at(-1) ??
    tiers[0] ??
    null
  );
}

function pricingFromRateCard(
  card: ModelRateCard,
  usage: TokenUsage,
  source: 'catalogue' | 'custom',
): ModelPricing {
  const tier = selectTier(card, usage);
  const usageMultiplier = validUsageMultiplier(card.usageMultiplier);
  return {
    input: (tier?.inputPerMillion ?? card.inputPerMillion) / usageMultiplier,
    output: (tier?.outputPerMillion ?? card.outputPerMillion) / usageMultiplier,
    cacheRead:
      (tier?.cacheReadPerMillion ?? card.cacheReadPerMillion ?? null) === null
        ? null
        : (tier?.cacheReadPerMillion ?? card.cacheReadPerMillion ?? 0) / usageMultiplier,
    cacheWrite:
      (tier?.cacheWritePerMillion ?? card.cacheWritePerMillion ?? null) === null
        ? null
        : (tier?.cacheWritePerMillion ?? card.cacheWritePerMillion ?? 0) / usageMultiplier,
    requestUsd: (card.requestUsd ?? 0) / usageMultiplier,
    source,
    rateSource: card.source,
    usageMultiplier,
    sourceUrl: card.sourceUrl,
  };
}

function validUsageMultiplier(value: unknown, fallback = 1): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? value : fallback;
}

function labelledUsageMultiplier(value: unknown): number {
  if (typeof value !== 'string') return 1;
  const match = /(\d+(?:\.\d+)?)\s*[x×]\s*usage\b/i.exec(value);
  return match === null ? 1 : validUsageMultiplier(Number.parseFloat(match[1] ?? ''), 1);
}

function modelUsageMultiplier(entry: PricedProviderModel | undefined): number {
  return validUsageMultiplier(entry?.usageMultiplier, labelledUsageMultiplier(entry?.displayName));
}

function billingClassFor(provider: LLMProvider, model: string): UsageBillingClass {
  if (isPlanConnectionId(provider.info.id)) return 'plan-included';
  const entry = findModel(provider, model);
  const input = entry?.rateCard?.inputPerMillion ?? entry?.costPerMillionInput;
  const output = entry?.rateCard?.outputPerMillion ?? entry?.costPerMillionOutput;
  return input === 0 && output === 0 ? 'free-tier' : 'payg';
}

function findModelPricing(
  provider: LLMProvider,
  model: string,
  usage: TokenUsage,
): ModelPricing | null {
  const entry = findModel(provider, model);
  if (entry?.rateCard !== undefined) {
    const rateCard =
      entry.rateCard.usageMultiplier === undefined
        ? { ...entry.rateCard, usageMultiplier: modelUsageMultiplier(entry) }
        : entry.rateCard;
    return pricingFromRateCard(
      rateCard,
      usage,
      entry.rateCard.source === 'user' ? 'custom' : 'catalogue',
    );
  }
  if (
    entry !== undefined &&
    typeof entry.costPerMillionInput === 'number' &&
    Number.isFinite(entry.costPerMillionInput) &&
    entry.costPerMillionInput >= 0 &&
    typeof entry.costPerMillionOutput === 'number' &&
    Number.isFinite(entry.costPerMillionOutput) &&
    entry.costPerMillionOutput >= 0
  ) {
    const usageMultiplier = modelUsageMultiplier(entry);
    return {
      input: entry.costPerMillionInput / usageMultiplier,
      output: entry.costPerMillionOutput / usageMultiplier,
      cacheRead:
        typeof entry.costPerMillionCacheRead === 'number' &&
        Number.isFinite(entry.costPerMillionCacheRead) &&
        entry.costPerMillionCacheRead >= 0
          ? entry.costPerMillionCacheRead / usageMultiplier
          : null,
      cacheWrite:
        typeof entry.costPerMillionCacheWrite === 'number' &&
        Number.isFinite(entry.costPerMillionCacheWrite) &&
        entry.costPerMillionCacheWrite >= 0
          ? entry.costPerMillionCacheWrite / usageMultiplier
          : null,
      requestUsd: 0,
      source: entry.contextSource === 'provider-catalogue' ? 'catalogue' : 'custom',
      rateSource: entry.contextSource === 'provider-catalogue' ? 'provider-catalogue' : 'user',
      usageMultiplier,
      ...(entry.contextSource === 'provider-catalogue'
        ? { sourceUrl: entry.contextSourceUrl ?? MODELS_DEV_URL }
        : {}),
    };
  }
  return null;
}

/** Estimate spend without inventing a cache price that the provider did not publish. */
export function estimateUsageCost(
  provider: LLMProvider,
  model: string,
  usage: TokenUsage,
): UsageCostEstimate {
  if (provider.info.id === 'ollama' || provider.info.providerType === 'ollama') {
    return {
      costUsd: 0,
      source: 'local',
      billingClass: 'local',
      inputCostUsd: 0,
      outputCostUsd: 0,
      cacheReadCostUsd: 0,
      cacheWriteCostUsd: 0,
      requestCostUsd: 0,
      rateSource: 'local',
    };
  }
  const pricing = findModelPricing(provider, model, usage);
  if (pricing === null) {
    if (isPlanConnectionId(provider.info.id)) {
      return {
        costUsd: 0,
        source: 'unknown',
        billingClass: 'plan-included',
        inputCostUsd: 0,
        outputCostUsd: 0,
        cacheReadCostUsd: 0,
        cacheWriteCostUsd: 0,
        requestCostUsd: 0,
        rateSource: 'unknown',
      };
    }
    return {
      costUsd: null,
      source: 'unknown',
      billingClass: 'unknown',
      inputCostUsd: null,
      outputCostUsd: null,
      cacheReadCostUsd: null,
      cacheWriteCostUsd: null,
      requestCostUsd: null,
      rateSource: 'unknown',
    };
  }

  const structuredInputCost =
    usage.cache === undefined
      ? null
      : calculateCacheInputCost(usage.cache, {
          inputPerMillion: pricing.input,
          cacheReadPerMillion: pricing.cacheRead,
          cacheWritePerMillion: pricing.cacheWrite,
        });
  const hasUnknownCacheRate =
    (usage.cache !== undefined && structuredInputCost === null) ||
    (usage.cache === undefined &&
      (((usage.cacheReadTokens ?? 0) > 0 && pricing.cacheRead === null) ||
        ((usage.cacheWriteTokens ?? 0) > 0 && pricing.cacheWrite === null)));
  if (hasUnknownCacheRate) {
    const billingClass = billingClassFor(provider, model);
    if (billingClass === 'plan-included') {
      return {
        costUsd: 0,
        source: 'unknown',
        billingClass,
        inputCostUsd: 0,
        outputCostUsd: 0,
        cacheReadCostUsd: 0,
        cacheWriteCostUsd: 0,
        requestCostUsd: 0,
        rateSource: pricing.rateSource,
        rateSourceUrl: pricing.sourceUrl,
      };
    }
    return {
      costUsd: null,
      source: 'unknown',
      billingClass,
      inputCostUsd: null,
      outputCostUsd: null,
      cacheReadCostUsd: null,
      cacheWriteCostUsd: null,
      requestCostUsd: null,
      rateSource: pricing.rateSource,
      rateSourceUrl: pricing.sourceUrl,
    };
  }

  const inputCostUsd =
    usage.cache === undefined
      ? (usage.inputTokens * pricing.input) / 1_000_000
      : (structuredInputCost ?? 0);
  const outputCostUsd = (usage.outputTokens * pricing.output) / 1_000_000;
  const cacheReadCostUsd =
    ((usage.cache?.cacheHitTokens ?? usage.cacheReadTokens ?? 0) * (pricing.cacheRead ?? 0)) /
    1_000_000;
  const cacheWriteCostUsd =
    ((usage.cache?.cacheWriteTokens ?? usage.cacheWriteTokens ?? 0) * (pricing.cacheWrite ?? 0)) /
    1_000_000;
  const requestCostUsd = pricing.requestUsd;
  const totalCostUsd =
    usage.cache === undefined
      ? inputCostUsd + outputCostUsd + cacheReadCostUsd + cacheWriteCostUsd + requestCostUsd
      : inputCostUsd + outputCostUsd + requestCostUsd;
  return {
    costUsd: totalCostUsd,
    source: pricing.source,
    billingClass: billingClassFor(provider, model),
    inputCostUsd,
    outputCostUsd,
    cacheReadCostUsd,
    cacheWriteCostUsd,
    requestCostUsd,
    rateSource: pricing.rateSource,
    rateSourceUrl: pricing.sourceUrl,
  };
}

export interface CompletionCostEstimate extends UsageCostEstimate {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Give the composer a bounded, clearly-labelled estimate before a turn starts. */
export function estimateCompletionCost(
  provider: LLMProvider,
  model: string,
  prompt: string,
  contextTokens = 0,
): CompletionCostEstimate {
  const inputTokens = Math.max(1, contextTokens + Math.ceil(prompt.length / 4));
  const modelInfo = provider.info.models.find((candidate) => candidate.id === model);
  const outputCap = modelInfo?.maxOutput ?? 2_048;
  const outputTokens = Math.min(
    Math.max(1, outputCap),
    Math.max(256, Math.min(2_048, Math.ceil(inputTokens * 0.5))),
  );
  const estimate = estimateUsageCost(provider, model, { inputTokens, outputTokens });
  return { ...estimate, inputTokens, outputTokens };
}

/** Footer / rail session dollars. Coding-plan rows with no PAYG rate stay `included`. */
export function formatCliSessionCost(
  costUsd: number | null,
  billingClass: UsageBillingClass,
): string {
  if (billingClass === 'plan-included' && (costUsd === null || costUsd === 0)) return 'included';
  if (costUsd === null) return '—';
  return `$${costUsd.toFixed(3)}`;
}

/** Footer / rail next-turn estimate. Local engines keep a dash; plans stay `included`. */
export function formatCliNextEst(costUsd: number | null, billingClass: UsageBillingClass): string {
  if (billingClass === 'local') return '—';
  if (billingClass === 'plan-included' && (costUsd === null || costUsd === 0)) return 'included';
  if (costUsd === null) return '—';
  return `~$${costUsd.toFixed(3)}`;
}
