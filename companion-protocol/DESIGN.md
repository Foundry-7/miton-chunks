# Companion protocol design

## Problem

A phone/companion client needs to show and steer a desktop host's
sessions, plans, and tasks — over transports you don't control, with
devices that pair briefly, drop off, and reconnect days later. the original project
needed a protocol that is transport-independent (the same semantics
over libp2p/Noise, relay websockets, or a tunnel), snapshot-based
(resync is always possible), and bounded (every payload has a limit).

## Decisions

- **Snapshot + delta, never event-log-only.** The host projects state
  into a `CompanionSnapshot` (`contract.ts`/`projection.ts`); deltas
  (`deltas.ts`: `computeSnapshotDelta`/`applySnapshotDelta`) keep
  companions updated incrementally. A companion that missed everything
  resyncs from one snapshot — no log replay required for correctness.
- **Transport-independent by construction.** Zero `@miton/*` deps.
  Framing, Noise encryption, relay grants, and tunnel pieces are
  separable modules behind the contract types; the projection core
  never imports a transport.
- **Limits are protocol constants.** `COMPANION_LIMITS` freezes frame
  sizes (1 MiB encrypted), replay window (4,096), command rates
  (30/min burst, 300/hr sustained), pairing lifetime (120s, 5 manual
  attempts, max 3 devices). Limits are part of the wire contract —
  changing them is a protocol revision, not a tweak.
- **Version skew is expected.** `protocolSkew.ts` lets host and
  companion negotiate across versions; display preferences
  (text size/density) are projected data, not host state leaking.
- **Idempotency + replay windows.** Commands carry idempotency keys
  (`idempotency.ts`) and unacknowledged frames are bounded (128), so
  retries over flaky transports are safe and memory is capped.

## Alternatives rejected

- *Live-query API (client polls host endpoints)* — couples UI to
  transport availability; snapshots survive disconnects.
- *Full event sourcing* — replay cost and retention policy complexity
  for a companion surface.

## Dated assumptions / honesty

Dec 2026 snapshot. libp2p/Noise pieces (`noise.ts`, deps
`@chainsafe/libp2p-noise`, `@libp2p/crypto`, `@libp2p/peer-id`) were
**not installed or test-run at extraction** — re-verify versions
against current libp2p before use. Entitlement/relay modules encode
the original project's hosted-service model; strip or replace for your own service.
