import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx']);
const LIFECYCLE_FIELDS = ['status', 'asOf', 'supersededBy', 'executionAuthority'];
const siteRedirectCache = new Map();

function normalisePath(path) {
  return path.split(sep).join('/');
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function blankNonNewlines(source) {
  return source.replace(/[^\n]/g, ' ');
}

/** Mask frontmatter, fenced code, HTML comments and optionally inline code. */
export function maskMarkdown(source, { inlineCode = true } = {}) {
  const lines = source.split('\n');
  let fence = null;
  let inFrontmatter = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (index === 0 && /^---\s*$/.test(line)) {
      inFrontmatter = true;
      lines[index] = ' '.repeat(line.length);
      continue;
    }
    if (inFrontmatter) {
      lines[index] = ' '.repeat(line.length);
      if (/^---\s*$/.test(line)) inFrontmatter = false;
      continue;
    }
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (fence === null) {
        fence = { character: marker[0], length: marker.length };
      } else if (marker[0] === fence.character && marker.length >= fence.length) {
        fence = null;
      }
      lines[index] = ' '.repeat(line.length);
      continue;
    }
    if (fence !== null) {
      lines[index] = ' '.repeat(line.length);
      continue;
    }
  }

  let masked = lines.join('\n').replace(/<!--[\s\S]*?-->/g, (comment) => blankNonNewlines(comment));
  if (inlineCode) {
    masked = masked.replace(/(`+)([\s\S]*?)\1/g, (code) => blankNonNewlines(code));
  }
  return masked;
}

/** Parse the scalar YAML frontmatter used by lifecycle records. */
export function extractFrontmatter(source) {
  if (!/^---\s*\n/.test(source)) return { data: {}, body: source, raw: '' };
  const match = source.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!match) throw new Error('Unterminated Markdown frontmatter');
  const raw = match[1];
  const data = {};
  for (const line of raw.split('\n')) {
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*?)\s*$/);
    if (!field) throw new Error(`Unsupported frontmatter line: ${line}`);
    const value = field[2];
    data[field[1]] =
      value === 'null' || value === '~' ? null : value.replace(/^(['"])(.*)\1$/, '$2');
  }
  return { data, body: source.slice(match[0].length), raw };
}

export function serialiseFrontmatter(data) {
  const keys = [
    ...LIFECYCLE_FIELDS,
    ...Object.keys(data).filter((key) => !LIFECYCLE_FIELDS.includes(key)),
  ];
  const lines = ['---'];
  for (const key of keys) {
    const value = data[key];
    if (value === undefined) continue;
    lines.push(`${key}: ${value === null ? 'null' : String(value)}`);
  }
  lines.push('---');
  return `${lines.join('\n')}\n`;
}

/** GitHub-compatible heading slug for the punctuation used in this repository. */
export function slugifyHeading(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/[*_~]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

function normaliseReference(label) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

function lineAt(source, index) {
  return source.slice(0, index).split('\n').length;
}

function findClosingBracket(source, start) {
  let depth = 0;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '\\') {
      index += 1;
      continue;
    }
    if (source[index] === '[') depth += 1;
    if (source[index] === ']') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function unescapeDestination(value) {
  return value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');
}

function readLinkDestination(source, openParen) {
  let index = openParen + 1;
  while (/\s/.test(source[index] ?? '')) index += 1;
  let destination = '';
  if (source[index] === '<') {
    const close = source.indexOf('>', index + 1);
    if (close === -1) return null;
    destination = source.slice(index + 1, close);
    index = close + 1;
  } else {
    let depth = 0;
    const start = index;
    for (; index < source.length; index += 1) {
      const character = source[index];
      if (character === '\\') {
        index += 1;
        continue;
      }
      if (character === '(') depth += 1;
      if (character === ')') {
        if (depth === 0) break;
        depth -= 1;
      }
      if (/\s/.test(character) && depth === 0) break;
    }
    destination = source.slice(start, index);
  }
  while (/\s/.test(source[index] ?? '')) index += 1;
  if (source[index] === '"' || source[index] === "'" || source[index] === '(') {
    const closing = source[index] === '(' ? ')' : source[index];
    const titleEnd = source.indexOf(closing, index + 1);
    if (titleEnd === -1) return null;
    index = titleEnd + 1;
    while (/\s/.test(source[index] ?? '')) index += 1;
  }
  if (source[index] !== ')') return null;
  return { destination: unescapeDestination(destination), end: index + 1 };
}

/** Parse headings, anchors, references and navigable resources outside examples. */
export function parseMarkdown(rawSource) {
  // Windows checkouts (core.autocrlf) carry CRLF, and `.` never matches `\r` in the line patterns below.
  const source = rawSource.replace(/\r\n/g, '\n');
  const prose = maskMarkdown(source, { inlineCode: false });
  const scanSource = maskMarkdown(source);
  const anchors = new Set();
  const anchorCounts = new Map();
  const violations = [];
  const explicitIds = new Set();
  const lines = prose.split('\n');

  const addHeading = (text) => {
    const explicit = text.match(/\s*\{#([^}\s]+)\}\s*$/);
    const heading = explicit ? text.slice(0, explicit.index) : text;
    const base = slugifyHeading(heading);
    if (explicit) {
      const id = explicit[1];
      if (explicitIds.has(id)) violations.push(`duplicate explicit anchor #${id}`);
      explicitIds.add(id);
      anchors.add(id);
    }
    if (base !== '') {
      const count = anchorCounts.get(base) ?? 0;
      anchors.add(count === 0 ? base : `${base}-${count}`);
      anchorCounts.set(base, count + 1);
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const atx = lines[index].match(/^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (atx) {
      addHeading(atx[1]);
      continue;
    }
    if (index + 1 < lines.length && /^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1])) {
      if (lines[index].trim() !== '') addHeading(lines[index].trim());
      index += 1;
    }
  }

  for (const match of prose.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/g)) {
    anchors.add(match[1]);
  }

  const definitions = new Map();
  const definitionLocations = new Map();
  const definitionLines = new Set();
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(/^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))(?:.*)$/);
    if (!match) continue;
    const label = normaliseReference(match[1]);
    const destination = unescapeDestination(match[2] ?? match[3]);
    if (definitions.has(label) && definitions.get(label) !== destination) {
      violations.push(
        `conflicting reference definitions for [${label}] at lines ${definitionLocations.get(label)} and ${index + 1}`,
      );
    } else {
      definitions.set(label, destination);
      definitionLocations.set(label, index + 1);
    }
    definitionLines.add(index);
  }

  const resources = [];
  const unresolvedReferences = [];
  let index = 0;
  while (index < scanSource.length) {
    if (scanSource[index] !== '[') {
      index += 1;
      continue;
    }
    const image = index > 0 && scanSource[index - 1] === '!';
    const start = image ? index - 1 : index;
    if (index > 0 && scanSource[index - 1] === '\\') {
      index += 1;
      continue;
    }
    const close = findClosingBracket(scanSource, index);
    if (close === -1) break;
    if (definitionLines.has(lineAt(scanSource, index) - 1)) {
      index = close + 1;
      continue;
    }
    const label = scanSource.slice(index + 1, close);
    let destination = null;
    let end = close + 1;
    if (scanSource[end] === '(') {
      const inline = readLinkDestination(scanSource, end);
      if (inline) {
        destination = inline.destination;
        end = inline.end;
      }
    } else if (scanSource[end] === '[') {
      const referenceClose = scanSource.indexOf(']', end + 1);
      if (referenceClose !== -1) {
        const referenceLabel = scanSource.slice(end + 1, referenceClose);
        const key = normaliseReference(referenceLabel === '' ? label : referenceLabel);
        destination = definitions.get(key) ?? null;
        if (destination === null) unresolvedReferences.push(key);
        end = referenceClose + 1;
      }
    } else {
      const key = normaliseReference(label);
      if (definitions.has(key)) destination = definitions.get(key) ?? null;
    }
    if (destination !== null) {
      resources.push({
        kind: image ? 'image' : 'link',
        label,
        destination,
        line: lineAt(scanSource, start),
      });
      index = end;
      continue;
    }
    index = close + 1;
  }

  for (const match of scanSource.matchAll(/<(https?:\/\/[^>\s]+)>/g)) {
    resources.push({
      kind: 'link',
      label: match[1],
      destination: match[1],
      line: lineAt(scanSource, match.index),
    });
  }
  for (const match of scanSource.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    resources.push({
      kind: 'image',
      label: '',
      destination: match[1],
      line: lineAt(scanSource, match.index),
    });
  }

  return {
    anchors,
    definitions,
    definitionLines,
    resources,
    unresolvedReferences,
    violations,
  };
}

