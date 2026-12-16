# Agent Client Protocol (ACP) server: reference implementation (coupled)

**Copy this if:** You are wiring an editor to a coding agent over ACP and want a worked server shape to learn from.

**Keywords:** acp, agent client protocol, editor integration, agent protocol, typescript

`acpServer.ts` is the original project's Agent Client Protocol server for its CLI
(568 lines, Dec 2026). It is included **as reference only**: unlike the
other chunks here it is deeply coupled to the original project internals
(`@miton/sdk`, `@miton/tempest`, provider resolution, prompt context,
CLI forge modules), and extracting a runnable standalone server would
have taken longer than the salvage budget allowed.

## Why include it anyway

ACP implementations are scarce, and this file shows the shape of one
wired to a real multi-provider CLI: session lifecycle, tool-call
translation, and permission flow against `@agentclientprotocol/sdk`.
Read it to steal the structure; expect to reimplement the host seams.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
