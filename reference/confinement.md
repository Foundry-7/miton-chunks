# Shell confinement — reference notes (no code included)

the original project's desktop ran agent shell commands under OS confinement across
three platforms: macOS Seatbelt profiles, Windows AppContainer/ACLs,
and Linux sandboxing, with a launcher + scratch-directory design and
denied-external-writes tests. The implementation lives inside a large
Rust execution kernel (tens of thousands of lines, heavily coupled),
so — per this shelf's rules — it is **documented here as reference,
not extracted as code**.

## Stealable lessons

- **Confine by construction, not by prompt.** The kernel admitted,
  authorised, sequenced, and could cancel/recover executions; tools
  never got raw shell access to the host.
- **Scratch is a first-class concept.** Runs got isolated scratch
  areas; cleanup and lifetime (child reaping after identity checks)
  were part of the confinement contract, not an afterthought.
- **Windows is the hard case.** AppContainer + ACL work dominated the
  effort; budget for it separately from macOS/Linux.
- **Acceptance is the expensive part.** Source-complete was reached
  long before packaged, per-OS confinement evidence (denied writes,
  child lifetime, Stop behaviour, unavailable-backend fallbacks) —
  plan the evidence runs, not just the launchers.

If you need the code itself, read it as a worked example in situ —
and get your own security review before copying sandbox code into
anything that runs untrusted prompts.

## Mechanics (module map of the original)

The original lived in `shell_confinement/` (Rust) inside a much larger
execution kernel. Modules and roles:

| Module | Role |
|---|---|
| `mod.rs` | Confinement entry point / backend selection |
| `launcher.rs` | Process launch under the selected backend; child lifetime management |
| `scratch.rs` | Per-run scratch directory lifecycle (create, bound, reap) |
| `preference.rs` | User preference surface (confinement on/off per run kind) |
| `macos_seatbelt.rs` | macOS Seatbelt profile generation/enforcement |
| `linux_landlock.rs` | Linux Landlock ruleset application |
| `windows_acl.rs` | Windows ACL hardening for scratch/work dirs |
| `windows_appcontainer.rs` | Windows AppContainer capability/token setup |

Lifecycle: kernel admits a command → launcher builds the backend
profile (paths from scratch + worktree roots) → child spawns confined
→ kernel reaps by process identity (started-time checks on Windows)
→ scratch reaped with the run. Unavailable backend = explicit
degraded/error behaviour, never silent unconfined execution (that
fallback choice is itself a security decision — copy it consciously).

Acceptance evidence the original project still owed at freeze time: packaged
per-OS runs proving denied external writes, child lifetime, Stop
behaviour, and unavailable-backend behaviour. Any reimplementation
should budget for that matrix, not just the launchers.

Full decision context: `provenance/0269-*.md` and `0342-*.md`
(Rust execution authority). Reference only — get a security review
before reusing sandbox code with untrusted prompts.

Written Dec 2026 from the original project's shell-confinement design. Reference only.