export function parseSiteRedirects(source) {
  const redirects = new Map();
  const pattern = /^\s*'([^']+)'\s*:\s*'([^']+)',$/gm;
  for (const match of source.matchAll(pattern)) {
    const from = match[1].replace(/\/$/, '') || '/';
    const to = match[2].replace(/\/$/, '') || '/';
    redirects.set(from, to);
  }
  return redirects;
}

function getSiteRedirects(root) {
  const cached = siteRedirectCache.get(root);
  if (cached) return cached;
  const redirects = new Map();
  const config = join(root, 'apps/site/astro.config.mjs');
  if (existsSync(config)) {
    for (const [from, to] of parseSiteRedirects(readFileSync(config, 'utf8')))
      redirects.set(from, to);
  }
  siteRedirectCache.set(root, redirects);
  return redirects;
}

function findFileByBasename(root, name, extension = '.md') {
  if (!existsSync(root)) return null;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findFileByBasename(full, name, extension);
      if (found) return found;
    } else if (entry.name === `${name}${extension}`) {
      return full;
    }
  }
  return null;
}

function resolveFrom(candidate) {
  const options = [
    candidate,
    `${candidate}.md`,
    `${candidate}.mdx`,
    `${candidate}.astro`,
    join(candidate, 'index.md'),
    join(candidate, 'index.mdx'),
    join(candidate, 'index.astro'),
    join(candidate, 'README.md'),
  ];
  for (const option of options) {
    if (!existsSync(option)) continue;
    if (statSync(option).isFile()) return { ok: true, resolved: option };
    if (statSync(option).isDirectory()) {
      for (const readme of ['README.md', 'index.md']) {
        const file = join(option, readme);
        if (existsSync(file) && statSync(file).isFile()) return { ok: true, resolved: file };
      }
    }
  }
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    return { ok: true, resolved: candidate };
  }
  return { ok: false, resolved: candidate };
}

