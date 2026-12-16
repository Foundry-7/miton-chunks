#!/usr/bin/env node
/**
 * release-config.mjs — generate and validate the desktop's development and
 * packaged Tauri configurations (pre-beta Step 49.2).
 *
 * Before this script, `apps/desktop/src-tauri/tauri.conf.json` was the only
 * configuration: it enabled webview devtools (`PBR-003`) and carried the
 * literal updater key `Miton-Updater-Key-Not-Yet-Provisioned` next to a live
 * update endpoint (`PBR-002`). One file served development and release, so
 * there was no point at which a release-only setting could be asserted.
 *
 * The split this script owns:
 *
 *   - `apps/desktop/src-tauri/tauri.conf.json` is the **production baseline**.
 *     Devtools are off and `plugins.updater.pubkey` is the empty string, which
 *     the Rust side (`src/release.rs`) reads as "unprovisioned" and responds to
 *     by not registering the updater plugin at all.
 *   - `apps/desktop/src-tauri/tauri.dev.conf.json` is the **development
 *     overlay**, generated from the baseline and committed. `--profile
 *     development --check` fails when it has drifted, so the two cannot
 *     disagree by hand.
 *   - The **packaged configuration** is generated at release time from the
 *     baseline plus the provisioned updater key, and is never committed.
 *
 * Every input to the packaged profile is validated before it is written. A
 * missing key, a placeholder key, a key that is not a minisign public key, an
 * unknown channel or an endpoint that does not match the channel exits
 * non-zero. There is no default and no fallback: the packaging step either
 * gets a configuration that can verify an update, or it gets nothing.
 *
 * Usage:
 *   node scripts/release-config.mjs --profile development [--check]
 *   node scripts/release-config.mjs --profile release [--out <path>]
 *
 * Packaged-profile environment:
 *   MITON_UPDATER_PUBKEY    (required) base64 minisign public key
 *   MITON_RELEASE_CHANNEL   (required) `stable` or `beta`
 *   MITON_UPDATER_ENDPOINT  (optional) overrides the default channel endpoint
 *
 * ### Related
 * - `apps/desktop/src-tauri/src/release.rs` — the runtime counterpart; the two
 *   agree on what a provisioned key is, and `release-config.test.mjs` pins the
 *   shared rules.
 * - `scripts/lint-release-placeholders.mjs` — refuses a placeholder in the
 *   committed baseline and in a packaged configuration.
 * - `.github/workflows/release.yml` — calls this before `tauri-action`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fleet from '../ops/fleet.json' with { type: 'json' };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const BASE_CONFIG_PATH = 'apps/desktop/src-tauri/tauri.conf.json';
export const DEV_CONFIG_PATH = 'apps/desktop/src-tauri/tauri.dev.conf.json';
export const RELEASE_CONFIG_PATH = 'apps/desktop/src-tauri/tauri.release.conf.json';

/** The `PBR-002` placeholder. Named so the rejection is greppable. */
export const UPDATER_PLACEHOLDER_KEY = 'Miton-Updater-Key-Not-Yet-Provisioned';

/** Channels a packaged build may declare. An unknown channel is refused. */
export const RELEASE_CHANNELS = Object.freeze(['stable', 'beta', 'canary']);

/** The only host the updater may be pointed at. */
export const UPDATER_HOST = fleet.releases.host;

/** Minisign public key payload: 2-byte algorithm + 8-byte key id + 32-byte Ed25519 key. */
const MINISIGN_PUBLIC_KEY_LEN = 42;

export class ReleaseConfigError extends Error {}

/**
 * Validate a Tauri updater public key.
 *
 * Mirrors `classify_updater_key` in `apps/desktop/src-tauri/src/release.rs`:
 * the value is the base64 encoding of a minisign public key file, whose last
 * non-comment line decodes to 42 bytes beginning with the ASCII bytes `Ed`.
 *
 * @param {unknown} pubkey
 * @returns {string} the validated key, trimmed
 */
export function validateUpdaterPublicKey(pubkey) {
  if (typeof pubkey !== 'string' || pubkey.trim() === '') {
    throw new ReleaseConfigError(
      'updater public key is empty. Set MITON_UPDATER_PUBKEY to the key printed by `tauri signer generate`.',
    );
  }
  const trimmed = pubkey.trim();
  if (trimmed === UPDATER_PLACEHOLDER_KEY) {
    throw new ReleaseConfigError(
      `updater public key is the ${UPDATER_PLACEHOLDER_KEY} placeholder (PBR-002). A packaged build must carry the real key from the release-signing pipeline.`,
    );
  }
  let text;
  try {
    text = Buffer.from(trimmed, 'base64').toString('utf8');
  } catch {
    throw new ReleaseConfigError('updater public key is not valid base64.');
  }
  const payload = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('untrusted comment:'))
    .pop();
  if (!payload) {
    throw new ReleaseConfigError(
      'updater public key decodes to no payload line. Expected an `untrusted comment:` line followed by the key.',
    );
  }
  const bytes = Buffer.from(payload, 'base64');
  if (bytes.length !== MINISIGN_PUBLIC_KEY_LEN || bytes.subarray(0, 2).toString('ascii') !== 'Ed') {
    throw new ReleaseConfigError(
      `updater public key is not a minisign public key (decoded ${bytes.length} bytes, expected ${MINISIGN_PUBLIC_KEY_LEN} beginning "Ed").`,
    );
  }
  return trimmed;
}

