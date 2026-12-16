---
status: live
asOf: 2026-11-30
supersededBy: null
executionAuthority: self
---

<!-- documentation-lifecycle:start -->

> **Lifecycle:** Live authority · **As of:** 2026-11-30.
>
> **Execution authority:** this document.
>
> **Superseded by:** none.

<!-- documentation-lifecycle:end -->

# Muses — Prompt Library & Structured Prompt Inference

> **Status:** Accepted (Phase 5.x). See [ADR-0049](../decisions/0049-muses-prompt-library-spi.md).
> **Subsystem:** Muses · **Package:** `@miton/muses` (pure TS) +
> `apps/desktop/src/{components,stores,lib}/muses` (host wiring).

## What is Muses?

Muses is the in-app mechanism that gives **non-prompt-engineers the experience of working with
one**. It has two parts:

1. **Catalogue** — a curated library of well-formed prompt templates the user can browse, fill in,
   and insert into the chat. No LLM call required.
2. **Spi** (Structured Prompt Inference) — when the user types something vague like "i want to check
   all the code is good", a chip appears below the input. Clicking it triggers a small LLM call that
   converts the vague ask into a structured prompt _using the project's own context_ (Codex
   blueprint, rules, recent drift, recent chat). The user always sees the structured prompt and its
   rationale before they accept.

Sub-components within the package:

| Greek     | Role                                                               |
| --------- | ------------------------------------------------------------------ |
| Muses     | The whole subsystem                                                |
| Catalogue | The library + the 27 built-in + workspace overlay + community feed |
| Augury    | The vague-prompt detector (locale-aware heuristic)                 |
| Spi       | The structured prompt inference runner                             |
| Melete    | The inference runner inner loop (call → parse → repair → Aegis)    |

## Why this exists

Today, when a user types "i want to check all the code is good", the model has to guess the intent
across four axes simultaneously: which task, how detailed, what scope, what output. A seasoned
prompt engineer resolves them in a 12-line structured prompt. An average user will not. The model
averages its answer — too shallow for the expert, too verbose for the casual reader.

The workaround today is: paste your half-formed ask into a web-based LLM, prompt-engineer it there,
copy it back into the IDE. Muses removes that round-trip.

## Package layout

```
packages/muses/
├── index.ts                    — public surface (re-exports)
├── src/
│   ├── types.ts                — PromptTemplate, InferRequest, InferResult, TelemetrySink…
│   ├── library/
│   │   ├── builtinTemplates.ts — 27 built-in templates
│   │   ├── loadLibrary.ts      — listLibrary, searchLibrary, getTemplate, resolveTemplate
│   │   ├── communityFeed.ts    — listCommunityFeed, searchCommunityFeed
│   │   ├── communityFeedData.ts— 12 bundled community entries
│   │   ├── parseCommunityEntry.ts — validator
│   │   └── *.test.ts
│   ├── intent/
│   │   ├── isVaguePrompt.ts    — locale-aware heuristic
│   │   └── isVaguePrompt.test.ts
│   ├── inference/
│   │   ├── buildInferenceContext.ts — Codex + rules + signals + chat → token-budgeted context
│   │   ├── inferenceSchema.ts  — Zod schema for LLM JSON output + repair-request builder
│   │   ├── inferStructuredPrompt.ts — runner: call → parse → repair → Aegis → return
│   │   ├── renderRationale.ts  — i18n-aware rationale renderer
│   │   ├── aegisLabels.ts      — MUSES_AEGIS_SOURCE = "muses-inference" + scan targets
│   │   └── *.test.ts
│   ├── observability/
│   │   ├── recordPromptChoice.ts — MemoryStore hook for cross-session ranking
│   │   ├── telemetry.ts        — InMemoryTelemetrySink, NullTelemetrySink
│   │   └── recordPromptChoice.test.ts
│   └── i18n/
│       ├── lexicon.ts          — per-locale vague-phrase regex + imperative allow-list
│       └── lexicon.test.ts
└── data/community/feed.json    — bundled community feed (12 entries)
```

Re-exports in `@miton/shared` so the desktop app can
`import type { PromptTemplate } from "@miton/shared"`.

## Augury — the vague-prompt detector

