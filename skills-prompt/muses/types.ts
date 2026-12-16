/**
 * Muses — shared types.
 *
 * Source of truth for the Library catalogue, SPI inputs/outputs, and the
 * cross-cutting telemetry contract. Pure data; no runtime values.
 *
 * ADR-0049.
 */

import type { ZodType } from 'zod';

// ---------------------------------------------------------------------------
// Library catalogue
// ---------------------------------------------------------------------------

export type PromptCategory =
  'code-review' | 'refactor' | 'testing' | 'docs' | 'debug' | 'feature' | 'release' | 'onboarding';

export type PromptVariableType = 'string' | 'text' | 'number' | 'path' | 'choice';

export interface PromptVariable {
  readonly name: string;
  readonly label: string;
  readonly type: PromptVariableType;
  readonly required: boolean;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly choices?: ReadonlyArray<string>;
  readonly multiline?: boolean;
  readonly helpText?: string;
}

export interface PromptTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: PromptCategory;
  readonly variables: ReadonlyArray<PromptVariable>;
  readonly body: string;
  readonly tags: ReadonlyArray<string>;
  readonly author: 'miton' | string;
  readonly minAgoraLevel: 'beginner' | 'intermediate' | 'advanced';
  readonly locale: string;
  readonly origin: TemplateOrigin;
}

export type TemplateOrigin = 'builtin' | 'workspace' | 'community';

export interface LibraryOverlay {
  readonly workspacePath: string;
  readonly templates: ReadonlyArray<PromptTemplate>;
  readonly loadedAt: number;
}

export interface ListLibraryOptions {
  readonly locale?: string;
  readonly category?: PromptCategory;
  readonly search?: string;
  readonly minAgoraLevel?: 'beginner' | 'intermediate' | 'advanced';
  readonly tab?: LibraryTab;
  readonly limit?: number;
  readonly offset?: number;
  readonly rankByUsage?: ReadonlyArray<PromptUsageCounter>;
}

export type LibraryTab = 'builtin' | 'workspace' | 'community';

export interface ListLibraryResult {
  readonly tab: LibraryTab;
  readonly templates: ReadonlyArray<PromptTemplate>;
  readonly total: number;
  readonly locale: string;
  readonly generatedAt: number;
}

export type BuiltinPromptId =
  | 'muses:code-review:full'
  | 'muses:code-review:security'
  | 'muses:code-review:perf'
  | 'muses:code-review:boundaries'
  | 'muses:refactor:extract-helper'
  | 'muses:refactor:naming'
  | 'muses:refactor:types'
  | 'muses:test:unit'
  | 'muses:test:edge-cases'
  | 'muses:test:flaky'
  | 'muses:test:contract'
  | 'muses:docs:readme'
  | 'muses:docs:jsdoc'
  | 'muses:docs:changelog'
  | 'muses:docs:adr'
  | 'muses:debug:stack-trace'
  | 'muses:debug:reproduce'
  | 'muses:debug:bisect'
  | 'muses:feature:spec'
  | 'muses:feature:edge-cases'
  | 'muses:feature:acceptance'
  | 'muses:feature:delivery-plan'
  | 'muses:release:notes'
  | 'muses:release:rollback'
  | 'muses:onboarding:new-dev'
  | 'muses:onboarding:glossary'
  | 'muses:onboarding:pairing';

// ---------------------------------------------------------------------------
// Community feed
// ---------------------------------------------------------------------------

export interface CommunityPromptEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: PromptCategory;
  readonly author: string;
  readonly version: string;
  readonly locale: string;
  readonly variables: ReadonlyArray<PromptVariable>;
  readonly body: string;
  readonly tags: ReadonlyArray<string>;
  readonly checksum: string;
}

export interface CommunityFeed {
  readonly registryId: string;
  readonly generatedAt: number;
  readonly entries: ReadonlyArray<CommunityPromptEntry>;
}

// ---------------------------------------------------------------------------
// Structured Prompt Inference (SPI)
// ---------------------------------------------------------------------------

