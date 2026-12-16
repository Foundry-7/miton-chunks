/**
 * Token estimation helpers for Forge.
 *
 * The agent runtime never sees the actual provider-side token counter, so
 * we estimate using a character-based heuristic. Numbers are calibrated for
 * English prose with a small adjustment for code-heavy content.
 *
 * For the rough character count we use the BPE-typical ratio of ~4 characters
 * per token. Code blocks and JSON are denser in tokens, so we apply a small
 * penalty so the resulting estimate errs slightly on the high side (safer
 * for context-budget checks).
 */

const CHARS_PER_TOKEN_PROSE = 4;
const CHARS_PER_TOKEN_CODE = 3.2;
export const SYSTEM_PROMPT_OVERHEAD_TOKENS = 8;
export const TOOL_RESULT_WRAPPER_TOKENS = 12;
export const TOOL_DEFINITION_TOKENS_PER = 90;

const CODE_FENCE_REGEX = /```[\s\S]*?```/g;
const JSON_OBJECT_REGEX = /\{[\s\S]*?\}/g;

export interface TokenEstimate {
  readonly tokens: number;
  readonly proseTokens: number;
  readonly codeTokens: number;
  readonly jsonTokens: number;
}

/**
 * Estimate the token count of a single string. Returns a breakdown so callers
 * can surface detail in tooltips.
 */
export function estimateTokens(text: string): TokenEstimate {
  if (text.length === 0) {
    return { tokens: 0, proseTokens: 0, codeTokens: 0, jsonTokens: 0 };
  }

  const codeMatches = text.match(CODE_FENCE_REGEX) ?? [];
  const jsonMatches = text.match(JSON_OBJECT_REGEX) ?? [];

  let codeLength = 0;
  for (const block of codeMatches) {
    codeLength += block.length;
  }
  let jsonLength = 0;
  for (const block of jsonMatches) {
    jsonLength += block.length;
  }

  const proseLength = Math.max(0, text.length - codeLength - jsonLength);
  const codeTokens = Math.ceil(codeLength / CHARS_PER_TOKEN_CODE);
  const jsonTokens = Math.ceil(jsonLength / CHARS_PER_TOKEN_CODE);
  const proseTokens = Math.ceil(proseLength / CHARS_PER_TOKEN_PROSE);
  const tokens = proseTokens + codeTokens + jsonTokens;

  return { tokens, proseTokens, codeTokens, jsonTokens };
}

/**
 * Apply small per-message overheads used by the rest of Forge: tool results
 * carry a wrapper, and tool definitions are sent on every turn.
 */
export function adjustForMessageRole(text: string, role: MessageRoleLike): number {
  const base = estimateTokens(text).tokens;
  if (role === 'tool') {
    return base + TOOL_RESULT_WRAPPER_TOKENS;
  }
  return base;
}

/**
 * Estimate the full context window cost of a list of messages plus
 * the system prompt and the tool definitions.
 */
export function estimateContextCost(input: {
  readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  readonly system?: string;
  readonly toolCount?: number;
}): number {
  let total = 0;
  for (const m of input.messages) {
    const role =
      m.role === 'tool' || m.role === 'user' || m.role === 'assistant' || m.role === 'system'
        ? m.role
        : 'user';
    total += adjustForMessageRole(m.content, role);
  }
  if (input.system !== undefined && input.system.length > 0) {
    total += estimateTokens(input.system).tokens + SYSTEM_PROMPT_OVERHEAD_TOKENS;
  }
  if (input.toolCount !== undefined && input.toolCount > 0) {
    total += input.toolCount * TOOL_DEFINITION_TOKENS_PER;
  }
  return total;
}

type MessageRoleLike = 'system' | 'user' | 'assistant' | 'tool';
