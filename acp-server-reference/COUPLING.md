# ACP server coupling map

`acpServer.ts` (568 lines) implements Miton's Agent Client Protocol
server for its CLI. It is reference-only in this shelf because nearly
every import is a Miton-internal seam. This map is the extraction
recipe, for whoever wants to un-weld it.

## Import seams (what must be replaced)

| Import | Role in the server | Replacement guidance |
|---|---|---|
| `@agentclientprotocol/sdk` | ACP wire protocol types/handlers | Keep — the actual standard surface |
| `@miton/sdk`, `@miton/sdk/node` | `createNodeProjectHost`, `NodeProjectHost` | Project-host abstraction (sessions/files/git for the editor); implement against your own host or stub |
| `@miton/tempest` (`AgentEvent`) | Agent event stream types | Map to your runtime's event types |
| `@miton/shared` (`LLMProvider`) | Provider interface | Your provider abstraction |
| `./policyBundle` (`CLI_POLICY_RULES`) | Tool-permission policy rules | Must be re-authored for your policy model — do not copy blindly |
| `./cliForge` (`createCliBeforeStream`) | Pre-stream hook (prompt/context shaping) | Optional seam; stub to no-op first |
| `./cliPromptContext` | Project prompt context assembly | Replace with your instruction loading |
| `../tui/cliSystemPrompt` | System prompt construction | Your prompt stack |
| `./projectInstructions` | AGENTS.md/instruction discovery | Standard loaders exist; adapt |
| `./providerConfig` (`policyRulesDir`, `workflowStateDir`) | CLI state/config dirs | Your config-dir resolution |
| `./resolveProvider` (`resolveHeadlessProvider`) | Provider resolution for headless runs | Your routing |
| `./version` (`CLI_VERSION`) | Version stamp | Trivial |

## Suggested un-welding order

1. Stub `NodeProjectHost` with an in-memory/file-backed implementation
   satisfying the same interface — this is the biggest seam.
2. Replace event/provider types with your runtime's equivalents.
3. Drop `cliForge`/`cliPromptContext` hooks; reintroduce one at a time.
4. Only then re-author `CLI_POLICY_RULES` for your permission model
   and threat model. Policy copied without understanding is how
   agents get surprising permissions.

## What transfers unchanged

The ACP handler structure itself (session lifecycle, tool-call
translation, permission request flow) — read for shape, not to copy
imports. Extracted Dec 2026 from Miton `ddcf1a3`; reference only.
