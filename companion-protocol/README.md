# Companion sync protocol: snapshot + delta projection over any transport

**Copy this if:** A companion or mobile client needs to show and steer host sessions over flaky transports, with snapshot resync and bounded frames.

**Keywords:** sync protocol, snapshot delta, offline-first sync, libp2p, typescript

the original project's companion protocol and projection layer (34 source files, zero
internal dependencies): a transport-independent model for projecting
state between a host app and companion clients, originally built for a
mobile companion.

## Honest limits

- **Snapshot, not verified standalone at extraction time.** The original
  package depends on libp2p libraries (`@chainsafe/libp2p-noise`,
  `@libp2p/crypto`, `@libp2p/peer-id`) for its transport pieces; those
  are not installed by the shelf's verification root. The projection
  core is the stealable part; budget time to re-home the transport.
- The protocol is documented by the code itself — there is no separate
  spec. Read `types`/`projection` first.

Dec 2026 snapshot, unmaintained.
MIT — see `../LICENSE`.
