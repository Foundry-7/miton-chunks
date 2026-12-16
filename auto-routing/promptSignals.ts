const NEGATED_CLAUSE_START =
  /^(?:(?:and|but)\s+)?(?:please\s+)?(?:do not|don't|never|avoid|without)\b/i;

/** Remove clauses that explicitly say not to perform an action before scoring intent. */
export function stripNegatedPromptClauses(prompt: string): string {
  return (prompt.match(/[^.!?;\n]+[.!?;]?/gu) ?? [])
    .filter((clause) => !NEGATED_CLAUSE_START.test(clause.trim()))
    .join(' ')
    .trim();
}
