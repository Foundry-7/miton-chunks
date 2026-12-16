import {
  COMPANION_ACTION_CAPABILITY,
  type CompanionCapability,
  type CompanionCommandAction,
  type CompanionSnapshot,
} from './contract';

export function companionHasCapability(
  snapshot: CompanionSnapshot | null,
  capability: CompanionCapability,
): boolean {
  return snapshot?.capabilities?.includes(capability) ?? false;
}

export function companionCanPerformAction(
  snapshot: CompanionSnapshot | null,
  action: CompanionCommandAction,
): boolean {
  return companionHasCapability(snapshot, COMPANION_ACTION_CAPABILITY[action]);
}

/** Plan-approval questions are privileged actions, not ordinary chat replies. */
export function companionCanAnswerQuestion(
  snapshot: CompanionSnapshot | null,
  isPlanDecision: boolean,
): boolean {
  return companionCanPerformAction(snapshot, isPlanDecision ? 'plan.answer' : 'question.answer');
}
