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

# Forge — Token Optimiser

> **Subsystem:** Forge **Package:** `packages/forge/` **Owns:** Prompt caching, context
> condensation, token budgeting, model-aware limits **Does not own:** Routing (Pathfinder), provider
> adapters (Providers), agent loop (Tempest)

> **Current desktop boundary (ADR-0269):** the standalone `@miton/tempest` runtime still uses Forge
> as documented below. Desktop provider runs now enter the Rust `ExecutionKernel`, whose prompt
> composer owns the native cache-prefix, budget and volatile-context ordering; the renderer Forge
> seam reports compatible telemetry and does not own a provider stream.

Forge is Miton’s **token optimiser**. In the standalone runtime it sits between Tempest (the agent
loop) and the Providers (the model adapters) and is responsible for making every token count —
caching the parts of the prompt that do not change, condensing the parts that do, and refusing to
send what is not needed.

---

## 1. Why Forge Exists

Three forces drive Forge's design.

**Cost.** Every token costs money. A 100-turn session with an 8k system prompt sends 800k tokens of
system-prompt alone. Caching the system prompt cuts that to 8k + 100 × (cache-read price).

**Latency.** Prompt caching cuts time-to-first-token from ~2s to ~200ms on a hit. That is the
difference between "feels instant" and "feels slow".

**Context windows.** Even with 200k-context models, the budget runs out. A long session must
**condense** — keep what matters, drop what does not — or it cannot continue.

Forge addresses all three.

---

## 2. The Three Engines

Forge is composed of three independent engines, each with its own module in `packages/forge/src/`:

### 2.1 Forgemind (Cache Control)

**File:** `packages/forge/src/caching.ts` and `forgemind.ts`.

Forgemind is the **cache-control layer**. It tags which parts of a prompt should be cached by the
provider, in the provider's native cache format.

```typescript
export interface CacheControlDirective {
  /** Apply to the message at this position (-1 = system prompt) */
  messageIndex: number;
  /** What to cache. Defaults to the entire message. */
  scope?: 'default' | 'tools';
  ttl?: '5m' | '1h';
}
```

Forgemind emits cache control directives along with the prompt. The provider adapter translates them
to the provider's cache-control syntax (Anthropic: `cache_control: { type: 'ephemeral' }`; OpenAI:
implicit; ExampleG: `cachedContent` reference; Ollama: no-op).

#### 2.1.1 The Algorithm

Forgemind maintains a small state machine:

1. **Observe** the prompt before each request. Identify cacheable blocks (system prompt, tool
   definitions, static user context).
2. **Tag** each block with a `CacheControlDirective` based on the message index and cacheability
   analysis.
3. **Emit** the directives. The adapter translates to provider format.
4. **Observe** the response. Record `usage.cacheReadTokens` and `usage.cacheWriteTokens` to
   `telemetry.jsonl`.
5. **Learn** — if a tagged block is hit, increment the cache hit telemetry counter.

#### 2.1.2 What Gets Cached

| Scope              | Why                                          | When to demote                              |
| ------------------ | -------------------------------------------- | ------------------------------------------- |
| `system`           | Identical across turns                       | Never (system prompt is stable)             |
| `tool-definitions` | Identical across turns (unless tools change) | When a tool is added/removed                |
| `user-history`     | Most of the conversation is stable           | When condensation runs and rewrites history |
| `static-context`   | The user-defined "always include" blocks     | Never (user explicit)                       |

The system prompt is the highest-value cache target. Tool definitions are second. User history is
third (high hit rate but lower priority because it changes with every turn).

### 2.2 Condenser

**File:** `packages/forge/src/condenser.ts`.

The condenser is the **context-window guardian**. When the prompt is about to exceed the model's
context window, the condenser rewrites older history into a compressed form.

#### 2.2.1 The Strategy

```
[ system prompt ]  ←  always preserved
[ tool definitions ]  ←  always preserved
[ recent N turns ]  ←  always preserved (verbatim)
[ older turns ]  ←  condensed into a summary
[ dropped turns ]  ←  gone (or moved to Echo for long-term memory)
```

The split point is determined by **token budget**:

1. Sum the fixed costs (system + tools + recent N).
2. Subtract from the model's context window.
3. The remainder is the budget for older history.
4. If older history exceeds the budget, condense from the oldest end first.

