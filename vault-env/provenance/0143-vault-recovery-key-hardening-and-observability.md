# ADR 0143: Vault Recovery-Key Hardening & Backend Observability

**Status:** Accepted **Date:** 2026-07-01 (10.14.1 closed 2026-07-09) **Deciders:** James (Foundry
Seven), Architect **Related:** [ADR-0103](0103-security-hardening-v1.md) (recovery-passphrase UX —
does not cover the crypto mechanism hardened here), [ADR-0056](0056-crash-reporting.md) (amended
same date — error capture, distinct from this ADR's logging scope),
`docs/audits/2026-07-01-app-quality-review.md` §Q10–Q13

---

## Context

The 2026-07-01 app-quality review's backend inspection found two independent hardening gaps in
`apps/desktop/src-tauri/`, neither covered by an existing ADR:

1. **Recovery-mnemonic encryption is not authenticated.** `commands/vault.rs`'s
   `store_recovery_mnemonic` "encrypts" the vault master key for the BIP-39 recovery file by XOR-ing
   it byte-for-byte against a key derived from the recovery seed (`vault.rs:226-230`, comment: "XOR
   the master key ... for reversible encryption"). XOR with a same-length key has no authentication,
   no nonce, and no integrity check — it is reversible by design but not resistant to tampering or
   known-plaintext attacks the way AEAD is. ADR-0103 (Pre-v1 Security Hardening) designed the
   recovery-passphrase _user experience_ (12-word BIP-39 phrase, shown once, copy-to-clipboard) but
   never specified the cryptographic primitive protecting the underlying key material — this is a
   gap in an otherwise-hardened path (Stronghold + OS keychain for the primary vault, per the same
   inspection).

2. **Logging is not structured.** `apps/desktop/src-tauri/src/lib.rs` alone contains 24 raw
   `println!`/`eprintln!` calls (plus scattered instances in `webhook.rs`, `oauth.rs`,
   `scheduler.rs`, `watcher.rs`), rather than using the `tracing` ecosystem consistently.
   `tauri-plugin-log` is registered (`lib.rs:127`) with default configuration — no explicit rotation
   or retention policy. Combined with Hermes crash/telemetry reporting being genuinely opt-in-only
   (correct, per the "no telemetry" README claim), this means the team's only lever for diagnosing a
   field issue is whatever a user manually exports — and today's `println!` output isn't structured
   enough to be useful even when a user does share it.

A third, smaller finding — `commands/shell.rs`'s `run_command` not calling `.kill_on_drop(true)` on
its `tokio::process::Command`, meaning a `tokio::time::timeout` firing does not guarantee the child
process actually terminates — is tracked as an acceptance criterion on Phase 14.2.1's
`StreamingShell` rewrite (same file, same rewrite pass) rather than duplicated here; see
`docs/implementation_tracker.md` §14.2.1 and §10.14 cross-reference.

A fourth finding — flush-pending-writes-on-quit is macOS-only (`lib.rs:288-296`'s `CloseRequested`
handler hides the window rather than quitting, but no equivalent `RunEvent::Exit` flush path exists
for Windows/Linux or for an abrupt kill on any platform) — is closed by this ADR's Phase 10.14 as
item 3 below, since it is small enough not to need its own ADR but belongs with the other
reliability items in the same phase.

## Decision

**Phase 10.14 closes both hardening gaps plus the two smaller reliability items, as one phase
because all four touch `apps/desktop/src-tauri/` and ship together in the same release.**

1. **Recovery-mnemonic AEAD upgrade.** Replace the XOR scheme in `store_recovery_mnemonic` (and its
   corresponding decrypt path) with ChaCha20-Poly1305 (already a transitive dependency via
   `@noble/ciphers` per `vite.config.ts`'s build-target comment — confirm a Rust-side equivalent,
   e.g. the `chacha20poly1305` crate, or use AES-256-GCM via `aes-gcm` if already present in the
   dependency tree to avoid adding a new crate). The recovery-file format gains a version byte;
   existing XOR-encrypted recovery files are **not** silently reinterpreted — on first vault unlock
   after this ships, if a v1 (XOR) recovery file is detected, the user is prompted to regenerate
   their recovery phrase, which re-encrypts under the new scheme. Old files are never trusted as v2.

2. **Structured logging.** Replace `println!`/`eprintln!` call sites in the Rust backend with
   `tracing::{info,warn,error}!` macros, with `tracing-subscriber` configured for local rotation
   (matching `tauri-plugin-log`'s existing on-disk location) so a user can export one coherent log
   bundle rather than scattered stdout/stderr fragments. This does not change what leaves the device
   — still nothing, absent explicit user export — only what's captured locally.

3. **Flush-on-quit, all platforms.** Extend `lib.rs`'s window-close handling with a `RunEvent::Exit`
   (or equivalent) hook that force-flushes any pending debounced `chronicleStore` writes before the
   process exits, on Windows and Linux as well as macOS. Does not eliminate the crash-kill data-loss
   window (a `kill -9` still can't run application code) but closes the gap for the much more common
   "user quits normally" case on non-macOS platforms.

4. **Mid-stream provider reconnection (extends ADR-0088).** Since ADR-0088 (Provider Stream
   Abstraction) is still Proposed, this ADR adds an explicit decision point directly to it (see
   ADR-0088 "§5 Mid-Stream Reconnection," added same date) rather than duplicating the decision
   here: `BaseProvider.stream()` gains a single-reconnect-attempt path with exponential backoff,
   preserving already-received partial output and resuming generation rather than discarding it and
   restarting from zero, on a dropped SSE connection specifically (not on a provider-returned error,
   which remains a hard stop per existing cooldown/fallback behaviour).

## Consequences

### Positive

- Closes the one concrete cryptographic weakness found in an otherwise well-built secret-storage
  design (Stronghold + OS keychain remain unchanged and were not found to have issues).
- Structured logging makes future field-debugging tractable without weakening the "no telemetry"
  privacy commitment — this is capture, not transmission.
- Flush-on-quit closes a real, if narrow, data-loss window that today only macOS avoids.
- Mid-stream reconnection directly protects Miton's own signature use case (long, tool-heavy
  sub-agent runs) from being wasted by a transient network blip.

### Negative

- The recovery-file version migration means some existing users will see a one-time "regenerate your
  recovery phrase" prompt — unavoidable given XOR-encrypted files cannot be safely reinterpreted as
  AEAD-encrypted, and silently treating them as still-valid would leave the weakness in place for
  anyone who doesn't re-trigger it.
- `tracing` migration touches many call sites across the Rust backend — mechanical but not
  zero-risk; should be scripted/checked rather than hand-edited file by file.
- Reconnection logic adds state (buffered partial output, reconnect-attempt count) to the stream
  path that must be correctly torn down on user-initiated abort — needs explicit test coverage for
  the abort-during-reconnect race.

## Alternatives Considered

### Leave the recovery-file scheme as XOR, document it as "reversible by design, not a security boundary"

- Recovery files already require local file-system access to exploit; the vault's actual runtime
  protection (Stronghold + keychain) is unaffected.
- **Rejected because** "reversible by design" undersells the actual risk — an attacker with disk
  access to the recovery file gets the master key with zero additional cryptanalysis, whereas AEAD
  at minimum requires them to also have (or brute-force) the seed-derived key correctly, and
  provides tamper-evidence the XOR scheme does not. The fix is cheap enough relative to the risk
  that leaving it isn't justified.

### Adopt a third-party crash/logging SDK for observability instead of `tracing`

- Faster to wire up; more feature-rich out of the box.
- **Rejected because** ADR-0056 already rejected Sentry-class third-party SDKs on privacy grounds
  for crash reporting: `tracing` is the same call, applied consistently, for general logging.

### Status quo on mid-stream reconnection — rely on the existing cooldown/fallback routing to just start a fresh turn

- Simpler; no new state in the stream path.
- **Rejected because** cooldown/fallback routes _around_ a bad provider on the _next_ turn — it does
  nothing for a connection that drops mid-generation on an otherwise-healthy provider, which is the
  actual failure mode being fixed here.

## Compliance

- [x] **Naming** — no new Greek subsystem name.
- [x] **Package boundaries** — changes are internal to `apps/desktop/src-tauri/` and
      `packages/providers/`; no new package.
- [x] **Public API** — recovery-file format gains a version byte (additive, backward-detectable, not
      backward-compatible by design — see migration note above). No other public API change.
- [x] **Security** — this ADR's primary content is a security hardening decision; reviewed against
      `docs/agents/security.md`.
- [x] **Cost** — no Treasury impact.
- [x] **Performance** — `tracing` has negligible overhead versus `println!`; reconnection logic adds
      one buffered-output allocation per in-flight stream, bounded by existing context-window
      limits.
- [x] **Reversibility** — logging and flush-on-quit changes are fully reversible. The recovery-file
      migration is one-way by design (that is the point of the fix) but does not affect any other
      stored data.

## Related

- **Tracker item:** `docs/implementation_tracker.md` → Phase 10.14
- **Audit:** `docs/audits/2026-07-01-app-quality-review.md` §Q9, §Q11–Q13
- **Extends:** ADR-0088 (Provider Stream Abstraction) §5, added same date
- **Cross-references:** Phase 14.2.1 (`kill_on_drop` acceptance criterion, same `shell.rs` rewrite)

## Notes

- **Revision 1 (2026-07-09):** 10.14.1 (recovery-mnemonic AEAD upgrade) closed. The XOR scheme is
  replaced with ChaCha20-Poly1305; `chacha20poly1305 v0.10` promoted from transitive dep
  (`iota_stronghold` → `iota-crypto`) to direct dep — no new crate (ADR-0086 preserved). The v2 file
  format is `{ "v": 2, "nonce": <12-byte hex>, "ciphertext": <48-byte hex> }`; the AEAD key is
  `SHA-256(bip39_seed)` (domain-separated from v1). v1 files are detected via
  `vault_status.recoveryNeedsUpgrade` and the new `VaultRecoveryUpgradePrompt` calls
  `vault_regenerate_recovery` to re-encrypt under v2 and shows the fresh phrase via the existing
  `VaultRecoveryPhrase` modal. 10.14.2–10.14.5 remain Planned.
- **Revision 2 (2026-07-09):** 10.14.2 (structured logging) and 10.14.3 (flush-on-quit, all
  platforms) closed. 56 `eprintln!`/`println!` call sites converted to
  `tracing::{info,warn,error}!`; `tracing-log v0.2` promoted from transitive to direct dep (no new
  crate). Cross-platform flush-on-quit wired via `chroniclePersist.flushPending()` +
  `flush_pending_chronicle` IPC command + `useChronicleFlushOnQuit` hook. 10.14.4–10.14.5 remain
  Planned.
- **Revision 3 (2026-07-09):** 10.14.4 (mid-stream provider reconnection) closed.
  `BaseProvider.stream()` gains a single-reconnect-attempt path on a mid-stream SSE drop, preserving
  already-yielded partial output via character-length prefix-dedup. Connection-establishment
  failures (pre-stream) continue to use the existing retry loop. Provider HTTP errors remain hard
  stops. The abort-during-reconnect race is handled via an abortable `sleep()` and pre-/post-sleep
  abort checks. 11 colocated tests in `packages/providers/src/base.test.ts`. 10.14.5 (shell
  `kill_on_drop`) remains — it is a cross-reference to Phase 14.2.1's `StreamingShell` rewrite.
- **Revision 4 (2026-07-09):** 10.14.5 (shell process termination) closed. `commands/shell.rs` now
  centralises shell command construction in `build_kill_on_drop_command(program, args)`, which sets
  `.kill_on_drop(true)` on the underlying `tokio::process::Command`; both `run_command` and
  `run_streaming_command` use the shared builder. `run_command` relies on this when timeout or
  cancellation drops the in-flight `cmd.output()` future; `run_streaming_command` keeps explicit
  `child.kill().await` on timeout/cancel and uses kill-on-drop as the spawned-task backstop. Three
  colocated Rust tests pin the invariant, including a Unix behavioural test that drops
  `/bin/sleep 20` and verifies the direct child exits. Phase 10.14 is now closed; process-tree
  termination for grandchildren is outside this acceptance criterion and remains a possible future
  process-group hardening pass.

---
*Verbatim excerpt from Miton's private documentation (Dec 2026), included in this chunk's `provenance/` folder as historical record. Internal references may not resolve in this repository.*
