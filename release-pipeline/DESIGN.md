# Release pipeline design

## Problem

Shipping a signed Tauri app on three OSes through a beta update feed
is a matrix of failure modes: unsigned artifacts slipping through,
feed entries pointing at wrong checksums, Git-Bash missing from
Windows bundles, releases built from dirty or wrong-ref checkouts.
the original project encoded the matrix as scripts that refuse to proceed on
inconsistent state.

## Decisions

- **Fail closed before packaging.** `release-matrix.mjs` +
  `release-config.mjs` derive the platform/channel matrix from one
  config (fleet map, version, signing presence) and refuse unsigned
  builds when a signed channel is requested — the workflow checks
  certificate *presence* per platform and falls back explicitly,
  never silently.
- **Feed publication is a validation step, not an upload.** Assets are
  checksum-validated against the release manifest before the feed
  pointer advances, so a half-published release can't be served.
- **Fleet data is externalised.** Hosts/buckets/channels live in
  `ops/fleet.json`, not in code; the shelf includes an example stub
  with fictional org/bucket (the releases hostname is the author's
  public one). Your secrets stay in your secret store — these scripts
  reference secret *names* only.
- **Windows Git-Bash is a packaging problem with a scripted answer.**
  `package-git-bash.mjs` locates a portable Git-Bash (Program
  Files → (x86) → LocalAppData) and bundles it, because Tauri apps
  that shell to bash on Windows otherwise depend on whatever the user
  installed.

## Alternatives rejected

- *CI YAML as the only release logic* — untestable locally, divergent
  from local dry-runs; logic lives in scripts CI merely calls.
- *Manual release checklists* — the failures above are exactly the
  ones checklists miss under time pressure.

## Dated assumptions

Dec 2026, Tauri 2 signing/updater shapes, R2-style bucket publishing.
Re-verify against current Tauri docs before reuse.