#### 2.2.2 The Fourth Pass — payload shrinking (ADR-0131, Phase 5.15)

`compress()` runs two extra pure-function pre-passes before the existing strip / condense /
system-trim pipeline:

```
1. shrinkOpaquePayloads(messages)   ← cheap, no info loss beyond a digest
2. dedupeToolResults(messages)      ← cheap, replaces duplicates with a back-ref
3. compressToolResults(messages)    ← existing (still runs; dedup is upstream)
4. condense(messages)               ← existing
5. compressSystemPrompt(system)     ← existing (only fires at hard pressure
                                      without the aggressive flag)
```

The two new passes target two failure modes that the existing pipeline does not cover:

- **Duplicate tool results across turns.** A reflective agent loop calling `read_file` on the same
  path five times produces five byte-identical `role: 'tool'` messages. `dedupeToolResults()`
  rewrites the older copies to a compact back-reference
  `[duplicate tool result; identical to message index #N; sha256:<8-hex>]`. The digest is
  `digestHead(content.slice(0, 8192))` — a stable 32-bit FNV-1a identifier (a stable identifier, not
  a cryptographic hash; the `sha256:` prefix in the placeholder matches the ADR's locked wording
  while the implementation trades cryptographic properties for predictable cost on every
  `optimise()` call). The message stays in the array so the provider's tool-call ↔ tool-result
  pairing invariant (Anthropic: `tool_use_id` ↔ `tool_result.tool_use_id`; OpenAI: `tool_call_id` ↔
  `role: 'tool'`) holds. `keepRecent: 2` is the default — the two most recent tool messages are
  preserved verbatim regardless of whether an earlier identical copy exists.

- **Long base64 / data-URL payloads.** A tool that returns a screenshot, an audio buffer, or a
  CSV-as-base64 produces a `role: 'tool'` message whose content is opaque bytes the model cannot
  reason over. `shrinkOpaquePayloads()` recognises two patterns — data-URL
  (`/data:[a-zA-Z0-9+/=.-]+\/[a-zA-Z0-9+/=.-]+;base64,[A-Za-z0-9+/=]{500,}/g`) and long base64 runs
  (`/(?:[A-Za-z0-9+/]{4}){500,}(?:={0,2})/g`) — and replaces each match with a digest-bearing
  placeholder `[base64 payload removed: <N> bytes; <mediatype-or-unknown>; sha256:<8-hex>]`. The
  placeholder is intentionally non-reconstructable; the model sees what was there but cannot recover
  it. The pass operates on every message role, so a user-pasted screenshot attachment counts.

The two passes compose naturally: shrinking first means the dedup digest computation sees the
canonical shrunk form (two distinct images that share a tail collapse to one digest, a common case
for camera-roll screenshots). Both passes are pure — no model calls, no Aegis scan, no settings
store, no filesystem.

`CompressionResult['summary']` gains three new fields:

```typescript
{
  summarisedMessages: number;
  strippedToolResults: number;
  trimmedSystemLines: number;
  removedTokens: number;
  // Phase 5.15 additions:
  deduplicatedToolResults: number;
  shrunkPayloads: number;
  removedBytes: number;
}
```

`removedTokens` rolls up the dedup + shrink + strip + condense deltas so
`Forgemind.totalTokensSaved` reflects the full Forge saving. The `ForgemindReport` gains the three
private counters as public fields so the StatusBar Stats tooltip can surface them as a single
summary row (_"Payload shrink: shrunk N base64 payloads, deduped M tool results, removed K bytes"_,
hidden when all three are zero).

The two passes are gated by `payloadShrinkingEnabled` (default `true`, the global kill-switch —
flipping to `false` preserves the raw stream for users who audit for legal / security reasons) and
`payloadShrinkingAggressive` (default `false`, tightens thresholds: 512-byte base64 floor, dedup
`keepRecent: 0`). Both live in `settingsStore` and are surfaced in Settings → Advanced → Payload
shrinking.

Aegis sits upstream of the compress() pipeline (per ADR-0085), so the M1 base64-injection regex in
`packages/aegis/src/scan.ts:53` still fires on the untruncated stream before either pass runs.

#### 2.2.3 What Survives

The condenser prefers to keep:

