import { describe, it, expect } from 'vitest';
import { getVagueLexicon, supportsLocale } from './lexicon';

describe('lexicon', () => {
  it('supports the v1 locales', () => {
    expect(supportsLocale('en-AU')).toBe(true);
    expect(supportsLocale('en-US')).toBe(true);
    expect(supportsLocale('es-ES')).toBe(true);
    expect(supportsLocale('fr-FR')).toBe(true);
    expect(supportsLocale('de-DE')).toBe(true);
    expect(supportsLocale('ja-JP')).toBe(true);
    expect(supportsLocale('xx-XX')).toBe(false);
  });

  it('falls back to en-AU for unknown locales', () => {
    const a = getVagueLexicon('en-AU');
    const b = getVagueLexicon('zz-ZZ');
    expect(b).toBe(a);
  });

  it('imperative verbs are not empty for any locale', () => {
    for (const loc of ['en-AU', 'en-US', 'es-ES', 'fr-FR', 'de-DE', 'ja-JP'] as const) {
      expect(getVagueLexicon(loc).imperativeVerbs.size).toBeGreaterThan(10);
    }
  });
});
