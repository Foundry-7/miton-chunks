/**
 * Muses — isVaguePrompt.
 *
 * Pure, deterministic, locale-aware heuristic that decides whether a
 * user's chat message looks too vague to be useful as a prompt. If true,
 * the UI shows the "Did you mean to use a structured prompt?" chip.
 *
 * Per ADR-0049: zero LLM cost, runs on every keystroke (debounced 250 ms).
 *
 * Heuristic (any single condition is sufficient):
 *  - word count < 6
 *  - no imperative verb detected in the first 8 tokens
 *  - matches a known-vague phrase
 *  - no @-mention, no file path, no $-skill, no /-command
 *
 * Locale defaults to "en-AU" when unknown.
 */

import { getVagueLexicon } from '../i18n/lexicon';
import type { IntentHint } from '../types';

const MIN_WORDS = 4;
const COMMAND_MIN_WORDS = 2;
const IMPERATIVE_SCAN_TOKENS = 8;
const HAS_VERB_PATH_TOKENS = 12;
const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export interface IsVagueOptions {
  readonly locale?: string;
  readonly now?: number;
}

export interface VagueSignals {
  readonly tooShort: boolean;
  readonly missingImperative: boolean;
  readonly matchedVaguePhrase: boolean;
  readonly hasNoAnchor: boolean;
}

export interface VagueResult {
  readonly isVague: boolean;
  readonly signals: VagueSignals;
  readonly intent: IntentHint;
}

function tokenise(input: string): ReadonlyArray<string> {
  const normalised = input.toLowerCase().replace(/[^\p{L}\p{N}\s@$/./-]+/gu, ' ');
  const marked = normalised
    .replace(/(?:^|\s)(?:\.{0,2}\/)?[\w./-]+\.[a-z0-9]{1,6}\b/gi, (m) => `\u0000${m.trim()}\u0000`)
    .replace(/[@$][\w.-]+/g, (m) => `\u0000${m}\u0000`);
  const split = marked.split(/[\s\u0000]+/).filter((t) => t.length > 0);
  const out: string[] = [];
  for (const t of split) {
    if (CJK_SCRIPT.test(t)) {
      for (const ch of t) {
        if (ch.trim().length > 0) out.push(ch);
      }
    } else {
      out.push(t.replace(/^[/@$]+/, ''));
    }
  }
  return out;
}

function detectCategory(tokens: ReadonlyArray<string>): IntentHint['category'] {
  const set = new Set(tokens);
  const has = (...needles: ReadonlyArray<string>): boolean => needles.some((n) => set.has(n));
  if (has('review', 'reviews', 'reviewed', 'reviewer', 'audit', 'audits', 'code-review'))
    return 'code-review';
  if (has('refactor', 'refactors', 'rename', 'renames', 'extract', 'extracts', 'split', 'splits'))
    return 'refactor';
  if (has('test', 'tests', 'testing', 'cover', 'covers', 'mock', 'mocks')) return 'testing';
  if (has('document', 'documents', 'readme', 'changelog', 'jsdoc', 'docs')) return 'docs';
  if (has('debug', 'fix', 'fixes', 'bug', 'bugs')) return 'debug';
  if (
    has(
      'add',
      'adds',
      'build',
      'builds',
      'implement',
      'implements',
      'create',
      'creates',
      'feature',
      'features',
    )
  )
    return 'feature';
  if (has('release', 'releases', 'ship', 'ships', 'deploy', 'deploys')) return 'release';
  if (has('onboard', 'onboarding', 'tour')) return 'onboarding';
  return 'unknown';
}

export function buildIntentHint(input: string): IntentHint {
  const tokens = tokenise(input);
  return {
    category: detectCategory(tokens),
    hasFilePath: /(?:\.{0,2}\/)?[\w./-]+\.[a-z0-9]{1,6}\b/i.test(input),
    hasAtMention: /@\w+/.test(input),
    hasSkillRef: /\$\w+/.test(input),
    hasCommandRef: /^\s*\/\w+/.test(input),
    wordCount: tokens.length,
  };
}

export function isVaguePrompt(input: string, options: IsVagueOptions = {}): VagueResult {
  const locale = options.locale ?? 'en-AU';
  const lexicon = getVagueLexicon(locale);
  const tokens = tokenise(input);
  const intent = buildIntentHint(input);

  const minWords = intent.hasCommandRef ? COMMAND_MIN_WORDS : MIN_WORDS;
  const tooShort = tokens.length < minWords;
  const hasAnchor =
    intent.hasFilePath || intent.hasAtMention || intent.hasSkillRef || intent.hasCommandRef;

  const headTokens = tokens.slice(0, IMPERATIVE_SCAN_TOKENS);
  const hasImperative = headTokens.some((t) => lexicon.imperativeVerbs.has(t));
  const missingImperative = !hasImperative && !hasAnchor;

  const tailTokens = tokens.slice(0, HAS_VERB_PATH_TOKENS);
  const hasTailAnchor = tailTokens.some(
    (t) => t.startsWith('@') || t.startsWith('$') || t.startsWith('/') || t.includes('.'),
  );
  const hasNoAnchor = !hasAnchor && !hasImperative && !hasTailAnchor;

  const matchedVaguePhrase = lexicon.vaguePhrases.some((re) => re.test(input));

  const signals: VagueSignals = { tooShort, missingImperative, matchedVaguePhrase, hasNoAnchor };
  const isVague = tooShort || matchedVaguePhrase || (missingImperative && hasNoAnchor);

  return { isVague, signals, intent };
}
