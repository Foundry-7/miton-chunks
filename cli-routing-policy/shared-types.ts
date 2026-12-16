// Shared types for cli-routing-policy (extracted Dec 2026).
// Most names are re-exported from the auto-routing chunk's shim; the rest
// were extracted from Miton's @miton/shared or are minimal stand-ins
// (marked below) for large interfaces this chunk only touches structurally.

export * from '../auto-routing/shared-types';
export type { ProviderModel, ModelRateCard, ModelRateTier } from '../catalogue-client/reasoning';
export type { CatalogueFactsQualityObservation } from '../catalogue-client/catalogueFacts';

/**
 * Minimal structural stand-in for Miton's LLMProvider interface.
 * The routing policy only reads provider identity/info and passes the
 * provider through; supply your real provider type in your own fork.
 */
export interface LLMProvider {
  readonly info: { readonly id: string; readonly name: string; [key: string]: unknown };
  [key: string]: unknown;
}

export type SupportedPaidPlanId = string;

export interface PaidPlanEntry {
  /** Stable id (lowercase kebab-case). Used as the `referral_url(plan_id)` arg. */
  readonly id: string;
  /** Human-readable display name shown in the panel. */
  readonly displayName: string;
  /** Provider id this plan belongs to (matches `Strength` provider families). */
  readonly providerId: string;
  /** Subscription vs PAYG. */
  readonly kind: PaidPlanKind;
  /** Geographic route. */
  readonly route: PaidPlanRoute;
  /** Hosting region (drives the `us_models` / `cn_models` / `eu_hosted` chips). */
  readonly region: PaidPlanRegion;
  /** USD monthly anchor. `null` for pay-as-you-go, unknown or retired offers. */
  readonly monthlyCostUsd: number | null;
  /** Optional AUD / EUR localised hints. */
  readonly monthlyCostAud?: PaidPlanPriceHint;
  readonly monthlyCostEur?: PaidPlanPriceHint;
  /** Direct HTTPS signup URL (no referral code). */
  readonly signupUrl: string;
  /**
   * Referral URL template with a `{code}` placeholder. The actual code is
   * resolved at runtime by the 1.7.1j Tauri `referral_url(plan_id)` command
   * from a Tauri-side env var, per ADR-0047 §"Referral code source".
   */
  readonly referralUrlTemplate: string;
  /** Rough included usage (free-text summary: "300 messages/5h", "unlimited"). */
  readonly includedUsage: string;
  /** Structured usage cap, when the plan has a metered limit (G). */
  readonly cap?: PlanUsageCap;
  /** Merchandising / affiliate-display chips. */
  readonly tags: readonly PaidPlanTag[];
  /** Use cases the plan is best for (drives the `best_for_*` chip consistency). */
  readonly bestFor: readonly UseCase[];
  /** Free-form human note (UI hints, caveats). */
  readonly notes: string;
  /** Source-backed review record; unknown and retired rows publish no commercial claim. */
  readonly evidence: RegistryEvidence;
  /** ISO date of supported facts only; absent for unknown and retired rows. */
  readonly lastVerified?: string;
}

export interface PaidPlanFxRates {
  readonly asOf: string;
  readonly usdToAud: number;
  readonly usdToEur: number;
  readonly evidence: RegistryEvidence;
}

export type PaidPlanRegistry = Readonly<Record<string, PaidPlanEntry>>;

export interface RegistryEvidence {
  readonly status: RegistryEvidenceStatus;
  readonly checkedAt: string;
  readonly reviewer: string;
  readonly sourceUrls: readonly string[];
  readonly scope: readonly RegistryEvidenceScope[];
  readonly summary: string;
}

export type RegistryEvidenceScope =
  | 'plan-identity'
  | 'plan-price'
  | 'plan-usage'
  | 'plan-availability'
  | 'account-access'
  | 'account-quota'
  | 'data-retention'
  | 'signup-url'
  | 'referral-template'
  | 'display-fx';

export type RegistryEvidenceStatus = 'verified' | 'unknown' | 'retired';

