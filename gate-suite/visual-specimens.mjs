/**
 * Visual sentinel cell registry — the single list of what "visual verification
 * ran" means, shared by the Playwright path and the internal (native-tool)
 * path.
 *
 * Derived evidence only (DESIGN_AUTHORITY.md §1 / ADR-0194): the authority for
 * this matrix is the committed baseline PNGs under
 * `packages/e2e/tests/visual/__snapshots__/`. This module transcribes the cells
 * those baselines already freeze — it does not invent axes, themes, viewports
 * or surfaces, and `visual-specimens.test.mjs` fails if it drifts from the
 * baseline set in either direction.
 *
 * Two drivers, because the two halves of the matrix are reached differently:
 *
 *   `specimen`  — a static Vite entry (`apps/desktop/*-specimen.html`) that
 *                 renders one surface from a `?state=` query. Navigate, size
 *                 the viewport, screenshot. Any agent with a native browser
 *                 tool reproduces this exactly.
 *   `live-app`  — the real app shell, reached by seeding onboarding-complete
 *                 `localStorage` (see `signature-ui-audit-harness.mjs`) and
 *                 then driving a few real affordances. Also reachable with
 *                 native tools, but it is a scripted flow, not one navigation.
 */

/** Themes the frozen baselines cover. */
export const VISUAL_THEMES = Object.freeze(['daylight', 'midnight']);

/** The `foundation-freeze` specimen entry every `specimen`-driver cell uses. */
export const FOUNDATION_FREEZE_SPECIMEN = '/foundation-freeze-specimen.html';

/**
 * `specimen`-driver cells: `[state, theme, width, height]`.
 * Transcribed from `__snapshots__/foundation-freeze--<state>--<theme>--<w>x<h>.png`.
 */
const SPECIMEN_CELLS = Object.freeze([
  ['classifier-settings', 'midnight', 1024, 768],
  ['downshift-settings', 'daylight', 1024, 768],
  ['matchmaker', 'midnight', 1024, 1100],
  ['matchmaker-empty', 'daylight', 1024, 900],
  ['matchmaker-install-queued', 'midnight', 1024, 1100],
  ['roster-badges', 'midnight', 1024, 768],
  ['roster-truncation-popover', 'daylight', 1024, 768],
  ['routing-fusion', 'daylight', 1024, 1100],
  ['statusbar', 'daylight', 1440, 900],
  ['truncation-settings', 'midnight', 1024, 900],
]);

/**
 * `live-app`-driver cells. `steps` are the real affordances the Playwright
 * sentinel drives (`tests/visual/signature-ui.spec.ts`), written out so the
 * native path performs the same sequence rather than guessing at it.
 */
const LIVE_APP_CELLS = Object.freeze([
  {
    cell: 'chat-shell',
    theme: 'daylight',
    width: 1440,
    height: 900,
    steps: Object.freeze(['Land on the default chat shell — no surface switch, no new session.']),
  },
  {
    cell: 'settings-frame',
    theme: 'midnight',
    width: 800,
    height: 600,
    steps: Object.freeze([
      'Click the Settings button in the shell.',
      'Wait for the Settings category nav to be visible.',
    ]),
  },
  {
    cell: 'code-empty',
    theme: 'daylight',
    width: 800,
    height: 600,
    steps: Object.freeze(['Switch to the "project" surface (view switcher reads "Code").']),
  },
  {
    cell: 'workflow-empty',
    theme: 'midnight',
    width: 1440,
    height: 900,
    steps: Object.freeze(['Switch to the "workflow" surface (view switcher reads "Automation").']),
  },
  {
    cell: 'command-palette',
    theme: 'daylight',
    width: 1024,
    height: 768,
    steps: Object.freeze([
      'Press Meta+k.',
      'Wait for the dialog named "Command palette" to be visible.',
    ]),
  },
]);

/**
 * Transient chrome that races a capture on both paths. The Playwright
 * sentinels wait these out (`settleVisualState`); the native path must too, or
 * it captures a toast/coach-mark that the baseline does not contain.
 */
export const VISUAL_SETTLE_NOTES = Object.freeze([
  'Wait for any `[data-testid="toast"]` to detach (auto-dismisses after ~4s).',
  'Dismiss every `[role="dialog"][data-testid^="coach-mark-"]` via its "Got it" button.',
  'Wait for `document.fonts.ready`.',
  'Disable animation/transition durations and hide the caret before capturing.',
]);

/**
 * @typedef {object} VisualCell
 * @property {string} name Stable cell id; also the baseline filename stem.
 * @property {'specimen' | 'live-app'} driver How the cell is reached.
 * @property {'daylight' | 'midnight'} theme
 * @property {number} width
 * @property {number} height
 * @property {string} [url] Path to open, for `specimen` cells.
 * @property {string} [ready] Selector proving the specimen state mounted.
 * @property {readonly string[]} [steps] Affordances to drive, for `live-app` cells.
 */

