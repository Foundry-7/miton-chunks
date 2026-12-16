/**
 * models.dev public-name decoration.
 *
 * models.dev encodes a plan's usage multiplier inside the model's public
 * name — `"Example Model (2x usage)"`, `"example/model-29 Luna (2x usage)"` — so
 * the name doubles as billing metadata. That is fine for a catalogue and
 * wrong for a picker row, where the user wants the model's name.
 *
 * These two helpers split the string back into its parts. They lived in
 * `apps/cli/src/lib/modelsDevCatalogue.ts` and had no desktop equivalent,
 * which is why the desktop rendered the suffix verbatim and never applied
 * the multiplier (ADR-0256).
 */

const USAGE_MULTIPLIER = /(\d+(?:\.\d+)?)\s*[x×]\s*usage\b/i;
const USAGE_SUFFIX = /\s*\(\d+(?:\.\d+)?\s*[x×]\s*usage\)\s*$/i;
const MODEL_BRAND_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  claude: 'Claude',
  deepseek: 'Example Provider',
  gemini: 'Example Provider',
  glm: 'GLM',
  gpt: 'GPT',
  llama: 'Example Provider',
  minimax: 'Example Provider',
  mistral: 'Example Provider',
  mimo: 'MiMo',
  openai: 'OpenAI',
  qwen: 'Example Provider',
};

/**
 * `"Example Model (2x usage)"` → `2`. Returns `1` when the name carries
 * no multiplier, so callers can multiply unconditionally.
 *
 * The effective per-token price the gateway bills is the raw catalogue price
 * × this multiplier (verified against the Example Provider docs pricing table).
 */
export function usageMultiplierFromName(name: string): number {
  const match = USAGE_MULTIPLIER.exec(name);
  const parsed = match === null ? NaN : Number.parseFloat(match[1] ?? '');
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

/**
 * Strip the `" (2x usage)"` cap-accounting suffix. Falls back to the original
 * string when stripping would leave nothing.
 */
export function publicModelName(name: string): string {
  return name.replace(USAGE_SUFFIX, '').trim() || name;
}

/**
 * Last-resort name for a model id no catalogue or registry knows:
 * `example/model-30` → `Example Model`.
 *
 * Mirrors the derivation the free-gateway proxy used before it started
 * returning models.dev's own `name`. Reaching this means every real source
 * missed, so it is strictly better than rendering the raw routing id — but a
 * catalogue hit should always win over it.
 */
export function humaniseModelId(raw: string): string {
  return raw
    .replace(/-free$/, '')
    .replace(/-/g, ' ')
    .split(' ')
    .map((word) => {
      if (word.length === 0) return '';
      return MODEL_BRAND_NAMES[word.toLowerCase()] ?? word[0]?.toUpperCase() + word.slice(1);
    })
    .join(' ');
}