/** Resolve repository links and public-site routes to their backing source. */
export function resolveDocumentTarget(root, href, sourcePath) {
  const hashIndex = href.indexOf('#');
  const rawPath = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const rawAnchor = hashIndex === -1 ? '' : href.slice(hashIndex + 1);
  let anchor = rawAnchor;
  try {
    anchor = decodeURIComponent(rawAnchor);
  } catch {
    return {
      ok: false,
      resolved: resolve(root, dirname(sourcePath), rawPath),
      reason: 'invalid anchor encoding',
    };
  }
  if (rawPath === '') return { ok: true, resolved: null, anchor };
  if (/^(?:https?:)?\/\//i.test(rawPath) || /^[a-z][a-z0-9+.-]*:/i.test(rawPath)) {
    return { ok: true, resolved: null, anchor, external: true };
  }
  let pathPart = rawPath;
  try {
    pathPart = decodeURIComponent(rawPath);
  } catch {
    return {
      ok: false,
      resolved: resolve(root, dirname(sourcePath), rawPath),
      reason: 'invalid path encoding',
    };
  }
  const sourceDir = dirname(resolve(root, sourcePath));

  if (pathPart.startsWith('/')) {
    const normalised = pathPart.replace(/\/$/, '') || '/';
    const redirect = getSiteRedirects(root).get(normalised);
    if (redirect && redirect !== normalised) {
      const result = resolveDocumentTarget(
        root,
        `${redirect}${rawAnchor ? `#${rawAnchor}` : ''}`,
        sourcePath,
      );
      return result.ok ? { ...result, anchor } : result;
    }
    if (pathPart.startsWith('/journal/essays/')) {
      const essay = findFileByBasename(
        join(root, 'docs/blog/posts'),
        pathPart.slice('/journal/essays/'.length),
      );
      if (essay) return { ok: true, resolved: essay, anchor };
    }
    if (pathPart.startsWith('/journal/white-papers/') || pathPart.startsWith('/whitepapers/')) {
      const prefix = pathPart.startsWith('/journal/white-papers/')
        ? '/journal/white-papers/'
        : '/whitepapers/';
      const paper = join(root, 'docs/whitepapers', `${pathPart.slice(prefix.length)}.md`);
      if (existsSync(paper)) return { ok: true, resolved: paper, anchor };
    }
    if (
      pathPart.startsWith('/compare/') &&
      existsSync(join(root, 'apps/site/src/pages/compare/[slug].astro'))
    ) {
      return {
        ok: true,
        resolved: join(root, 'apps/site/src/pages/compare/[slug].astro'),
        anchor,
        dynamic: true,
      };
    }
    if (pathPart === '/docs' || pathPart === '/docs/') {
      return { ...resolveFrom(join(root, 'docs/handbook/README.md')), anchor };
    }
    if (pathPart === '/docs/reference' || pathPart === '/docs/reference/') {
      return { ...resolveFrom(join(root, 'docs/reference/README.md')), anchor };
    }
    if (pathPart.startsWith('/docs/reference/')) {
      const result = resolveFrom(
        join(root, 'docs/reference', pathPart.slice('/docs/reference/'.length)),
      );
      if (result.ok && basename(result.resolved) !== 'README.md') return { ...result, anchor };
    }
    if (pathPart.startsWith('/docs/')) {
      const result = resolveFrom(join(root, 'docs/handbook', pathPart.slice('/docs/'.length)));
      if (result.ok && basename(result.resolved) !== 'README.md') return { ...result, anchor };
    }
    const docs = resolveFrom(join(root, 'docs', pathPart));
    if (docs.ok) return { ...docs, anchor };
    const astro = resolveFrom(join(root, 'apps/site/src/pages', pathPart));
    if (astro.ok) return { ...astro, anchor };
    const staticAsset = resolveFrom(join(root, 'apps/site/public', pathPart));
    if (staticAsset.ok) return { ...staticAsset, anchor };
    if (extname(pathPart)) {
      const endpoint = join(root, 'apps/site/src/pages', `${pathPart}.ts`);
      if (
        existsSync(endpoint) &&
        /\bexport\s+(?:async\s+)?function\s+GET\s*\(/u.test(readFileSync(endpoint, 'utf8'))
      ) {
        return { ok: true, resolved: endpoint, anchor };
      }
    }
    if (
      pathPart.startsWith('/for-') &&
      existsSync(join(root, 'apps/site/src/pages/[audience].astro'))
    ) {
      return {
        ok: true,
        resolved: join(root, 'apps/site/src/pages/[audience].astro'),
        anchor,
        dynamic: true,
      };
    }
    if (pathPart.startsWith('/handbook/')) {
      const handbook = resolveFrom(join(root, 'docs', pathPart.slice(1)));
      if (handbook.ok && basename(handbook.resolved) !== 'README.md')
        return { ...handbook, anchor };
    }
    if (pathPart.startsWith('/why/')) {
      const positioning = join(root, 'docs/positioning', `${pathPart.slice('/why/'.length)}.md`);
      if (existsSync(positioning)) return { ok: true, resolved: positioning, anchor };
    }
    return { ok: false, resolved: join(root, 'docs', pathPart), anchor };
  }

  const result = resolveFrom(resolve(sourceDir, pathPart));
  return { ...result, anchor };
}

/** Load and validate the checked-in documentation policy. */
export function loadDocumentationPolicy(root) {
  const path = join(root, 'scripts/docs-policy.json');
  const policy = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(policy) || policy.schemaVersion !== 1)
    throw new Error('docs-policy.json: schemaVersion must be 1');
  if (!Array.isArray(policy.exclusions))
    throw new Error('docs-policy.json: exclusions must be an array');
  return policy;
}

