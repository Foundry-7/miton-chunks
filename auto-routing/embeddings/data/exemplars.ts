export interface CategoryExemplars {
  simple_chat: readonly string[];
  code_generation: readonly string[];
  code_review: readonly string[];
  debugging: readonly string[];
  planning: readonly string[];
  architecture_decision: readonly string[];
  data_analysis: readonly string[];
  creative_writing: readonly string[];
  research: readonly string[];
}

export const CATEGORY_EXEMPLARS: CategoryExemplars = {
  simple_chat: ['hello, how are you?', 'thanks for the help', "what's the weather today?"],
  code_generation: [
    'write a React component that displays a list',
    'implement a Python function to parse JSON',
    'add a method to handle the login flow',
  ],
  code_review: [
    'review this pull request for issues',
    'find bugs in this code',
    'is this implementation correct?',
  ],
  debugging: [
    'why is this throwing a TypeError',
    'the test is failing with a NullPointerException',
    'stack trace shows a memory leak',
  ],
  planning: [
    'plan a migration from MySQL to PostgreSQL',
    'design a system for real-time messaging',
    "what's the best approach to handle authentication?",
  ],
  architecture_decision: [
    'should we use a monorepo or polyrepo',
    'choose between gRPC and REST for this service',
    'evaluate microservices versus a modular monolith',
  ],
  data_analysis: [
    'analyse this CSV of sales data',
    'plot a histogram of the age distribution',
    'summarise the trends in the dataset',
  ],
  creative_writing: [
    'draft a blog post about remote work',
    'rewrite this paragraph in a friendly tone',
    'write a short story about a lighthouse keeper',
  ],
  research: [
    'find papers on transformer architectures',
    'look up the OAuth 2.0 spec',
    'compare SQL and NoSQL for time-series data',
  ],
};

// Typed as `keyof CategoryExemplars` (not `TaskCategory`) — `inline_completion`
// (ADR-0197 §20.4.1) is routed via `routeForInlineCompletion`, never via this
// embedding-based classifier, so it deliberately has no exemplar row.
export const ALL_CATEGORIES: readonly (keyof CategoryExemplars)[] = [
  'simple_chat',
  'code_generation',
  'code_review',
  'debugging',
  'planning',
  'architecture_decision',
  'data_analysis',
  'creative_writing',
  'research',
];