- **Tool calls and their results** — the agent needs to know what it did.
- **User-stated facts** — names, decisions, constraints.
- **The last assistant turn in full** — continuity.

The condenser prefers to drop:

- **Greetings and small talk** — not load-bearing.
- **Repeated corrections** — the final state is what matters.
- **Verbose tool outputs** — replaced with a one-line summary.

#### 2.2.4 The Condensation Cycle

The condenser runs **on every turn**, not just when the window is about to overflow. This keeps the
prompt size **stable** across long sessions — the cost of each turn is constant, not growing.

```
Turn 1:    [ system | tools | history(1) ]              ← small
Turn 10:   [ system | tools | history(10) ]             ← growing
Turn 50:   [ system | tools | recent(10) | summary(40) ] ← stable
Turn 100:  [ system | tools | recent(10) | summary(90) ] ← stable
```

The summary grows slowly, but it never exceeds the budget because the condenser re-summarises the
summary when it grows too long.

### 2.3 Limits (Treasury Bridge)

**File:** `packages/forge/src/limits.ts`.

The limits module is the **bridge to Treasury** (the budget tracker). Forge does not own the budget
— Treasury does — but Forge consults it before every request.

```typescript
export interface TokenBudget {
  dailyLimit: number; // user's daily cap (USD or tokens)
  dailyUsed: number; // running total
  perRequestLimit: number; // max tokens per single request
  modelRateLimit?: {
    // provider's rate limit
    requestsPerMinute: number;
    tokensPerMinute: number;
  };
}
```

If the budget is exhausted, Forge returns a `ForgeBudgetError` and Tempest surfaces it as a user
message ("Daily limit reached. Resets in 4h 32m.").

If the per-request limit is about to be exceeded, Forge runs an **emergency condensation** before
sending.

---

## 3. The Static Context Slot (ADR-0022)

Forge can hold a **static context** block — a stable, deterministic text prefix that is prepended to
the system prompt before every provider call. The block is assembled from live workspace state
(session ID, project root, active surface, last routing decision, Omen health score, and the most
recent stall events) by `composeStaticContext()` in `packages/forge/src/static-context.ts`.

### 3.1 What It Is

The static context block answers three questions the model needs before it can help:

- **What session am I in?** — the current Chronicle session ID.
- **What project am I working on?** — the project root loaded by Moirai.
- **What health is the current model in?** — the Omen score (0–100) and tier (healthy / degraded /
  unreliable) for the model that Pathfinder selected for this turn.

It also includes the active surface, the last routing decision, and a count of the most recent
provider stalls — all of which help the model understand the environment without the user having to
restate it.

### 3.2 Schema Version

The block always includes a `SCHEMA_VERSION` constant (currently `"v2"` — ADR-0219) in its opening
delimiter. v2 splits **stable** (session + project) from **volatile** (health, stalls, surface,
route, Echo cards). Only the stable prefix is prepended for caching; volatile rides
`providerOptions.mitonVolatileTail` and is appended as an uncached Anthropic system block.

### 3.3 Cache Key Derivation

`hashStaticContext()` uses the same djb2-variant (multiplier 31, 32-bit wrap) as `deriveCacheKey()`
in `caching.ts`. The hash is returned as a hex string prefixed with `sc:` to distinguish it from
system-prompt cache keys (`miton:sys:…`).

Because `composeStaticContext()` uses alphabetical key ordering, two identical payloads always
produce byte-identical output and therefore the same hash — even if the source objects had different
property insertion orders.

### 3.4 How `cacheHitsEstimate` Increments

`Forgemind.setStaticContext(stable, volatile, hash)` is called once per standalone execution
invocation, before `optimise()` runs. It compares the new hash (stable+volatile) to the previous
one:

- **Cold miss** (hash changed): `staticContextCacheHits` resets to 0.
- **Warm hit** (hash unchanged): `staticContextCacheHits` increments by 1.

The counter is exposed in `ForgemindReport` so Pulse can surface the warm-hit streak to the user.

### 3.5 Pipeline Position

The static context is prepended to the system prompt **inside** `Forgemind.optimise()`, before the
cacheability analysis and the condenser run. This means:

1. The condenser can see and compress the static context if needed.
2. The cacheability analysis treats it as part of the system prompt.
3. The provider receives it as the first block of the system prompt — the natural breakpoint for
   prompt caching.

