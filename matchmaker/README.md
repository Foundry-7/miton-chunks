# Local model matching: lab resolution, hardware fingerprint, recommendation filters (matchmaker)

**Copy this if:** You recommend local models for a user's machine and need lab/family resolution, hardware keying, and pure filter logic.

**Keywords:** local models, ollama model selection, hardware fingerprint, model recommendation, typescript

The pure-logic core of the original project's local-model Matchmaker: longest-prefix
family→lab resolution against vendored logo assets
(`public/provider-logos/`, 189 SVGs at the shelf root), a stable local
hardware fingerprint, and filter predicates over scored candidates.
Desktop-bound pieces (model metadata bridges, pull/benchmark runners,
the dashboard UI) are **not** included — the dashboard specimen lives
under `../reference/dashboard-fixture/` as reference.

Design and mechanics: [`DESIGN.md`](DESIGN.md), [`MECHANICS.md`](MECHANICS.md).

Verified Dec 2026: included tests pass from the shelf root (`vitest run matchmaker`).
Dec 2026 snapshot, unmaintained snapshot. MIT — see `../LICENSE`.
Provider logo SVGs are brand assets of their respective providers,
included verbatim as functional assets (see `../NOTICE`).
