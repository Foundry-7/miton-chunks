# Matchmaker pure-logic design

## Problem

Recommending a local model to run on *this* machine needs three
separate judgements: which lab/family a model belongs to (for logos,
grouping, and priors), how it fingerprints against the host hardware,
and which scored candidates pass the user's filters — without any of
that depending on a desktop app being alive.

## Decisions

- **Labs by longest prefix.** `modelLabs.ts` resolves a model family
  to a lab by longest-prefix match (`qwen2.5-coder` → the `qwen2`
  entry, not `qwen`), and only ever names a logo id that is actually
  vendored in `public/provider-logos/` (189 SVGs, included at the
  shelf root `public/`). Unvendored logos degrade to no-logo, never
  a broken image.
- **Fingerprint is a string, not a profile upload.**
  `machineFingerprint.ts` reduces a hardware profile to a stable
  local string used for recommendation keying; nothing leaves the machine.
- **Filters are predicates over scored rows.**
  `recommendationFilters.ts` consumes `LocalModelCandidate` +
  `ScoreResult` pairs and applies filter rules as pure predicates —
  ranking lives with the scorer (see `../auto-routing`), filtering
  here, presentation in the (not included) UI.

## Alternatives rejected

- *Logo by substring search* — `qwen` inside `qwen2.5-coder` picking
  the wrong lab/labs' logos is the bug longest-prefix exists to prevent.
- *Server-side matching* — hardware profiles are private; matching is local.

## Dated assumptions

Dec 2026 lab/family table and vendored logo set. New labs/models are
table entries, not code changes — but the logo-vendoring test will
fail until the SVG is added, by design.

## Extraction notes

Only the pure-logic files are included. Excluded as desktop-welded
(not extracted): `modelMetadata.ts` (desktop API bridges),
`pullModel.ts` (store/Tauri-bound), `runBenchmark.ts` (eval-runner
bound), `ollamaInstall.ts`/`ollamaLibrary.ts` (Tauri invoke — see
`../ollama-adapter/tauri-reference/`). The dashboard UI itself is
reference-only under `../reference/dashboard-fixture/`.
