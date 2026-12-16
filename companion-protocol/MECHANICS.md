# Companion protocol mechanics (spec summary)

## Contract core

- `contract.ts` — wire types (`CompanionSnapshot`, projected
  resources, wake payloads, relay grant claims) + frozen
  `COMPANION_LIMITS` (see DESIGN.md for values).
- `projection.ts` — host state → companion summaries
  (`CompanionProjectSummary`, `CompanionSessionSummary`,
  `CompanionMessageSummary`, activity steps, display preferences).
- `deltas.ts` — `computeSnapshotDelta` / `applySnapshotDelta`:
  incremental sync between two snapshots of the same projection.

## Session & transport seam

| Module | Role |
|---|---|
| `session.ts`, `framing.ts` | Frame encode/decode within `encryptedFrameBytes` bounds |
| `noise.ts` | libp2p Noise components (external deps; see DESIGN.md) |
| `pairing.ts`, `pairingBundle.ts`, `jwk.ts` | Device pairing (120s lifetime, 5 manual attempts, ≤3 devices) + key formats |
| `relayGrant.ts`, `relayRenewal.ts`, `hostTunnel.ts`, `pushOrigin.ts`, `transportPlan.ts` | Relay/tunnel transport planning and grants |
| `replay.ts`, `idempotency.ts` | Replay window (4,096) + idempotent command application |
| `wake.ts` | Wake payloads for push-initiated resync |
| `devices.ts`, `streamReveal.ts` | Device registry; incremental text reveal for streaming |

## Application surface

`planApproval.ts` / `planReview.ts` / `planExecution.ts` (plan actions
from the companion), `actionPermissions.ts` / `actionTarget.ts`
(what a paired device may do), `entitlement.ts`, `hostedUsage.ts` /
`relayUsage.ts` (service metering), `attachments.ts` (size-capped
inline/hosted attachments), `activitySummary.ts`, `ui.ts`,
`projectNavigation.ts`, `protocolSkew.ts`, `validation.ts`,
`fetchTimeout.ts`.

## Invariants & failure behaviour

- Every inbound frame is size-checked against limits before parsing;
  oversize = reject, never truncate-and-continue.
- Delta application is idempotent within the replay window; snapshot
  resync is always a valid fallback for a desynced companion.
- Command rate limits (burst/sustained) reject excess with the
  protocol's own errors — hosts must not silently queue beyond them.

## Extraction notes

Copied verbatim from `packages/companion/src/` (34 source files).
Not test-run at extraction (libp2p deps absent from the shelf
verification root): install the three libp2p packages named in
DESIGN.md and run the included `*.test.ts` files before trusting the
transport pieces. The projection/delta core has no external deps
beyond the contract itself.
