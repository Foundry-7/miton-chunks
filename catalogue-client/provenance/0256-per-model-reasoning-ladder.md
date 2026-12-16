# ADR 0256: Per-Model Reasoning Ladders and the Search-First Model Picker

**Status:** Accepted **Date:** 2026-08-17 **Deciders:** James (Foundry Seven), Architect
**Related:** [ADR-0096](0096-per-turn-model-knobs.md) (§5.7.1 decision 8 — amended here);
[ADR-0230](0230-model-display-name.md) (display-name resolver — a latent defect is fixed here);
[ADR-0194](0194-signature-ui-design-authority.md) (standing gate 4);
[ADR-0076](0076-multi-modal-coverage-and-input.md) (the `modalities_json` migration this mirrors);
`AGENTS.md` §"Design invariants"

**Amendment (2026-08-31, kernel boundary migration):** the ladder is now honoured on every protocol,
not just OpenAI Chat. The renderer resolves the catalogue native thinking mode (`ModelProfile.native.thinkingMode` +
`defaultThinkingBudget`) and freezes it on `ExecutionReasoningPolicy`; the kernel maps it per
protocol in `apply_reasoning_policy` (Anthropic `thinking.budget_tokens` / adaptive + `output_config.effort`,
ExampleG `thinkingConfig.thinkingBudget` / `thinkingLevel`, Ollama `think`, OpenAI Responses `reasoning.effort`).
The Anthropic `max_tokens` default is now the catalogue output limit (wire `modelLimits.outputLimit`)
instead of a hardcoded 8192.
---

## Context

The quick model picker (`ModelPickerPanel`, shared by the Roster `ModelChip` and the composer
`AgentSetup`) had eight distinct problems, all confirmed against the code and the vendored
models.dev snapshot:

1. **Rows were 28 px tall for no reason.** The height came from two decorative fixed cells — an
   always-present check slot and an always-present pin button, both `h-7` — while the row's own
   padding was `py-0.5`.
2. **Hovering reflowed the list.** The per-row fact line was `hidden group-hover:block` inside the
   row's grid, so hovering added a second grid row, grew the row to ~44 px, and pushed everything
   below it down.
3. **The reasoning-effort control was a fixed Low / Medium / High** offered identically to every
   model, including models with no thinking at all.
4. **There was no search**, in a panel that lists every model of every connected provider.
5. **"Free" was written twice** — a `Free` section header immediately followed by a `free` pill.
6. **Free was a top-level section.** Those models are OpenCode Zen's; every other provider had no
   header at all, only a 12 px logo per row.
7. **Models rendered codenames rather than names** — `Glm 5.2`, `Gpt 5.6 Sol`, `Deepseek V4 Pro`.
8. **Reasoning effort and auto routing consumed ~90 px** of a 320 px popover, squeezing the model
   list into a short scroll window.

Two root causes sat under (3) and (7):

**models.dev publishes a per-model thinking ladder that Miton discarded.** Every model row carries
`reasoning_options` — 4166 of 6239 models in the snapshot, in 149 distinct shapes.
`{"type":"effort", "values":[...]}` names the levels that model accepts, and the vocabulary is wider
than Miton's type: `none | minimal | low | medium | high | xhigh | max`. Others publish
`{"type":"toggle"}` (thinking on or off) or `{"type":"budget_tokens"}`. example/model-37 offers `high | max`;
ExampleG 3 Flash offers `minimal | low | medium | high`; example/model-29 Sol offers all seven; Big Pickle
offers nothing. `grep -rn "reasoning_options"` over the repository returned zero hits — the field
was dropped at parse time in `modelsDevApi.ts`.

**`resolveModelDisplay` compared a display name against a model id.** At
`apps/desktop/src/lib/modelDisplay.ts`, the discovered-model branch read
`dm.providerId === provider && dm.name === model`, where `model` is the routing key's model id and
`dm.name` is the human name. The condition could only hold for rows whose catalogue lookup had
already failed and fallen back to `name: modelId` — i.e. exactly the rows with no real name to
offer. Every properly-named model missed and fell through to `humaniseModelId()`, which title-cases
the id. The catalogue held `example/model-37`, `example/model-29 Sol`, `ExampleD V4 Pro`, `Grok Code Fast 1` the whole
time.

A third, smaller source of wrong names: models.dev encodes a plan's billing multiplier inside the
public name (`"ExampleD V4 Flash (2x usage)"`). The CLI stripped it; the desktop rendered it
verbatim and never applied the multiplier.

## Decision

### 1. The catalogue carries `reasoning_options`

A `reasoning_options_json` TEXT column on `models`, added by an idempotent `pragma_table_info`-gated
migration, mirroring `modalities_json` and the `live_*` enrichment columns. `''` means models.dev
published nothing; `'[]'` means the model reasons but exposes no control we can drive. Decoded by
`apps/desktop/src/lib/models/reasoningLadder.ts`.

