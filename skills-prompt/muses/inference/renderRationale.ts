/**
 * Muses — renderRationale.
 *
 * Pure renderer for the SPI panel's "what this does" body. Splits the
 * `InferResult` into a small JSX-shaped object the React component
 * consumes. Returning a structured object (not JSX) keeps this module
 * runtime-neutral and easy to test.
 *
 * Per ADR-0049 §5.2.
 */

import type { InferResult } from '../types';

export interface RationaleSection {
  readonly id: string;
  readonly heading: string;
  readonly body: string;
  readonly tone: 'info' | 'warn';
}

export interface RenderedRationale {
  readonly title: string;
  readonly sections: ReadonlyArray<RationaleSection>;
  readonly confidence: InferResult['confidence'];
  readonly blockedByAegis: boolean;
}

export function renderRationale(result: InferResult, locale: string = 'en-AU'): RenderedRationale {
  const sections: RationaleSection[] = [];
  sections.push({
    id: 'what',
    heading: localeCopy(locale, 'whatItDoes', 'What this prompt does'),
    body: result.rationale.whatItDoes,
    tone: 'info',
  });
  sections.push({
    id: 'why',
    heading: localeCopy(locale, 'why', 'Why we picked this structure'),
    body: result.rationale.why,
    tone: 'info',
  });
  if (result.clarifyingQuestions.length > 0) {
    sections.push({
      id: 'questions',
      heading: localeCopy(locale, 'questions', 'Questions to refine it further'),
      body: result.clarifyingQuestions.map((q) => `• ${q.question}`).join('\n'),
      tone: 'warn',
    });
  }
  if (result.blockedByAegis) {
    sections.push({
      id: 'aegis',
      heading: localeCopy(locale, 'aegis', 'Blocked by Aegis'),
      body: localeCopy(
        locale,
        'aegisBody',
        'The improved prompt was flagged by Aegis as a possible prompt injection. The original ask will be sent unchanged.',
      ),
      tone: 'warn',
    });
  }
  return {
    title: localeCopy(locale, 'title', 'Improved prompt'),
    sections,
    confidence: result.confidence,
    blockedByAegis: result.blockedByAegis,
  };
}

const COPY: Record<string, Record<string, string>> = {
  'en-AU': {
    title: 'Improved prompt',
    whatItDoes: 'What this prompt does',
    why: 'Why we picked this structure',
    questions: 'Questions to refine it further',
    aegis: 'Blocked by Aegis',
    aegisBody:
      'The improved prompt was flagged by Aegis as a possible prompt injection. The original ask will be sent unchanged.',
  },
  'en-US': {
    title: 'Improved prompt',
    whatItDoes: 'What this prompt does',
    why: 'Why we picked this structure',
    questions: 'Questions to refine it further',
    aegis: 'Blocked by Aegis',
    aegisBody:
      'The improved prompt was flagged by Aegis as a possible prompt injection. The original ask will be sent unchanged.',
  },
  'es-ES': {
    title: 'Prompt mejorado',
    whatItDoes: 'Qué hace este prompt',
    why: 'Por qué elegimos esta estructura',
    questions: 'Preguntas para refinarlo',
    aegis: 'Bloqueado por Aegis',
    aegisBody:
      'Aegis marcó el prompt mejorado como una posible inyección. Se enviará la petición original sin cambios.',
  },
  'fr-FR': {
    title: 'Prompt amélioré',
    whatItDoes: 'Ce que fait ce prompt',
    why: 'Pourquoi nous avons choisi cette structure',
    questions: "Questions pour l'affiner",
    aegis: 'Bloqué par Aegis',
    aegisBody:
      'Aegis a signalé le prompt amélioré comme une possible injection. La demande originale sera envoyée sans modification.',
  },
  'de-DE': {
    title: 'Verbesserter Prompt',
    whatItDoes: 'Was dieser Prompt tut',
    why: 'Warum wir diese Struktur gewählt haben',
    questions: 'Fragen zur Verfeinerung',
    aegis: 'Von Aegis blockiert',
    aegisBody:
      'Der verbesserte Prompt wurde von Aegis als mögliche Injection markiert. Die ursprüngliche Anfrage wird unverändert gesendet.',
  },
  'ja-JP': {
    title: '改善されたプロンプト',
    whatItDoes: 'このプロンプトの機能',
    why: 'この構造を選んだ理由',
    questions: 'さらに絞り込むための質問',
    aegis: 'Aegisによりブロック',
    aegisBody:
      '改善されたプロンプトがAegisによりインジェクションの可能性として検出されました。元の要求はそのまま送信されます。',
  },
};

function localeCopy(locale: string, key: string, fallback: string): string {
  const byLocale = COPY[locale] ?? COPY['en-AU'];
  return byLocale?.[key] ?? fallback;
}
