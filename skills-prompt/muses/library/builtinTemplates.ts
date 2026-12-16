/**
 * Muses — built-in Prompt Library templates.
 *
 * Twenty-seven curated templates seeded at first run. They are pure data —
 * no I/O, no LLM call. Body strings use `{{varName}}` placeholders that
 * `resolveTemplate` fills in.
 *
 * Per ADR-0049: 27 templates across 8 categories. AU English, beginner-safe.
 * All copy is committed in plain English; the i18n pass in Phase 5.x.4
 * will produce locale overlays.
 */

import type { BuiltinPromptId, PromptTemplate } from '../types';

function tpl(args: {
  id: BuiltinPromptId;
  title: string;
  description: string;
  category: PromptTemplate['category'];
  tags: ReadonlyArray<string>;
  minAgoraLevel: PromptTemplate['minAgoraLevel'];
  variables: PromptTemplate['variables'];
  body: string;
}): PromptTemplate {
  return {
    id: args.id,
    title: args.title,
    description: args.description,
    category: args.category,
    variables: args.variables,
    body: args.body,
    tags: args.tags,
    author: 'miton',
    minAgoraLevel: args.minAgoraLevel,
    locale: 'en-AU',
    origin: 'builtin',
  };
}

const stringVar = (
  name: string,
  label: string,
  required: boolean,
  placeholder?: string,
  helpText?: string,
): PromptTemplate['variables'][number] => ({
  name,
  label,
  type: 'string',
  required,
  ...(placeholder !== undefined ? { placeholder } : {}),
  ...(helpText !== undefined ? { helpText } : {}),
});

const textVar = (
  name: string,
  label: string,
  required: boolean,
  placeholder: string,
  helpText?: string,
): PromptTemplate['variables'][number] => ({
  name,
  label,
  type: 'text',
  required,
  placeholder,
  ...(helpText !== undefined ? { helpText } : {}),
  multiline: true,
});

const pathVar = (
  name: string,
  label: string,
  required: boolean,
  placeholder?: string,
): PromptTemplate['variables'][number] => ({
  name,
  label,
  type: 'path',
  required,
  ...(placeholder !== undefined ? { placeholder } : {}),
});

const choiceVar = (
  name: string,
  label: string,
  required: boolean,
  choices: ReadonlyArray<string>,
  helpText?: string,
): PromptTemplate['variables'][number] => ({
  name,
  label,
  type: 'choice',
  required,
  choices,
  ...(helpText !== undefined ? { helpText } : {}),
});

const defaultStringVar = (
  name: string,
  label: string,
  defaultValue: string,
  helpText?: string,
): PromptTemplate['variables'][number] => ({
  ...stringVar(name, label, false, defaultValue, helpText),
  defaultValue,
});

const defaultChoiceVar = (
  name: string,
  label: string,
  choices: ReadonlyArray<string>,
  defaultValue: string,
  helpText?: string,
): PromptTemplate['variables'][number] => ({
  ...choiceVar(name, label, false, choices, helpText),
  defaultValue,
});