/** Discover every tracked Markdown/MDX file through Git, then apply exact owned exclusions. */
export function listTrackedMarkdown(root, policy = { exclusions: [] }) {
  const exclusions = policy.exclusions ?? [];
  if (!Array.isArray(exclusions)) throw new Error('Documentation exclusions must be an array');
  const output = execFileSync('git', ['ls-files', '-z', '--', '*.md', '*.mdx'], {
    cwd: root,
    encoding: 'utf8',
  });
  const tracked = output.split('\0').filter(Boolean).map(normalisePath).sort();
  const trackedSet = new Set(tracked);
  const excluded = new Set();
  for (const entry of exclusions) {
    if (
      !isRecord(entry) ||
      typeof entry.path !== 'string' ||
      typeof entry.owner !== 'string' ||
      typeof entry.reason !== 'string' ||
      entry.owner.trim() === '' ||
      entry.reason.trim() === ''
    ) {
      throw new Error('Every documentation exclusion requires a path, owner and reason');
    }
    const path = normalisePath(entry.path);
    if (!trackedSet.has(path)) throw new Error(`Stale exclusion in documentation policy: ${path}`);
    if (!MARKDOWN_EXTENSIONS.has(extname(path).toLowerCase())) {
      throw new Error(`Documentation exclusion is not Markdown/MDX: ${path}`);
    }
    excluded.add(path);
  }
  return tracked.filter((path) => !excluded.has(path));
}

function matchesRule(host, pathname, rule) {
  if (typeof rule.host === 'string' && host !== rule.host) return false;
  if (typeof rule.pathPattern === 'string' && !new RegExp(rule.pathPattern).test(pathname))
    return false;
  return typeof rule.host === 'string' || typeof rule.pathPattern === 'string';
}