/**
 * @param {unknown} channel
 * @returns {'stable' | 'beta'}
 */
export function validateChannel(channel) {
  if (typeof channel !== 'string' || !RELEASE_CHANNELS.includes(channel)) {
    throw new ReleaseConfigError(
      `release channel ${JSON.stringify(channel)} is not one of ${RELEASE_CHANNELS.join(', ')}. The channel is never defaulted — a build declares the feed it accepts.`,
    );
  }
  return /** @type {'stable' | 'beta'} */ (channel);
}

/**
 * @param {'stable' | 'beta'} channel
 * @param {unknown} endpoint
 * @returns {string}
 */
export function validateEndpoint(channel, endpoint) {
  const fallback = `https://${UPDATER_HOST}/${channel}/latest.json`;
  if (endpoint === undefined || endpoint === null || endpoint === '') return fallback;
  if (typeof endpoint !== 'string') {
    throw new ReleaseConfigError('updater endpoint must be a string.');
  }
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ReleaseConfigError(`updater endpoint ${endpoint} is not a URL.`);
  }
  if (url.protocol !== 'https:') {
    throw new ReleaseConfigError(
      `updater endpoint ${endpoint} is not https. An update feed is fetched before any signature is checked.`,
    );
  }
  if (url.hostname !== UPDATER_HOST) {
    throw new ReleaseConfigError(`updater endpoint host ${url.hostname} is not ${UPDATER_HOST}.`);
  }
  if (!url.pathname.startsWith(`/${channel}/`)) {
    throw new ReleaseConfigError(
      `updater endpoint ${endpoint} does not serve the ${channel} channel. Channel and feed must agree, or a build silently follows another channel's releases.`,
    );
  }
  return endpoint;
}

/**
 * Read and structurally validate the production baseline.
 *
 * @param {string} [root]
 * @returns {Record<string, unknown>}
 */
export function readBaseConfig(root = ROOT) {
  const path = join(root, BASE_CONFIG_PATH);
  const config = JSON.parse(readFileSync(path, 'utf8'));
  assertBaseline(config);
  return config;
}

/**
 * The Windows Installer `ProductVersion` for a release (WP-15). MSI versions
 * are `major.minor.build` with major/minor ≤ 255 and build ≤ 65535, so the
 * calendar release `YYYY.M.D-beta.N` encodes as `(YYYY-2000).M.(D*100+N)` —
 * `2026.11.8-beta.1` → `26.11.801`. Only beta releases have an agreed
 * encoding; anything else throws so a new channel has to define one.
 *
 * @param {unknown} version
 * @returns {string}
 */
export function wixVersionFor(version) {
  const match =
    typeof version === 'string'
      ? /^(\d{4})\.(\d{1,2})\.(\d{1,2})-beta\.([1-9]\d?)$/.exec(version)
      : null;
  if (!match) {
    throw new ReleaseConfigError(
      `No WiX version encoding for ${JSON.stringify(version)}; expected YYYY.M.D-beta.N with N ≤ 99.`,
    );
  }
  const [, year, month, day, sequence] = match.map(Number);
  if (year < 2000 || year > 2255) {
    throw new ReleaseConfigError(`WiX major version is out of range for ${version}.`);
  }
  return `${year - 2000}.${month}.${day * 100 + sequence}`;
}

/**
 * The invariants the committed baseline must hold. These are the settings a
 * packaged build inherits, so they are asserted here rather than trusted.
 *
 * @param {Record<string, unknown>} config
 */
export function assertBaseline(config) {
  const windows = config?.app?.windows;
  if (!Array.isArray(windows) || windows.length === 0) {
    throw new ReleaseConfigError(`${BASE_CONFIG_PATH} declares no windows.`);
  }
  for (const window of windows) {
    // Tauri's runtime default is `devtools.unwrap_or(true)` — omitting the key
    // enables the inspector. The baseline must therefore say `false` out loud.
    if (window.devtools !== false) {
      throw new ReleaseConfigError(
        `${BASE_CONFIG_PATH} window ${JSON.stringify(window.label ?? window.title ?? '')} must set "devtools": false explicitly (PBR-003); Tauri defaults an omitted value to true.`,
      );
    }
  }
  const pubkey = config?.plugins?.updater?.pubkey;
  if (pubkey !== '') {
    throw new ReleaseConfigError(
      `${BASE_CONFIG_PATH} must carry an empty plugins.updater.pubkey (PBR-002). The provisioned key belongs to the packaged configuration this script generates, not to source control.`,
    );
  }
  validateChannel(config?.plugins?.updater?.channel);
  const wixVersion = config?.bundle?.windows?.wix?.version;
  const expectedWixVersion = wixVersionFor(config?.version);
  if (wixVersion !== expectedWixVersion) {
    throw new ReleaseConfigError(
      `${BASE_CONFIG_PATH} bundle.windows.wix.version must be ${expectedWixVersion}, derived from version ${config.version}; found ${JSON.stringify(wixVersion)}.`,
    );
  }
}

