import { describe, it, expect } from 'vitest';
import { isVaguePrompt, buildIntentHint } from './isVaguePrompt';

describe('isVaguePrompt', () => {
  describe('vague inputs', () => {
    const cases: ReadonlyArray<{ readonly name: string; readonly input: string }> = [
      { name: 'short ask', input: 'check it' },
      { name: 'natural language v1', input: 'i want to check all the code is good' },
      { name: 'natural language v2', input: 'is this code good?' },
      { name: 'natural language v3', input: 'make it better please' },
      { name: 'natural language v4', input: 'can you do the thing' },
      { name: 'tidy up', input: 'tidy up the codebase' },
    ];
    for (const c of cases) {
      it(`flags vague: ${c.name}`, () => {
        const result = isVaguePrompt(c.input, { locale: 'en-AU' });
        expect(result.isVague).toBe(true);
      });
    }
  });

  describe('specific inputs', () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly input: string;
      readonly category: string;
    }> = [
      {
        name: 'imperative + file',
        input: 'Refactor src/foo.ts to use the new error type',
        category: 'refactor',
      },
      {
        name: '@-mention anchors',
        input: 'Can you @reviewer check the diff in @branch:main',
        category: 'code-review',
      },
      {
        name: '$-skill anchors',
        input: '$code-review the latest PR in this repo',
        category: 'code-review',
      },
      {
        name: '/-command anchors',
        input: '/refactor extract-helper src/components/Large.tsx',
        category: 'refactor',
      },
      {
        name: 'long imperative with path',
        input: 'Write unit tests for packages/memorystore/src/store.ts using vitest',
        category: 'testing',
      },
      {
        name: 'long imperative with file extension',
        input: 'Document the exported functions in src/index.ts with JSDoc',
        category: 'docs',
      },
    ];
    for (const c of cases) {
      it(`does not flag: ${c.name}`, () => {
        const result = isVaguePrompt(c.input, { locale: 'en-AU' });
        expect(result.isVague).toBe(false);
        expect(result.intent.category).toBe(c.category);
      });
    }
  });

  describe('locales', () => {
    it('works for es-ES', () => {
      expect(isVaguePrompt('revisa todo el código', { locale: 'es-ES' }).isVague).toBe(true);
      expect(
        isVaguePrompt('añade pruebas unitarias para src/foo.ts', { locale: 'es-ES' }).isVague,
      ).toBe(false);
    });
    it('works for fr-FR', () => {
      expect(isVaguePrompt('améliore ça', { locale: 'fr-FR' }).isVague).toBe(true);
      expect(
        isVaguePrompt('refactore src/legacy.ts pour utiliser le nouveau type', { locale: 'fr-FR' })
          .isVague,
      ).toBe(false);
    });
    it('works for de-DE', () => {
      expect(isVaguePrompt('verbessere das', { locale: 'de-DE' }).isVague).toBe(true);
      expect(isVaguePrompt('schreibe Tests für src/foo.ts', { locale: 'de-DE' }).isVague).toBe(
        false,
      );
    });
    it('works for ja-JP', () => {
      expect(isVaguePrompt('全部確認', { locale: 'ja-JP' }).isVague).toBe(true);
      expect(isVaguePrompt('src/foo.ts にユニットテストを追加', { locale: 'ja-JP' }).isVague).toBe(
        false,
      );
    });
    it('falls back to en-AU for unknown locales', () => {
      expect(isVaguePrompt('check it', { locale: 'xx-XX' }).isVague).toBe(true);
    });
  });

  describe('buildIntentHint', () => {
    it('detects all anchor kinds', () => {
      const hint = buildIntentHint('/refactor @user at src/foo.ts via $audit');
      expect(hint.hasAtMention).toBe(true);
      expect(hint.hasFilePath).toBe(true);
      expect(hint.hasSkillRef).toBe(true);
      expect(hint.hasCommandRef).toBe(true);
      expect(hint.wordCount).toBeGreaterThan(0);
    });
    it('does not treat mid-sentence /-text as a command', () => {
      const hint = buildIntentHint('the file path is src/foo.ts (note the / in the path)');
      expect(hint.hasCommandRef).toBe(false);
      expect(hint.hasFilePath).toBe(true);
    });
    it("returns 'unknown' category when no keyword matches", () => {
      expect(buildIntentHint('what colour is the sky?').category).toBe('unknown');
    });
  });
});