export interface PlanUsageCap extends PlanUsageWindow {
  /** Explicit denomination for credit-based allowances. */
  readonly creditKind?: PlanCreditKind;
  /** Reset behaviour supported by the provider source. */
  readonly resetSemantics?: PlanResetSemantics;
  /** Optional secondary window (e.g. Ollama's weekly on top of the 5h). */
  readonly secondaryLimit?: number;
  readonly secondaryWindow?: UsageCapWindow;
  /** Additional windows when a plan exposes more than two allowances. */
  readonly additionalWindows?: readonly PlanUsageWindow[];
}

export interface PlanUsageWindow {
  readonly window: UsageCapWindow;
  readonly limit: number;
  readonly unit: UsageCapUnit;
  /** Free-text clarification, e.g. "rolling 5h window". */
  readonly note?: string;
}

export type UsageCapWindow = '5h' | 'day' | 'weekly' | 'monthly' | 'permanent';

export interface SharedSpendHeadroom {
  status: 'normal' | 'warning' | 'critical';
  ratio: number;
  usedUsd: number;
  budgetUsd: number;
  projectedOverageDay?: number;
}

export interface TelemetrySnapshot {
  avgLatencyMs: number;
  avgTokensPerSecond: number;
  calls: number;
  errors: number;
  stalls: number;
  lastUpdated: string;
  /** Number of Fusion panel calls routed through this model as synthesiser. */
  fusionCallCount?: number;
  /** Average cost in USD per Fusion call where this model was the synthesiser. */
  fusionAvgCost?: number;
  /** Number of errors observed while host network was offline (exempt from penalty). */
  offlineErrors?: number;
  /** Number of stalls observed while host network was offline (exempt from penalty). */
  offlineStalls?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Provider-neutral cache accounting; flat fields above remain compatible. */
  cache?: import('./cache').CacheUsageBreakdown;
  /**
   * ADR-0259 — tokens the model spent on internal reasoning (OpenAI
   * `output_tokens_details.reasoning_tokens`, Anthropic thinking). Already
   * counted inside `outputTokens`; surfaced separately so cost/latency
   * telemetry can split visible prose from hidden reasoning.
   */
  reasoningTokens?: number;
}

export type Strength =
  | 'long_context'
  | 'code'
  | 'multilingual'
  | 'vision'
  | 'reasoning'
  | 'tool_use'
  | 'fast'
  | 'cheap'
  | 'local'
  | 'free'
  | 'thinking'
  | 'json_mode'
  | 'prompt_cache';

export type ModelFactSource =
  'official' | 'provider-catalogue' | 'curated' | 'user' | 'inferred' | 'unknown';

export function calculateCacheInputCost(
  usage: CacheUsageBreakdown,
  rates: CacheCostRates,
): number | null {
  const missRate = rates.inputPerMillion;
  const readRate = rates.cacheReadPerMillion;
  const writeRate = rates.cacheWritePerMillion;
  if (usage.cacheMissTokens > 0 && typeof missRate !== 'number') return null;
  if (usage.cacheHitTokens > 0 && typeof readRate !== 'number') return null;
  if (usage.cacheWriteTokens > 0 && typeof writeRate !== 'number') return null;

  return (
    (usage.cacheMissTokens * (missRate ?? 0)) / 1_000_000 +
    (usage.cacheHitTokens * (readRate ?? 0)) / 1_000_000 +
    (usage.cacheWriteTokens * (writeRate ?? 0)) / 1_000_000
  );
}

export interface CacheCostRates {
  readonly inputPerMillion?: number | null;
  readonly cacheReadPerMillion?: number | null;
  readonly cacheWritePerMillion?: number | null;
}

const PLAN_CONNECTION_SUFFIXES = [
  '-cn-coding-plan',
  '-coding-plan',
  '-token-plan',
  '-token-starter',
  '-token-plus',
  '-token-max',
] as const;

export function isPlanConnectionId(providerId: string): boolean {
  const id = canonicalProviderId(providerId);
  const stripped = id.startsWith('custom:') ? canonicalProviderId(id.slice('custom:'.length)) : id;
  return PLAN_CONNECTION_SUFFIXES.some((suffix) => stripped.endsWith(suffix));
}


const PROVIDER_ID_ALIASES: Readonly<Record<string, string>> = {
  google: 'gemini',
  'google-vertex': 'gemini',
  opencode: 'opencode-zen',
};

export function canonicalProviderId(providerId: string): string {
  return PROVIDER_ID_ALIASES[providerId] ?? providerId;
}