/** Classify external destinations without making the normal gate network-dependent. */
export function classifyExternalLink(href, policy = {}) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return { category: 'non-web', reason: 'Not an HTTP(S) URL.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { category: 'non-web', reason: 'Not an HTTP(S) URL.' };
  }
  for (const rule of policy.privateEvidence ?? []) {
    if (matchesRule(url.hostname, url.pathname, rule)) {
      return {
        category: 'private-evidence',
        reason: rule.reason ?? 'Repository or private evidence URL.',
      };
    }
  }
  for (const rule of policy.apiBases ?? []) {
    if (matchesRule(url.hostname, url.pathname, rule)) {
      return { category: 'api-base', reason: rule.reason ?? 'API or local service base.' };
    }
  }
  for (const rule of policy.publicDocs ?? []) {
    if (matchesRule(url.hostname, url.pathname, rule)) {
      return { category: 'public-docs', reason: rule.reason ?? 'Public documentation.' };
    }
  }
  return {
    category: 'public-docs',
    reason: 'Public HTTP(S) destination; availability is not probed by the normal gate.',
  };
}

function isPublicSurface(path, policy) {
  return (policy.publicSurfaces ?? []).some(
    (surface) => path === surface || path.startsWith(surface),
  );
}

/** Validate local resources, anchors and references across the tracked Markdown slate. */
export function lintMarkdownFiles(root, options = {}) {
  const policy = options.exclusions
    ? { exclusions: options.exclusions }
    : loadDocumentationPolicy(root);
  const files = listTrackedMarkdown(root, policy);
  const parsedByPath = new Map();
  const parsedByAbsolute = new Map();
  for (const path of files) {
    const absolute = join(root, path);
    const parsed = parseMarkdown(readFileSync(absolute, 'utf8'));
    parsedByPath.set(path, parsed);
    parsedByAbsolute.set(absolute, parsed);
  }
  const violations = [];
  const externalCounts = { 'public-docs': 0, 'api-base': 0, 'private-evidence': 0, 'non-web': 0 };
  const externalPolicy = options.externalLinks ?? policy.externalLinks ?? {};

  const parsedFor = (absolute) => {
    if (parsedByAbsolute.has(absolute)) return parsedByAbsolute.get(absolute);
    if (!existsSync(absolute) || !MARKDOWN_EXTENSIONS.has(extname(absolute).toLowerCase()))
      return null;
    const parsed = parseMarkdown(readFileSync(absolute, 'utf8'));
    parsedByAbsolute.set(absolute, parsed);
    return parsed;
  };

  for (const path of files) {
    const parsed = parsedByPath.get(path);
    for (const violation of parsed.violations) violations.push(`${path}: ${violation}`);
    for (const reference of parsed.unresolvedReferences) {
      violations.push(`${path}: undefined-reference [${reference}]`);
    }
    for (const [label, destination] of parsed.definitions) {
      const result = resolveDocumentTarget(root, destination, path);
      if (result.external) continue;
      if (!result.ok) {
        violations.push(`${path}: broken-reference [${label} -> ${destination}]: target not found`);
      }
    }
    for (const resource of parsed.resources) {
      const result = resolveDocumentTarget(root, resource.destination, path);
      if (result.external) {
        const classification = classifyExternalLink(resource.destination, externalPolicy);
        externalCounts[classification.category] += 1;
        if (
          classification.category === 'private-evidence' &&
          isPublicSurface(path, externalPolicy)
        ) {
          violations.push(
            `${path}:${resource.line}: private-evidence external ${resource.kind} [${resource.label} -> ${resource.destination}]: ${classification.reason}`,
          );
        }
        continue;
      }
      const kind = resource.kind === 'image' ? 'broken-image' : 'broken-link';
      if (!result.ok) {
        violations.push(
          `${path}:${resource.line}: ${kind} [${resource.label} -> ${resource.destination}]: target ${normalisePath(relative(root, result.resolved ?? root))} not found${result.reason ? ` (${result.reason})` : ''}`,
        );
        continue;
      }
      if (result.anchor) {
        const targetPath = result.resolved ?? join(root, path);
        if (!result.dynamic && MARKDOWN_EXTENSIONS.has(extname(targetPath).toLowerCase())) {
          const target = parsedFor(targetPath);
          if (target && !target.anchors.has(result.anchor)) {
            violations.push(
              `${path}:${resource.line}: broken-anchor [${resource.label} -> ${resource.destination}]: #${result.anchor} not found in ${normalisePath(relative(root, targetPath))}`,
            );
          }
        }
      }
    }
  }

  return { files, scannedFiles: files.length, violations, externalCounts };
}

export function isDirectRun(entry, moduleUrl = import.meta.url) {
  if (entry === undefined) return false;
  const absolute = existsSync(entry) ? realpathSync(entry) : resolve(entry);
  return moduleUrl === pathToFileURL(absolute).href;
}
