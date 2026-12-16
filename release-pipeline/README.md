# Tauri signed-release pipeline: matrix, signing gates, Git-Bash bundling

**Copy this if:** You ship a signed Tauri app on macOS, Windows and Linux and keep hitting unsigned-artifact or feed-consistency failures.

**Keywords:** tauri, code signing, release automation, windows git bash, updater feed

Scripts from the original project's release pipeline: `release-matrix.mjs` (+
`release-config.mjs`) for the cross-platform signed/unsigned package
matrix, `validate-beta-publication.mjs` for publication checks, and
`package-git-bash.mjs` for bundling a portable Git-Bash into Windows
Tauri builds (a very specific, very annoying problem — solved here).

## Honest limits

- `release-config.mjs` imports `../ops/fleet.json` relative to this
  folder's parent (shelf root `ops/`). The included `fleet.json` is an
  **example stub** (fictional org/bucket; the releases host is the
  author's public hostname). Replace it with your own fleet map.
- Upstream tests for `release-matrix` / `validate-beta-publication`
  asserted the author's fleet values and tree layout and are **not
  included**. `package-git-bash.test.mjs` **is** included: 7/8 pass;
  one path-separator assertion (`Program Files\Git`) also fails on
  macOS in the original repo — a pre-existing platform quirk, noted
  here so you don't chase it.
- All scripts are syntax-checked. Secret names referenced in the
  pipeline (signing certificates, R2, npm) are the author's — map them
  to your own secret store; no secret values are included.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