export interface IntentHint {
  readonly category: PromptCategory | 'unknown';
  readonly hasFilePath: boolean;
  readonly hasAtMention: boolean;
  readonly hasSkillRef: boolean;
  readonly hasCommandRef: boolean;
  readonly wordCount: number;
}

export interface InferRequest {
  readonly rawPrompt: string;
  readonly intent: IntentHint;
  readonly context: InferContext;
  readonly priorRound?: ReadonlyArray<{
    readonly questionId: string;
    readonly answer: string;
  }>;
  readonly model: InferModelSelection;
  readonly timeoutMs: number;
}

export interface InferContext {
  readonly projectTitle: string;
  readonly projectSummary: string;
  readonly rules: ReadonlyArray<string>;
  readonly recentSignals: ReadonlyArray<{ readonly title: string; readonly body: string }>;
  readonly recentDrift: ReadonlyArray<{ readonly title: string; readonly body: string }>;
  readonly recentChat: ReadonlyArray<{
    readonly role: 'user' | 'assistant';
    readonly content: string;
  }>;
}

export interface InferModelSelection {
  readonly providerId: string;
  readonly modelId: string;
  readonly profileName: string;
}

export type InferResultConfidence = 'high' | 'medium' | 'low';

export interface InferResultRationale {
  readonly whatItDoes: string;
  readonly why: string;
}

export interface ClarifyingQuestion {
  readonly id: string;
  readonly question: string;
  readonly options?: ReadonlyArray<string>;
  readonly freeTextHint?: string;
}

export interface InferResult {
  readonly structuredPrompt: string;
  readonly rationale: InferResultRationale;
  readonly clarifyingQuestions: ReadonlyArray<ClarifyingQuestion>;
  readonly inferredVariables: Readonly<Record<string, string>>;
  readonly confidence: InferResultConfidence;
  readonly intentCategory: PromptCategory | 'unknown';
  readonly rawModelOutput: string;
  readonly scannedByAegis: boolean;
  readonly blockedByAegis: boolean;
  readonly durationMs: number;
}

// ---------------------------------------------------------------------------
// Telemetry + observability
// ---------------------------------------------------------------------------

export interface PromptUsageCounter {
  readonly templateId: string;
  readonly count: number;
  readonly lastUsedAt: number;
}

export interface TelemetrySink {
  record(event: PromptTelemetryEvent): void;
}

export type PromptTelemetryEvent =
  | {
      readonly type: 'library.open';
      readonly locale: string;
      readonly tab: LibraryTab;
    }
  | {
      readonly type: 'library.insert';
      readonly templateId: string;
      readonly origin: TemplateOrigin;
      readonly category: PromptCategory;
    }
  | {
      readonly type: 'spi.chip.shown';
      readonly rawWordCount: number;
    }
  | {
      readonly type: 'spi.invoke';
      readonly profileName: string;
      readonly providerId: string;
      readonly modelId: string;
      readonly durationMs: number;
    }
  | {
      readonly type: 'spi.accept';
      readonly confidence: InferResultConfidence;
      readonly intentCategory: PromptCategory | 'unknown';
      readonly hadClarifyingQuestions: boolean;
    }
  | {
      readonly type: 'spi.refine';
      readonly priorConfidence: InferResultConfidence;
      readonly rounds: number;
    }
  | {
      readonly type: 'spi.send-as-is';
      readonly reason: 'aegis-blocked' | 'llm-failed' | 'user-skipped';
    }
  | {
      readonly type: 'spi.dismiss';
      readonly locale: string;
    };

// ---------------------------------------------------------------------------
// i18n
// ---------------------------------------------------------------------------

export type VaguePromptLocale = 'en-AU' | 'en-US' | 'es-ES' | 'fr-FR' | 'de-DE' | 'ja-JP';

// ---------------------------------------------------------------------------
// Zod
// ---------------------------------------------------------------------------

export type { ZodType };