Pure, deterministic, locale-aware. Runs on every keystroke (debounced 250 ms in the UI). Flags a
prompt as vague if **any** of:

- word count below threshold (4 in en-AU, 2 if the prompt starts with `/command`)
- first 8 tokens contain no imperative verb from the locale lexicon AND the prompt has no anchor
  (`@-mention`, `$-skill`, `/command`, file path)
- the prompt matches a known-vague phrase (anchored to the start to avoid mid-sentence false
  positives)

Locale support: en-AU (default), en-US, es-ES, fr-FR, de-DE, ja-JP. Unknown locales fall through to
en-AU. CJK inputs are split per character so "ユニットテスト" counts as 7 tokens, not 1.

```ts
isVaguePrompt('i want to check all the code is good', { locale: 'en-AU' });
// → { isVague: true, signals: { matchedVaguePhrase: true, missingImperative: false, … } }
```

The signals object lets the UI explain _why_ the prompt was flagged.

## Spi — the structured prompt inference runner

`inferStructuredPrompt(inferRequest, deps)` in
`packages/muses/src/inference/inferStructuredPrompt.ts`:

1. Build a token-budgeted context (1,800 tokens by default) from:
   - Project title + Codex blueprint summary (≤1,200 chars)
   - Up to 12 project rules
   - Up to 5 recent Lantern signals
   - Up to 5 recent Sentinel drift alerts
   - Last 3 user/assistant message pairs from the active chronicle
2. Call the host-provided `completeJson` callable with system + user prompts.
3. Parse the response with a Zod schema. If parse fails, retry once with a repair request.
4. Push every field of the inference output to the host-provided `aegisScan` callable. Findings are
   tagged with `source: "muses-inference"`.
5. Return an `InferResult`:
   ```ts
   {
     structuredPrompt: string;
     rationale: { whatItDoes: string; why: string };
     clarifyingQuestions: Array<{ id; question; options?; freeTextHint? }>;
     inferredVariables: Record<string, string>;
     confidence: "high" | "medium" | "low";
     intentCategory: string;
     aegisFindings: AegisFinding[];
     blockedByAegis: boolean;
     durationMs: number;
     round: number;
   }
   ```

The host wires `completeJson` (typically a Pathfinder-routed call to a fast model — v1 uses
`example/model-3`) and `aegisScan` (delegating to `@miton/aegis/detectInjection` via the
`runAegisScan` helper in `apps/desktop/src/lib/muses/spiHost.ts:159`). The previous
`apps/desktop/src/lib/aegisScan.ts` file was removed in Phase 10.9 when Aegis was extracted to its
own package; the Muses host dynamically imports `@miton/aegis` directly so the webview build does
not pull in `@miton/aegis/policy.ts`'s category machinery.

### Multi-turn refinement

The user can answer the clarifying questions. The runner is called again with
`priorRound: [{ questionId, answer }]`, allowing the LLM to refine its structured prompt. Confidence
and duration are tracked per round.

## UX flow

```
  ┌────────────────┐  vague=true   ┌────────────────────────────┐
  │ MessageInput   │──────────────▶│ SPI chip ("Did you mean…") │
  └────────────────┘               └────────────────────────────┘
         │                                      │ click
         ▼                                      ▼
   Send original                       ┌─────────────────────┐
   (unchanged)                         │ SpiPanel            │
                                       │ ─ structured prompt │
                                       │ ─ rationale (what/why)│
                                       │ ─ clarifying Qs    │
                                       │ ─ confidence + Aegis│
                                       │ [Accept][Refine][Send-as-is]│
                                       └─────────────────────┘
```

The user always chooses. There is no auto-accept.

The Library surface is a separate pane (`Pane = "library"`) with three tabs:

- **Built-in** — the 27 templates, filterable by category + Agora level + free-text search.
- **Workspace** — the user's `.miton/muses/library.json` overlay.
- **Community** — the read-only community feed (v1-lite, bundled).

Each template has an "Insert into chat" button that fills the variables and pushes the resolved body
into MessageInput. Templates with no variables insert immediately.

## Workspace overlay

`.miton/muses/library.json` in the user's workspace overrides built-ins on `id` collision. Loaded on
mount via `@tauri-apps/plugin-fs`. The overlay is read-only at runtime (v1). A follow-on release
will add a Studio surface for authoring overlays.

