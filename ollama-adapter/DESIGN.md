# Ollama adapter design

## Problem

Local-first inference via Ollama looks interchangeable with hosted
providers until the details bite: NDJSON streaming differs, options
split between per-request and server-scoped knobs, tool support is
runtime-dependent, and model availability is daemon state — not
catalogue data. the original project's adapter decision was to treat Ollama as a
first-class provider with its own verified-capability path.

## Decisions

- **Verify tool support, don't guess it.** The adapter probes the
  loaded model (`/api/show`) so `supportsTools` reflects measured
  capability; name heuristics are labelled unverified and routing
  prefers verified models for fallback. (See `supportsTools` /
  `toolSupportVerified` on the model type producers.)
- **Knobs split by scope.** Per-request options (`num_gpu`,
  `num_parallel`… in `knobs.ts: emitOllamaKnobs`/`validateKnobs`)
  are emitted per call; server-scoped settings (parallel requests,
  KV cache type) are *not* per-request options and must not be
  smuggled into request bodies — the original project's settings layer separates
  them structurally, and this adapter honours the split.
- **Local by explicit opt-in.** Automatic routing excluded local
  models by default in the original project (`allowOllamaRouting` off): local
  candidates join auto-routing/fallback only when the user opts in
  *and* on-device discovery evidence exists. Explicit picks always work.
- **Daemon is the catalogue.** Usable local models come from the
  running daemon (`registerLocalCacheProbe`-style discovery over the
  configured base URL, default `http://localhost:11434`), never from
  a vendored list — a model that isn't pulled isn't offered.

## Alternatives rejected

- *Name-heuristic capability flags* — silently wrong tool support is
  worse than an explicit probe.
- *Treating Ollama as generic OpenAI-compatible* — loses the probe,
  the knobs split, and NDJSON streaming differences.

## Dated assumptions

Dec 2026, Ollama HTTP API as of then. The desktop install/launch
Tauri wrappers are included under `tauri-reference/` as reference
only (host seams, not runnable here).
