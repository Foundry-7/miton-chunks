import type {
  CrossFeedInput,
  ModelProfile,
  RestrictionSet,
  RoutingProfilePosition,
  TaskCategory,
  FallbackChainEntry,
} from './shared-types';
import { isRouterModel } from './routerModels';
import { route } from './routing';

export interface FallbackSelectionOptions {
  readonly restrictions?: RestrictionSet;
  readonly preferredRoute?: { readonly provider: string; readonly model: string };
  readonly unreliableRoutes?: ReadonlySet<string>;
  readonly crossFeed?: CrossFeedInput;
  readonly cooldowns?: ReadonlySet<string>;
}

interface FallbackRecord {
  model: string;
  provider: string;
  successCount: number;
  failureCount: number;
}

export class FallbackStore {
  private readonly chains = new Map<string, FallbackRecord[]>();

  recordSuccess(category: TaskCategory, model: string, provider: string): void {
    if (isRouterModel({ model, provider })) return;
    const entries = this.chains.get(category) ?? [];
    const existing = entries.find((e) => e.model === model && e.provider === provider);
    if (existing !== undefined) {
      existing.successCount++;
    } else {
      entries.push({ model, provider, successCount: 1, failureCount: 0 });
    }
    this.chains.set(category, entries);
  }

  recordFailure(category: TaskCategory, model: string, provider: string): void {
    if (isRouterModel({ model, provider })) return;
    const entries = this.chains.get(category) ?? [];
    const existing = entries.find((e) => e.model === model && e.provider === provider);
    if (existing !== undefined) {
      existing.failureCount++;
    } else {
      entries.push({ model, provider, successCount: 0, failureCount: 1 });
    }
    this.chains.set(category, entries);
  }

  getSuccessRate(model: string, provider: string, category: TaskCategory): number {
    const entries = this.chains.get(category) ?? [];
    const entry = entries.find((e) => e.model === model && e.provider === provider);
    if (entry === undefined) {
      return 0.5;
    }
    const total = entry.successCount + entry.failureCount;
    if (total === 0) {
      return 0.5;
    }
    return entry.successCount / total;
  }

  getSortedChain(category: TaskCategory, candidates: ModelProfile[]): ModelProfile[] {
    const eligible = candidates.filter((c) => !isRouterModel(c));

    return [...eligible].sort((a, b) => {
      const rateA = this.getSuccessRate(a.model, a.provider, category);
      const rateB = this.getSuccessRate(b.model, b.provider, category);
      return rateB - rateA;
    });
  }

  getChainEntries(category: TaskCategory): FallbackChainEntry[] {
    const entries = this.chains.get(category) ?? [];
    return entries
      .filter((entry) => !isRouterModel(entry))
      .map((e) => ({
        model: e.model,
        provider: e.provider,
        successCount: e.successCount,
        failureCount: e.failureCount,
      }));
  }
}

export function selectFallback(
  candidates: ModelProfile[],
  excludeModel: string,
  excludeProvider: string,
  category: TaskCategory,
  routingProfilePosition: RoutingProfilePosition = 2,
  options: FallbackSelectionOptions = {},
): ModelProfile | null {
  const excluded = `${excludeProvider}/${excludeModel}`;
  const decision = route({
    userMessage: '',
    taskCategory: category,
    routingProfile: routingProfilePosition,
    candidates: [...candidates],
    restrictions: {
      ...options.restrictions,
      excludeModels: [...new Set([...(options.restrictions?.excludeModels ?? []), excluded])],
    },
    ...(options.preferredRoute === undefined ? {} : { preferredRoute: options.preferredRoute }),
    ...(options.unreliableRoutes === undefined
      ? {}
      : { unreliableRoutes: options.unreliableRoutes }),
    ...(options.crossFeed === undefined ? {} : { crossFeed: options.crossFeed }),
    ...(options.cooldowns === undefined ? {} : { cooldowns: new Set(options.cooldowns) }),
  });
  if (decision === null) return null;
  return (
    candidates.find(
      (candidate) =>
        candidate.provider === decision.provider && candidate.model === decision.model,
    ) ?? null
  );
}
