#!/usr/bin/env node
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RELEASE_MANIFEST_SIGNATURE,
  verifyReleaseManifest,
} from './release-manifest-signature.mjs';
import { UPDATER_HOST } from './release-config.mjs';

const REQUIRED_PLATFORMS = Object.freeze({
  'darwin-universal': {
    installer: (name) => name.toLowerCase().endsWith('.dmg'),
    updater: (name) => name.endsWith('.app.tar.gz'),
  },
  'windows-x86_64': {
    installer: (name) => name.toLowerCase().endsWith('.msi') || name.endsWith('-setup.exe'),
    updater: (name) => name.endsWith('-setup.exe'),
  },
  'linux-x86_64': {
    installer: (name) =>
      ['.appimage', '.deb', '.rpm'].some((suffix) => name.toLowerCase().endsWith(suffix)),
    updater: (name) => name.endsWith('.AppImage'),
  },
});

export class BetaPublicationError extends Error {}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function decodeBase64(value, label) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new BetaPublicationError(`${label} is not valid base64`);
  }
  return Buffer.from(value, 'base64');
}

/**
 * Verify a minisign detached signature against the updater archive.
 *
 * Tauri's updater uses the pre-hashed minisign form by default: the archive is
 * BLAKE2b-512 hashed, then Ed25519 verifies the hash and the trusted comment.
 */
export function verifyMinisignArchive(archivePath, signaturePath, publicKeyBase64) {
  if (typeof publicKeyBase64 !== 'string' || publicKeyBase64.trim() === '') {
    throw new BetaPublicationError('MITON_UPDATER_PUBKEY is required to verify updater signatures');
  }
  const keyBytes = decodeBase64(publicKeyBase64.trim(), 'updater public key');
  if (keyBytes.length !== 42 || keyBytes.subarray(0, 2).toString('ascii') !== 'Ed') {
    throw new BetaPublicationError('updater public key is not a minisign Ed25519 public key');
  }
  const keyId = keyBytes.subarray(2, 10);
  const publicKey = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, keyBytes.subarray(10)]),
    format: 'der',
    type: 'spki',
  });

  const lines = readFileSync(signaturePath, 'utf8').trim().split('\n');
  if (lines.length !== 4 || !lines[2].startsWith('trusted comment: ')) {
    throw new BetaPublicationError('updater signature is not a complete minisign signature');
  }
  const signatureBytes = decodeBase64(lines[1], 'updater signature');
  const globalSignature = decodeBase64(lines[3], 'updater global signature');
  if (
    signatureBytes.length !== 74 ||
    globalSignature.length !== 64 ||
    !signatureBytes.subarray(2, 10).equals(keyId)
  ) {
    throw new BetaPublicationError('updater signature does not match the provisioned public key');
  }
  const algorithm = signatureBytes.subarray(0, 2).toString('ascii');
  if (algorithm !== 'ED' && algorithm !== 'Ed') {
    throw new BetaPublicationError(`unsupported minisign signature algorithm ${algorithm}`);
  }
  const archive = readFileSync(archivePath);
  const signedMessage =
    algorithm === 'ED' ? createHash('blake2b512').update(archive).digest() : archive;
  const signature = signatureBytes.subarray(10);
  if (!verify(null, signedMessage, publicKey, signature)) {
    throw new BetaPublicationError('updater archive signature is invalid');
  }
  const trustedComment = Buffer.from(lines[2].slice('trusted comment: '.length), 'utf8');
  if (!verify(null, Buffer.concat([signature, trustedComment]), publicKey, globalSignature)) {
    throw new BetaPublicationError('updater trusted-comment signature is invalid');
  }
}

function readAsset(assetsRoot, name) {
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    name !== basename(name) ||
    name.includes('\\')
  ) {
    throw new BetaPublicationError('release contains an unsafe asset name');
  }
  const path = join(assetsRoot, name);
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new BetaPublicationError(`release asset is missing: ${name}`);
  }
  return path;
}

function releaseAssetUrl(name, version) {
  return `https://${UPDATER_HOST}/beta/${version}/${encodeURIComponent(name)}`;
}