```json
{
  "templates": [
    {
      "id": "muses:code-review:full",
      "title": "Full review (corporate)",
      "description": "Adds a security step.",
      "category": "code-review",
      "variables": [{ "name": "path", "label": "Path", "type": "path", "required": true }],
      "body": "Conduct a full review of {{path}}. Pay particular attention to: ...",
      "tags": ["review", "internal"]
    }
  ]
}
```

## Community feed

Bundled as `packages/muses/data/community/feed.json` (12 entries v1-lite). Each entry has:

- A `id` prefixed with `community:`
- A `category` from the canonical set
- A `version` (currently all at 1.0.0)
- A `body` with `{{name}}` placeholders
- An optional `variables` array (same shape as built-ins)

`parseCommunityEntry` validates the JSON shape and skips malformed entries (reported via the
`skipped` array on `CommunityFeed`).

Network-fed community feed is **follow-on** scope (ADR-0049 follow-up).

## Telemetry

An anonymised event stream (`PromptTelemetryEvent` discriminated union) captures:

- `library.open`, `library.insert`
- `spi.chip.shown`, `spi.invoke`, `spi.accept`, `spi.refine`, `spi.send-as-is`, `spi.dismiss`

Events are recorded by the `TelemetrySink` the host provides. v1 ships `InMemoryTelemetrySink` for
tests + a `NullTelemetrySink` for opt-out. The network-egress integration lives in
`packages/muses/src/observability/` and is **opt-in** via Settings → Privacy → "Share anonymised
prompt-usage stats" (follow-on, ADR-0049-privacy follow-up). The previous
`apps/desktop/src/lib/musesTelemetry.ts` host-side file was folded into the package observability
sub-directory in Phase 10.9 alongside the Aegis extraction; the host no longer reaches into the
desktop's `lib/` for muses-specific telemetry.

A separate cross-session memory hook (`recordPromptChoice` + `rankByPastUse`) persists
`PromptUsageCounter` records to `@miton/memorystore` so the Library can surface "your most-used
templates" on the next launch.

## Aegis integration

`MUSES_AEGIS_SOURCE = "muses-inference"` is the stable label the SPI scan attaches to every
`SecurityFinding` it pushes to `useAegisStore`. This lets Aegis's per-source dashboard and its
regression test (the `muses` integration coverage in `apps/desktop/src/lib/muses/spiHost.test.ts`
plus the per-source allowlist inside `@miton/aegis/policy.ts`) reason about a single new source
without scattering magic strings across the codebase.

## i18n

`packages/muses/src/i18n/lexicon.ts` ships per-locale vague-phrase regexes and imperative
allow-lists. Supported locales in v1:

| Locale | Vague phrases | Imperative allow-list |
| ------ | ------------- | --------------------- |
| en-AU  | 4             | 40 verbs              |
| en-US  | falls back    | falls back            |
| es-ES  | 4             | 38 verbs              |
| fr-FR  | 4             | 36 verbs              |
| de-DE  | 4             | 35 verbs              |
| ja-JP  | 3             | 32 verbs              |

`renderRationale` (in `packages/muses/src/inference/renderRationale.ts`) renders the inference
output's rationale sections in the user's locale, with stable `id`s for testability.

## Compliance

- No `any` in `packages/muses/src/**` (verified by `pnpm --filter @miton/muses typecheck`).
- AU English in all user-facing copy and rationale text.
- No secrets in any template body. The inference runner explicitly forbids policy overrides.
- Wiring rule: every export in `packages/muses/index.ts` is consumed by either the desktop app, the
  Lyceum tour, or a test file (verified by `pnpm audit:orphans`).
- All Aegis findings are tagged with `source: MUSES_AEGIS_SOURCE` so they show up in the Aegis
  per-source dashboard.

## Out of scope (deferred)

- Network-fetched community feed → follow-on
- "Auto-accept at confidence ≥ high" → v2 (after we have ≥1k accepts to calibrate)
- User-authored community publishing → v2
- Per-Agora preferred template ranking → v2 (we ship the toggle now; ranking fills in via usage)
- Network egress for telemetry → follow-on (ADR-0049-privacy follow-up)
- Studio surface for authoring workspace overlays → follow-on

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
