/**
 * Muses — bundled community feed (v1-lite, read-only).
 *
 * 12 starter community entries that ship with Miton. Real community
 * entries will be sourced from a network endpoint in v1.1.
 *
 * Per ADR-0049: this is a *read-only* catalogue. Users do not install;
 * they insert. The "author" field is informational only.
 */

import type { CommunityFeed, CommunityPromptEntry } from '../types';

const checksum = (input: string): string => {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return `muses-${(h >>> 0).toString(16)}`;
};

function entry(args: Omit<CommunityPromptEntry, 'checksum'>): CommunityPromptEntry {
  return {
    ...args,
    checksum: checksum(`${args.id}|${args.body}`),
  };
}

const ENTRIES: ReadonlyArray<CommunityPromptEntry> = [
  entry({
    id: 'community:refactor:solid',
    title: 'Refactor to SOLID',
    description:
      'Walk a module through Single Responsibility, Open-Closed, Liskov, Interface Segregation, and Dependency Inversion.',
    category: 'refactor',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      { name: 'module', label: 'Module', type: 'path', required: true, placeholder: 'src/foo.ts' },
    ],
    body: `Apply the SOLID principles to {{module}}.

For each class or function:
- **S**ingle Responsibility — does it have one reason to change? If not, propose the split.
- **O**pen/Closed — can the behaviour be extended without modifying the source? Suggest the abstraction.
- **L**iskov Substitution — do all subtypes honour the parent's contract? List the violated pre/post-conditions.
- **I**nterface Segregation — does any caller depend on methods it doesn't use? Suggest narrower interfaces.
- **D**ependency Inversion — does the module depend on abstractions or concretions? Flag the concrete imports.

Output: a list of concrete refactors in priority order, each with a 1-line rationale and a 1-line risk note.`,
    tags: ['refactor', 'solid', 'design'],
  }),
  entry({
    id: 'community:debug:heisenbug',
    title: 'Hunt a Heisenbug',
    description: 'Structured investigation of a bug that disappears when you try to reproduce it.',
    category: 'debug',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'symptom',
        label: 'Symptom',
        type: 'text',
        required: true,
        placeholder: 'What does the user see?',
        multiline: true,
      },
      {
        name: 'reliability',
        label: 'Repro reliability',
        type: 'string',
        required: false,
        placeholder: '5/10 runs',
      },
    ],
    body: `Investigate the following Heisenbug:

Symptom: {{symptom}}

Repro reliability: {{reliability}}

Heisenbugs hide behind:
    1. **Logging that mutates timing** — adding a log changes the race. Strip the log, then use \`perf\` or \`lttng\`.
2. **Debug builds vs release builds** — optimisations change memory layout and ordering.
3. **Single-threaded vs multi-threaded** — concurrent access to a non-thread-safe structure.
4. **State pollution from a previous test** — order-dependent test failure.
5. **Caching** — a stale cache hides the bug; clearing the cache makes it reproducible.
6. **Garbage collection pauses** — JVM/V8 pauses can shuffle event order.
7. **Network retries** — a retry masks a transient failure and makes the symptom appear intermittent.

For each, state: how to confirm; how to instrument; the minimal patch to isolate the cause.`,
    tags: ['debug', 'race', 'concurrency'],
  }),
  entry({
    id: 'community:code-review:differential',
    title: 'Differential review',
    description:
      'Review a PR by reading the diff and the surrounding code, not just the new lines.',
    category: 'code-review',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'pr_url',
        label: 'PR URL or ref',
        type: 'string',
        required: true,
        placeholder: 'https://github.com/.../pull/123',
      },
    ],
    body: `Conduct a differential review of {{pr_url}}.

For each changed file:
1. Read the full file context, not just the diff hunk. Bugs hide in the lines around the change.
2. Confirm the change is consistent with the file's existing style. Flag divergence.
3. Look for the *absence* of changes: should this PR have also updated related files (types, tests, docs, fixtures)?
4. Check for orphaned code: a removed function whose callers were also supposed to be removed.
5. Verify the PR description matches the diff. Mismatches are a red flag.

Output: blocking, important, suggestion, question — same order as the full-review template.`,
    tags: ['review', 'pr', 'diff'],
  }),
  entry({
    id: 'community:test:mutation',
    title: 'Mutation testing plan',
    description:
      "Design a mutation-testing plan for a module to find tests that don't actually test anything.",
    category: 'testing',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      { name: 'module', label: 'Module', type: 'path', required: true },
      {
        name: 'mutator',
        label: 'Mutator',
        type: 'choice',
        required: false,
        choices: ['stryker', 'pitest', 'cargo-mutants', 'mutmut'],
      },
    ],
    body: `Plan a mutation-testing pass for {{module}} using {{mutator}}.

For each function:
1. List the mutations worth introducing (return-value swap, condition negation, arithmetic operator swap, constant replacement).
2. Identify which existing test should kill each mutation.
3. If no test kills it: write the missing test.
4. If a test passes despite the mutation: that test is broken. Strengthen it.

Target mutation score: ≥70%. Anything below means the test suite has blind spots.

Document surviving mutants explicitly — sometimes they are equivalent mutants (the mutation doesn't change behaviour) and that's fine.`,
    tags: ['tests', 'mutation', 'quality'],
  }),
  entry({
    id: 'community:docs:architecture-decision',
    title: 'ADR draft',
    description:
      'Draft an Architecture Decision Record from a problem statement and a proposed decision.',
    category: 'docs',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'title',
        label: 'Title',
        type: 'string',
        required: true,
        placeholder: 'ADR-0050: My decision',
      },
      {
        name: 'context',
        label: 'Context',
        type: 'text',
        required: true,
        placeholder: 'What is the situation?',
        multiline: true,
      },
      {
        name: 'decision',
        label: 'Proposed decision',
        type: 'text',
        required: true,
        placeholder: 'We will ...',
        multiline: true,
      },
    ],
    body: `Draft an ADR titled "{{title}}".

Context:
{{{context}}}

Proposed decision:
{{{decision}}}

Sections (per Miton ADR template):
1. **Status** — Proposed / Accepted / Superseded.
2. **Context** — the problem, the constraints, the stakeholders.
3. **Decision** — the choice being made, in one paragraph.
4. **Consequences** — what becomes easier; what becomes harder; what we lose; what we gain.
5. **Alternatives considered** — at least two other approaches, with the reason each was rejected.
6. **Compliance** — naming conventions (Greek), wiring rule, Aegis threat model, i18n, open-core boundary.
7. **Related** — links to other ADRs and architecture docs.

Length target: 80-200 lines. No ellipsis. No placeholders.`,
    tags: ['docs', 'adr', 'architecture'],
  }),
  entry({
    id: 'community:feature:user-story',
    title: 'User story breakdown',
    description:
      'Decompose a feature into small, independently shippable user stories with clear value.',
    category: 'feature',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'feature',
        label: 'Feature',
        type: 'text',
        required: true,
        placeholder: 'A description of the feature',
        multiline: true,
      },
    ],
    body: `Break the following feature into user stories:

{{{feature}}}

For each story, output:
- **Title** — verb-led, ≤8 words.
- **As a** — primary user.
- **I want** — the behaviour.
- **So that** — the value.
- **Acceptance** — 1-3 Given/When/Then.
- **Size** — S/M/L.
- **Independent** — yes/no; if no, name the dependency.
- **Slice** — the vertical slice (UI, API, data, infra).

Group by release slice. Aim for the smallest viable first story that the user can see.`,
    tags: ['spec', 'agile', 'user-story'],
  }),
  entry({
    id: 'community:refactor:react-component',
    title: 'Decompose a React component',
    description:
      'Split a large React component into smaller, testable, single-responsibility pieces.',
    category: 'refactor',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [{ name: 'component', label: 'Component file', type: 'path', required: true }],
    body: `Decompose the React component in {{component}}.

Steps:
1. List the distinct concerns in the current file (data fetching, state, layout, event handlers, side effects).
2. For each concern, propose the destination: a custom hook, a presentational component, a context provider, a util.
3. Order the splits by risk: lowest-risk (pure extraction) first, state-mutation last.
4. After each split, the existing test suite must still pass without modification.
5. Add a new test for each extracted piece (hook test, component test).

Final structure: the original file should be ≤60 lines and read as a composition of the extracted parts.`,
    tags: ['refactor', 'react', 'components'],
  }),
  entry({
    id: 'community:code-review:api-contract',
    title: 'API contract review',
    description: 'Review a public API for breaking changes, versioning, and ergonomic consistency.',
    category: 'code-review',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'package',
        label: 'Package',
        type: 'path',
        required: true,
        placeholder: 'packages/foo/',
      },
    ],
    body: `Review the public API surface of {{package}}.

For each exported function, class, type, or constant:
- **Name** — is it self-describing? Flag abbreviations, idiomatic-only names, and overloaded words.
- **Signature** — are the parameters in a sensible order (required first, options last)? Are the optional parameters truly optional?
- **Types** — does the return type reveal the structure, or is it a bag of properties?
- **Errors** — does the function throw, return a Result, or both? Is the contract documented?
- **Breaking changes** — is the version constraint consistent with the change?
- **Ergonomics** — would a first-time user figure out how to call this from the docstring alone?

Output: blocking, important, suggestion, question.`,
    tags: ['review', 'api', 'contract'],
  }),
  entry({
    id: 'community:debug:memory-leak',
    title: 'Diagnose a memory leak',
    description:
      'Structured approach to identifying the source of a memory leak in a long-running process.',
    category: 'debug',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'language',
        label: 'Language',
        type: 'string',
        required: true,
        placeholder: 'Node.js / Go / Rust / JVM',
      },
      { name: 'symptom', label: 'Symptom', type: 'text', required: true, multiline: true },
    ],
    body: `Diagnose a memory leak in a {{language}} process.

Symptom: {{symptom}}.

Steps:
1. **Confirm** — measure RSS / heap over time under a representative workload. Plot it. Confirm it grows without bound.
2. **Localise** — take a heap snapshot at t=0 and t=t+Δt. Compare retained sizes by object type. The largest growth is your suspect.
3. **Classify** — leak type: unbounded cache, growing list, unclosed resource, listener not removed, retained closure.
4. **Hypothesise** — propose a 1-line hypothesis per suspect. Order by likelihood.
5. **Confirm with a fix** — for the top hypothesis, write a test that reproduces the leak (e.g. add 1M items, assert heap stays under a budget). Apply the fix. Assert the test passes.
6. **Harden** — add a CI step that runs the heap-budget test on every PR.`,
    tags: ['debug', 'memory', 'performance'],
  }),
  entry({
    id: 'community:test:property-based',
    title: 'Property-based test design',
    description: "Design property-based tests for a function's invariants.",
    category: 'testing',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'function_signature',
        label: 'Function signature',
        type: 'text',
        required: true,
        multiline: true,
        placeholder: 'function sort(xs: number[]): number[]',
      },
    ],
    body: `Design property-based tests for:

{{{function_signature}}}

For each invariant the function must satisfy, write a property:
- **Round-trip** — \`f(g(x)) === x\` where \`g\` is the inverse.
- **Idempotence** — \`f(f(x)) === f(x)\`.
- **Preservation** — \`f(x)\` does not lose information the input had.
- **Commutativity / associativity** — if applicable, the property should hold across all inputs.
- **Oracle** — compare against a slow, obviously-correct reference implementation.

For each property: a one-line description, the input generator (or "any"), the assertion, and the minimum number of cases the property should run with.`,
    tags: ['tests', 'property-based', 'fuzz'],
  }),
  entry({
    id: 'community:onboarding:code-tour',
    title: 'Codebase tour script',
    description:
      'Write a 30-minute tour script for walking a new contributor through the codebase.',
    category: 'onboarding',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'entry_point',
        label: 'Entry point',
        type: 'path',
        required: true,
        placeholder: 'src/index.ts',
      },
    ],
    body: `Write a 30-minute tour script that starts at {{entry_point}} and ends at the agent runtime.

Time-box each stop to 3-5 minutes. At each stop:
1. **What is this file?** — one sentence.
2. **What does it import and why?** — name the most important dependency.
3. **What calls into it?** — the public surface.
4. **What would break if it broke?** — the blast radius.
5. **Open question** — one thing a new contributor would naturally wonder about.

Stops, in order: entry point → config → first domain type → first tool → first agent loop → first LLM call → first test.

End the tour with: "Pick a stop. Read the test. Change a string. Run the test. That's your first PR."`,
    tags: ['onboarding', 'tour'],
  }),
  entry({
    id: 'community:release:deprecation',
    title: 'Deprecation plan',
    description: 'Plan the deprecation and removal of a public API across release versions.',
    category: 'release',
    author: 'Miton Community',
    version: '1.0.0',
    locale: 'en-AU',
    variables: [
      {
        name: 'api',
        label: 'API to deprecate',
        type: 'text',
        required: true,
        multiline: true,
        placeholder: 'Foo.bar()',
      },
      {
        name: 'replacement',
        label: 'Replacement',
        type: 'text',
        required: true,
        multiline: true,
        placeholder: 'Baz.qux()',
      },
    ],
    body: `Plan the deprecation of: {{{api}}}

Replacement: {{{replacement}}}.

Phases:
- **v0.x** (current minor) — emit a console warning on every call. Add a counter; track how many calls per day.
- **v0.x+1** — bump warning to \`console.warn('deprecated: ...')\`; update migration guide.
- **v0.x+2** — emit a runtime error in dev mode only. CI step fails if the deprecated call is hit by a test in this repo.
- **v1.0** — remove the API. Major-version bump. Add a "Removed in v1.0" section to CHANGELOG.

For each phase, name the gate (what telemetry, what CI check, what approval) that determines whether we proceed.`,
    tags: ['release', 'deprecation', 'api'],
  }),
];

export const BUILTIN_COMMUNITY_FEED: CommunityFeed = {
  registryId: 'muses-community-bundled-v1',
  generatedAt: 0,
  entries: ENTRIES,
};
