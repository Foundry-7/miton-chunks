#!/usr/bin/env node
/**
 * Desktop release-matrix authority (pre-beta Step 51).
 *
 * The release workflow has two deliberately separate modes:
 *
 * - `unsigned-test` builds installable packages for all three desktop
 *   platforms, but cannot create or attach to a GitHub Release.
 * - `signed-tag` fails before any build unless every external signing input
 *   is present. The packages are collected and verified before a draft
 *   release is created; publication remains a human decision.
 *
 * This module validates source versions, refuses ambiguous signing state,
 * inventories every bundle with a SHA-256 digest, and merges the platform
 * inventories into the one artefact manifest consumed by publication.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UPDATER_HOST, wixVersionFor } from './release-config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const RELEASE_MODES = Object.freeze(['unsigned-test', 'signed-tag']);
export const RELEASE_PLATFORMS = Object.freeze(['macos', 'windows', 'linux']);
// The updater signature is mandatory for every signed tag: clients verify it
// before applying any update, so it is never optional.
export const UPDATER_SIGNING_INPUTS = Object.freeze([
  'MITON_UPDATER_PUBKEY',
  'MITON_RELEASE_CHANNEL',
  'TAURI_SIGNING_PRIVATE_KEY',
  'TAURI_SIGNING_PRIVATE_KEY_PASSWORD',
]);
// Operating-system signing (Developer ID plus notarisation, Authenticode). The
// beta channel may ship without these; the stable channel may not.
export const MACOS_SIGNING_INPUTS = Object.freeze([
  'APPLE_CERTIFICATE',
  'APPLE_CERTIFICATE_PASSWORD',
  'APPLE_SIGNING_IDENTITY',
  'APPLE_ID',
  'APPLE_PASSWORD',
  'APPLE_TEAM_ID',
  'KEYCHAIN_PASSWORD',
]);
export const WINDOWS_SIGNING_INPUTS = Object.freeze([
  'WINDOWS_CERTIFICATE',
  'WINDOWS_CERTIFICATE_PASSWORD',
]);
export const SIGNED_TAG_INPUTS = Object.freeze([
  ...UPDATER_SIGNING_INPUTS,
  ...MACOS_SIGNING_INPUTS,
  ...WINDOWS_SIGNING_INPUTS,
]);

export const PLATFORM_CONTRACTS = Object.freeze({
  macos: Object.freeze({
    architecture: 'universal',
    packages: Object.freeze([/\.dmg$/i]),
    updater: /\.app\.tar\.gz$/i,
    updaterKey: 'darwin-universal',
    signatureMechanisms: Object.freeze([
      'Developer ID',
      'Apple notarisation',
      'Tauri updater Ed25519',
    ]),
  }),
  windows: Object.freeze({
    architecture: 'x86_64',
    packages: Object.freeze([/\.msi$/i, /-setup\.exe$/i]),
    // Tauri 2 signs the installer itself (no .nsis.zip archive).
    updater: /-setup\.exe$/i,
    updaterKey: 'windows-x86_64',
    signatureMechanisms: Object.freeze(['Authenticode', 'Tauri updater Ed25519']),
  }),
  linux: Object.freeze({
    architecture: 'x86_64',
    packages: Object.freeze([/\.AppImage$/i, /\.deb$/i, /\.rpm$/i]),
    // Tauri 2 signs the AppImage itself (no .tar.gz archive).
    updater: /\.AppImage$/i,
    updaterKey: 'linux-x86_64',
    signatureMechanisms: Object.freeze(['Tauri updater Ed25519']),
  }),
});

export class ReleaseMatrixError extends Error {}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function cargoVersion(source) {
  const match = source.match(/^version\s*=\s*"([^"]+)"/m);
  if (!match) throw new ReleaseMatrixError('desktop Cargo.toml has no package version');
  return match[1];
}

function cargoLockVersion(source) {
  const match = source.match(/^\[\[package\]\]\r?\nname = "miton"\r?\nversion = "([^"]+)"/m);
  if (!match) throw new ReleaseMatrixError('desktop Cargo.lock has no miton package version');
  return match[1];
}

function plistString(source, key) {
  const match = source.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`));
  if (!match) throw new ReleaseMatrixError(`mobile Info.plist has no ${key}`);
  return match[1];
}

export function readSourceMetadata(root = ROOT) {
  const desktop = readJson(join(root, 'apps/desktop/package.json'));
  const tauri = readJson(join(root, 'apps/desktop/src-tauri/tauri.conf.json'));
  const cargo = readFileSync(join(root, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8');
  const cargoLock = readFileSync(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8');
  const cli = readJson(join(root, 'apps/cli/package.json'));
  const mobile = readJson(join(root, 'apps/mobile/package.json'));
  const expo = readJson(join(root, 'apps/mobile/app.json')).expo;
  const mobilePlist = readFileSync(join(root, 'apps/mobile/ios/Miton/Info.plist'), 'utf8');
  const mobileProject = readFileSync(
    join(root, 'apps/mobile/ios/Miton.xcodeproj/project.pbxproj'),
    'utf8',
  );
  const companion = readJson(join(root, 'apps/companion-web/package.json'));
  const companionLock = readJson(join(root, 'apps/companion-web/package-lock.json'));
  const releaseContract = readJson(join(root, 'release/beta.json'));
  return {
    version: tauri.version,
    releaseContract,
    versions: {
      desktop: desktop.version,
      tauri: tauri.version,
      cargo: cargoVersion(cargo),
      cargoLock: cargoLockVersion(cargoLock),
      cli: cli.version,
      mobile: mobile.version,
      companion: companion.version,
      companionLock: companionLock.version,
      companionLockRoot: companionLock.packages?.['']?.version,
    },
    mobileStore: {
      version: expo.version,
      iosVersion: plistString(mobilePlist, 'CFBundleShortVersionString'),
      iosBuildNumber: expo.ios?.buildNumber,
      iosPlistBuildNumber: plistString(mobilePlist, 'CFBundleVersion'),
      iosProjectVersions: [...mobileProject.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map(
        (match) => match[1],
      ),
      iosProjectBuildNumbers: [
        ...mobileProject.matchAll(/CURRENT_PROJECT_VERSION = ([^;]+);/g),
      ].map((match) => match[1]),
      androidVersionCode: expo.android?.versionCode,
    },
    productName: tauri.productName,
    identifier: tauri.identifier,
    updaterChannel: tauri.plugins?.updater?.channel,
    updaterEndpoints: tauri.plugins?.updater?.endpoints,
    updaterArtifacts: tauri.bundle?.createUpdaterArtifacts,
    wixVersion: tauri.bundle?.windows?.wix?.version,
  };
}

export function validateSourceMetadata(metadata, tag = '') {
  const versions = Object.values(metadata.versions);
  if (versions.some((value) => typeof value !== 'string' || value === '')) {
    throw new ReleaseMatrixError('app, package and updater versions must all be declared');
  }
  if (new Set(versions).size !== 1) {
    throw new ReleaseMatrixError(
      `release version mismatch: ${Object.entries(metadata.versions)
        .map(([name, version]) => `${name}=${version}`)
        .join(', ')}`,
    );
  }
  const betaVersion = /^(\d{4})\.(\d{1,2})\.(\d{1,2})-beta\.([1-9]\d*)$/.exec(metadata.version);
  if (!betaVersion) {
    throw new ReleaseMatrixError('beta release version must use YYYY.M.D-beta.N');
  }
  if (metadata.releaseContract?.releaseId !== metadata.version) {
    throw new ReleaseMatrixError(
      'beta release contract and distributable client versions do not match',
    );
  }
  let expectedWixVersion;
  try {
    expectedWixVersion = wixVersionFor(metadata.version);
  } catch (error) {
    throw new ReleaseMatrixError(error instanceof Error ? error.message : String(error));
  }
  if (metadata.wixVersion !== expectedWixVersion) {
    throw new ReleaseMatrixError(
      `Windows installer version must be ${expectedWixVersion} for ${metadata.version}`,
    );
  }
  if (metadata.updaterChannel !== metadata.releaseContract?.channel) {
    throw new ReleaseMatrixError('desktop updater channel must match the beta release contract');
  }
  const [, yearText, monthText, dayText, sequenceText] = betaVersion;
  const releaseDate = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  if (
    releaseDate.getUTCFullYear() !== Number(yearText) ||
    releaseDate.getUTCMonth() !== Number(monthText) - 1 ||
    releaseDate.getUTCDate() !== Number(dayText)
  ) {
    throw new ReleaseMatrixError('beta release version contains an invalid calendar date');
  }
  const expectedStoreVersion = `${yearText}.${Number(monthText)}.${Number(dayText)}`;
  const minimumBuildNumber = Number(sequenceText) + 1;
  if (
    metadata.releaseContract?.channel !== 'beta' ||
    metadata.releaseContract?.mobileStoreVersion !== expectedStoreVersion ||
    metadata.mobileStore?.version !== expectedStoreVersion ||
    metadata.mobileStore?.iosVersion !== expectedStoreVersion
  ) {
    throw new ReleaseMatrixError(
      `mobile store version must be numeric ${expectedStoreVersion} on Expo and iOS metadata`,
    );
  }
  const iosBuildNumber = Number(metadata.mobileStore?.iosBuildNumber);
  const iosPlistBuildNumber = Number(metadata.mobileStore?.iosPlistBuildNumber);
  const androidVersionCode = Number(metadata.mobileStore?.androidVersionCode);
  if (
    !Number.isInteger(iosBuildNumber) ||
    !Number.isInteger(iosPlistBuildNumber) ||
    !Number.isInteger(androidVersionCode) ||
    iosBuildNumber < minimumBuildNumber ||
    iosPlistBuildNumber < minimumBuildNumber ||
    androidVersionCode < minimumBuildNumber ||
    iosBuildNumber !== iosPlistBuildNumber ||
    !Array.isArray(metadata.mobileStore?.iosProjectVersions) ||
    metadata.mobileStore.iosProjectVersions.length === 0 ||
    metadata.mobileStore.iosProjectVersions.some((value) => value !== expectedStoreVersion) ||
    !Array.isArray(metadata.mobileStore?.iosProjectBuildNumbers) ||
    metadata.mobileStore.iosProjectBuildNumbers.length === 0 ||
    metadata.mobileStore.iosProjectBuildNumbers.some(
      (value) => Number(value) < minimumBuildNumber,
    ) ||
    metadata.mobileStore.iosProjectBuildNumbers.some((value) => Number(value) !== iosBuildNumber) ||
    iosBuildNumber !== metadata.releaseContract?.iosBuildNumber ||
    androidVersionCode !== metadata.releaseContract?.androidVersionCode
  ) {
    throw new ReleaseMatrixError(
      `mobile store build numbers must be aligned and at least ${minimumBuildNumber}`,
    );
  }
  if (tag !== '' && tag !== `v${metadata.version}`) {
    throw new ReleaseMatrixError(`tag ${tag} does not match desktop version v${metadata.version}`);
  }
  if (metadata.productName !== 'Miton' || metadata.identifier !== 'dev.miton.app') {
    throw new ReleaseMatrixError('desktop package name or identifier drifted from Miton metadata');
  }
  if (!['beta', 'stable', 'canary'].includes(metadata.updaterChannel)) {
    throw new ReleaseMatrixError('desktop updater channel must be beta, stable or canary');
  }
  if (
    !Array.isArray(metadata.updaterEndpoints) ||
    metadata.updaterEndpoints.length !== 1 ||
    metadata.updaterEndpoints[0] !==
      `https://${UPDATER_HOST}/${metadata.updaterChannel}/latest.json`
  ) {
    throw new ReleaseMatrixError('desktop updater endpoint and channel are incompatible');
  }
  if (metadata.updaterArtifacts !== true) {
    throw new ReleaseMatrixError('bundle.createUpdaterArtifacts must be true for updater evidence');
  }
  return metadata;
}

export function validateReleaseMode(mode, environment = process.env) {
  if (!RELEASE_MODES.includes(mode)) {
    throw new ReleaseMatrixError(`unknown release mode ${JSON.stringify(mode)}`);
  }
  if (mode === 'unsigned-test') return { mode, missing: [] };
  const absent = (name) => {
    const value = environment[name];
    return typeof value !== 'string' || value.trim() === '';
  };
  const betaChannel = environment.MITON_RELEASE_CHANNEL === 'beta';
  const required = betaChannel ? UPDATER_SIGNING_INPUTS : SIGNED_TAG_INPUTS;
  const missing = required.filter(absent);
  if (betaChannel) {
    // A beta may skip a whole platform's OS signing, never half of it: a
    // partial set is almost certainly a mistyped secret, not a decision.
    for (const group of [MACOS_SIGNING_INPUTS, WINDOWS_SIGNING_INPUTS]) {
      const groupMissing = group.filter(absent);
      if (groupMissing.length > 0 && groupMissing.length < group.length) {
        missing.push(...groupMissing);
      }
    }
  }
  if (missing.length > 0) {
    throw new ReleaseMatrixError(
      `signed tag refused before build; missing signing inputs: ${missing.join(', ')}`,
    );
  }
  return {
    mode,
    missing,
    osSigning: {
      macos: MACOS_SIGNING_INPUTS.every((name) => !absent(name)),
      windows: WINDOWS_SIGNING_INPUTS.every((name) => !absent(name)),
    },
  };
}

function walkFiles(root) {
  if (!existsSync(root)) return [];
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function packageMatches(contract, name) {
  return contract.packages.some((pattern) => pattern.test(name));
}

export function createPlatformManifest({
  root = ROOT,
  bundleRoot,
  platform,
  mode,
  commit,
  tag = '',
  osSigned = true,
}) {
  if (!RELEASE_PLATFORMS.includes(platform)) {
    throw new ReleaseMatrixError(`unknown release platform ${JSON.stringify(platform)}`);
  }
  if (!RELEASE_MODES.includes(mode)) {
    throw new ReleaseMatrixError(`unknown release mode ${JSON.stringify(mode)}`);
  }
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) {
    throw new ReleaseMatrixError('release manifest commit must be a Git SHA');
  }
  const source = validateSourceMetadata(readSourceMetadata(root), tag);
  const contract = PLATFORM_CONTRACTS[platform];
  const bundleFiles = walkFiles(bundleRoot);
  const updater = bundleFiles.find((path) => contract.updater.test(basename(path)));
  const signature = updater ? `${updater}.sig` : undefined;
  const files = bundleFiles.filter((path) => {
    const name = basename(path);
    return packageMatches(contract, name) || path === updater || path === signature;
  });
  for (const pattern of contract.packages) {
    // An rpm version cannot carry a prerelease suffix, so prereleases ship no rpm.
    if (platform === 'linux' && pattern.source.includes('rpm') && source.version.includes('-')) {
      continue;
    }
    if (!files.some((path) => pattern.test(basename(path)))) {
      throw new ReleaseMatrixError(`${platform} bundle is missing expected package ${pattern}`);
    }
  }
  const bundledUpdater = files.find((path) => contract.updater.test(basename(path)));
  const bundledSignature = bundledUpdater
    ? files.find((path) => path === `${bundledUpdater}.sig`)
    : undefined;
  if (mode === 'signed-tag' && (!bundledUpdater || !bundledSignature)) {
    throw new ReleaseMatrixError(
      `${platform} signed bundle lacks its updater archive or signature`,
    );
  }
  if (mode === 'unsigned-test' && bundleFiles.some((path) => path.endsWith('.sig'))) {
    throw new ReleaseMatrixError(
      `${platform} unsigned-test bundle unexpectedly contains signatures`,
    );
  }

  if (mode === 'signed-tag' && !osSigned && source.updaterChannel !== 'beta') {
    throw new ReleaseMatrixError(
      `${platform} package is not OS-signed; only the beta channel may ship without OS signing`,
    );
  }
  // 'signed' means the updater archive carries the Tauri Ed25519 signature
  // every client verifies. OS-level signing is recorded separately.
  const signatureState = mode === 'signed-tag' ? 'signed' : 'unsigned-test';
  const mechanisms =
    mode !== 'signed-tag'
      ? ['none — test evidence only']
      : osSigned
        ? [...contract.signatureMechanisms]
        : ['Tauri updater Ed25519'];
  return {
    schemaVersion: 1,
    version: source.version,
    commit: commit.toLowerCase(),
    mode,
    tag: tag || null,
    channel: mode === 'signed-tag' ? source.updaterChannel : null,
    platform,
    architecture: contract.architecture,
    signatureState,
    signatureMechanisms: mechanisms,
    osSigned: mode === 'signed-tag' ? osSigned : false,
    updateChannelCompatibility:
      mode === 'signed-tag' ? source.updaterChannel : 'disabled-unprovisioned',
    updaterKey: contract.updaterKey,
    artefacts: files
      .map((path) => ({
        name: basename(path),
        path: relative(bundleRoot, path).replaceAll('\\', '/'),
        bytes: statSync(path).size,
        sha256: sha256(path),
        version: source.version,
        commit: commit.toLowerCase(),
        platform,
        architecture: contract.architecture,
        signatureState,
        updateChannelCompatibility:
          mode === 'signed-tag' ? source.updaterChannel : 'disabled-unprovisioned',
      }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    updater:
      bundledUpdater && bundledSignature
        ? {
            archive: basename(bundledUpdater),
            signature: readFileSync(bundledSignature, 'utf8').trim(),
          }
        : null,
  };
}

export function mergePlatformManifests(manifests, { tag = '', repository = '' } = {}) {
  if (!Array.isArray(manifests) || manifests.length !== RELEASE_PLATFORMS.length) {
    throw new ReleaseMatrixError('release matrix must contain exactly macOS, Windows and Linux');
  }
  const byPlatform = new Map(manifests.map((manifest) => [manifest.platform, manifest]));
  for (const platform of RELEASE_PLATFORMS) {
    if (!byPlatform.has(platform)) throw new ReleaseMatrixError(`release matrix lacks ${platform}`);
  }
  for (const field of ['version', 'commit', 'mode']) {
    if (new Set(manifests.map((manifest) => manifest[field])).size !== 1) {
      throw new ReleaseMatrixError(`platform manifests disagree on ${field}`);
    }
  }
  const mode = manifests[0].mode;
  if (tag && mode !== 'signed-tag') {
    throw new ReleaseMatrixError('tag publication refuses unsigned-test artefacts (PBR-005)');
  }
  if (mode === 'signed-tag' && manifests.some((manifest) => manifest.signatureState !== 'signed')) {
    throw new ReleaseMatrixError('signed-tag matrix contains an unsigned platform');
  }
  const names = manifests.flatMap((manifest) =>
    manifest.artefacts.map((artefact) => artefact.name),
  );
  if (new Set(names).size !== names.length) {
    throw new ReleaseMatrixError('release artefact names collide across platforms');
  }
  const merged = {
    schemaVersion: 1,
    version: manifests[0].version,
    commit: manifests[0].commit,
    mode,
    tag: tag || null,
    channel: manifests[0].channel,
    platforms: manifests
      .map((manifest) => ({
        platform: manifest.platform,
        architecture: manifest.architecture,
        signatureState: manifest.signatureState,
        signatureMechanisms: manifest.signatureMechanisms,
        osSigned: manifest.osSigned === true,
        updateChannelCompatibility: manifest.updateChannelCompatibility,
      }))
      .sort((left, right) => left.platform.localeCompare(right.platform)),
    artefacts: manifests
      .flatMap((manifest) => manifest.artefacts)
      .map((artefact) =>
        mode === 'signed-tag'
          ? {
              ...artefact,
              url: `https://${UPDATER_HOST}/${manifests[0].channel}/${manifests[0].version}/${encodeURIComponent(artefact.name)}`,
            }
          : artefact,
      )
      .sort((left, right) => left.name.localeCompare(right.name)),
  };
  let updaterManifest = null;
  if (mode === 'signed-tag') {
    if (!tag || !repository) {
      throw new ReleaseMatrixError('signed updater manifest requires tag and repository');
    }
    const platforms = {};
    for (const manifest of manifests) {
      if (!manifest.updater) {
        throw new ReleaseMatrixError(`${manifest.platform} lacks signed updater metadata`);
      }
      platforms[manifest.updaterKey] = {
        signature: manifest.updater.signature,
        url: `https://${UPDATER_HOST}/${manifest.channel}/${manifest.version}/${encodeURIComponent(manifest.updater.archive)}`,
      };
    }
    updaterManifest = {
      version: merged.version,
      notes: `Miton ${tag}`,
      pub_date: new Date().toISOString(),
      platforms,
    };
  }
  return { merged, updaterManifest };
}

function argument(name, fallback = '') {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? fallback) : fallback;
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function runCli() {
  const command = process.argv[2];
  if (command === 'source') {
    const tag = argument('--tag');
    const metadata = validateSourceMetadata(readSourceMetadata(ROOT), tag);
    if (tag !== '' && process.env.MITON_RELEASE_CHANNEL !== metadata.updaterChannel) {
      throw new ReleaseMatrixError(
        `signed beta release requires MITON_RELEASE_CHANNEL=${metadata.updaterChannel}`,
      );
    }
    process.stdout.write(`${JSON.stringify(metadata)}\n`);
    return;
  }
  if (command === 'preflight') {
    const result = validateReleaseMode(argument('--mode'));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === 'manifest') {
    const out = resolve(argument('--out'));
    const manifest = createPlatformManifest({
      bundleRoot: resolve(argument('--bundle-root')),
      platform: argument('--platform'),
      mode: argument('--mode'),
      commit: argument('--commit'),
      tag: argument('--tag'),
      osSigned: argument('--os-signed', 'true') !== 'false',
    });
    writeJson(out, manifest);
    process.stdout.write(`wrote ${out}\n`);
    return;
  }
  if (command === 'merge') {
    const inputRoot = resolve(argument('--input-root'));
    const out = resolve(argument('--out'));
    const paths = walkFiles(inputRoot).filter(
      (path) => basename(path) === 'platform-manifest.json',
    );
    const manifests = paths.map(readJson);
    const result = mergePlatformManifests(manifests, {
      tag: argument('--tag'),
      repository: argument('--repository'),
    });
    writeJson(out, result.merged);
    if (result.updaterManifest) {
      writeJson(join(dirname(out), 'latest.json'), result.updaterManifest);
    }
    process.stdout.write(`wrote ${out}\n`);
    return;
  }
  throw new ReleaseMatrixError('usage: release-matrix.mjs source|preflight|manifest|merge');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
