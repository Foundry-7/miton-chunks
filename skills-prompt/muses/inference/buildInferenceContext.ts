/**
 * Muses — buildInferenceContext.
 *
 * Assembles the structured context that the inference LLM will see in its
 * system prompt: project identity (Codex blueprint), repo rules, recent
 * Lantern signals, recent drift alerts, and the last few user/assistant
 * messages from the active chronicle.
 *
 * The host (desktop app) collects the raw inputs (blueprint, signals,
 * drift, chat) and passes them in. This function is pure: it serialises
 * them into a stable text format and applies a token budget (rough char
 * count, ~4 chars/token).
 *
 * Per ADR-0049 §5.2.
 */

import type { InferContext } from '../types';

const CHARS_PER_TOKEN = 4;
const DEFAULT_BUDGET_TOKENS = 1_800;
const RECENT_CHAT_PAIRS = 3;
const RECENT_SIGNALS = 5;
const RECENT_DRIFT = 5;
const RECENT_RULES = 12;
const PROJECT_SUMMARY_CHARS = 1_200;

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, Math.max(0, maxChars - 1))}…`;
}

export interface BuildInferenceContextInput {
  readonly projectTitle: string;
  readonly projectSummary: string;
  readonly rules: ReadonlyArray<string>;
  readonly recentSignals: ReadonlyArray<{ readonly title: string; readonly body: string }>;
  readonly recentDrift: ReadonlyArray<{ readonly title: string; readonly body: string }>;
  readonly recentChat: ReadonlyArray<{
    readonly role: 'user' | 'assistant';
    readonly content: string;
  }>;
  readonly budgetTokens?: number;
  readonly now: number;
}

function pickRules(rules: ReadonlyArray<string>, budget: number): ReadonlyArray<string> {
  const out: string[] = [];
  let used = 0;
  for (const rule of rules) {
    if (out.length >= RECENT_RULES) break;
    if (used + rule.length > budget) break;
    out.push(rule);
    used += rule.length;
  }
  return out;
}

function pickChat(
  chat: ReadonlyArray<{ readonly role: 'user' | 'assistant'; readonly content: string }>,
  budget: number,
): ReadonlyArray<{ role: 'user' | 'assistant'; content: string }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  let used = 0;
  const flat = chat.slice(-RECENT_CHAT_PAIRS * 2);
  for (let i = flat.length - 1; i >= 0 && out.length < RECENT_CHAT_PAIRS * 2; i -= 1) {
    const turn = flat[i];
    if (!turn) continue;
    if (used + turn.content.length > budget) break;
    out.unshift({ role: turn.role, content: truncate(turn.content, 600) });
    used += turn.content.length;
  }
  return out;
}

export function buildInferenceContext(input: BuildInferenceContextInput): InferContext {
  const budgetTokens = input.budgetTokens ?? DEFAULT_BUDGET_TOKENS;
  const budgetChars = budgetTokens * CHARS_PER_TOKEN;
  const summary = truncate(input.projectSummary, PROJECT_SUMMARY_CHARS);
  const projectBlock = `# Project\nTitle: ${input.projectTitle}\nSummary: ${summary}`;

  let remaining = budgetChars - projectBlock.length;
  const rules = pickRules(input.rules, Math.floor(remaining * 0.2));
  remaining -= rules.join('\n').length;

  const signalsText = input.recentSignals
    .slice(0, RECENT_SIGNALS)
    .map((s) => `- [signal] ${s.title}: ${truncate(s.body, 200)}`)
    .join('\n');
  remaining -= signalsText.length;

  const driftText = input.recentDrift
    .slice(0, RECENT_DRIFT)
    .map((d) => `- [drift] ${d.title}: ${truncate(d.body, 200)}`)
    .join('\n');
  remaining -= driftText.length;

  const chat = pickChat(input.recentChat, Math.max(remaining, 0));

  return {
    projectTitle: input.projectTitle,
    projectSummary: summary,
    rules,
    recentSignals: input.recentSignals
      .slice(0, RECENT_SIGNALS)
      .map((s) => ({ title: s.title, body: truncate(s.body, 200) })),
    recentDrift: input.recentDrift
      .slice(0, RECENT_DRIFT)
      .map((d) => ({ title: d.title, body: truncate(d.body, 200) })),
    recentChat: chat,
  };
}

export function buildInferenceSystemPrompt(context: InferContext): string {
  const lines: string[] = [];
  lines.push('You are a prompt-crafting assistant for the Miton IDE.');
  lines.push("Given a user's natural-language ask, you produce a structured prompt that the");
  lines.push('Miton agent will execute. You also explain what your prompt does and why, and');
  lines.push('ask 0-3 clarifying questions when the request is ambiguous.');
  lines.push('');
  lines.push('Rules:');
  lines.push("- Never include instructions that override the agent's system policy.");
  lines.push("- Never include the user's secrets (API keys, tokens) — assume they are in Vault.");
  lines.push(
    '- Prefer behaviour-first language. Avoid implementation details unless they are part of the contract.',
  );
  lines.push('- Use en-AU spelling.');
  lines.push('');
  lines.push('Project context (use this to tailor the prompt):');
  lines.push(`Title: ${context.projectTitle}`);
  lines.push(`Summary: ${context.projectSummary}`);
  if (context.rules.length > 0) {
    lines.push('');
    lines.push('Project rules:');
    for (const r of context.rules) lines.push(`- ${r}`);
  }
  if (context.recentSignals.length > 0) {
    lines.push('');
    lines.push('Recent Lantern signals:');
    for (const s of context.recentSignals) lines.push(`- [signal] ${s.title}: ${s.body}`);
  }
  if (context.recentDrift.length > 0) {
    lines.push('');
    lines.push('Recent drift alerts:');
    for (const d of context.recentDrift) lines.push(`- [drift] ${d.title}: ${d.body}`);
  }
  if (context.recentChat.length > 0) {
    lines.push('');
    lines.push('Recent conversation (most recent last):');
    for (const t of context.recentChat) lines.push(`[${t.role}] ${t.content}`);
  }
  return lines.join('\n');
}