/**
 * The development overlay: the baseline with the webview inspector turned on.
 * Generated rather than hand-written so it cannot drift from the baseline it
 * overlays — Tauri replaces arrays wholesale when merging a `--config` file,
 * so the window array has to be restated in full.
 *
 * @param {Record<string, unknown>} base
 * @returns {Record<string, unknown>}
 */
export function buildDevelopmentConfig(base) {
  // Tauri's `Config` is `deny_unknown_fields`, so the generated files carry no
  // comment key. Their provenance lives in this script and in the `--check`
  // guard that keeps the committed overlay honest.
  return {
    app: {
      windows: base.app.windows.map((window) => ({ ...window, devtools: true })),
    },
  };
}

/**
 * The packaged configuration: the baseline plus a provisioned updater.
 *
 * @param {Record<string, unknown>} base
 * @param {{ pubkey: unknown; channel: unknown; endpoint?: unknown }} inputs
 * @returns {Record<string, unknown>}
 */
export function buildReleaseConfig(base, inputs) {
  const channel = validateChannel(inputs.channel);
  const pubkey = validateUpdaterPublicKey(inputs.pubkey);
  const endpoint = validateEndpoint(channel, inputs.endpoint);
  const config = {
    app: {
      windows: base.app.windows.map((window) => ({ ...window, devtools: false })),
    },
    plugins: {
      ...base.plugins,
      updater: {
        ...base.plugins.updater,
        endpoints: [endpoint],
        pubkey,
        channel,
      },
    },
  };
  assertPackaged(config);
  return config;
}

/**
 * Post-conditions on a packaged configuration. Runs on the generated object,
 * so a future edit to the builder cannot reintroduce either P0.
 *
 * @param {Record<string, unknown>} config
 */
export function assertPackaged(config) {
  const serialised = JSON.stringify(config);
  if (serialised.includes(UPDATER_PLACEHOLDER_KEY)) {
    throw new ReleaseConfigError(
      `packaged configuration contains the ${UPDATER_PLACEHOLDER_KEY} placeholder (PBR-002).`,
    );
  }
  for (const window of config.app.windows) {
    if (window.devtools !== false) {
      throw new ReleaseConfigError('packaged configuration enables webview devtools (PBR-003).');
    }
  }
  validateUpdaterPublicKey(config.plugins.updater.pubkey);
  const channel = validateChannel(config.plugins.updater.channel);
  const endpoints = config.plugins.updater.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length !== 1) {
    throw new ReleaseConfigError(
      'packaged configuration must declare exactly one updater endpoint.',
    );
  }
  validateEndpoint(channel, endpoints[0]);
}

function serialise(config) {
  return `${JSON.stringify(config, null, 2)}\n`;
}

function main(argv, env, root = ROOT) {
  const profileIndex = argv.indexOf('--profile');
  const profile = profileIndex === -1 ? undefined : argv[profileIndex + 1];
  const check = argv.includes('--check');
  const outIndex = argv.indexOf('--out');
  const out = outIndex === -1 ? undefined : argv[outIndex + 1];

  if (profile !== 'development' && profile !== 'release') {
    throw new ReleaseConfigError(
      'usage: release-config.mjs --profile <development|release> [--check] [--out <path>]',
    );
  }

  const base = readBaseConfig(root);

  if (profile === 'development') {
    const generated = serialise(buildDevelopmentConfig(base));
    const target = resolve(root, out ?? DEV_CONFIG_PATH);
    if (check) {
      let existing = '';
      try {
        existing = readFileSync(target, 'utf8');
      } catch {
        throw new ReleaseConfigError(
          `${out ?? DEV_CONFIG_PATH} is missing. Run \`pnpm release:config:dev\` to generate it.`,
        );
      }
      if (existing !== generated) {
        throw new ReleaseConfigError(
          `${out ?? DEV_CONFIG_PATH} has drifted from the baseline. Run \`pnpm release:config:dev\` to regenerate it.`,
        );
      }
      console.log(`  ✓ ${out ?? DEV_CONFIG_PATH} matches the production baseline`);
      return;
    }
    writeFileSync(target, generated);
    console.log(`  ✓ wrote ${out ?? DEV_CONFIG_PATH}`);
    return;
  }

  const config = buildReleaseConfig(base, {
    pubkey: env.MITON_UPDATER_PUBKEY,
    channel: env.MITON_RELEASE_CHANNEL,
    endpoint: env.MITON_UPDATER_ENDPOINT,
  });
  const target = resolve(root, out ?? RELEASE_CONFIG_PATH);
  writeFileSync(target, serialise(config));
  console.log(
    `  ✓ wrote ${out ?? RELEASE_CONFIG_PATH} (channel ${config.plugins.updater.channel}, updater provisioned)`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (error) {
    if (error instanceof ReleaseConfigError) {
      console.error(`\n  ✖ release configuration refused\n    ${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

export { main };
