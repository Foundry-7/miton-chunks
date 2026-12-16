/**
 * Muses — Aegis source label constants.
 *
 * Centralised so the SPI scan in `inferStructuredPrompt` and any callers in
 * the desktop app can attach the same `source: "muses-inference"` marker
 * to the `SecurityFinding` they push to `useAegisStore`.
 *
 * Per ADR-0049 §7: the structured prompt, rationale, and clarifying
 * question text emitted by the inference LLM is scanned for injection
 * patterns before being rendered to the user. Each scanned field is
 * logged separately so Aegis's per-pattern regression suite can pinpoint
 * which surface leaked.
 */

export const MUSES_AEGIS_SOURCE = 'muses-inference' as const;

export type AegisScanField = 'structuredPrompt' | 'rationale' | 'clarifyingQuestion';

export interface AegisScanTarget {
  readonly field: AegisScanField;
  readonly value: string;
  readonly templateId?: string;
  readonly round: number;
}

export function aegisScanTargets(args: {
  readonly structuredPrompt: string;
  readonly rationale: { readonly whatItDoes: string; readonly why: string };
  readonly clarifyingQuestions: ReadonlyArray<{
    readonly id: string;
    readonly question: string;
    readonly options?: ReadonlyArray<string>;
  }>;
  readonly templateId?: string;
  readonly round: number;
}): ReadonlyArray<AegisScanTarget> {
  const targets: AegisScanTarget[] = [
    {
      field: 'structuredPrompt',
      value: args.structuredPrompt,
      ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
      round: args.round,
    },
    {
      field: 'rationale',
      value: `${args.rationale.whatItDoes}\n${args.rationale.why}`,
      ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
      round: args.round,
    },
  ];
  args.clarifyingQuestions.forEach((q) => {
    targets.push({
      field: 'clarifyingQuestion',
      value: q.question,
      ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
      round: args.round,
    });
    if (q.options) {
      for (const opt of q.options) {
        targets.push({
          field: 'clarifyingQuestion',
          value: opt,
          ...(args.templateId !== undefined ? { templateId: args.templateId } : {}),
          round: args.round,
        });
      }
    }
  });
  return targets;
}
