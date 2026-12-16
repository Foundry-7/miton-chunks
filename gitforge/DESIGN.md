# Gitforge core design

## Problem

Tooling that touches GitHub/GitLab/Bitbucket re-implements the same
mechanics per forge: host detection, patch parsing, review-delta
computation, merge gating. the original project needed the forge-agnostic core once,
with per-forge adapters behind a seam.

## Decisions

- **Core pure, adapters at the edge.** `client.ts`, `detect.ts`,
  `hosts.ts`, `http.ts`, `patch.ts`, `reviewDeltas.ts`, and
  `autoMerge.ts` contain no Tauri or host-app code. The original
  adapters (`adapters/github.ts`, `gitlab.ts`, `bitbucket*.ts`)
  performed HTTP through the desktop app's Tauri `invoke` bridge —
  they are **excluded here**; supply your own HTTP transport with the
  shapes in `http.ts`/`client.ts`.
- **Review deltas are computed, not scraped.** `reviewDeltas.ts`
  derives what changed between review rounds from patches, so a
  reviewer (human or AI) sees incremental diffs instead of re-reading
  whole PRs.
- **Auto-merge is a gate, not a button.** `autoMerge.ts` encodes
  *conditions* (checks/review state) as evaluable policy; the act of
  merging stays with the host/forge adapter.

## Alternatives rejected

- *GitHub-only client* — the original project needed GitLab/Bitbucket for self-hosted
  users; the core/adapter split paid for itself immediately.
- *Shelling out to `gh`/`glab` CLIs* — fine for scripts, brittle as a library.

## Dated assumptions

Dec 2026. Forge APIs (especially Bitbucket Server) drift; re-verify
adapter shapes against current docs. This chunk is the core only —
see README for what's missing.