### 2. `ModelKnobs.reasoningEffort` widens to the models.dev vocabulary

`none | minimal | low | medium | high | xhigh | max | undefined`, exported as `ReasoningEffort` from
`@miton/shared` with a canonical weakest-to-strongest ordering.

**This amends ADR-0096 §5.7.1 decision 8**, which excluded `'max'` on the explicit grounds that no
provider exposed the value and "a follow-on ADR can add it when a provider exposes the value". That
condition is met: providers expose it and models.dev publishes per-model ladders drawn from this
set. The knob emitters in `packages/providers/src/knobs.ts` now forward whichever level is set
rather than allow-listing three literals — allow-listing would silently drop a `max` the user just
selected from a ladder that offered it.

The union is the set of values _any_ model may accept. Which subset a _given_ model accepts is
resolved at the UI edge, never in the type.

### 3. `resolveThinkingControl` decides what control to render

Precedence, in order:

1. **Provider gate.** If the active provider drops `reasoningEffort` before the wire, the model's
   ladder is moot — return the existing `knobHint` string. This also fixes a second latent defect:
   the old picker passed a provider _id_ (`opencode-zen`) to `knobHint`, which keys on
   `ProviderType` (`opencode_zen`), so the lookup missed the table and reported every non-trivially-
   named provider as unsupported. The id → `ProviderType` mapping now lives once in
   `@miton/shared/providerAlias` and `modelCatalogue.ts` delegates to it.
2. **`reasoning === 0` or no options** → hide the control. A no-op selector is worse than none.
3. **`effort`** → render exactly those levels. Preferred over `toggle` when a model publishes both
   (example/model-32 does), because it is the richer control.
4. **`toggle`** → an off/on pair.
5. **`budget_tokens`** → say the model is budget-steered rather than pretending an effort ladder
   applies.

### 4. Display names come from the catalogue, and codenames stay traceable

`resolveModelDisplay` matches on the model id, and rejects a `name` that merely echoes the id (the
`emptyFacts` catalogue-miss fallback) in favour of the humaniser. `publicModelName` /
`usageMultiplierFromName` move from the CLI into `@miton/shared` and are applied on both sides, so
`"ExampleD V4 Flash (2x usage)"` renders as `ExampleD V4 Flash` with the multiplier shown as a
separate fact.

Genuine upstream codenames — `big-pickle`, `laguna-s-2.1`, `north-mini-code`,
`trinity-large-preview` — are codenames in models.dev too. Miton does **not** maintain an alias
table guessing at what they really are; that would be unsourced. Instead the overview card always
shows the raw `provider/model` routing id, so a codename is never a dead end.

`AvailableModel.name` is renamed `displayName`, which states the contract at every consumer and
brings the picker's render sites under the ADR-0230 lint guard on their own terms.

### 5. The picker is search-first, provider-grouped, with a docked overview

- **Search is the panel header.** Case-insensitive substring over display name, model id and
  provider name. Matching on the id is what makes a codenamed model findable.
- **One section per connected provider**, ordered: the active model's provider, then providers
  holding a credential, then no-key ones, then alphabetically. Headers carry the real
  `<ProviderLogo>` mark and a `your key` / `no key needed` tail. Headers are dropped while a query
  is active — results cross provider boundaries — and each row carries its own mark instead.
- **"Only connected providers"** falls out of `buildAvailableModels`, which filters catalogue and
  discovered rows by `credentialProviderIds` and seeds OpenCode Zen's no-key rows from
  `freeModelRegistry`, empty until the free gateway is activated. The picker no longer re-derives
  its own list; the "Use the free gateway" call to action becomes the empty state.
- **Facts move to `ModelOverviewDock`**, a 176 px pane docked beside the list. It tracks the pointer
  _and_ the keyboard, and falls back to the active model when neither is on a row, so it is never
  blank and the panel never changes size. This is what ends the hover reflow.
- **Rows** are sized to their glyphs. "Free" appears once, as a row tag.
- The rows are wrapped in a `role="listbox"` (they were `role="option"` with no listbox parent) and
  arrow keys walk the filtered list.
- The panel widens from 288 px to 320 px + the dock. `ChipShell` gains a `panelClassName` prop; its
  `placePanel` already measures the live node, so flip and viewport clamping keep working.

### 6. Reasoning effort and auto routing move to their own control

`ReasoningChip` sits in the Roster's segmented control directly beside `ModelChip`, and
`ComposerReasoning` beside the composer's model trigger. Both host the shared `ReasoningPanel`.

The effort ladder belongs next to the model it describes rather than beneath a list of alternatives
it does not. `KnobChip`'s own reasoning-effort `Select` is removed — two controls writing the same
`knobOverrides.reasoningEffort` with different vocabularies would disagree in front of the user.
`KnobChip` keeps the model-agnostic numeric knobs.

