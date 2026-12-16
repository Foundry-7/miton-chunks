type PlanQuestionOption = { readonly label: string };

const PLAN_ACCEPT_QUESTION =
  /\b(accept|approve)\b[\s\S]{0,40}\bplan\b|\bplan\b[\s\S]{0,40}\b(accept|approve)\b/i;
const PLAN_ACCEPT_OPTION = /accept(\s+the)?\s+plan/i;
const PLAN_COMMIT_ANSWER =
  /^(accept(\s+the)?\s+plan|accept|yes|yep|yeah|approve|go|do it|looks good|sounds good|full project|build it|build this|start building)[.!]*$/i;
const FULL_PROJECT_OPTION = /full(\s+|-)?project|on[- ]?disk|real project|scaffold/i;

export function isPlanAcceptanceQuestion(
  question: string,
  options: readonly PlanQuestionOption[] | undefined,
): boolean {
  return (
    PLAN_ACCEPT_QUESTION.test(question) ||
    options?.some((option) => PLAN_ACCEPT_OPTION.test(option.label)) === true
  );
}

export function isPlanCommitAnswer(answer: string): boolean {
  return PLAN_COMMIT_ANSWER.test(answer.trim()) || FULL_PROJECT_OPTION.test(answer.trim());
}
