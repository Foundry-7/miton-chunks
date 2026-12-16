# ADR 0230: Model Identity — Display Names in User-Visible Chrome

**Status:** Accepted **Date:** 2026-07-30 **Deciders:** James (Foundry Seven), Architect
**Related:** [ADR-0008](0008-pathfinder-capability-data.md) (`SeedModelEntry.displayName` is
required); [ADR-0194](0194-signature-ui-design-authority.md) (standing gate 4 — this ADR adds a
presentational guard to the conformance set); `apps/desktop/src/lib/modelDisplay.ts`
(`useModelDisplay` hook introduced 2026-06-27 commit `bbdacb8` "Commit 3 — model display resolver");
`AGENTS.md` §"Design invariants"

---

## Context

The model registry has always carried both a code id (`example/model-9`, `example/model-40`,
`example/model-30`) and a display name (`Claude ExampleMid 4`, `GPT 4.1 Mini`,
`Deepseek V4 Flash`). Every canonical source — `SeedModelEntry`
(`packages/shared/src/providers.ts:426`), Rust `FreeModelEntry`
(`apps/desktop/src-tauri/src/commands/provider.rs:412`), TS `DiscoveredModel.name`
(`apps/desktop/src/stores/providerStore.ts:65`) — populates the display name from models.dev or the
seed.

A `useModelDisplay(modelId)` hook plus `humaniseModelId()` fallback exists in
`apps/desktop/src/lib/modelDisplay.ts`. As of 2026-07-29, the hook has non-test production callers
in only four files:

- `apps/desktop/src/components/layout/StatusBar.tsx`
- `apps/desktop/src/components/dashboard/RoutingChip.tsx`
- `apps/desktop/src/components/chat/AgentSetup.tsx`
- `apps/desktop/src/components/roster/chips/ModelChip.tsx` (chip label only — dropdown rows reuse
  it)

The remaining ~20 user-visible surfaces still render raw ids: `ModelPicker` dropdown,
`ProviderInventoryPanel` cost-scope subtitle, `ModelConnectChat` model picker, `ModelChangeDialog`
from/to rows, the `ModelUseDashboard` / `ModelBreakdownChart` / `ModelUseTables` chain,
`CostSupportingTables` federation header, `FederationCompareCard` model title, `BudgetsSettings`
scope display, the `FavouriteModelCard` / `YearInReviewCard` / `ShareCardLayout` Fun-Stats cards,
`RecapView` "by $model", `SubagentInline` debug popover, `ComposerTelemetryPopover` model slots,
`WikiTab` enrichment-model label, `CascadeChip` active-row label.

The asymmetry is the asymmetry of the original sin: the convention was established implicitly by the
helper commit, never ADR'd, never lint-guarded. New `Select` / table / dialog rows that touch a
model reach for `m.model` / `entry.model` / `top.model` because nothing in the architecture nudges
them toward `useModelDisplay()`. The result is that end users see `example/model-9` in dropdowns and
`Deepseek V4 Flash` in the StatusBar — the same model rendered two ways.

## Decision

**User-visible chrome renders the display name. Raw model ids stay as routing keys, store fields,
and explicitly-technical surfaces.**

Concretely:

1. **Components must call `useModelDisplay(modelId)` (or
   `resolveModelDisplay(modelId, free, discovered)`) before rendering a model identifier.** No JSX
   text node, prop value, or aria-label in any user-visible component may contain a raw model id
   literal or a value reachable only through `m.model` / `entry.model` / `top.model` chains without
   a `useModelDisplay` step upstream.
2. **Free-tier rows suffix `(Free)`** to disambiguate from paid equivalents already running on the
   same provider. This mirrors the precedent in `ModelAdequacy.test.ts:60` (asserts
   `ExampleD V4 Flash (Free)`) and the existing seed convention (`ModelAdequacy.ts:129`). The free
   suffix is appended only for rows whose `freeTier` flag is true; paid rows render the bare display
   name.
3. **When the same display name is reachable through multiple providers**, the row is rendered with
   the provider logo _and_ a `Provider · DisplayName` textual prefix when the surrounding chrome
   does not support rich options (notably the native `<select>` used by `Select.tsx`). Rich rows
   (cards, chips with logo space) render the logo alongside the display name without the textual
   prefix. The set of "same-name, multi-provider" models is the cross-provider federation set in
   `FederationCompareCard`; every dashboard row whose model resolves to a provider-by-provider
   overlap is in the visual disambiguation set.