/** @type {readonly VisualCell[]} */
export const VISUAL_CELLS = Object.freeze([
  ...SPECIMEN_CELLS.map(([state, theme, width, height]) => {
    const name = `foundation-freeze--${state}--${theme}--${width}x${height}`;
    return Object.freeze({
      name,
      driver: /** @type {const} */ ('specimen'),
      theme: /** @type {'daylight' | 'midnight'} */ (theme),
      width: Number(width),
      height: Number(height),
      url: `${FOUNDATION_FREEZE_SPECIMEN}?theme=${theme}&state=${state}`,
      ready: `[data-specimen-state="${state}"]`,
    });
  }),
  ...LIVE_APP_CELLS.map((spec) => {
    const name = `${spec.cell}--${spec.theme}--${spec.width}x${spec.height}`;
    return Object.freeze({
      name,
      driver: /** @type {const} */ ('live-app'),
      theme: /** @type {'daylight' | 'midnight'} */ (spec.theme),
      width: spec.width,
      height: spec.height,
      steps: spec.steps,
    });
  }),
]);

/** @type {ReadonlyMap<string, VisualCell>} */
export const VISUAL_CELLS_BY_NAME = new Map(VISUAL_CELLS.map((cell) => [cell.name, cell]));

/**
 * Host platforms a committed baseline set can be captured on — the values
 * Playwright's `{platform}` token can expand to (`process.platform`).
 *
 * Baselines are per-platform because Chromium rasterises text through the host
 * font stack: the same DOM at the same viewport produces different glyph
 * antialiasing (and different scrollbar metrics) on macOS than on Linux. A
 * single shared PNG therefore cannot pass on both, which is why re-rendering it
 * on one machine kept breaking the gate on the other.
 */
export const VISUAL_BASELINE_PLATFORMS = Object.freeze(['darwin', 'linux', 'win32']);

/**
 * Baseline PNG filename for a cell on one platform. Must stay in lockstep with
 * `snapshotPathTemplate` in the Playwright visual configs.
 *
 * @param {string} cellName
 * @param {string} [platform] Defaults to the current host.
 */
export function baselineFileName(cellName, platform = process.platform) {
  return `${cellName}--${platform}.png`;
}

/**
 * Split a committed baseline filename back into its cell name and platform.
 * Returns `null` for a name that does not carry a recognised platform suffix —
 * which is how the contract test catches a pre-platform-split leftover.
 *
 * @param {string} fileName
 * @returns {{ cell: string; platform: string } | null}
 */
export function parseBaselineFileName(fileName) {
  const match = /^(.+)--([a-z0-9]+)\.png$/.exec(fileName);
  if (!match) return null;
  const [, cell, platform] = match;
  return VISUAL_BASELINE_PLATFORMS.includes(platform) ? { cell, platform } : null;
}

/**
 * Changed-path prefixes that map to a bounded set of cells. Only listed where
 * the attribution is unambiguous — a change under `components/matchmaker/`
 * cannot alter the workflow sentinel. Anything not listed here (shared
 * primitives, tokens, globals.css, stores, lib) falls back to the whole matrix,
 * because a token or primitive edit can move every cell.
 */
const CELL_ATTRIBUTION = Object.freeze([
  {
    prefix: 'apps/desktop/src/components/matchmaker/',
    cells: Object.freeze([
      'foundation-freeze--matchmaker--midnight--1024x1100',
      'foundation-freeze--matchmaker-empty--daylight--1024x900',
      'foundation-freeze--matchmaker-install-queued--midnight--1024x1100',
    ]),
  },
  {
    prefix: 'apps/desktop/src/components/roster/',
    cells: Object.freeze([
      'foundation-freeze--roster-badges--midnight--1024x768',
      'foundation-freeze--roster-truncation-popover--daylight--1024x768',
    ]),
  },
  {
    prefix: 'apps/desktop/src/components/workflow/',
    cells: Object.freeze(['workflow-empty--midnight--1440x900']),
  },
  {
    prefix: 'apps/desktop/src/components/settings/',
    cells: Object.freeze([
      'foundation-freeze--classifier-settings--midnight--1024x768',
      'foundation-freeze--downshift-settings--daylight--1024x768',
      'foundation-freeze--truncation-settings--midnight--1024x900',
      'settings-frame--midnight--800x600',
    ]),
  },
]);

/** Every cell name, in registry order. */
export function allVisualCellNames() {
  return VISUAL_CELLS.map((cell) => cell.name);
}

/**
 * Which cells a diff must cover.
 *
 * Conservative by construction: an unattributable UI path requires the whole
 * matrix, and `reason` says which rule fired so a narrowed run can never look
 * like a full one.
 *
 * @param {readonly string[]} changedPaths
 * @returns {{ cells: string[]; reason: 'attributed' | 'unattributable' | 'no-ui-paths' }}
 */
export function requiredVisualCells(changedPaths) {
  const uiPaths = changedPaths.filter((p) => p.startsWith('apps/desktop/'));
  if (uiPaths.length === 0) {
    return { cells: [], reason: 'no-ui-paths' };
  }

  /** @type {Set<string>} */
  const cells = new Set();
  for (const path of uiPaths) {
    const match = CELL_ATTRIBUTION.find((entry) => path.startsWith(entry.prefix));
    if (!match) {
      return { cells: allVisualCellNames(), reason: 'unattributable' };
    }
    for (const cell of match.cells) cells.add(cell);
  }
  // Preserve registry order so output is stable run to run.
  return {
    cells: allVisualCellNames().filter((name) => cells.has(name)),
    reason: 'attributed',
  };
}
