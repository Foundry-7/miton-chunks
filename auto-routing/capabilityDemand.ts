import type {
  ModelProfile,
  RoutingCapability,
  RoutingCapabilityDemand,
  RoutingComplexity,
  TaskCategory,
} from './shared-types';
import { stripNegatedPromptClauses } from './promptSignals';

const LONG_CONTEXT_WORDS =
  /\b(entire|whole|all|across|multiple|many|large|long)\s+(repo|repository|codebase|project|files?|context)\b/i;
const TOOL_WORDS =
  /\b(run|execute|edit|modify|delete|tests?|build|inspect|trace|audit|review|verify|validate|command|terminal)\b|\b(?:write|create)\s+(?:the|these|new|a|an)?\s*(?:file|files|project|app|repository|repo)\b/i;
const STRUCTURED_OUTPUT_WORDS = /\b(json|yaml|schema|structured output|table|csv)\b/i;
const VISION_WORDS = /\b(attached|attachment|image|photo|screenshot|diagram|visual)\b/i;
const RISK_WORDS =
  /\b(auth|authentication|authori[sz]ation|security|permission|credential|secret|financial|payment|privacy|data loss|destructive|concurrency|race condition|migration|rollback|production)\b/i;
const MULTI_STEP_WORDS =
  /\b(?:multi[- ]step|steps|step[- ]by[- ]step|phases?|workflow|pipeline|end[- ]to[- ]end|full build|then|after that|and then|with tests?)\b/i;
const HIGH_COMPLEXITY_WORDS =
  /\b(hard|complex|comprehensive|exhaustive|deep|thorough|demanding|audit|high[- ]effort|beta readiness|release readiness)\b/i;
const BOILERPLATE_WORDS =
  /\b(boilerplate|basic|simple|quick|one[- ]liner|snippet|crud|regex|config(?:uration)?|rename|format)\b/i;

const CATEGORY_CAPABILITIES: Readonly<Partial<Record<TaskCategory, readonly RoutingCapability[]>>> =
  {
    debugging: ['code', 'reasoning'],
    code_generation: ['code'],
    code_review: ['code', 'reasoning'],
    planning: ['reasoning'],
    architecture_decision: ['reasoning'],
    data_analysis: ['reasoning', 'structured_output'],
    research: ['reasoning'],
    creative_writing: ['structured_output'],
    simple_chat: ['fast'],
    inline_completion: ['fast', 'code'],
  };

function addUnique(target: RoutingCapability[], values: readonly RoutingCapability[]): void {
  for (const value of values) {
    if (!target.includes(value)) target.push(value);
  }
}

function clampConfidence(value: number): number {
  return Math.max(0.5, Math.min(0.95, Math.round(value * 100) / 100));
}

/**
 * Derive a small capability fingerprint from the prompt and its classified
 * category. This is deliberately heuristic and explainable: it biases the
 * scorer, while explicit route restrictions remain the authority for hard
 * requirements such as native tools or vision.
 */
