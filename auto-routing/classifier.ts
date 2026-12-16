import type { TaskCategory, ProjectIntel } from './shared-types';
import { stripNegatedPromptClauses } from './promptSignals';

const SIMPLE_CHAT_PATTERNS: readonly RegExp[] = [
  /^(hi|hey|hello|yo|g'day|sup)\b/i,
  /^(what is|what's|how are|how's it going|how do you)/i,
  /^(thanks|thank you|cheers|ta|no worries)/i,
  /\b(?:say|tell me|answer|explain)\s+(?:whether|if|what|who|when|where|why|how)\b/i,
  /\?$/m,
];

const CODE_GENERATION_PATTERNS: readonly RegExp[] = [
  /\b(create|build|write|implement|add|scaffold|generate)\b.*\b(function|class|component|module|file|script|endpoint|api|route|service|hook|page|form|widget|parser|package|test suite)\b/i,
  /\b(typescript|javascript|python|rust|react|vue|svelte|html|css|scss|sql|bash)\b/i,
  /```[\w]*\n/m,
];

const CODE_REVIEW_PATTERNS: readonly RegExp[] = [
  /\b(review|check|audit|scan|look at|inspect|refactor|improve)\b.*\b(code|file|function|module|implementation|component|API|PR|pull request)\b/i,
  /\b(smell|anti-pattern|performance|security|vulnerability|bug|issue)\b/i,
  /\b(review|check|audit|scan|look at|inspect|refactor|improve)\b.*\b(security|correctness|performance|accessibility|consistency|coverage|error handling|deserialisation|injection|compatibility|query|component|API)\b/i,
];

const DEBUGGING_PATTERNS: readonly RegExp[] = [
  /\b(error|bug|crash|crash(?:es|ed|ing)?|fail(?:s|ed|ing)?|broken|doesn't work|not working|issue|problem|debug|fix|trace|stack trace|exception)\b/i,
  /\b(TypeError|ReferenceError|SyntaxError|ValueError|AttributeError|panic|SEGFAULT)\b/i,
  /\b(?:error|exception)\s*[:#]\s*[A-Za-z0-9_]/i,
  /\b(?:container|process|command)\b.*\b(?:exit|exited|terminated|status|code)\b/i,
  /\b(?:exit|exited|terminated)\b.*\b(?:code|status|immediately)\b/i,
];

const PLANNING_PATTERNS: readonly RegExp[] = [
  /\b(?:plan|design|architect|strategi[sz]e)\s+(?:the|a|an|our|my|next|out|for)\s+\w+/i,
  /\b(?:create|develop|draft|write)\s+(?:a|the|our|my)?\s*(?:plan|strategy|roadmap)\b/i,
  /\b(?:strategy|roadmap|approach)\s+(?:for|to|on)\b/i,
  /\b(?:how should I|how should we|what's the best way|what is the best way)\b/i,
  /\b(migrate|migration|refactor|restructure|decide|decision|trade-?off|pros and cons)\b/i,
];

const ARCHITECTURE_DECISION_PATTERNS: readonly RegExp[] = [
  /\b(architecture|architectural)\s+(decision|review|choice|approach|pattern)\b/i,
  /\b(design decision|which approach|approach for|design for|system design)\b/i,
  /\b(ADR|decision record|RFC|proposal)\b/i,
  /\b(should we use|should we go with|which (framework|library|database|pattern) should)\b/i,
  /\b(compare.*approach|evaluate.*design)\b/i,
  /\b(compare|evaluate|choose|recommend|decide)\b.*\b(event sourcing|transaction log|architecture|architectural|system design|database|framework|library|pattern|approach|microservices|modular monolith|rest|grpc|kafka|queue|storage|tenancy|offline sync|workflow)\b/i,
];

const DATA_ANALYSIS_PATTERNS: readonly RegExp[] = [
  /\b(analyse|analyze|data|dataset|csv|json|chart|graph|visualise|visualize|plot|summarise|summarize|trend|metric)\b/i,
  /\b(pandas|numpy|matplotlib|seaborn|d3|chart.js|plotly)\b/i,
  /\b(median|mean|average|percentile|quartile|cohort|distribution|variance|standard deviation|correlation|regression(?!\s+tests?)|outlier)\b/i,
];

const CREATIVE_WRITING_PATTERNS: readonly RegExp[] = [
  /\b(?:write|draft|compose|edit|proofread|rewrite|create|generate)\b.{0,80}\b(?:story|essay|blog|article|copy|copywriting|content|brief|report|email|newsletter|announcement|paragraph|sentence)\b/i,
  /\b(?:story|essay|blog post|article|copywriting|newsletter|narrative)\b/i,
  /\b(?:warm|formal|confident|playful|professional|conversational)\s+(?:tone|voice|style)\b/i,
];

const RESEARCH_PATTERNS: readonly RegExp[] = [
  /\b(research|find|search|look up|investigate|compare|evaluate|explain|document|learn|understand|read about)\b/i,
  /\b(paper|article|documentation|docs|reference|spec|specification|standard|RFC)\b/i,
  /\b(read|extract|evaluate|document|summarise|summarize)\b.*\b(claim|claims|evidence|article|paper|source|sources|methodology)\b/i,
  /\b(primary|official|published)\s+(source|sources|documentation|reference|benchmark)\b/i,
];

function matchPatterns(text: string, patterns: readonly RegExp[]): number {
  let hits = 0;
  for (const pat of patterns) {
    if (pat.test(text)) {
      hits++;
    }
  }
  return hits;
}

/**
 * Heuristic classification result with a calibrated confidence. The confidence
 * is the winning category's share of the two highest scores
 * (`top / (top + second)`), so a clear winner reports ~1.0 and a two-way tie
 * reports ~0.5. A no-match message falls back to `simple_chat` at a low fixed
 * confidence. This is the signal the embedding pass (ADR-0016) and the
 * per-user classifier overlay (ADR-0140) both key off.
 */
export interface HeuristicResult {
  readonly category: TaskCategory;
  readonly confidence: number;
}

/** Confidence reported for the no-match `simple_chat` fallback. */
export const NO_MATCH_CONFIDENCE = 0.3;

export function classifyTaskWithConfidence(
  text: string,
  codexContext?: ProjectIntel,
): HeuristicResult {
  const intentText = stripNegatedPromptClauses(text);
  const candidates: Array<{ category: TaskCategory; score: number }> = [
    { category: 'debugging', score: matchPatterns(intentText, DEBUGGING_PATTERNS) * 3 },
    { category: 'code_generation', score: matchPatterns(intentText, CODE_GENERATION_PATTERNS) * 2 },
    { category: 'code_review', score: matchPatterns(intentText, CODE_REVIEW_PATTERNS) * 2 },
    { category: 'planning', score: matchPatterns(intentText, PLANNING_PATTERNS) * 2 },
    {
      category: 'architecture_decision',
      score: matchPatterns(intentText, ARCHITECTURE_DECISION_PATTERNS) * 2.5,
    },
    { category: 'data_analysis', score: matchPatterns(intentText, DATA_ANALYSIS_PATTERNS) * 2 },
    {
      category: 'creative_writing',
      score: matchPatterns(intentText, CREATIVE_WRITING_PATTERNS) * 2,
    },
    { category: 'research', score: matchPatterns(intentText, RESEARCH_PATTERNS) * 1.5 },
    { category: 'simple_chat', score: matchPatterns(intentText, SIMPLE_CHAT_PATTERNS) * 1 },
  ];

  if (codexContext) {
    const lang = codexContext.primaryLanguage?.toLowerCase();
    if (['rust', 'python', 'go', 'typescript'].includes(lang)) {
      const codeGen = candidates.find((c) => c.category === 'code_generation');
      if (codeGen) {
        codeGen.score += 0.1;
      }
    }

    const hasDependency = (name: string): boolean => {
      if (!codexContext.dependencyGraph) return false;
      return Object.values(codexContext.dependencyGraph).some((deps) => deps.includes(name));
    };

    if (hasDependency('jest')) {
      const debug = candidates.find((c) => c.category === 'debugging');
      if (debug) {
        debug.score += 0.05;
      }
    }

    if (hasDependency('eslint')) {
      const review = candidates.find((c) => c.category === 'code_review');
      if (review) {
        review.score += 0.05;
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  if (top === undefined || top.score === 0) {
    return { category: 'simple_chat', confidence: NO_MATCH_CONFIDENCE };
  }
  const second = candidates[1]?.score ?? 0;
  const confidence = top.score / (top.score + second);
  return { category: top.category, confidence };
}

export function classifyTask(text: string, codexContext?: ProjectIntel): TaskCategory {
  return classifyTaskWithConfidence(text, codexContext).category;
}