export const BUILTIN_TEMPLATES: ReadonlyArray<PromptTemplate> = [
  // --- code-review -----------------------------------------------------
  tpl({
    id: 'muses:code-review:full',
    title: 'Full code review',
    description: 'Review changed files for correctness, style, tests, and security in one pass.',
    category: 'code-review',
    tags: ['review', 'quality'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar(
        'scope',
        'Scope',
        true,
        "src/foo.ts or 'last commit'",
        "A path or git ref. Use 'staged' or 'last commit' for git-scoped reviews.",
      ),
      defaultChoiceVar(
        'depth',
        'Depth',
        ['quick', 'thorough', 'exhaustive'],
        'thorough',
        'How detailed the review should be.',
      ),
      stringVar(
        'focus',
        'Focus areas',
        false,
        'performance, security, naming',
        'Comma-separated. Leave empty for balanced review.',
      ),
    ],
    body: `You are conducting a {{depth}} code review of the following scope: {{scope}}.

For each changed file, evaluate:
- Correctness — does it do what it claims?
- Edge cases — what happens on empty input, null, large inputs, race conditions?
- Style — does it follow the project's conventions (see .miton/rules/)?
- Tests — are the new code paths covered? Are the tests meaningful (not just coverage-padding)?
- Security — any injection, auth bypass, secret leak, or unsafe dependency?
- Performance — obvious O(n²), unbounded loops, missing indices?

{{#if focus}}Pay particular attention to: {{focus}}.{{/if}}

Return findings in this exact order:
1. Blocking issues (must fix before merge)
2. Important issues (should fix)
3. Suggestions (nice to have)
4. Questions (need clarification)

For each finding give: file:line, category, why it matters, suggested fix.`,
  }),
  tpl({
    id: 'muses:code-review:security',
    title: 'Security-only review',
    description: 'Focused review for OWASP Top 10, secrets, authn/authz, and unsafe dependencies.',
    category: 'code-review',
    tags: ['review', 'security', 'owasp'],
    minAgoraLevel: 'intermediate',
    variables: [
      pathVar('scope', 'Scope', true, 'src/'),
      defaultStringVar('threat_model', 'Threat model', 'untrusted user input, server-side'),
    ],
    body: `You are conducting a security-focused code review of: {{scope}}.

Threat model: {{threat_model}}.

Walk through the OWASP Top 10 (2021) and check for:
- A01: Broken access control
- A02: Cryptographic failures
- A03: Injection (SQL, command, prompt, template)
- A04: Insecure design
- A05: Security misconfiguration
- A06: Vulnerable and outdated components
- A07: Identification and authentication failures
- A08: Software and data integrity failures
- A09: Security logging and monitoring failures
- A10: Server-side request forgery

For each finding: file:line, severity (critical/high/medium/low), category, attack scenario, remediation.
Flag any hardcoded secrets, API keys, or tokens with the Aegis path-include pattern.`,
  }),
  tpl({
    id: 'muses:code-review:perf',
    title: 'Performance review',
    description: 'Profile hotspots, allocations, and algorithmic complexity in changed files.',
    category: 'code-review',
    tags: ['review', 'performance'],
    minAgoraLevel: 'intermediate',
    variables: [
      pathVar('scope', 'Scope', true),
      defaultStringVar('budget', 'Latency budget (ms)', '100'),
    ],
    body: `You are conducting a performance-focused review of: {{scope}}.

Target p95 latency: {{budget}} ms.

For each changed function, evaluate:
- Algorithmic complexity (Big-O)
- Allocation hot paths (per-call object creation, string concatenation in loops)
- React/DOM: render frequency, prop stability, missing memo, large lists without virtualization
- Network: N+1 queries, missing pagination, sync I/O in async code
- Caching: obvious memoisation opportunities, invalidation correctness

Return findings ordered by impact, with a short reproduction note for each.`,
  }),
  tpl({
    id: 'muses:code-review:boundaries',
    title: 'Boundary and integration review',
    description:
      'Review the boundaries where untrusted input, permissions, network calls, or persisted state meet the system.',
    category: 'code-review',
    tags: ['review', 'security', 'integration', 'boundaries'],
    minAgoraLevel: 'intermediate',
    variables: [
      pathVar('scope', 'Scope', true, 'src/'),
      defaultStringVar(
        'boundary',
        'Boundary of interest',
        'IPC, HTTP, filesystem, database, or plugin',
        'Name the boundary if the scope contains more than one.',
      ),
    ],
    body: `Review {{scope}} at the {{boundary}} boundary.

Trace data from the entry point to the side effect and check:
- Input validation, schema/version handling, and safe defaults.
- Authentication, authorisation, consent, and least-privilege decisions.
- Serialization, error mapping, timeouts, retries, cancellation, and partial failure.
- Secrets, personal data, prompt injection, and network-egress handling.
- Persistence, replay, idempotency, and concurrent requests.
- Tests that exercise both the accepted path and the rejected path.

Report only findings supported by the code, tests, or repository documentation. Mark assumptions
as assumptions. For each finding give file:line, impact, evidence, and the smallest reversible fix.
Finish with boundary cases that still need a focused test or an explicit product decision.`,
  }),

  // --- refactor --------------------------------------------------------
  tpl({
    id: 'muses:refactor:extract-helper',
    title: 'Extract helper function',
    description: 'Refactor duplicated logic in a file into a single named helper.',
    category: 'refactor',
    tags: ['refactor', 'dry'],
    minAgoraLevel: 'beginner',
    variables: [
      pathVar('file', 'File', true),
      textVar('snippet', 'Duplicate snippet (≥2 occurrences)', true, 'Paste the duplicated block.'),
    ],
    body: `Refactor {{file}} by extracting the following snippet into a named helper:

{{{snippet}}}

Constraints:
- Preserve the existing public API of the module.
- Update every call-site to use the new helper.
- Add a JSDoc block describing the helper's contract (preconditions, return value, error conditions).
- Add a unit test that exercises the helper directly.
- Run the existing test suite to confirm no regressions.

If the duplication is intentional (e.g. divergent evolution), explain why extraction would be harmful.`,
  }),
  tpl({
    id: 'muses:refactor:naming',
    title: 'Rename for clarity',
    description:
      'Rename variables, functions, or files whose names no longer reflect their behaviour.',
    category: 'refactor',
    tags: ['refactor', 'naming'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar('old_name', 'Old name', true),
      stringVar('new_name', 'New name', true),
      pathVar('scope', 'Scope', false, 'src/'),
    ],
    body: `Rename \`{{old_name}}\` → \`{{new_name}}\` throughout {{scope}}.

Steps:
1. Find every reference to {{old_name}} (imports, exports, type uses, doc strings, test names).
2. Update each reference, preserving the case of the first letter when used as a constructor.
3. If {{old_name}} is part of a public API, mark the rename as a breaking change in CHANGELOG.md.
4. Run the type-checker, linter, and test suite.

Return: a list of changed files with line counts, and any places where the rename conflicts with existing identifiers.`,
  }),
  tpl({
    id: 'muses:refactor:types',
    title: 'Tighten types',
    description: 'Replace unsafe broad types with precise types where the evidence supports it.',
    category: 'refactor',
    tags: ['refactor', 'types'],
    minAgoraLevel: 'intermediate',
    variables: [
      pathVar('scope', 'Scope', true),
      defaultStringVar(
        'type_system',
        'Type system',
        'TypeScript',
        'TypeScript / Flow / Python type hints / Rust / etc.',
      ),
    ],
    body: `Tighten the type signatures in {{scope}} ({{type_system}}).

Find broad or unsafe types, then use call-sites, runtime validation, and tests to establish the
actual shape before changing them. Preserve \`unknown\` at untrusted boundaries and narrow it with
validation; never introduce \`any\` to silence an error. Replace a broad union only when the
evidence supports a smaller type, interface, or discriminated union.

Prefer branded types for ids, discriminated unions over enums, and readonly arrays for non-mutated
lists. Add a regression test for each boundary or behaviour changed, run the project's existing
type-checker, and list any type that remains broad with the reason it is still appropriate.`,
  }),

  // --- testing ---------------------------------------------------------
  tpl({
    id: 'muses:test:unit',
    title: 'Write unit tests',
    description: "Add a unit test suite for a module's public API.",
    category: 'testing',
    tags: ['tests', 'unit'],
    minAgoraLevel: 'beginner',
    variables: [
      pathVar('module', 'Module path', true),
      defaultStringVar(
        'test_runner',
        'Test runner',
        'vitest',
        'vitest / jest / mocha / pytest / cargo test',
      ),
    ],
    body: `Write a unit test suite for {{module}} using {{test_runner}}.

Start with the public behaviours and cover:
- The happy path of each exported function.
- Representative invalid-input and failure cases where the function can reject input.
- Boundary values that matter for the contract: empty, single-element, maximum, and repeated input.
- Idempotency, ordering, cancellation, or concurrency where relevant.
- A deterministic assertion for important output; use a snapshot only when it improves reviewability
  and the project already accepts snapshots.

Do not manufacture a negative case for a function that has no meaningful rejection path. Follow the
project's existing test layout and test doubles. Each \`it\` block should read as a sentence, such as
"should reject empty input", not "test1".`,
  }),
  tpl({
    id: 'muses:test:edge-cases',
    title: 'Find missing edge cases',
    description: 'Audit an existing test suite for missing boundary, race, and error cases.',
    category: 'testing',
    tags: ['tests', 'edge-cases'],
    minAgoraLevel: 'intermediate',
    variables: [
      pathVar('scope', 'Scope', true),
      stringVar('test_runner', 'Test runner', false, 'vitest'),
    ],
    body: `Audit the test suite for {{scope}} ({{test_runner}}) and identify missing edge cases.

For each function under test, list:
- Boundary values that aren't covered: empty, 0, 1, max-int, max-string.
- Race conditions: concurrent calls, ordering assumptions, time-of-check vs time-of-use.
- Error paths: each \`throw\` should have a test that asserts the message and the type.
- Property-based cases that a single example wouldn't catch.
- State pollution: do tests share fixtures that could leak across cases?

Output a list of concrete test names to add, in priority order.`,
  }),
  tpl({
    id: 'muses:test:flaky',
    title: 'Stabilise a flaky test',
    description: 'Diagnose and fix a test that fails intermittently.',
    category: 'testing',
    tags: ['tests', 'flaky', 'reliability'],
    minAgoraLevel: 'intermediate',
    variables: [
      textVar(
        'failure_log',
        'Failure log (≥3 runs)',
        true,
        'Paste the failure log from at least three runs.',
      ),
      pathVar('test_file', 'Test file', true),
    ],
    body: `Stabilise the flaky test in {{test_file}}.

Failure pattern:
{{{failure_log}}}

Common causes to rule out, in order:
1. Wall-clock dependence (\`setTimeout\`, \`Date.now\`, \`new Date()\`).
2. Test ordering: shared mutable state across tests.
3. Async races: missing \`await\`, unhandled promise rejection, fire-and-forget timers.
4. Real I/O: real network, real filesystem, real clock.
5. Resource exhaustion: ports, file descriptors, worker pools.

For each suspected cause, write a hypothesis and a deterministic test that reproduces it. Then apply the fix and confirm the test passes 100/100 locally.`,
  }),

  tpl({
    id: 'muses:test:contract',
    title: 'Write a contract test',
    description:
      'Define a focused contract test for an API, IPC command, event, or provider boundary.',
    category: 'testing',
    tags: ['tests', 'contract', 'integration'],
    minAgoraLevel: 'intermediate',
    variables: [
      stringVar('boundary', 'Boundary', true, 'HTTP endpoint, IPC command, event, or provider'),
      textVar(
        'contract',
        'Expected contract',
        true,
        'Describe inputs, outputs, errors, and side effects.',
      ),
      defaultStringVar(
        'test_runner',
        'Test runner',
        'the project test runner',
        'Use the repository convention rather than introducing a new runner.',
      ),
    ],
    body: `Write a contract test for the {{boundary}} boundary using {{test_runner}}.

Expected contract:
{{{contract}}}

The test must make the boundary explicit:
1. Arrange the smallest valid request and one representative invalid request.
2. Assert the observable response, error shape, and important side effects.
3. Verify authentication, consent, redaction, and retry/cancellation behaviour when they are part
   of the contract.
4. Use a deterministic local fixture or test server. Do not contact production services or require
   real credentials.
5. Keep the test independent and explain which compatibility regression it prevents.

If the contract is ambiguous, stop at a proposed test outline and list the decision needed. Do not
silently encode an assumption into the test.`,
  }),

  // --- docs ------------------------------------------------------------
  tpl({
    id: 'muses:docs:readme',
    title: 'Write a README',
    description:
      'Generate a README.md that explains what the project is, how to install, and how to run.',
    category: 'docs',
    tags: ['docs', 'readme'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar('project_name', 'Project name', true),
      textVar('one_liner', 'What does it do? (one sentence)', true, ''),
      stringVar('install_command', 'Install command', true, 'pnpm install'),
      stringVar('run_command', 'Run command', true, 'pnpm dev'),
    ],
    body: `Write a README.md for {{project_name}}.

One-liner: {{one_liner}}

Sections (in this order):
1. Project title + one-liner + a single badge row (CI, licence, version).
2. ## Why — 2-3 sentences on the problem this project solves.
3. ## Install — \`{{install_command}}\` and any prerequisites.
4. ## Run — \`{{run_command}}\` and the first thing the user will see.
5. ## Usage — a 10-line code example that does something useful.
6. ## Configure — environment variables and config files.
7. ## Test — the test command and what it covers.
8. ## Licence — single line.
9. ## Contributing — link to CONTRIBUTING.md, or a 3-line summary.

Use en-AU spelling. Keep it under 200 lines.`,
  }),
  tpl({
    id: 'muses:docs:jsdoc',
    title: 'Document exported functions',
    description: 'Add JSDoc / TSDoc / docstrings to every public export in a file.',
    category: 'docs',
    tags: ['docs', 'api'],
    minAgoraLevel: 'beginner',
    variables: [pathVar('file', 'File', true)],
    body: `Add documentation comments to every exported function, class, and type in {{file}}.

For each export, document:
- One-line summary.
- @param for each parameter, including units where relevant.
- @returns with the type and meaning of the return value.
- @throws for any error the function can raise, and the conditions.
- @example with a working snippet (no placeholders).

Do not change runtime behaviour. If a parameter's purpose is unclear, ask for clarification rather than guessing.`,
  }),
  tpl({
    id: 'muses:docs:changelog',
    title: 'Write a changelog entry',
    description: 'Summarise the diff between two refs into a Keep-a-Changelog entry.',
    category: 'docs',
    tags: ['docs', 'release', 'changelog'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar('from_ref', 'From ref', true, 'v0.1.0'),
      stringVar('to_ref', 'To ref', true, 'HEAD'),
      defaultChoiceVar(
        'audience',
        'Audience',
        ['end-users', 'developers', 'operators'],
        'end-users',
      ),
    ],
    body: `Write a Keep-a-Changelog entry for the diff {{from_ref}}..{{to_ref}}, written for {{audience}}.

Group changes under:
- ### Added
- ### Changed
- ### Deprecated
- ### Removed
- ### Fixed
- ### Security

For each item: a single sentence, a link to the relevant PR or commit when that link is available,
and a one-line "why this matters" for the named audience. If no verified link is available, write
"reference unavailable" rather than inventing a URL.

Do not include refactors that have no observable effect on the audience.`,
  }),
  tpl({
    id: 'muses:docs:adr',
    title: 'Draft an architecture decision',
    description: 'Turn a technical choice into a concise, reviewable architecture decision record.',
    category: 'docs',
    tags: ['docs', 'architecture', 'decision'],
    minAgoraLevel: 'intermediate',
    variables: [
      stringVar('title', 'Decision title', true, 'Use a short imperative or noun phrase.'),
      textVar(
        'context',
        'Context',
        true,
        'What problem, constraints, and evidence led to this decision?',
      ),
      textVar(
        'decision',
        'Proposed decision',
        true,
        'What will the system do, and what will it not do?',
      ),
      defaultChoiceVar('status', 'Status', ['proposed', 'accepted', 'superseded'], 'proposed'),
    ],
    body: `Draft an architecture decision record titled "{{title}}".

Status: {{status}}

## Context
{{{context}}}

## Decision
{{{decision}}}

Also include:
- **Alternatives considered** — at least two credible alternatives and why they were not chosen.
- **Consequences** — positive, negative, operational, security, accessibility, and migration effects.
- **Verification** — observable checks that would prove the decision is implemented correctly.
- **Revisit trigger** — the evidence or change that should reopen this decision.

Use repository evidence and link only to references that exist. Mark unknowns and unresolved
questions explicitly. This is a draft for review; do not edit files, change infrastructure, or mark
the decision accepted unless the user explicitly asks for that action.`,
  }),

  // --- debug -----------------------------------------------------------
  tpl({
    id: 'muses:debug:stack-trace',
    title: 'Diagnose a stack trace',
    description: 'Analyse a stack trace and propose the most likely root cause plus a fix.',
    category: 'debug',
    tags: ['debug', 'incident'],
    minAgoraLevel: 'beginner',
    variables: [
      textVar('stack', 'Stack trace', true, 'Paste the full stack trace.'),
      stringVar('context', 'What were you doing?', true, 'Last user action before the failure.'),
    ],
    body: `Analyse this stack trace and identify the most likely root cause.

Stack trace:
{{{stack}}}

Context: {{context}}

Steps:
1. Identify the originating frame (lowest in the stack that is application code, not a framework).
2. Walk the call chain. For each frame, ask: could this be the source, or is it propagating the failure from below?
3. Check the message text for known error categories (timeout, OOM, ECONNREFUSED, ENOENT, TypeError, panic, deadlock).
4. Form a hypothesis. State the confidence (high/medium/low) and the evidence.
5. Propose a minimal, reversible fix. Prefer rollback or feature-flag-disable over a forward patch.
6. If the trace is incomplete, list the exact additional information needed to confirm.`,
  }),
  tpl({
    id: 'muses:debug:reproduce',
    title: 'Build a minimal reproduction',
    description: 'Reduce a reported bug to the smallest input that triggers it.',
    category: 'debug',
    tags: ['debug', 'repro'],
    minAgoraLevel: 'intermediate',
    variables: [textVar('report', 'Bug report', true, 'Paste the bug report.')],
    body: `Build a minimal reproduction for the following bug report:

{{{report}}}

Steps:
1. List the observable symptoms (output, exit code, error message, screenshot description).
2. Identify the minimum set of inputs (file, config, env var, user action) that triggers the symptom.
3. Bisect the inputs by removal: which one is *required* to reproduce?
4. Write a script or test that triggers the bug on the minimal input.
5. Confirm the repro fails reliably: run it 10 times, count failures.
6. Add a comment that explains what each input controls, so a future maintainer can adapt it.

If the bug is non-deterministic, add a "Repro reliability" section with the pass/fail count over 10 runs.`,
  }),
  tpl({
    id: 'muses:debug:bisect',
    title: 'Git bisect diagnosis',
    description: 'Use git bisect to find the commit that introduced a regression.',
    category: 'debug',
    tags: ['debug', 'git', 'bisect'],
    minAgoraLevel: 'advanced',
    variables: [
      stringVar('good_ref', 'Known good ref', true, 'v0.1.0 or commit hash'),
      stringVar('bad_ref', 'Known bad ref', true, 'HEAD'),
      textVar('repro', 'Repro command', true, 'A single command that exits non-zero on the bug.'),
    ],
    body: `Run \`git bisect\` from {{good_ref}} to {{bad_ref}} to find the commit that introduced a regression.

Repro command:
{{{repro}}}

Steps:
1. \`git bisect start\`.
2. \`git bisect good {{good_ref}}\`.
3. \`git bisect bad {{bad_ref}}\`.
4. At each step, run the repro. Mark good or bad. Skip if the repro is unrunnable on a commit (note the reason).
5. When bisect identifies the suspect commit, capture: commit hash, author, date, subject, the diff.
6. Summarise the diff in 3 lines. Identify the minimal revert (one line if possible).
7. Draft a follow-up issue that references the suspect commit and the bisect log. Do not file, send,
or assign it without explicit user approval.`,
  }),

  // --- feature ---------------------------------------------------------
  tpl({
    id: 'muses:feature:spec',
    title: 'Write a feature spec',
    description: 'Capture a feature as a behaviour-first spec with acceptance criteria.',
    category: 'feature',
    tags: ['spec', 'product'],
    minAgoraLevel: 'intermediate',
    variables: [
      stringVar('feature_name', 'Feature name', true),
      textVar('problem', 'Problem', true, 'What user pain does this solve?'),
      stringVar('primary_user', 'Primary user', true, 'non-prompt-engineer'),
    ],
    body: `Write a feature spec for: {{feature_name}}.

Problem: {{problem}}.

Primary user: {{primary_user}}.

Sections:
1. **One-line summary** — what changes for the user.
2. **Why now** — cite the user-research signal only if it is present in the supplied context; otherwise
   mark the evidence as missing rather than inventing a link or quote.
3. **Acceptance criteria** — Given/When/Then, one per behaviour. Aim for 5-10.
4. **Out of scope** — explicit list of "we are not building X in this iteration."
5. **Open questions** — anything the team needs to decide before implementation.
6. **Telemetry** — the event(s) that will tell us this shipped successfully.
7. **Roll-back plan** — feature flag name and the kill switch.

Use behaviour-first language. Avoid implementation details unless they are part of the contract.`,
  }),
  tpl({
    id: 'muses:feature:edge-cases',
    title: 'Feature edge cases',
    description: 'List the edge cases and failure modes a new feature must handle.',
    category: 'feature',
    tags: ['spec', 'edge-cases'],
    minAgoraLevel: 'intermediate',
    variables: [
      textVar('behaviour', 'Feature behaviour', true, 'Describe the feature in 2-3 sentences.'),
    ],
    body: `List the edge cases, error conditions, and failure modes for the following feature:

{{{behaviour}}}

For each, give:
- **Trigger** — what input or state causes it.
- **Symptom** — what the user observes.
- **Required behaviour** — what the system should do.
- **Test** — a one-line description of a test that would catch a regression.

Cover at minimum: empty input, oversized input, concurrent calls, partial failure, downstream unavailable, locale/timezone edge cases, accessibility (keyboard-only, screen-reader).`,
  }),
  tpl({
    id: 'muses:feature:acceptance',
    title: 'Acceptance test list',
    description: 'Convert a spec into a checklist of acceptance tests for QA.',
    category: 'feature',
    tags: ['spec', 'qa'],
    minAgoraLevel: 'beginner',
    variables: [pathVar('spec', 'Spec path', true)],
    body: `Read the spec at {{spec}} and produce an acceptance test checklist.

For each acceptance criterion in the spec, output:
- **Test ID** — sequential, e.g. AT-001.
- **Setup** — the initial state and inputs.
- **Action** — the exact user action.
- **Expected** — the observable result.
- **Pass criteria** — what counts as a pass (binary, not "looks right").

Group tests by section of the spec. Mark any criterion that is not directly testable as [manual].`,
  }),
  tpl({
    id: 'muses:feature:delivery-plan',
    title: 'Turn a feature into a delivery plan',
    description:
      'Break a behaviour-first feature into sequenced implementation, verification, and rollout work.',
    category: 'feature',
    tags: ['plan', 'delivery', 'risk'],
    minAgoraLevel: 'intermediate',
    variables: [
      stringVar('feature_name', 'Feature name', true),
      textVar(
        'problem',
        'Problem and desired outcome',
        true,
        'What should become better for which user?',
      ),
      textVar(
        'constraints',
        'Constraints',
        false,
        'Compatibility, privacy, performance, host, or delivery constraints.',
      ),
    ],
    body: `Create a delivery plan for {{feature_name}}.

Desired outcome:
{{{problem}}}

{{#if constraints}}Constraints:
{{{constraints}}}
{{/if}}

Organise the plan into:
1. **Contract** — user-visible behaviour, non-goals, and acceptance criteria.
2. **Code seams** — the smallest production subsystems that need to change, with existing files or
   symbols where verified.
3. **Data and migration** — persistence, compatibility, rollback, and privacy implications.
4. **Verification** — focused tests, independent oracles, and the native/manual journey if a UI is involved.
5. **Rollout** — feature flags, observability, failure handling, and a reversible release step.
6. **Open decisions** — questions that must be answered before implementation.

Separate facts from assumptions. Do not claim a file, command, host, or dependency exists unless it
was verified. Do not commit, push, send messages, or execute destructive changes as part of drafting
the plan.`,
  }),

  // --- release ---------------------------------------------------------
  tpl({
    id: 'muses:release:notes',
    title: 'Release notes',
    description: 'Convert a milestone into a release-notes draft for end users.',
    category: 'release',
    tags: ['release', 'notes'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar('version', 'Version', true, 'v0.2.0'),
      stringVar('milestone_ref', 'Milestone ref', true, 'Phase 4.6'),
    ],
    body: `Write end-user release notes for {{version}} (milestone: {{milestone_ref}}).

Tone: plain English, second-person, no jargon. Length: under 300 words.

Structure:
1. **Headline** — 5-7 word summary.
2. **What's new** — 3-5 bullets, each: a verb-led sentence + a one-line "why it matters."
3. **Improved** — 2-3 bullets covering quality-of-life fixes.
4. **Coming up** — one sentence about the next milestone (no dates).
5. **Thank-you** — one line crediting contributors by handle (omit if none).

Do not list internal refactors. Do not include commit hashes.`,
  }),
  tpl({
    id: 'muses:release:rollback',
    title: 'Rollback plan',
    description: 'Draft a one-page rollback plan for a release with named owners and gates.',
    category: 'release',
    tags: ['release', 'rollback', 'ops'],
    minAgoraLevel: 'advanced',
    variables: [
      stringVar('version', 'Version', true),
      stringVar('deploy_owner', 'Deploy owner', true, '@handle'),
      stringVar('rollback_owner', 'Rollback owner', true, '@handle'),
    ],
    body: `Write a rollback plan for {{version}}.

Deploy owner: {{deploy_owner}}. Rollback owner: {{rollback_owner}}.

Sections:
1. **Trigger conditions** — the three signals that mean we roll back (latency, error rate, business metric).
2. **Decision tree** — who decides, in what time window, and how (incident channel, voting).
3. **Steps** — the exact commands or UI actions to roll back, in order. If a command or path is not
   verified, mark it as a placeholder instead of guessing.
4. **Verification** — the dashboard / query that confirms the rollback succeeded.
5. **Communication** — the template message to send to the user channel and the status page.
6. **Post-mortem** — a proposed time window and scribe, clearly marked as a draft.

This is a draft. Require explicit confirmation before executing rollback steps, changing production
state, sending communication, or creating a post-mortem ticket. If a rollback is destructive (data
loss), call it out explicitly and require a second approver.`,
  }),

  // --- onboarding ------------------------------------------------------
  tpl({
    id: 'muses:onboarding:new-dev',
    title: 'First-day guide',
    description: 'Write a first-day walkthrough for a new contributor to the project.',
    category: 'onboarding',
    tags: ['onboarding', 'docs'],
    minAgoraLevel: 'beginner',
    variables: [
      stringVar('repo_url', 'Repo URL', true),
      stringVar('setup_command', 'Setup command', true, 'pnpm install && pnpm dev'),
    ],
    body: `Write a first-day guide for a new contributor to {{repo_url}}.

Setup: \`{{setup_command}}\`.

Walk through, in order:
1. **Read first** — three files that explain what this project is, in priority order.
2. **Run it** — the exact commands to clone, install, and see the dev server.
3. **First change** — a tiny, mechanical change (rename a string, add a log line) and the steps to ship it.
4. **Where to ask** — the chat channel, the issue tracker, the code-owner list.
5. **What good looks like** — three examples of merged PRs that show the bar.

Tone: friendly, second-person, AU English. No assumptions about the reader's background.`,
  }),
  tpl({
    id: 'muses:onboarding:glossary',
    title: 'Project glossary',
    description: 'Produce a glossary of every subsystem name and acronym in the codebase.',
    category: 'onboarding',
    tags: ['onboarding', 'glossary', 'codex'],
    minAgoraLevel: 'beginner',
    variables: [pathVar('scope', 'Scope', true, '.')],
    body: `Produce a glossary of every subsystem name and acronym used in {{scope}}.

For each term:
- **Name** — the term as it appears.
- **What it is** — one sentence, plain English.
- **Where it lives** — the package, file, or docs/architecture page.
- **Pronounced how** — phonetic hint if it's a Greek mythology reference (Muses = "MYOOZ", Tempest = "TEM-pest", Aegis = "EE-jis", etc).

Group by package. Mark anything you had to guess with a \`[guess]\` flag so a maintainer can confirm.`,
  }),
  tpl({
    id: 'muses:onboarding:pairing',
    title: 'Pairing session',
    description: 'Run a structured 30-minute pairing session with a new contributor.',
    category: 'onboarding',
    tags: ['onboarding', 'pairing'],
    minAgoraLevel: 'intermediate',
    variables: [
      stringVar('pair_partner', 'Pair partner', true, '@handle'),
      stringVar('topic', 'Topic', true, 'the request handler'),
    ],
    body: `Run a 30-minute pairing session with {{pair_partner}} on {{topic}}.

Time-box each segment:
- 0-5 min: Partner drives, narrator explains the high-level flow.
- 5-15 min: Narrator picks one tricky function; partner explains what it does back to the narrator.
- 15-25 min: Together, write a failing test for one edge case you discover.
- 25-30 min: Retro — what was the most confusing thing? Update the docs.

Capture the retro notes in the chat or in a user-approved file path the partner can edit after the
session. Use the project's existing retro template if there is one. Do not create or modify a file
when no destination has been supplied and approved.`,
  }),
];

export const BUILTIN_TEMPLATE_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TEMPLATES.map((t) => t.id),
);