export function validateBetaPublication(assetsRoot, tag, options = {}) {
  const updaterPublicKey = options.publicKey ?? process.env.MITON_UPDATER_PUBKEY;
  if (!/^v\d{4}\.\d{1,2}\.\d{1,2}-beta\.[1-9]\d*$/.test(tag)) {
    throw new BetaPublicationError('only date-based beta tags can publish to the beta feed');
  }
  const version = tag.slice(1);
  const [, yearText, monthText, dayText] =
    /^(\d{4})\.(\d{1,2})\.(\d{1,2})-beta\./.exec(version) ?? [];
  const releaseDate = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  if (
    releaseDate.getUTCFullYear() !== Number(yearText) ||
    releaseDate.getUTCMonth() !== Number(monthText) - 1 ||
    releaseDate.getUTCDate() !== Number(dayText)
  ) {
    throw new BetaPublicationError('beta tag contains an invalid calendar date');
  }
  const latestPath = readAsset(assetsRoot, 'latest.json');
  const manifest = verifyReleaseManifest(
    assetsRoot,
    {
      tag,
      repository: options.repository ?? process.env.GITHUB_REPOSITORY,
      commit: options.commit,
    },
    options.manifestPublicKey ?? process.env.MITON_RELEASE_MANIFEST_PUBLIC_KEY,
  );
  const latest = readJson(latestPath);
  const expectedPlatforms = ['macos', 'windows', 'linux'];
  const manifestPlatforms = Array.isArray(manifest.platforms)
    ? manifest.platforms
        .filter(
          (platform) =>
            platform?.signatureState === 'signed' &&
            platform?.updateChannelCompatibility === 'beta',
        )
        .map((platform) => platform.platform)
        .sort()
    : [];
  if (
    latest.version !== version ||
    typeof latest.notes !== 'string' ||
    typeof latest.pub_date !== 'string' ||
    Number.isNaN(Date.parse(latest.pub_date)) ||
    manifest.version !== version ||
    manifest.tag !== tag ||
    manifest.channel !== 'beta' ||
    manifest.mode !== 'signed-tag' ||
    !Array.isArray(manifest.artefacts) ||
    manifestPlatforms.join(',') !== expectedPlatforms.slice().sort().join(',')
  ) {
    throw new BetaPublicationError('release metadata is not a signed manifest for this beta tag');
  }

  const platformKeys = Object.keys(REQUIRED_PLATFORMS);
  const latestPlatforms = latest.platforms;
  if (
    typeof latestPlatforms !== 'object' ||
    latestPlatforms === null ||
    Object.keys(latestPlatforms).sort().join(',') !== platformKeys.slice().sort().join(',')
  ) {
    throw new BetaPublicationError('signed updater manifest must include macOS, Windows and Linux');
  }

  const artefacts = new Map();
  for (const item of manifest.artefacts) {
    if (typeof item?.name !== 'string' || artefacts.has(item.name)) {
      throw new BetaPublicationError('artefact manifest contains an invalid or duplicate asset');
    }
    const path = readAsset(assetsRoot, item.name);
    if (
      typeof item.url !== 'string' ||
      item.url !== releaseAssetUrl(item.name, version) ||
      typeof item.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      sha256(path) !== item.sha256
    ) {
      throw new BetaPublicationError(`artefact metadata or SHA-256 does not match ${item.name}`);
    }
    artefacts.set(item.name, item);
  }

  for (const [updaterKey, contract] of Object.entries(REQUIRED_PLATFORMS)) {
    const update = latestPlatforms[updaterKey];
    if (
      typeof update !== 'object' ||
      update === null ||
      typeof update.url !== 'string' ||
      typeof update.signature !== 'string' ||
      update.signature.trim().length === 0
    ) {
      throw new BetaPublicationError(`${updaterKey} has no signed updater entry`);
    }
    const updaterUrl = new URL(update.url);
    const archiveName = decodeURIComponent(updaterUrl.pathname.split('/').at(-1) ?? '');
    if (update.url !== releaseAssetUrl(archiveName, version) || !contract.updater(archiveName)) {
      throw new BetaPublicationError(`${updaterKey} points to an incompatible updater archive`);
    }
    const signaturePath = readAsset(assetsRoot, `${archiveName}.sig`);
    if (readFileSync(signaturePath, 'utf8').trim() !== update.signature) {
      throw new BetaPublicationError(`${updaterKey} signature does not match its release asset`);
    }
    verifyMinisignArchive(readAsset(assetsRoot, archiveName), signaturePath, updaterPublicKey);
    if (!artefacts.has(archiveName) || !artefacts.has(`${archiveName}.sig`)) {
      throw new BetaPublicationError(
        `${updaterKey} updater archive and signature must both have checksummed manifest entries`,
      );
    }
    const platformName = updaterKey.startsWith('darwin')
      ? 'macos'
      : updaterKey.startsWith('windows')
        ? 'windows'
        : 'linux';
    const platformArtefacts = [...artefacts.values()].filter(
      (item) => item.platform === platformName,
    );
    if (!platformArtefacts.some((item) => contract.installer(item.name))) {
      throw new BetaPublicationError(`${updaterKey} has no installer package`);
    }
  }

  const expectedAssets = new Set([
    'latest.json',
    'artefact-manifest.json',
    RELEASE_MANIFEST_SIGNATURE,
    ...artefacts.keys(),
  ]);
  const providedAssets = new Set(
    readdirSync(assetsRoot).filter((name) => {
      const path = join(assetsRoot, name);
      return statSync(path).isFile();
    }),
  );
  if (
    expectedAssets.size !== providedAssets.size ||
    [...expectedAssets].some((name) => !providedAssets.has(name))
  ) {
    throw new BetaPublicationError('release contains files outside its checksummed asset manifest');
  }

  return {
    tag,
    version,
    artefacts: artefacts.size,
    platforms: platformKeys.length,
  };
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? '') : '';
}

function runCli() {
  const assetsRoot = resolve(argument('--assets'));
  const tag = argument('--tag');
  const result = validateBetaPublication(assetsRoot, tag, { commit: argument('--commit') });
  process.stdout.write(
    `verified ${result.artefacts} signed artefacts for ${result.platforms} platforms (${result.version})\n`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