The standalone Tempest loop is unaware of the static context; it receives the optimised `params`
back from the `beforeStream` hook. Desktop native runs use the equivalent Rust prompt composer
described in the boundary note above.

---

## 4. The Forge Pipeline

Every standalone Tempest turn flows through Forge in this order:

```
1. Tempest assembles the full prompt (history + tools + user message).
2. Forge checks the budget (limits.ts). If exhausted, error.
3. Forge tags cacheable blocks (caching.ts + forgemind.ts).
4. Forge runs the condenser (condenser.ts) to keep the prompt in budget.
5. Forge emits the optimised request to the provider adapter.
6. The adapter returns chunks. Forge records usage to telemetry.
7. Tempest renders the chunks to the UI.
```

The pipeline is **stateless** between turns (the state lives in the session store). Forge is a pure
function: `optimise(prompt, history, budget) -> optimisedRequest`.

---

## 4. The Condenser in Detail

### 4.1 The Prompt

The condenser calls a **smaller, faster model** to summarise older turns. The default summarisation
model is the user's "small" model (e.g. `example/model-23` or `example/model-24` or a local Ollama
model).

The summarisation prompt is:

```
You are condensing a conversation between a user and an AI agent.

Goal: produce a 1-2 paragraph summary that captures:
- The user's stated goals and constraints
- The agent's actions (tool calls, file edits, decisions)
- The current state of the work
- Any unresolved questions

Drop:
- Greetings and small talk
- Repeated corrections
- Verbose tool outputs (replace with one-line summaries)

Be terse. Use the agent's internal subsystem names (Tempest,
Pathfinder, etc.) where they aid clarity.
```

The output is then prepended to the recent turns.

### 4.2 Edge Cases

- **Single-turn sessions** — the condenser is a no-op. There is nothing to condense.
- **First turn** — the condenser is a no-op. There is no history.
- **Long tool outputs** — the condenser summarises them inline rather than dropping them. A
  10k-token file read should leave a one-line summary, not be silently dropped.
- **User-stated constraints** — the condenser has a special pass that extracts "the user said X"
  sentences and preserves them verbatim. These cannot be condensed away.

### 4.3 What the Condenser Never Does

- **It never drops tool results the user is currently iterating on.** If the user is in a
  back-and-forth about a specific file edit, the most recent 3-5 turns on that topic are preserved.
- **It never modifies the system prompt.** The system prompt is outside the condenser's
  jurisdiction.
- **It never modifies tool definitions.** Tool definitions are always sent in full.
- **It never lies.** The summary must accurately reflect what happened. A summary that drops a
  critical user instruction is a bug, not a feature.

---

## 5. Cache Hit/Miss Telemetry

Every request records the following to `telemetry.jsonl`:

```json
{
  "ts": "2026-06-14T10:23:45Z",
  "provider": "anthropic",
  "model": "example/model-25",
  "cache": {
    "system_hit": true,
    "tools_hit": true,
    "history_hit": false,
    "system_creation_tokens": 0,
    "system_read_tokens": 1500,
    "tools_creation_tokens": 0,
    "tools_read_tokens": 800,
    "history_creation_tokens": 1200,
    "history_read_tokens": 0
  },
  "usage": {
    "input_tokens": 2300,
    "output_tokens": 450,
    "cache_read_tokens": 2300,
    "cache_creation_tokens": 1200
  }
}
```

Pathfinder consults this telemetry when scoring models. A model with a low cache-hit rate on the
user's typical workload is penalised.

---

## 6. The Condenser in Numbers

The default condenser thresholds (per model context window):

| Context window      | Recent turns preserved | Summary budget | Emergency threshold |
| ------------------- | ---------------------- | -------------- | ------------------- |
| 8k (small models)   | 4                      | 1.5k tokens    | 6k tokens used      |
| 32k (medium models) | 8                      | 4k tokens      | 24k tokens used     |
| 128k (large models) | 12                     | 8k tokens      | 96k tokens used     |
| 200k (XL models)    | 16                     | 12k tokens     | 150k tokens used    |

If usage crosses the emergency threshold, the condenser runs **aggressively** — condensing turns
that would normally be preserved.

