/**
 * Muses — inference schema (Zod).
 *
 * Validates the JSON the inference LLM is expected to emit. The system
 * prompt instructs the model to reply with this exact shape; if the
 * response fails to parse, `buildRepairRequest` returns a follow-up
 * message that re-asserts the schema before we fall back to "Send as-is".
 *
 * Per ADR-0049 §5.2.
 */

import { z } from 'zod';

export const clarifyingQuestionSchema = z.object({
  id: z.string().min(1).max(64),
  question: z.string().min(1).max(800),
  options: z.array(z.string().min(1).max(200)).max(6).optional(),
  freeTextHint: z.string().max(200).optional(),
});

export const inferResultSchema = z.object({
  structuredPrompt: z.string().min(1).max(12_000),
  rationale: z.object({
    whatItDoes: z.string().min(1).max(600),
    why: z.string().min(1).max(600),
  }),
  clarifyingQuestions: z.array(clarifyingQuestionSchema).max(3),
  inferredVariables: z.record(z.string(), z.string().max(2_000)),
  confidence: z.union([z.literal('high'), z.literal('medium'), z.literal('low')]),
  intentCategory: z.string().min(1).max(64),
});

export type RawInferResult = z.infer<typeof inferResultSchema>;

export function parseInferResult(
  rawJson: string,
): { ok: true; value: RawInferResult } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const result = inferResultSchema.safeParse(parsed);
    if (!result.success) {
      return {
        ok: false,
        error: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      };
    }
    return { ok: true, value: result.data };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `JSON parse failed: ${message}` };
  }
}

export function buildRepairRequest(priorError: string): string {
  return [
    'Your previous response did not match the required JSON schema.',
    `Validation error: ${priorError}`,
    'Respond with a single JSON object and nothing else. Use this exact shape:',
    JSON.stringify(
      {
        structuredPrompt: 'string',
        rationale: { whatItDoes: 'string', why: 'string' },
        clarifyingQuestions: [
          {
            id: 'string',
            question: 'string',
            options: ['string', 'string'],
            freeTextHint: 'string',
          },
        ],
        inferredVariables: { 'variable.name': 'string' },
        confidence: '"high" | "medium" | "low"',
        intentCategory: 'string',
      },
      null,
      2,
    ),
  ].join('\n');
}
