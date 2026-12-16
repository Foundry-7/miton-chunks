/**
 * Aegis — G0 PII / secret redaction.
 *
 * Per ADR-0085 §"G0 PII redaction gate", every payload that crosses the
 * public egress boundary (PR comments, Studio HTTP responses, voice
 * transcripts) is scanned against these patterns. Matches are replaced
 * with `[REDACTED:<category>]` tokens so the recipient sees the
 * structure of the message but the secret never leaves the device.
 *
 * Redacted categories (per active_context.md §"Locked design decisions
 * (Phase 10.10)" decision 4):
 *   - API keys
 *   - Private keys
 *   - Emails
 *   - Phones
 *   - Credit cards
 *   - SSNs
 *   - IP addresses
 *   - Absolute / OS file paths
 *   - Internal hostnames (`.internal`, `.local`, `.corp`, `.lan`)
 *   - Git remotes (`git@host:org/repo.git`)
 *   - Caller-supplied Vault values (exact literal match — the `secrets`
 *     option, scrubbed before any pattern runs)
 *
 * The redaction order is intentional: secrets first (high-confidence),
 * then identifiers (medium), then infra paths (lower), so the most
 * damaging leaks are scrubbed before the more ambiguous matches.
 */

export type PiiCategory =
  | 'api-key'
  | 'private-key'
  | 'email'
  | 'phone'
  | 'credit-card'
  | 'ssn'
  | 'ip-address'
  | 'file-path'
  | 'internal-hostname'
  | 'git-remote'
  | 'vault-value';

export interface PiiPattern {
  readonly id: string;
  readonly label: string;
  readonly category: PiiCategory;
  readonly regex: RegExp;
}

