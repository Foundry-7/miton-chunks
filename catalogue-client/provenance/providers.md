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

# Providers — Multi-Model Adapter Contract

> **Subsystem:** Providers **Package:** `packages/providers/` **Owns:** Adapter interface, registry,
> capability negotiation, streaming protocol **Does not own:** Routing decisions (Pathfinder), token
> budgets (Treasury), caching (Forge)

> **Current desktop boundary (ADR-0269):** this adapter contract is shared by the standalone
> TypeScript runtime and the native desktop provider boundary. Desktop calls originate in the Rust
> `ExecutionKernel` (`execution_kernel/provider.rs`); references to Tempest below describe the
> standalone consumer or the shared protocol, not a desktop renderer provider loop.

The Providers package is Miton’s **adapter layer to external LLM APIs**. Every model the user can
call — Anthropic, OpenAI, ExampleG, Ollama, OpenRouter, opencode, and any future provider — is
implemented as an adapter behind one canonical interface. The standalone Tempest runtime and
Pathfinder consume that interface and never see provider-specific shapes.

This document is the **contract**. If you are adding a new provider, read this end-to-end before
touching code.

---

## 1. Why a Unified Adapter Layer

Two reasons.

**Reason 1: Routing.** Pathfinder picks the best model per task. To pick well, it needs a uniform
shape for "what can this model do" and "how much does it cost". A unified adapter exposes a uniform
`Capability` type and a uniform `ProviderError` taxonomy.

**Reason 2: Streaming.** Every provider streams differently. Anthropic uses SSE with typed events.
OpenAI uses SSE with a single delta type. ExampleG uses server-sent JSON. Ollama uses NDJSON over
HTTP. The adapter normalises all of these to a single `AsyncIterable<Chunk>` that Tempest can
consume.

The cost of this layer is one more file per provider. The benefit is that Tempest, Pathfinder, and
every other consumer can be **provider- agnostic** — they do not know which API they are talking to.

---

## 2. The Provider Interface

The canonical interface lives in `packages/shared/index.ts`. Every adapter implements it.

```typescript
export interface LLMProvider {
  readonly info: ProviderInfo;
  stream(params: StreamParams): AsyncGenerator<StreamChunk>;
}
```

### 2.1 `stream(params)`

The hot path. Returns an `AsyncGenerator<StreamChunk>` that yields chunks as the model produces
output. Tempest streams these events to the UI and updates conversation history.

```typescript
export interface StreamParams {
  model: string;
  messages: Message[];
  system?: string;
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  cacheControl?: CacheControlDirective[];
  providerOptions?: Record<string, unknown>;
  rawTools?: unknown[];
  signal?: AbortSignal;
}

export type StreamChunk =
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'tool_use_start'; id: string; name: string }
  | { type: 'tool_use_delta'; id: string; inputDelta: string }
  | { type: 'tool_use_end'; id: string; input: Record<string, unknown> }
  | { type: 'tool_result'; toolCallId: string; content: string; isError: boolean }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'error'; error: ProviderError }
  | { type: 'done'; stopReason: StopReason };
```

### 2.2 Provider Metadata (`info`)

Exposes model specifications, provider metadata, and credential requirement status. Pathfinder
consults this for capabilities and cost details.

```typescript
export interface ProviderInfo {
  id: string;
  name: string;
  providerType: ProviderType;
  models: readonly ProviderModel[];
  requiresCredentials: boolean;
}

export interface ProviderModel {
  id: string;
  displayName: string;
  contextWindow: number;
  maxOutput: number;
  supportsTools: boolean;
  supportsImages: boolean;
  supportsThinking: boolean;
  supportsPromptCache: boolean;
  supportsJsonMode: boolean;
}
```

---

## 3. The Registry

The registry maps active configured provider instances. The desktop app instantiates and registers
these adapters upon boot or when the user updates keys/configurations.

