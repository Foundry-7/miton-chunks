# Reference material

**Copy this if:** You want worked examples (confinement design, UI specimens, eval corpora) rather than libraries.

**Keywords:** sandboxing, seatbelt, landlock, appcontainer, ui specimens, eval corpora

Not libraries — worked examples to learn from:

- `confinement.md` — shell-confinement design notes (3-OS sandboxing
  for agent commands), no code.
- `specimens/` — the original project Signature UI specimen pages (self-contained
  HTML): `chat-loop-specimen.html`, `signature-surfaces-specimen.html`.
  Useful as Tauri/WebView UI reference; the original project branding throughout.
- `eval-corpora/` — deterministic eval corpora from the original project's eval
  runner (latency, mixed-harness, inline-completion accept-rate and
  keystroke corpora) as JSON data. Format is the original project's; steal the cases.
- `dashboard-fixture/` — the model-dashboard specimen components
  (`ModelDashboardSpecimen.tsx`, `modelDashboardSpecimenMain.tsx`)
  verbatim from the original project's desktop test fixtures. Reference only: they
  import the desktop app's component/store tree and do not compile
  standalone here. The pure logic behind the dashboard that *is*
  extracted lives in `../matchmaker/`.

Extracted Dec 2026 (Dec 2026 snapshot), unmaintained snapshots.
MIT — see `../LICENSE`.
