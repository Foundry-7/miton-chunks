# Catalogue client design

## Problem

A multi-provider CLI needs model facts (context windows, output
limits, prices, capabilities, reasoning options) for hundreds of
models across dozens of providers. Hand-maintained tables rot weekly;
the desktop app can't be a dependency of the standalone CLI; and an
offline tool still has to work offline.

## Decisions

- **One live source, three fallbacks.** Resolution order:
  1. live fetch of the signed facts feed / models.dev catalogue,
  2. last-known-good cache (24h TTL under the CLI state dir),
  3. vendored snapshot bundled with the tool.
  A network failure degrades facts' freshness, never availability.
- **Facts are decoded defensively.** `parseModelReasoningOptions`
  validates by *shape* (ADR-0330 open vocabulary): a new reasoning
  level name survives decode instead of failing a closed-union check.
  Malformed rows are skipped, not fatal to the whole catalogue.
- **Display names are a separate concern.** `publicModelName` /
  `usageMultiplierFromName` (vendored `modelNames.ts`) implement the
  rule that users see resolved display names (with provider prefix and
  `(Free)` suffix), never raw routing ids — enforced elsewhere by
  lint, decoded here.
- **Signature verification where a feed exists.**
  `verifyCatalogueFactsSignature` guards the facts bundle; the seed
  snapshot is trusted by provenance instead (it shipped in the binary).

## Alternatives rejected

- *Hand-curated model table* — the original sin this design exists to avoid.
- *Always-live only* — offline CLI use breaks; cache+seed are the product.
- *Desktop-owned catalogue* — violates standalone-first; the CLI must
  resolve facts without the app.

## Dated assumptions

Seed snapshot is Dec 2026 models.dev data (~154 providers). The facts
feed URL (`CATALOGUE_FACTS_URL`) is the author's example.com endpoint —
point it at models.dev or your own feed. Full rationale in
`provenance/` (ADR-0230 display names, 0256 reasoning ladder, 0293
BYOK-only, 0330 structural catch-up; `providers.md`).
