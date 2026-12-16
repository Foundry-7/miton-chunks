# Ollama adapter with verified tool-support probing and knobs split

**Copy this if:** You call local Ollama models from an agent runtime and need tool support verified instead of guessed from the name.

**Keywords:** ollama, local llm, tool calling probe, ndjson streaming, typescript

the original project's Ollama provider extracted standalone: NDJSON streaming,
per-request vs server-scoped knobs split, `/api/show` capability
probing (tool support *verified*, not guessed from the model name),
and daemon-state discovery (local models come from the running
daemon, never a vendored list). Desktop install/launch Tauri
wrappers are included under `tauri-reference/` as reference only.

Design and mechanics: [`DESIGN.md`](DESIGN.md), [`MECHANICS.md`](MECHANICS.md).

Verified Dec 2026: included tests pass (`vitest run ollama-adapter`).
Dec 2026 snapshot, unmaintained snapshot. MIT — see `../LICENSE`.
