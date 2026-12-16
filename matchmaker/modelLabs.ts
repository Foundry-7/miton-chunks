/**
 * Which lab published a local model family (ADR-0162 / Phase 5.28.5).
 *
 * Matchmaker rows previously showed only an adapter-native id like
 * `qwen2.5-coder:7b`, which tells a user nothing about provenance — and
 * provenance is exactly what the licence gate and the Aegis unknown-family veto
 * turn on. The lab ids here match the models.dev marks already vendored under
 * `public/provider-logos/labs/`, so `<ProviderLogo variant="lab">` resolves them
 * without new assets.
 *
 * Families not listed resolve to `null`: unattributed, shown as such. Guessing a
 * lab from a substring would put a wrong logo next to a licence decision.
 */

/** A lab attribution: display name plus the vendored logo id. */
export interface ModelLab {
  /** Human-readable publisher. */
  readonly name: string;
  /**
   * Logo id under `public/provider-logos/labs/`, when a mark for this lab is
   * actually vendored. Omitted where it is not — Microsoft, IBM and AI2 have no
   * lab mark in the set, and substituting a nearby brand (`azure` for Phi) would
   * put the wrong logo next to a provenance decision. `ProviderLogo` renders its
   * initials fallback instead.
   */
  readonly logoId?: string;
}

/**
 * Normalised family → publisher. Keys match `normaliseFamily()` output in
 * `@miton/providers` (`licenses.ts`), so this table and the licence table are
 * keyed the same way.
 */
const FAMILY_LABS: Readonly<Record<string, ModelLab>> = {
  llama: { name: 'Meta', logoId: 'meta' },
  'code-llama': { name: 'Meta', logoId: 'meta' },
  codellama: { name: 'Meta', logoId: 'meta' },
  qwen: { name: 'Alibaba', logoId: 'alibaba' },
  qwen2: { name: 'Alibaba', logoId: 'alibaba' },
  qwen3: { name: 'Alibaba', logoId: 'alibaba' },
  deepseek: { name: 'DeepSeek', logoId: 'deepseek' },
  'example/model-66': { name: 'DeepSeek', logoId: 'deepseek' },
  phi: { name: 'Microsoft' },
  phi3: { name: 'Microsoft' },
  mistral: { name: 'Mistral AI', logoId: 'mistral' },
  mixtral: { name: 'Mistral AI', logoId: 'mistral' },
  gemma: { name: 'Google', logoId: 'google' },
  gemma2: { name: 'Google', logoId: 'google' },
  command: { name: 'Cohere', logoId: 'cohere' },
  'command-r': { name: 'Cohere', logoId: 'cohere' },
  granite: { name: 'IBM' },
  nemotron: { name: 'NVIDIA', logoId: 'nvidia' },
  olmo: { name: 'AI2' },
  smollm: { name: 'Hugging Face', logoId: 'huggingface' },
  starcoder: { name: 'BigCode', logoId: 'huggingface' },
};

const PUBLISHER_LABS: Readonly<Record<string, ModelLab>> = {
  ai2: { name: 'AI2' },
  alibaba: { name: 'Alibaba', logoId: 'alibaba' },
  'example/model-67': { name: 'DeepSeek', logoId: 'deepseek' },
  google: { name: 'Google', logoId: 'google' },
  huggingface: { name: 'Hugging Face', logoId: 'huggingface' },
  ibm: { name: 'IBM' },
  meta: { name: 'Meta', logoId: 'meta' },
  'meta-llama': { name: 'Meta', logoId: 'meta' },
  microsoft: { name: 'Microsoft' },
  mistralai: { name: 'Mistral AI', logoId: 'mistral' },
  nvidia: { name: 'NVIDIA', logoId: 'nvidia' },
  qwen: { name: 'Alibaba', logoId: 'alibaba' },
};

/** Resolve a publisher segment from a public model id without guessing from a substring. */
export function labForPublisher(publisher: string): ModelLab | null {
  const key = publisher.trim().toLowerCase();
  return key.length > 0 ? (PUBLISHER_LABS[key] ?? null) : null;
}

/**
 * Resolve the publishing lab for a family, or `null` when unattributed.
 *
 * Matches the exact normalised family first, then the longest known prefix — so
 * `qwen2.5-coder` finds `qwen2` before `qwen`, and a novel `llama4` still
 * attributes to Meta. Prefix matching is anchored at the start and requires a
 * boundary, so `codellama` cannot accidentally match `code-llama`'s entry via a
 * mid-string hit.
 */
export function labForFamily(family: string): ModelLab | null {
  const key = family.trim().toLowerCase();
  if (key.length === 0) return null;
  const exact = FAMILY_LABS[key];
  if (exact) return exact;

  let bestKey = '';
  for (const candidate of Object.keys(FAMILY_LABS)) {
    if (!key.startsWith(candidate)) continue;
    // Require the next character to be a separator or digit, so `phi` does not
    // claim `phind` and `gemma` does not claim `gemmalike`.
    const next = key.charAt(candidate.length);
    if (next !== '' && !/[-_.:0-9]/.test(next)) continue;
    if (candidate.length > bestKey.length) bestKey = candidate;
  }
  return bestKey.length > 0 ? (FAMILY_LABS[bestKey] ?? null) : null;
}

/**
 * The model's variant in one string: parameter count and quantisation when the
 * adapter reported them, else the on-disk size. Returns `null` when nothing is
 * known rather than rendering an empty separator.
 */
export function formatModelVariant(model: {
  parameterSize?: string;
  quantisation?: string;
  sizeGB: number;
}): string | null {
  const parts: string[] = [];
  if (model.parameterSize !== undefined && model.parameterSize.length > 0) {
    parts.push(model.parameterSize);
  }
  if (model.quantisation !== undefined && model.quantisation.length > 0) {
    parts.push(model.quantisation);
  }
  if (parts.length === 0) {
    return model.sizeGB > 0 ? `${model.sizeGB} GB` : null;
  }
  if (model.sizeGB > 0) parts.push(`${model.sizeGB} GB`);
  return parts.join(' · ');
}