export const PII_PATTERNS: ReadonlyArray<PiiPattern> = [
  {
    id: 'aws-access-key',
    label: 'AWS access key',
    category: 'api-key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'github-token',
    label: 'GitHub personal access token',
    category: 'api-key',
    regex: /\bgh[pousr]_[A-Za-z0-9]{36,255}\b/g,
  },
  {
    id: 'slack-token',
    label: 'Slack token',
    category: 'api-key',
    regex: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    id: 'openai-key',
    label: 'OpenAI API key',
    category: 'api-key',
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'anthropic-key',
    label: 'Anthropic API key',
    category: 'api-key',
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'groq-key',
    label: 'Groq API key',
    category: 'api-key',
    regex: /\bgsk_[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'xai-key',
    label: 'xAI API key',
    category: 'api-key',
    regex: /\bxai-[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'stripe-secret-key',
    label: 'Stripe secret key',
    category: 'api-key',
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    id: 'stripe-webhook-secret',
    label: 'Stripe webhook secret',
    category: 'api-key',
    regex: /\bwhsec_[A-Za-z0-9]{16,}\b/g,
  },
  {
    id: 'google-api-key',
    label: 'Google API key',
    category: 'api-key',
    regex: /\bAIza[A-Za-z0-9_-]{30,}\b/g,
  },
  {
    id: 'huggingface-token',
    label: 'Hugging Face token',
    category: 'api-key',
    regex: /\bhf_[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: 'gitlab-pat',
    label: 'GitLab personal access token',
    category: 'api-key',
    regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: 'generic-bearer',
    label: 'Bearer token',
    category: 'api-key',
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
  },
  {
    id: 'rsa-private-key',
    label: 'RSA / OpenSSH private key',
    category: 'private-key',
    regex:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  {
    id: 'git-remote',
    label: 'Git remote URL',
    category: 'git-remote',
    // Must run before the email pattern; an SSH-style remote like
    // `git@github.com:org/repo.git` otherwise gets caught by the
    // email regex's `git@github.com` prefix.
    regex: /\bgit@[A-Za-z0-9.-]+:[A-Za-z0-9._/-]+\.git\b/g,
  },
  {
    id: 'email',
    label: 'Email address',
    category: 'email',
    // The git-remote pattern above runs first and scrubs the
    // `git@host:org/repo.git` shape, so the email regex no longer
    // needs a `git@` lookbehind.
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    id: 'credit-card',
    label: 'Credit card number',
    category: 'credit-card',
    // Must run before the phone pattern; a 16-digit run otherwise matches
    // the trailing 10 digits of the phone regex.
    regex: /\b(?:\d[ -]*?){13,19}\b/g,
  },
  {
    id: 'phone-e164',
    label: 'Phone number',
    category: 'phone',
    regex:
      /\+\d{1,3}[ .-]?(?:\d[ .-]?){6,11}\d\b|(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
  },
  {
    id: 'ssn',
    label: 'US Social Security number',
    category: 'ssn',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
  },
  {
    id: 'ipv4',
    label: 'IPv4 address',
    category: 'ip-address',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\b/g,
  },
  {
    id: 'absolute-path-unix',
    label: 'Absolute Unix file path',
    category: 'file-path',
    regex: /(?<![\w/])\/(?:home|Users|etc|var|opt|srv|tmp|root)\/[A-Za-z0-9._/-]+/g,
  },
  {
    id: 'absolute-path-mac',
    label: 'macOS file path',
    category: 'file-path',
    regex: /(?<![\w/])\/Users\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+/g,
  },
  {
    id: 'absolute-path-windows',
    label: 'Windows file path',
    category: 'file-path',
    regex: /(?<![\w])\b[A-Z]:\\(?:[A-Za-z0-9._-]+\\)*[A-Za-z0-9._-]+/g,
  },
  {
    id: 'internal-hostname',
    label: 'Internal hostname',
    category: 'internal-hostname',
    regex: /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:internal|local|corp|lan|intranet|home)\b/gi,
  },
];

/** Options for {@link redactPii}. */
export interface PiiRedactOptions {
  /**
   * Literal substrings that must survive redaction verbatim — in practice the
   * bound project root, and nothing else.
   *
   * A local coding agent has to be able to name the folder it writes into. The
   * path patterns above match `/Users/<name>/…` and stop at the first space, so
   * a root like `/Users/x/Miton Projects/App` was rewritten *in place* to
   * `[REDACTED:file-path] Projects/App` — a relative path no write can resolve,
   * which the model then dutifully copied into every `write` call. Preserving
   * the root keeps that one grounding fact intact while every other absolute
   * path on the machine is still scrubbed. See ADR-0085 §G0 amendment.
   *
   * Callers on public egress surfaces (Reviewer, share/publish, Studio, voice)
   * pass nothing and keep full redaction.
   */
  readonly preserve?: readonly string[];

  /**
   * Exact literal values that must never survive — in practice the secret
   * values currently stored in Vault for this session.
   *
   * Unlike the pattern catalogue, these are not heuristics: every exact
   * occurrence is scrubbed *before* the regex patterns run, so a value that
   * has been scrubbed cannot be half-matched by a pattern and survive in
   * fragments. Because scrubbing happens first, a secret value wins over
   * {@link PiiRedactOptions.preserve} too: if a secret occurs inside a
   * preserved literal it is still redacted.
   *
   * Empty strings and strings shorter than 4 characters are ignored: an
   * exact-match redactor armed over 1–3 character values would shred
   * ordinary prose. Duplicates are collapsed, and values are applied
   * longest-first so a nested value is scrubbed before its parent.
   */
  readonly secrets?: readonly string[];
}

// Private-use code points, so a preserved literal cannot collide with anything
// a pattern matches and the caller's own text cannot forge a restoration slot.
const PRESERVE_OPEN = '\uE000';
const PRESERVE_CLOSE = '\uE001';

function preserveSlot(index: number): string {
  return `${PRESERVE_OPEN}P${index}${PRESERVE_CLOSE}`;
}

function stripPreserveSentinels(text: string): string {
  return text.split(PRESERVE_OPEN).join('').split(PRESERVE_CLOSE).join('');
}

/** Longest first, so a nested root is substituted before its parent. */
function orderedPreserved(preserve: readonly string[] | undefined): string[] {
  if (!preserve || preserve.length === 0) return [];
  const unique = [...new Set(preserve.filter((entry) => entry.length > 0))];
  return unique.sort((a, b) => b.length - a.length);
}

/**
 * Longest first, so a nested value is scrubbed before its parent. Empty
 * strings and strings shorter than 4 characters are excluded: an
 * exact-match redactor armed over 1–3 character values would shred
 * ordinary prose.
 */
function orderedSecrets(secrets: readonly string[] | undefined): string[] {
  if (!secrets || secrets.length === 0) return [];
  const unique = [...new Set(secrets.filter((entry) => entry.length >= 4))];
  return unique.sort((a, b) => b.length - a.length);
}

export interface PiiRedaction {
  readonly category: PiiCategory;
  readonly original: string;
  readonly replacement: string;
}

export interface PiiRedactionResult {
  /** The redacted text. Safe to send to public surfaces. */
  readonly text: string;
  /** One entry per redaction; length is the count of categories redacted, in order. */
  readonly redactions: ReadonlyArray<PiiRedaction>;
  /** True when no redaction was needed. */
  readonly clean: boolean;
}

/**
 * Replace every PII / secret match with `[REDACTED:<category>]` tokens.
 * Caller-supplied Vault values (the `secrets` option) are scrubbed first,
 * as exact literals; the patterns are then applied in declaration order
 * (secrets first, then identifiers, then infra paths) so high-confidence
 * matches scrub the payload before the more ambiguous ones.
 *
 * The function is pure: identical input produces identical output, with
 * no global state and no side effects.
 */
export function redactPii(text: string, options?: PiiRedactOptions): PiiRedactionResult {
  if (!text || text.length === 0) {
    return { text, redactions: [], clean: true };
  }

  const redactions: PiiRedaction[] = [];

  // Vault values are scrubbed before everything else — before the preserve
  // slots and the patterns — so a scrubbed value cannot be half-matched by a
  // pattern and survive in fragments, and a secret nested inside a preserved
  // literal still loses.
  let out = text;
  for (const secret of orderedSecrets(options?.secrets)) {
    const parts = out.split(secret);
    if (parts.length <= 1) continue;
    for (let hit = 1; hit < parts.length; hit += 1) {
      redactions.push({
        category: 'vault-value',
        original: secret,
        replacement: '[REDACTED:vault-value]',
      });
    }
    out = parts.join('[REDACTED:vault-value]');
  }

  const preserved = orderedPreserved(options?.preserve);
  out = preserved.length > 0 ? stripPreserveSentinels(out) : out;
  preserved.forEach((literal, index) => {
    out = out.split(literal).join(preserveSlot(index));
  });

  for (const pattern of PII_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.regex.exec(out);
    let replaced = '';
    let cursor = 0;
    let any = false;
    while (match !== null) {
      replaced += out.slice(cursor, match.index);
      replaced += `[REDACTED:${pattern.category}]`;
      redactions.push({
        category: pattern.category,
        original: match[0],
        replacement: `[REDACTED:${pattern.category}]`,
      });
      cursor = match.index + match[0].length;
      any = true;
      match = pattern.regex.exec(out);
    }
    if (any) {
      replaced += out.slice(cursor);
      out = replaced;
    }
  }

  for (let index = preserved.length - 1; index >= 0; index -= 1) {
    out = out.split(preserveSlot(index)).join(preserved[index] as string);
  }

  return {
    text: out,
    redactions,
    clean: redactions.length === 0,
  };
}

/**
 * Return a flat list of `PiiRedaction` matches without modifying the
 * input text. Useful for callers that want to log what was redacted
 * (with the secrets themselves stripped from the log payload) before
 * deciding to redact or block.
 */
export function findPii(text: string): ReadonlyArray<PiiRedaction> {
  if (!text || text.length === 0) return [];
  const found: PiiRedaction[] = [];
  for (const pattern of PII_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.regex.exec(text);
    while (match !== null) {
      found.push({
        category: pattern.category,
        original: match[0],
        replacement: `[REDACTED:${pattern.category}]`,
      });
      match = pattern.regex.exec(text);
    }
  }
  return found;
}

/**
 * Aegis G0 facade — the canonical public alias. Per ADR-0117 §"Aegis
 * M0 is the output gate", every comment the Miton Review engine posts
 * to a PR is run through this function before the network call.
 */
export function aegisPiiRedact(text: string, options?: PiiRedactOptions): PiiRedactionResult {
  return redactPii(text, options);
}
