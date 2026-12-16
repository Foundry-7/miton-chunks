# Matchmaker mechanics

## Module map

| File | Responsibility |
|---|---|
| `modelLabs.ts` | Family→lab resolution (longest prefix), vendored logo ids |
| `machineFingerprint.ts` | Hardware profile → stable local fingerprint string |
| `recommendationFilters.ts` | Pure filter predicates over scored candidate rows (`RecommendationRowData`) |
| `types.ts` | Install-audit row types (`MatchmakerInstallAuditRow`) |
| `shared-types.ts` | Extracted `@miton/providers` types: `LocalModelCandidate`, `ScoreResult`, `LocalAdapterKind`, `HardwareProfile` |
| `../../public/provider-logos/*.svg` | 189 vendored provider logo assets (shelf root `public/`) |

## Invariants & failure behaviour

- Unknown family → `undefined` lab (no logo), never a guessed lab.
- A lab name is only returned with a logo id when that SVG is vendored
  (test enforces for every entry).
- Fingerprint is deterministic for equal hardware profiles and
  tolerant of missing navigator/platform fields (`unknown`).

## Host seams

You supply: candidate lists + scores (from `../auto-routing` or your
own scorer), hardware profiles, and logo assets for any new labs.

## Tests & extraction notes

Included tests pass (`vitest run matchmaker`, 40 tests) from the
shelf root — the logo test resolves `public/provider-logos/` against
the process cwd, so run from the repo root or copy `public/` beside
the folder. Extraction: files copied verbatim from
`apps/desktop/src/lib/matchmaker/`; the four `@miton/providers` types
vendored into `shared-types.ts`; logo assets copied from the desktop
app's public folder (1.7 MB of SVGs — provider brand marks, retained
as functional assets).
