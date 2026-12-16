import type {
  SeedModelEntry,
  ModelProfile,
  QualityScores,
  QualityScoreSources,
  TelemetrySnapshot,
} from './shared-types';
import { validateSeedArray } from './seed-guard';
import { isRouterModel } from './routerModels';

export function parseSeed(data: unknown): SeedModelEntry[] {
  return validateSeedArray(data);
}

function makeDefaultQualityScores(): QualityScores {
  return {
    code: 5,
    reasoning: 5,
    speed: 5,
    instructionFollowing: 5,
  };
}

function makeDefaultQualitySources(): QualityScoreSources {
  const defaultSource = {
    artificialAnalysis: undefined,
    livebench: undefined,
    lmarena: undefined,
    userDelta: 0,
  };
  return {
    code: { ...defaultSource },
    reasoning: { ...defaultSource },
    speed: { ...defaultSource },
    instructionFollowing: { ...defaultSource },
  };
}

function makeDefaultTelemetry(): TelemetrySnapshot {
  return {
    avgLatencyMs: 0,
    avgTokensPerSecond: 0,
    calls: 0,
    errors: 0,
    stalls: 0,
    lastUpdated: new Date(0).toISOString(),
  };
}

function seedPricingKnown(entry: SeedModelEntry): boolean {
  return (
    entry.pricingKnown ??
    (entry.providerType === 'ollama' ||
      entry.freeTier === true ||
      entry.cost.costPerMillionInput > 0 ||
      entry.cost.costPerMillionOutput > 0)
  );
}

export function seedToProfile(entry: SeedModelEntry): ModelProfile {
  const router = isRouterModel({
    provider: entry.provider,
    model: entry.model,
    displayName: entry.displayName,
    summary: entry.summary,
  });
  return {
    ...entry,
    qualityScores: makeDefaultQualityScores(),
    qualitySources: makeDefaultQualitySources(),
    telemetry: makeDefaultTelemetry(),
    isLocal: entry.providerType === 'ollama',
    isAvailable: true,
    freeTier: entry.freeTier ?? false,
    pricingKnown: seedPricingKnown(entry),
    ...(router ? { isRouterModel: true } : {}),
    lastUpdated: new Date().toISOString(),
  };
}

export function mergeProfiles(seed: SeedModelEntry[], stored: ModelProfile[]): ModelProfile[] {
  const storedMap = new Map<string, ModelProfile>();
  for (const profile of stored) {
    storedMap.set(`${profile.provider}/${profile.model}`, profile);
  }

  const merged: ModelProfile[] = [];
  for (const entry of seed) {
    const key = `${entry.provider}/${entry.model}`;
    const existing = storedMap.get(key);
    if (existing !== undefined) {
      const router =
        existing.isRouterModel === true ||
        isRouterModel(existing) ||
        isRouterModel({
          provider: entry.provider,
          model: entry.model,
          displayName: entry.displayName,
          summary: entry.summary,
        });
      merged.push({
        ...entry,
        qualityScores: existing.qualityScores,
        qualitySources: existing.qualitySources,
        telemetry: existing.telemetry,
        isLocal: entry.providerType === 'ollama',
        isAvailable: existing.isAvailable,
        freeTier: entry.freeTier ?? false,
        pricingKnown: entry.pricingKnown ?? existing.pricingKnown ?? seedPricingKnown(entry),
        ...(router ? { isRouterModel: true } : {}),
        lastUpdated: existing.lastUpdated,
      });
    } else {
      merged.push(seedToProfile(entry));
    }
  }
  return merged;
}