4. **The humaniser in `lib/modelDisplay.ts:38` is the canonical resolver.** Marquee models
   (Anthropic Claude ExampleMax 4, OpenAI GPT 5, etc.) will _not_ receive per-model `displayName`
   overrides in the seed — `humaniseModelId('example/model-41')` produces `Claude ExampleMax 4` and that is
   the contract. This avoids divergence between humaniser output and the marketing name; if a brand
   name ever disagrees with the humaniser, the humaniser wins and the divergence is fixed in
   `lib/modelDisplay.ts`, not in the registry.
5. **`RosterTrace` (pathfinder debug popover) and local Ollama rows in `MatchmakerPane` /
   `RecommendationTable` are explicit allow-listed exceptions.** RosterTrace is a technical
   diagnostic surface where the routing key (`example/model-39`) is the
   meaningful identifier. Local Ollama ids (`llama3.1:8b`, `qwen2.5:14b`) are the user's mental
   model and not subject to the humaniser. Both are exempted by name in the lint guard.
6. **No display-side aggregator changes.** `FavouriteModel.model`, `ShareCardData.modelName`,
   `YearInReview.topModel` keep their raw-string fields. Lookup happens in the render layer. This
   keeps `costStore` / `chronicleStore` schema stable (raw ids are the persistence key) and avoids
   an Alembic-style migration cost.

## Conformance set

The initial conformance set contained twenty components. The enforced set has since expanded through
the resolver-consumer drift checks in `scripts/lint-model-display.mjs`; every current consumer must
call `useModelDisplay()` on a model id before rendering, or must receive a `displayName` field
through its row shape. This table includes the original surfaces and this follow-up's newly
classified provider health summary:

| Surface                         | File                                                                  |
| ------------------------------- | --------------------------------------------------------------------- |
| Chat planner/executor picker    | `apps/desktop/src/components/chat/ModelPicker.tsx`                    |
| Chat agent change dialog        | `apps/desktop/src/components/chat/ModelChangeDialog.tsx`              |
| Chat session recap              | `apps/desktop/src/components/chat/RecapView.tsx`                      |
| Chat subagent inline popover    | `apps/desktop/src/components/chat/SubagentInline.tsx`                 |
| Chat composer telemetry popover | `apps/desktop/src/components/chat/ComposerTelemetryPopover.tsx`       |
| Codex Wiki enricher label       | `apps/desktop/src/components/codex/tabs/WikiTab.tsx`                  |
| Onboarding model picker         | `apps/desktop/src/components/onboarding/ModelConnectChat.tsx`         |
| Onboarding provider health      | `apps/desktop/src/components/onboarding/LLMHealthBar.tsx`             |
| Settings provider inventory     | `apps/desktop/src/components/settings/ProviderInventoryPanel.tsx`     |
| Settings model-use dashboard    | `apps/desktop/src/components/settings/ModelUseDashboard.tsx`          |
| Settings model breakdown chart  | `apps/desktop/src/components/settings/ModelBreakdownChart.tsx`        |
| Settings model-use tables       | `apps/desktop/src/components/settings/modelUse/ModelUseTables.tsx`    |
| Settings cost supporting        | `apps/desktop/src/components/settings/costs/CostSupportingTables.tsx` |
| Settings budgets scopes         | `apps/desktop/src/components/settings/BudgetsSettings.tsx`            |
| Settings federation compare     | `apps/desktop/src/components/dashboard/FederationCompareCard.tsx`     |
| Fun-stats favourite             | `apps/desktop/src/components/funStats/FavouriteModelCard.tsx`         |
| Fun-stats year in review        | `apps/desktop/src/components/funStats/YearInReviewCard.tsx`           |
| Fun-stats share card            | `apps/desktop/src/components/funStats/ShareCardLayout.tsx`            |
| Fun-stats page (host)           | `apps/desktop/src/components/funStats/FunStatsPage.tsx`               |
| Roster Cascade chip active-row  | `apps/desktop/src/components/roster/chips/CascadeChip.tsx`            |
| Roster Model chip active-row    | `apps/desktop/src/components/roster/chips/ModelChip.tsx`              |

Allow-listed (raw id stays):