export function deriveRoutingCapabilityDemand(
  prompt: string,
  category: TaskCategory,
): RoutingCapabilityDemand {
  const intentText = stripNegatedPromptClauses(prompt);
  const preferred: RoutingCapability[] = [];
  const required: RoutingCapability[] = [];
  const signals: string[] = [];
  addUnique(preferred, CATEGORY_CAPABILITIES[category] ?? []);

  let hardSignalCount = 0;
  const addSignal = (name: string, isHard = true): void => {
    if (!signals.includes(name)) signals.push(name);
    if (isHard) hardSignalCount += 1;
  };

  if (LONG_CONTEXT_WORDS.test(intentText)) {
    addUnique(preferred, ['long_context']);
    addSignal('long-context');
  }
  if (TOOL_WORDS.test(intentText) && category !== 'simple_chat') {
    addUnique(preferred, ['tool_use']);
    addSignal('tool-use');
  }
  if (STRUCTURED_OUTPUT_WORDS.test(intentText)) {
    addUnique(preferred, ['structured_output']);
    addSignal('structured-output', false);
  }
  if (VISION_WORDS.test(intentText)) {
    addUnique(preferred, ['vision']);
    addSignal('visual-input', false);
  }
  if (RISK_WORDS.test(intentText)) {
    addUnique(preferred, ['reasoning', 'tool_use']);
    addSignal('high-risk');
  }
  if (MULTI_STEP_WORDS.test(intentText)) {
    addUnique(preferred, ['reasoning']);
    addSignal('multi-step');
  }
  if (HIGH_COMPLEXITY_WORDS.test(intentText)) {
    addUnique(preferred, ['reasoning', 'tool_use']);
    addSignal('high-complexity');
  }

  const boilerplate = BOILERPLATE_WORDS.test(intentText);
  if (boilerplate && hardSignalCount === 0) {
    addUnique(preferred, ['cheap', 'fast']);
    signals.push('boilerplate');
  }

  const wordCount = intentText.length === 0 ? 0 : intentText.split(/\s+/u).length;
  if (wordCount >= 120) {
    addUnique(preferred, ['long_context', 'reasoning']);
    addSignal('large-prompt');
  }

  const complexity: RoutingComplexity =
    boilerplate && hardSignalCount === 0
      ? 'boilerplate'
      : hardSignalCount >= 2 || category === 'architecture_decision'
        ? 'demanding'
        : hardSignalCount === 1 || category === 'planning' || category === 'research'
          ? 'standard'
          : 'boilerplate';

  // These are transparent priors, not a confidence claim about answer quality.
  const confidence = clampConfidence(
    0.5 + (signals.length > 0 ? Math.min(signals.length, 4) * 0.08 : 0),
  );

  // No current prompt-only heuristic can prove a hard transport requirement;
  // native tool/image requirements continue to come from the caller's
  // RestrictionSet. Keep this field explicit for future attachment metadata.
  return { complexity, confidence, preferred, required, signals };
}

function supportsCapability(profile: ModelProfile, capability: RoutingCapability): boolean {
  switch (capability) {
    case 'code':
      return profile.strengths.includes('code') || profile.capabilities.supportsTools;
    case 'reasoning':
      return profile.strengths.includes('reasoning') || profile.capabilities.supportsThinking;
    case 'vision':
      return profile.strengths.includes('vision') || profile.capabilities.supportsImages;
    case 'tool_use':
      return profile.strengths.includes('tool_use') || profile.capabilities.supportsTools;
    case 'long_context':
      return profile.strengths.includes('long_context') || profile.contextWindow >= 100_000;
    case 'fast':
      return profile.strengths.includes('fast');
    case 'cheap':
      return (
        profile.strengths.includes('cheap') ||
        profile.freeTier ||
        profile.cost.costPerMillionInput + profile.cost.costPerMillionOutput < 1
      );
    case 'structured_output':
      return profile.capabilities.supportsJsonMode;
  }
}

/** Return the selected model's fit to the prompt fingerprint, on a 0–10 scale. */
export function scoreCapabilityFit(profile: ModelProfile, demand: RoutingCapabilityDemand): number {
  const requiredScores = demand.required.map((capability) =>
    supportsCapability(profile, capability) ? 10 : 0,
  );
  const preferredScores = demand.preferred.map((capability) =>
    supportsCapability(profile, capability) ? 10 : capability === 'fast' ? 5 : 2,
  );
  const weightedScores = [
    ...requiredScores.map((score) => ({ score, weight: 2 })),
    ...preferredScores.map((score) => ({ score, weight: 1 })),
  ];
  if (weightedScores.length === 0) return 5;
  const totalWeight = weightedScores.reduce((total, item) => total + item.weight, 0);
  const total = weightedScores.reduce((sum, item) => sum + item.score * item.weight, 0);
  return Math.round((total / totalWeight) * 10) / 10;
}

export function capabilityDemandWeight(complexity: RoutingComplexity): number {
  switch (complexity) {
    case 'demanding':
      return 0.22;
    case 'standard':
      return 0.12;
    case 'boilerplate':
      return 0.08;
  }
}

/** Adjust the quality/cost balance only when the prompt fingerprint warrants it. */
export function applyCapabilityComplexityShift(
  qualityWeight: number,
  costWeight: number,
  complexity: RoutingComplexity,
): { qualityWeight: number; costWeight: number } {
  const shift = complexity === 'demanding' ? 0.15 : 0;
  const applied = Math.min(shift, costWeight);
  return { qualityWeight: qualityWeight + applied, costWeight: costWeight - applied };
}