```typescript
// packages/providers/src/registry.ts
export class ProviderRegistry {
  private readonly providers: Map<string, ProviderEntry> = new Map();
  private defaultId: string | null = null;

  register(provider: LLMProvider): void;
  unregister(id: string): void;
  get(id: string): LLMProvider | undefined;
  getDefault(): LLMProvider | undefined;
  setDefault(id: string): boolean;
  list(): ProviderInfo[];
}
```

The registry:

- **Maintains active adapters** dynamically (based on settings).
- **Tracks the default provider** for fallback tasks.
- **Exposes capability checks** through registered model descriptor lists.

### 3.1 Adding a New Provider to the Registry

1. Implement the provider factory (e.g. `createMyProvider(credentials)`) in
   `packages/providers/src/<provider>.ts`.
2. Export it from `packages/providers/index.ts`.
3. In `apps/desktop/src/stores/providerStore.ts`, import the factory and register the instantiated
   provider into `ProviderRegistry`.
4. Ensure the provider's model facts are represented by the models.dev catalogue or supported local
   discovery path. Regenerate the vendored/generated catalogue artefacts when the catalogue source
   changes; do not add a desktop-only hand-maintained model list.

---

## 4. Streaming Protocols (Per-Provider)

Each provider has a different wire format. The adapter hides this.

### 4.1 Anthropic

- **Transport:** HTTPS POST to `/v1/messages`, `Accept: text/event-stream`.
- **Events:** `message_start`, `content_block_start`, `content_block_delta`, `content_block_stop`,
  `message_delta`, `message_stop`, `ping`, `error`.
- **Tool calls:** `input_json_delta` events accumulate into a single `tool_use` block at
  `content_block_stop`.
- **Prompt cache:** `cache_control: { type: 'ephemeral' }` on system / tool / message content blocks
  when Forge emits `StreamParams.cacheControl` (ADR-0219). Hit / creation counts returned as
  `cache_read_input_tokens` / `cache_creation_input_tokens` and mapped to `usage.cacheReadTokens` /
  `usage.cacheWriteTokens`. `message.usage`.
- **Adapter file:** `packages/providers/src/anthropic.ts`.

### 4.2 OpenAI

- **Transport:** HTTPS POST to `/v1/chat/completions`, `stream: true`.
- **Events:** `data: { choices: [{ delta: {...} }] }\n\n` lines, terminated by `data: [DONE]`.
- **Tool calls:** `delta.tool_calls` is an array; multiple tool calls interleave in a single stream.
  The adapter must accumulate.
- **Prompt cache:** automatic; `usage.prompt_tokens_details.cached_tokens`.
- **Adapter file:** `packages/providers/src/openai.ts`.

### 4.3 ExampleG

- **Transport:** HTTPS POST to `/v1beta/models/{model}:streamGenerateContent?alt=sse`,
  `Accept: text/event-stream`.
- **Events:** typed `data: { candidates: [{ content: { parts: [...] } }] }` lines.
- **Tool calls:** `functionCall` parts in the response. The adapter normalises to `tool-call`
  chunks.
- **Prompt cache:** explicit `cachedContent` reference; handled by the cache layer in Forge, not the
  adapter.
- **Adapter file:** `packages/providers/src/gemini.ts`.

### 4.4 Ollama

- **Transport:** HTTP POST to `/api/chat`, NDJSON response (`stream: true`).
- **Events:** one JSON object per line. `done: false` while streaming, `done: true` with usage stats
  on the final line.
- **Tool calls:** native `message.tool_calls` when `/api/show` (or name heuristics) report tool
  support; otherwise silent prompt-based `tool_call` fences via
  [`promptTools.ts`](../../packages/providers/src/promptTools.ts) (ADR-0206). Discovered models
  still advertise `supportsTools: true` so Pathfinder agent routing stays available.
- **Prompt cache:** Phase 5.23 / ADR-0138 — Forgemind emits `keep_alive` via `providerOptions` when
  `probeLocalCacheSupport` confirms Ollama support. Forge handles token budgeting.