- `apps/desktop/src/components/roster/RosterTrace.tsx`
- `apps/desktop/src/components/matchmaker/MatchmakerPane.tsx`
- `apps/desktop/src/components/matchmaker/RecommendationTable.tsx`

## Verification

1. **Lint guard** — `pnpm lint:model-display` (`scripts/lint-model-display.mjs`) walks the
   conformance set, greps for raw-id render paths in covered files, and fails the build on
   regression. The three allow-listed files are exempt by name with an inline ADR-0230 cite.
2. **Test coverage** — `apps/desktop/src/lib/modelDisplay.test.ts` already covers the helper. New
   colocated assertions on display-name labels are added to `ModelPicker.test.tsx`,
   `ProviderInventoryPanel.test.tsx:186` (move from raw id to `GPT 4.1 Mini`),
   `ShareCardLayout.test.tsx:14` / `FunStatsPage.test.tsx` (display-name fixture values).
3. **Manual sweep** — in dev mode, open `ModelPicker`, `ProviderInventoryPanel`,
   `ModelUseDashboard`, `FunStatsPage`, `ComposerTelemetryPopover`, `RecapView`, `SubagentInline`;
   confirm display names ("Claude ExampleMid 4", "Deepseek V4 Flash", "GPT 4.1 Mini", "Deepseek V4 Flash
   (Free)") in every visible cell. Specimens captured under
   `apps/desktop/tests/__screenshots__/specimens/` after the sweep.
4. **CI gates** — `pnpm lint`, `pnpm typecheck`, `pnpm test`,
   `cargo clippy --all-targets -- -D warnings`, `cargo test` all pass. `pnpm lint:all` includes the
   new lint.

## Consequences

- New pickers / tables / dialogs that touch a model must call `useModelDisplay()`. The lint guard
  catches new regressions; intentional raw-id renderers must be added to the allow-list with an
  ADR-0230 cite.
- Provider-prefixed ids like `example/model-39` continue to round-trip as routing
  keys in store fields and wire calls; only the render layer changes.
- Brand-name drift between marketing copy and humaniser output is fixed at the humaniser, not the
  registry. If a model ships with `example/model-42` and the canonical name becomes "Claude ExampleMax
  4.7", no seed change is needed.
- Visual disambiguation via provider logo + textual `Provider · DisplayName` prefix is the precedent
  for `<select>` dropdowns. Future rich-option components may render the logo natively; the rule of
  thumb is "logo _or_ prefix; never neither when overlap exists".

## Open items

None. The convention is closed: helper exists, conformance set is enumerated, lint guard is added,
AGENTS.md invariant is updated.

## Amendment — 2026-08-17 ([ADR-0256](0256-per-model-reasoning-ladder.md))

The resolver carried a defect from the start. Its discovered-model branch read
`dm.providerId === provider && dm.name === model`, comparing a _display name_ against a _model id_.
That can only hold for rows whose catalogue lookup already failed and fell back to `name: modelId` —
i.e. exactly the rows with no real name to offer. Every properly-named BYOK model missed and fell
through to `humaniseModelId()`, so users saw `Glm 5.2` and `Gpt 5.6 Sol` beside the catalogue's own
`example/model-37` and `example/model-29 Sol`. §4's claim that the humaniser is canonical stands for ids no source
knows; it was never meant to shadow a catalogue name.

Fixed in ADR-0256: the branch matches on `dm.id`, and a `name` that merely echoes the id is rejected
in favour of the humaniser. `publicModelName` strips the models.dev usage-multiplier suffix
(`"ExampleD V4 Flash (2x usage)"`) so it is not read as part of the name.

The header comment claiming the Rust free gateway title-cases ids was also stale — it returns
models.dev's `name` field.

§2's `(Free)` suffix is superseded for the model picker specifically: the picker tags zero-cost rows
with a `free` chip instead, because the section header plus pill plus suffix wrote "free" three
times on one row. Other surfaces are unchanged.

## Amendment — 2026-11-02

The onboarding provider health summary in `LLMHealthBar` displayed the configured model's raw
routing id. It now resolves that field through `useModelDisplay(modelId, providerKey)`, with a
colocated regression assertion for OpenRouter Muse Spark 1.3 Contributor. The component is added to
the enforced conformance set in `scripts/lint-model-display.mjs`; `pnpm lint:model-display` passes
with the consumer covered. The visible Provider Health status and the separate public provider-feed
banner remain distinct signals; this display-name amendment makes no change to their health logic.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
