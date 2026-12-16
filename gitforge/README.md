# Forge-agnostic Git/PR core: host detection, patches, review deltas (gitforge)

**Copy this if:** You need GitHub/GitLab/Bitbucket mechanics (detection, patches, review deltas, merge gates) without a desktop app.

**Keywords:** gitlab api, bitbucket api, git forge, pull request automation, typescript

The transport-independent core of the original project's `the gitforge package`: host
detection, HTTP/patch handling, review-delta computation, and auto-merge
gating logic. Complete GitLab/Bitbucket adapters are rarer than GitHub
clients; the core here is the reusable part.

## Honest limits

- The original package's per-forge adapters live in the desktop app and
  talked HTTP through Tauri's `invoke`. Those adapter files are **not**
  included; the core expects you to supply an HTTP transport with the
  shapes in `http.ts`/`client.ts`.
- The sole `the shared package` import (`Skill` type) is vendored in
  `shared-types.ts`.
- Tests for the included modules are present and pass standalone
  (see root README).

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