## Consequences

- Existing catalogue databases upgrade in place; ladders appear after the next models.dev sync.
- Sessions carrying `reasoningEffort: 'low' | 'medium' | 'high'` keep working — the union widened,
  nothing was removed.
- A model whose provider drops the knob shows the hint instead of a ladder, as before, but now
  labelled with the right provider.
- The picker filters the free registry through `OPENCODE_ZEN_CHAT_MODELS` (via
  `buildAvailableModels`), which the old hand-rolled list did not. Models the adapter cannot serve
  over `/v1/chat/completions` no longer appear — the same filter the rest of the app already used.
- `Settings → Model parameters` offers the whole vocabulary, since a global default is not tied to a
  model.

## Amendment — 2026-08-18: legacy `custom:`-prefixed connection ids

Two defects reported from the running app after this shipped: Example Provider and ExampleMM Token Plan
models rendered raw ids (`example/model-38`) instead of names, with every capability chip struck through.

Neither was a picker defect. Both providers were connected under `custom:`-prefixed ids — the
desktop's custom-provider flow slugifies a typed provider name, so "Example Provider" was stored as
`custom:opencode-go` — while the catalogue keys its rows bare. `discoveredModelFacts.rowKey` built
its index from `opencode-go:example/model-38` and looked up `custom:opencode-go:example/model-38`, so the row could
never match; `emptyFacts` then set the model id as the name and every capability bit to zero. The
same mismatch dropped the entire catalogue slice for those providers out of `buildAvailableModels`.

Resolved in three parts:

1. **`catalogueProviderId(id, isKnown)`** in `@miton/shared` strips the prefix for _lookups_ only,
   and only when the remainder is a provider the caller knows — so a bespoke `custom:my-gateway`
   never goes hunting for a catalogue row or a brand mark. Deliberately not folded into
   `canonicalProviderId`, which is identity-bearing: the Vault entry, adapter map and connection map
   all key on the literal string. Applied at `discoveredModelFacts`, `buildAvailableModels`,
   `ProviderLogo` (which was showing the Miton weave instead of the vendored marks) and
   `providerLabels` (which was reporting "Custom model").
2. **The ids are normalised on hydrate.** `providerStore` rewrites `key`, `connectedProviderIds`,
   `connections[].id` and `discoveredModels[].providerId`, and normalises `source: 'custom'` to
   `'catalogue'` for the renamed rows. A connection the user genuinely hand-built is never touched.

   **The credential is not moved.** Hydrate must not read the Vault — a startup probe raises an OS
   keychain prompt before the app is usable, a constraint the store already documents and a test
   pins. So the secret keeps its original name and Rust's `read_provider_key` gained the reverse
   fallback: a bare id also tries its legacy prefixed name. The credential is rewritten under the
   bare name the next time the user connects that provider, through the normal write path.

3. **Unknown facts stopped reading as false.** `AvailableModel.factsKnown` is true only when a live
   catalogue row backed the facts; the overview then renders one line rather than pricing an
   unlisted model "Free" and striking out capabilities the catalogue merely cannot see.

Stored references elsewhere are normalised at the point of comparison rather than by migrating every
store: `modelSettingsKey`, model-group members, budget provider scopes (both the rule and the spend
history, which must agree), coding-plan metering, and chronicle session pins restored from SQLite.
`settingsStore` additionally rewrites its `perModelKnobs` keys in a `version: 48` migration, because
those are user-authored settings that would otherwise silently detach from their model.

## Amendment — 2026-11-29: preserve the complete reasoning contract

The catalogue ladder is no longer only a picker concern.
`ModelRow → ModelProfile → ProviderModel → ExecutionReasoningPolicy → Rust` now retains the decoded
options, selected effort, thinking mode and published budget bounds. Absent metadata, a published
empty array and a populated option list remain three distinct states; an empty list never becomes an
invented effort ladder.

Root chat consumes Rust's admitted primary route profile, including reasoning and model limits,
instead of recomputing a second renderer policy. Native fallback and persisted runs freeze the same
contract. The shared `packages/providers/fixtures/reasoning-conformance.json` is consumed by
TypeScript and Rust and checks the actual outbound request fragments for canonical, non-canonical,
toggle, budget, combined, published-empty and absent-metadata cases. `lint:catalogue-api-contract`
fails if a required case disappears.

## Close-out contract

- Live artifact: `apps/desktop/src/lib/models/reasoningLadder.ts`#`resolveThinkingControl` — called
  by the model overview, model picker and reasoning chip surfaces.
- Live artifact: `apps/desktop/src/components/roster/chips/ReasoningChip.tsx`#`ReasoningChip` —
  mounted in the active desktop chat roster.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