- **Adapter file:** `packages/providers/src/ollama.ts`.

### 4.5 OpenRouter

- **Transport:** OpenAI-compatible (`/api/v1/chat/completions`).
- **Adapter file:** `packages/providers/src/openrouter.ts`. Most of the implementation is shared
  with the OpenAI adapter; the differences are the base URL, the auth header, and the model name
  format.

### 4.6 OpenCode Console

- **Transport:** Example Provider and Zen are managed HTTPS gateways with per-model endpoint dialects.
  The composite adapter dispatches each model to OpenAI Chat Completions, OpenAI Responses,
  Anthropic Messages, or ExampleG according to the generated official-docs snapshot. System One is
  also classified in that snapshot, but its typed-decision request/response contract is not a
  general assistant chat protocol.
- **Gateway roots:** `https://opencode.ai/inference/go` and `https://opencode.ai/inference`.
- **Endpoint classification:** `packages/providers/data/opencode-endpoints.json` is refreshed from
  the [Go endpoint table](https://opencode.ai/docs/console/go/) and
  [model endpoint table](https://opencode.ai/docs/console/models/). The System One route is tracked
  as a structured-decision endpoint and excluded from chat-callable model sets. Unknown dialects
  remain pending; they are not guessed from a model name. OpenCode documents Jev as returning typed
  decisions rather than generated text, while the upstream
  [System One API](https://api.typesafe.ai/redoc) accepts `state` and typed `questions`.
- **Desktop transport:** Rust owns the credentialed request and endpoint policy; the renderer only
  compiles the provider-neutral request body.

---

## 5. Provider errors and route health

The shared `ProviderError` at `packages/shared/src/messages.ts` preserves the provider message,
optional code and HTTP status, and a retryable flag. It is not a closed `kind` union. The desktop
classifies real responses in `apps/desktop/src/lib/providerHealth.ts`, and the chat recovery UI
shows the route and provider detail.

### 5.1 Account and model availability

The models.dev and provider-discovery catalogues describe models a provider publishes or returns;
they cannot prove that the connected account can invoke every model. Access may depend on account,
organisation, project, plan, region, provider-side rollout, privacy policy or temporary capacity.
The live response from the connected account is authoritative.

When a response identifies a model-specific denial, Miton records health for that provider/model and
keeps other models on the provider eligible. Auto skips transient model failures for 15 minutes and
explicit account, organisation, project, plan or region restrictions for up to 24 hours. A
successful turn or a newly connected key clears the model health. A denial that applies to the
provider as a whole is recorded at provider level. The health ledger stores response metadata, not
credentials.

### 5.2 User recovery

The user sees which provider and model were rejected, the available provider detail, and a direct
route to choose another connected model or retry. A catalogue row must never be represented as an
account entitlement guarantee. Do not silently change a manually selected route after a provider
error.

---

## 6. Reference Implementations

One paragraph per shipped adapter. Updated when a new provider lands.

- **`anthropic.ts`** — Anthropic Messages API. SSE with typed events. Supports prompt caching,
  vision, tool use and system prompts.
- **`openai.ts`** — OpenAI Chat Completions API. SSE with delta-only events. Supports tools, vision,
  JSON mode, automatic prompt caching.
- **`gemini.ts`** — Google ExampleG API. SSE with `alt=sse` query param. Supports tools, vision.
  Caching is explicit and handled by Forge.
- **`ollama.ts`** — Local model runner. NDJSON over HTTP. No auth. No rate limits. The fallback of
  last resort.
- **`openrouter.ts`** — Multi-provider proxy with OpenAI-compatible API. Used for model variety
  without per-provider adapter code.
- **`opencode.ts`** — Composite adapter for managed Example Provider and Zen gateways. Dispatches by the
  official endpoint-dialect snapshot and includes OpenAI chat/responses, Anthropic and ExampleG wires.

---

## 7. Testing

### 7.1 Unit Tests (Per-Adapter, Colocated)

Use **recorded response fixtures**, not live network calls. There is no shared `__fixtures__`
directory; each test builds its response inline (the first test below is the pattern). The test
feeds a response object through the adapter's normalisation layer and asserts the canonical `Chunk`
sequence.

```typescript
// packages/providers/src/anthropic.test.ts
import { describe, it, expect } from 'vitest';
import { normaliseAnthropicStream } from './anthropic';

describe('normaliseAnthropicStream', () => {
  it('should emit text-delta chunks for each content_block_delta', async () => {
    const chunks: Chunk[] = [];
    const response = makeAnthropicResponse(); // inline fixture, no shared fixtures directory
    for await (const c of normaliseAnthropicStream(response)) {
      chunks.push(c);
    }
    expect(chunks).toMatchObject([
      { kind: 'text-delta', delta: 'Hello' },
      { kind: 'text-delta', delta: ' world' },
      { kind: 'finish', reason: 'end_turn' },
    ]);
  });
});
```

### 7.2 Integration Tests

The integration tests verify the adapter against a **mocked HTTP server** served locally
(`node:http` in `packages/e2e`/`packages/providers` test harnesses; `msw` is not a dependency). They
do **not** hit the real provider — that would be flaky and would leak credentials in CI logs.

```typescript
// the harness serves the Anthropic Messages endpoint locally; the adapter
// talks to it over loopback rather than to api.anthropic.com.
import { describe, it, expect } from 'vitest';
import { stream } from '@miton/providers/anthropic';

describe('Anthropic adapter (integration)', () => {
  it('should complete a full request round-trip', async () => {
    const chunks = [];
    for await (const c of stream({ model: 'example/model-25', messages: [...] })) {
      chunks.push(c);
    }
    expect(chunks.some(c => c.kind === 'finish')).toBe(true);
    server.close();
  });
});
```

### 7.3 Catalogue endpoint gates and account checks

`pnpm lint:catalogue-api-contract` checks every provider API base in the bundled models.dev
catalogue against Miton’s transport descriptors, HTTPS rules and egress-host coverage. The desktop
build runs this contract before bundling. `pnpm lint:catalogue-apis` additionally requires current
models.dev and OpenCode Console endpoint tables and fails if a published API base or shipped
OpenCode model endpoint drifts.

These gates validate endpoint configuration; they do not send an inference request to hundreds of
providers. There is no provider-neutral, credential-free inference check, and sending generation
requests from every build could incur costs. The connected account’s model listing and response
remain the source for runtime reachability and account-specific access.

---

## 8. Capability Negotiation

When Pathfinder picks a model, it needs to know what the model can do. The `Capability` type is the
contract.

### 8.1 Stable vs Dynamic Capabilities

- **Stable** capabilities come from the models.dev-backed route catalogue (e.g. context window, tool
  support, vision). The desktop hydrates them into `catalogueMemory` and refreshes the catalogue on
  its 24-hour cadence; connected provider discovery and local runtimes can add reachable models.
- **Dynamic** capabilities include observed rate limits, latency and availability. Provider/model
  availability is kept in the desktop `miton-provider-health` store and filtered by route
  reachability; it is separate from catalogue facts and contains no provider credentials.

The package-level `packages/pathfinder/data/models.json` remains a compatibility and evaluation
fixture for standalone Pathfinder helpers. It is not the desktop catalogue authority.

The adapter's `capabilities(model)` returns the **stable** set. The **dynamic** set is owned by
Pathfinder.

### 8.2 When a Capability Is Partial

Some models support a feature in a degraded way. For example, some "vision-capable" models only
support a single image. The convention:

- The capability is `true` if the feature works in the canonical case.
- The adapter exposes a `limits` field on the model descriptor for edge cases:

```typescript
export interface ModelDescriptor {
  provider: string;
  model: string;
  displayName: string;
  providerType: ProviderType;
  limits?: {
    maxImages?: number; // vision models
    maxToolCalls?: number; // per-turn
    maxOutputTokens?: number; // overrides Capability.maxOutputTokens
  };
}
```

### 8.3 Local Model Compatibility & Function Parity

Local models (Ollama, LM Studio, vLLM and llama.cpp) are first-class for chat and tool calling —
native when the model supports tools, otherwise prompt-based fences (ADR-0206). Cloud-unreachable
turns can retry on Ollama (G29). Local KV-cache reuse ships under Phase 5.23 (ADR-0138). Fusion,
audio-on-text-only locals, and live eval replay remain intentional non-parity.

Canonical scenario: [ADR-0206](../decisions/0206-local-model-compatibility-function-parity.md).

Pathfinder enforces the routing half (`localOnly`, `mustSupportTools`, Fusion stripping in
restricted modes). This section’s capability flags feed that router; ADR-0206 is the product-level
parity contract.

---

## 9. Streaming Cancellation

Tempest can cancel a stream mid-flight (user hits "Stop", the user switches Surface, the session
times out). The adapter must honour cancellation via the standard `AbortSignal` pattern.

```typescript
stream(
  request: ChatRequest,
  signal?: AbortSignal,
): Promise<AsyncIterable<Chunk>>
```

The adapter wraps the underlying fetch (or websocket) in `AbortController` and tears down the
connection on `signal.abort()`. Tempest consumes the `AsyncIterable` with `for await`, which
respects the abort.

If the provider does not support mid-stream cancellation, the adapter must still respect the signal
by stopping iteration; the in-flight HTTP request may complete in the background and be discarded.

---

## 4.6. Tool Advertisements in the Streaming Surface

Each adapter is responsible for declaring the **tools** it will accept on a given `stream()` call.
The contract is `request.tools: Tool[]`, where each `Tool` has `{ name, description, parameters }`.
The canonical tool set is the union of:

- the user's installed Arts (`packages/skills/`)
- the platform tools in `packages/tools/`
- one optional **server tool** (e.g. OpenRouter's `web_search`, `web_fetch`, `bash`)

The adapter may add or remove tools per call based on the user's restrictions (`localOnly`,
`freeOnly`, `airgapped`) and the active routing policy. See §4.7 for the Fusion case.

## 4.7. OpenRouter Fusion (Server-Tool Composition)

> **Status:** shipped (Phase 4.5). Spec lives in
> [`../decisions/0024-openrouter-fusion-server-tool.md`](../decisions/0024-openrouter-fusion-server-tool.md).

Fusion is an **OpenRouter-hosted multi-model composition** exposed as a single server tool named
`openrouter:fusion`. The calling model invokes the tool; OpenRouter then fans the same prompt out to
a small panel of panel-member models (`analysis_models`) in parallel, runs a synthesiser, and
returns the final answer to the calling model as a tool result. The calling model never sees the
panel output directly.

### 4.7.1 Tool schema

The tool is advertised as a normal provider tool in `request.tools`:

```typescript
{
  name: 'openrouter:fusion',
  description: 'Run a multi-model analysis. The server routes the prompt to a panel of models and returns a synthesised answer. Use for research, planning, or architecture decisions.',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string' },
      categories: { type: 'array', items: { type: 'string' } },
      maxPanelSize: { type: 'integer', default: 4 },
    },
    required: ['prompt'],
  },
}
```

### 4.7.2 When it is advertised

Pathfinder decides whether to inject the tool based on `fusionPolicy` (see `pathfinder.md` §Fusion
Policy). The contract from Pathfinder's side is:

- `off` — tool is not in `request.tools`.
- `manual` — tool is in `request.tools`; the calling model only sees a reason to invoke it after the
  user has typed `/fuse` or said "fuse". Tempest injects a system hint in that case.
- `assist` — tool is in `request.tools` and is unrestricted; the calling model may invoke on any
  turn whose category is one of `research`, `planning`, or `architecture_decision`.
- `auto` — same as `assist` but the calling model is told to default to Fusion for those categories.
- `budget` — same as `assist`; panel members are restricted to `analysis_models` whose sum-of-prices
  fits under the user's daily Treasury cap.

The tool is never advertised in restricted modes (`localOnly`, `freeOnly`, `airgapped`).

### 4.7.3 Streaming

Fusion returns a `StreamResponse` whose chunks are an interleaving of:

- `panelStarted(model)` — one per panel member
- `panelChunk(model, delta)` — the running panel-member output
- `synthesisChunk(delta)` — the synthesiser output
- `panelFinished(model)` — one per panel member
- `synthesisFinished` — final synthesiser output, accompanied by the `CostEntry` panel and the
  `synthesisCallId`

Adapters are expected to surface these chunks as `kind: 'tool-delta'` events with the appropriate
`toolCallId` so Tempest can render a multi-pane progress view in the chat.

### 4.7.4 Cost attribution

Each panel member generates one `CostEntry` with `fusion: true` and `panelMembers: string[]`
recording the sibling members. The synthesiser generates one `CostEntry` with `synthesisCallId`
matching the panel. Treasury sums them into the `fusedCalls` and `fusedSpendUsd` counters on
`TreasuryState`.

### 4.7.5 Aegis interaction

Fusion calls participate in the same Aegis review pipeline as solo calls. Aegis may annotate the
synthesised answer with safety advisories; the developer Pulse records the call. The Aegis
`excluded_domains` list (when wired in, see Batch 4 of the pre-7.4 prep) is plumbed through to
OpenRouter's `web_search` and `web_fetch` server tools for both panel members and synthesiser. See
[`aegis.md`](./aegis.md) for the contract.

---

## 10. Multi-Model in One Conversation

Tempest can call **multiple models in the same turn** for a single user message. Use cases:

- **Draft + critique** — one model drafts, a different model critiques.
- **Consensus** — N models answer, Tempest picks the median.
- **Fallback** — primary fails, secondary takes over (Pathfinder's job).
- **Routing demo** — show the user the routing decision so they can override.

The Providers package is **stateless** with respect to this — the adapter is called multiple times,
each with its own request. The multi-model orchestration lives in **Tempest** (orchestration) and
**Pathfinder** (model selection).

---

## 11. Adding a New Model (Not a New Provider)

If you are adding a new model under an existing provider (e.g. "example/model-36" under Anthropic):

1. Refresh the models.dev catalogue source and regenerate the vendored/generated artefacts. Live
   clients prefer the signed Miton facts feed; the vendored snapshot remains the offline seed.
2. Add a unit test that asserts the model is listed by `anthropicAdapter.listModels()`.
3. If a new provider is involved, the reference implementation lives in §6 (per-provider reference
   adapters); a new _model_ under an existing provider needs no §6 edit.
4. Update `docs/progress_ledger.md`.

Only update `packages/pathfinder/data/models.json` when changing the standalone compatibility or
evaluation fixture; adding a model to the desktop catalogue does not require a seed edit. You do not
need to touch the registry or the adapter. The registry is provider-scoped, not model-scoped.

---

## 12. Adding a New Provider Protocol (the Onboarding Contract)

A **provider protocol** is a wire dialect — the request body shape and stream grammar a turn travels
in — not a provider and not a model. OpenAI-compatible chat, the OpenAI Responses API, Anthropic
Messages, ExampleG `streamGenerateContent`, and Ollama are the five Miton speaks
(`ExecutionProviderProtocol` in `apps/desktop/src-tauri/src/execution_kernel/contracts.rs`). The set
is **closed on purpose** (ADR-0330, register C8): a sixth dialect is a change with a checklist, not
a config entry, and `validate_body` (`apps/desktop/src-tauri/src/commands/provider_stream.rs`) is
the seam where that is enforced — each protocol declares the message input its body must carry
(`messages`, `contents`, or `input`) and the credential-bearing fields no renderer-controlled body
may contain. A body that fails either rule is refused before any request leaves the machine.

The checklist for adding a protocol. Every item is a compile-or-test error until it is done — the
point of the closure is that nothing silently half-supports a wire:

1. **Contracts** — `execution_kernel/contracts.rs`: the `ExecutionProviderProtocol` variant and its
   `as_str` name. The `provider_stream.rs` protocol string mapping in the request compiler must
   carry the same name.
2. **Request compilers** — `execution_kernel/provider.rs`: the body builder in
   `compile_provider_request_with_budget`, the history compiler for the protocol (the
   `openai_chat_messages` / `anthropic_messages` / `gemini_contents` family), tool payload shape
   (`tool_contract::provider_tools`), and the per-protocol arms of `apply_model_knobs`,
   `apply_reasoning_policy`, `apply_system_prompt`, and the cache-plan application. The knob
   emission table in `packages/providers/src/knobs.ts` is the named cross-language mirror of
   `apply_model_knobs` — extend both same-commit.
3. **Stream runners** — `commands/provider_stream.rs`: `validate_body`'s message-input rule for the
   new protocol, the endpoint/URL assembly, the `run_*_stream` parser, usage normalisation, and
   `apply_native_stream_usage_compatibility` where the wire carries a compatibility quirk.
4. **TS adapters** — `packages/providers`: the adapter (`buildRequest` + `parseChunks`), the knob
   emitter, and any thinking-dial translation (`applyToggleOnlyThinking` and the reasoning policy
   mirrors). The desktop's compiler pair and this adapter pair must agree — the C6 class of bug is
   exactly what this item prevents.
5. **Route derivation** — where a connection and model id resolve to the protocol (the route
   builders feeding `ExecutionRouteKey.protocol`), including the gateway dialect tables where the
   protocol is endpoint-scoped (`packages/providers/src/generated/opencodeDialect.ts`, C5).
6. **Egress** — the endpoint hosts join the egress ledger's model-host classification
   (`apps/desktop/src/lib/egress/generated/modelHostSuffixes.ts` derives them from the catalogue;
   new host families need the curated supplement and a category decision per ADR-0155).
7. **Replay and recovery** — thinking-block / thought-signature replay rules for the new wire
   (`provider_turn_matches_route` gating, C1), and the tool-pair repair shape
   (`repair_unpaired_tool_calls` fill semantics, D8).
8. **Tests** — the "every provider protocol" contract tests (native tool-result continuity, user
   images), knob-drop accounting, stream-parser fixtures, and the mirror pin tests where this
   protocol crosses the TS/Rust boundary.

A new provider that speaks an **existing** protocol is §2/§6 work only — an adapter behind the
canonical interface, no kernel change. A new **model** is §11.

---

## 13. Quick Reference

| Need                                            | Read                                                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| How does routing work?                          | [`pathfinder.md`](./pathfinder.md)                                                             |
| How does the agent loop consume providers?      | [`tempest.md`](./tempest.md)                                                                   |
| How does token caching work?                    | [`forge.md`](./forge.md)                                                                       |
| What is the security review for a new provider? | [`../agents/security.md`](../agents/security.md) §7                                            |
| How do I write the smoke test?                  | This doc, §7.3                                                                                 |
| Where is the provider registry?                 | `packages/providers/src/registry.ts`                                                           |
| Where are desktop model facts?                  | `apps/desktop/src/lib/catalogueMemory.ts` + signed facts feed (ADR-0281) + models.dev snapshot |
| Where is the package compatibility seed?        | `packages/pathfinder/data/models.json`                                                         |
| What must a new wire dialect touch?             | This doc, §12 (the onboarding contract)                                                        |

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