### 6.1 Per-category thresholds (Phase 5.19 / ADR-0134)

Phase 5.19 layers a **per-category** multiplier table on top of the window baseline. The context
window still matters — a 200k model preserves up to 16 recent turns, an 8k model cannot preserve
more than 4. The category multiplier widens or narrows the recent-turns count on top of the window
baseline; absolute floor / ceiling (per row) clip the multiplier so a 0.5× multiplier on an 8k model
still preserves 4 turns.

Pathfinder (`packages/pathfinder/src/routing.ts`) emits `routingDecision.category` on every routing
decision. `Forgemind.optimise()` reads it and threads it through `condense()` / `compress()` so the
per-category recent-turns budget applies. The default table (see
`packages/forge/data/condenser-thresholds.ts`) preserves the existing behaviour for `planning` and
`code_generation` (multipliers 1.0) and widens the upper bound for `debugging` (1.5×, 40-turn
ceiling), `research` (1.3×, 32-turn ceiling), `architecture_decision` (1.4×, 36-turn ceiling);
`simple_chat` drops to 0.5× so a 200k model preserves 8 turns instead of 16, freeing the working
prompt for cache stability.

Users with a sensitive eye for `simple_chat` (or any other category) can override the multiplier
plus floor / ceiling from Settings → Advanced → Task condenser. The values persist under
`miton:settings` and re-apply on next launch.

---

## 7. Configuration

The user can tune Forge in Settings:

- **Aggressiveness** — Low (preserve more) / Medium (default) / High (compact more). Low = pay more,
  retain more. High = pay less, retain less.
- **Summarisation model** — the model used by the condenser. Defaults to the user's "small" model.
- **Disable caching** — for users who do not want prompt caching (privacy concern, or the provider
  does not support it).
- **Disable condensation** — for users who want the full history always (e.g. for legal/audit
  reasons). **This is dangerous** and shows a warning.

These settings are stored in `settingsStore` and consulted by Forge on every turn.

---

## 8. Testing

### 8.1 Unit Tests (Colocated)

- `caching.test.ts` — tag generation, priority adjustment, hit-rate learning.
- `condenser.test.ts` — splitting, summarisation, edge cases (single turn, no history, long tool
  outputs).
- `limits.test.ts` — budget checks, emergency condensation trigger.

### 8.2 Integration Tests

The integration tests use a **mock summarisation model** to verify the full pipeline:

```typescript
describe('Forge pipeline (integration)', () => {
  it('should condense a 50-turn session into budget', async () => {
    const history = generateFakeHistory(50);
    const optimised = await forge.optimise({
      prompt: 'What is the user's name?',
      history,
      budget: { dailyLimit: 100000, dailyUsed: 0, perRequestLimit: 32000 },
    });
    expect(optimised.tokens).toBeLessThan(32000);
    expect(optimised.condensed).toBe(true);
  });
});
```

### 8.3 Acceptance Test

The acceptance test is a real 100-turn session with a real provider, measuring:

- p50 / p95 / p99 latency per turn
- Total tokens sent / cached / created
- Cost per turn
- Coherence score (a separate LLM judges if the agent "remembers" the key facts from the first 10
  turns at turn 100)

This is run manually before each MINOR release.

---

## 9. What Forge Does Not Do

- **Routing.** Pathfinder decides which model. Forge does not have an opinion.
- **Authentication.** Vault owns credentials. Forge never sees them.
- **Tool execution.** The tools package and the Rust backend own that. Forge passes tool definitions
  to the model; it does not execute them.
- **Memory beyond the session window.** Long-term memory is Echo. Forge only handles the current
  session.

---

## 10. Quick Reference

| Need                                      | Read                                                |
| ----------------------------------------- | --------------------------------------------------- |
| How does the agent loop call Forge?       | [`tempest.md`](./tempest.md)                        |
| How does routing use the cache telemetry? | [`pathfinder.md`](./pathfinder.md)                  |
| How do providers translate cache tags?    | [`providers.md`](./providers.md) §4                 |
| What is the security review?              | [`../agents/security.md`](../agents/security.md) §6 |
| How does the budget work?                 | This doc, §2.3                                      |
| Where is the condenser prompt?            | This doc, §4.1                                      |
| Where is the telemetry file?              | `data/telemetry.jsonl`                              |

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
