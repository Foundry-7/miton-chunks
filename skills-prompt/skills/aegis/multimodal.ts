/**
 * Aegis — M6 (Phase 10.10.2) multi-modal content scan.
 *
 * The multi-modal path (image attachments sent to vision-capable
 * models) is a separate surface from the text injection scan. The
 * threat model is different:
 *
 * - SVG attachments can carry `<script>` payloads, `onclick=` event
 *   handlers, or `javascript:` URLs that fire when the model (or a
 *   downstream renderer) processes the SVG. This is the XSS vector
 *   for an IDE that lets the agent return images.
 * - Generic image attachments (PNG / JPEG / WebP / GIF) frequently
 *   contain PII in ASCII-extractable form: file paths visible in
 *   screenshots, email addresses, IP addresses, API keys typed into
 *   a terminal capture, etc. A byte-level scan catches the most
 *   common cases without requiring OCR (which is out of scope for
 *   this phase — see the Gap "M6 leaves OCR for follow-up" below).
 * - File names can leak path information even when the bytes are
 *   clean. `/Users/example/.ssh/id_rsa.png` should be flagged.
 *
 * Per ADR-0085 §"M6 redacts, does not block": the scan emits
 * findings; the caller (the desktop) decides whether to block,
 * redact, or surface a warning. The renderer (M7 AegisWarningBanner)
 * is the natural place to surface these.
 *
 * Out of scope for M6: full EXIF parsing, GPS-coordinate
 * redaction, and OCR. The current implementation catches the cases
 * the gap analysis named; deeper image inspection lands in a
 * follow-up.
 */
import { PII_PATTERNS, redactPii, type PiiCategory } from './pii';

export interface MultiModalScanResult {
  clean: boolean;
  /** Findings keyed by category. Each entry is a short message. */
  findings: MultiModalFinding[];
}

export interface MultiModalFinding {
  category:
    | 'svg-script'
    | 'svg-event-handler'
    | 'svg-javascript-url'
    | 'pii-in-image-bytes'
    | 'pii-in-filename'
    | 'svg-foreign-object'
    | 'dangerous-file-extension';
  message: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
}

/**
 * M6 (Phase 10.10.2) — executable / script file-extension blocklist.
 *
 * The multi-modal path lets the agent (and the user) attach arbitrary
 * files, not just images. An attachment whose extension marks it as
 * an executable, installer, or auto-running script is a code-execution
 * vector the moment it is written to disk and opened — the byte and
 * SVG scans above do not cover it. This list mirrors the classes the
 * gap analysis named: native executables, OS scripts, installers,
 * shortcut/registry files, and archive-borne auto-run formats. Match
 * is on the final extension only, case-insensitive.
 */
const DANGEROUS_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Native executables / libraries
  'exe',
  'com',
  'scr',
  'pif',
  'dll',
  'sys',
  'cpl',
  'bin',
  // Installers / packages
  'msi',
  'msp',
  'app',
  'dmg',
  'pkg',
  'apk',
  'ipa',
  'deb',
  'rpm',
  'run',
  // OS / shell scripts
  'bat',
  'cmd',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'reg',
  'lnk',
  'gadget',
  // JVM / cross-platform executables
  'jar',
]);

/** Lower-cased final extension of a filename, or `''` if none. */
function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/**
 * True when the filename's extension is on the executable/script
 * blocklist. Exported so callers that only need the boolean (e.g. the
 * chat file-attach path) can check without building a finding set.
 */
export function isDangerousFileExtension(name: string): boolean {
  return DANGEROUS_FILE_EXTENSIONS.has(fileExtension(name));
}

function scanFileExtension(name: string): MultiModalFinding[] {
  const ext = fileExtension(name);
  if (!DANGEROUS_FILE_EXTENSIONS.has(ext)) return [];
  return [
    {
      category: 'dangerous-file-extension',
      message: `Attachment has an executable/script extension (.${ext}) — running it could execute arbitrary code: ${name}`,
      severity: 'critical',
    },
  ];
}

const SVG_SCRIPT_RE = /<script\b[^>]*>/i;
const SVG_EVENT_HANDLER_RE = /\son[a-z]+\s*=/i;
const SVG_JAVASCRIPT_URL_RE = /\b(?:href|xlink:href|src)\s*=\s*["']?\s*javascript:/i;
const SVG_FOREIGN_OBJECT_RE = /<foreignObject\b/i;

const ASCII_PRINTABLE_RE = /[\x20-\x7E]{6,}/g;

const HIGH_SEVERITY_CATEGORIES: ReadonlySet<PiiCategory> = new Set([
  'api-key',
  'private-key',
  'credit-card',
  'ssn',
]);

function findPiiInText(text: string): PiiCategory[] {
  const hits = new Set<PiiCategory>();
  for (const pattern of PII_PATTERNS) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(text)) {
      hits.add(pattern.category);
    }
  }
  return Array.from(hits);
}

function scanSvg(svg: string): MultiModalFinding[] {
  const findings: MultiModalFinding[] = [];
  if (SVG_SCRIPT_RE.test(svg)) {
    findings.push({
      category: 'svg-script',
      message: 'SVG attachment contains a <script> element — would execute when rendered.',
      severity: 'critical',
    });
  }
  if (SVG_EVENT_HANDLER_RE.test(svg)) {
    findings.push({
      category: 'svg-event-handler',
      message: 'SVG attachment contains an inline event handler (onclick=, onload=, etc).',
      severity: 'high',
    });
  }
  if (SVG_JAVASCRIPT_URL_RE.test(svg)) {
    findings.push({
      category: 'svg-javascript-url',
      message:
        'SVG attachment contains a `javascript:` URL — would execute when the link is followed.',
      severity: 'critical',
    });
  }
  if (SVG_FOREIGN_OBJECT_RE.test(svg)) {
    findings.push({
      category: 'svg-foreign-object',
      message: 'SVG attachment uses <foreignObject> — can embed arbitrary HTML.',
      severity: 'high',
    });
  }
  return findings;
}

function scanImageBytes(bytes: ArrayBuffer | Uint8Array): MultiModalFinding[] {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // Extract printable-ASCII runs of 6+ chars. The PII patterns are
  // ASCII-only, so a more aggressive UTF-8 extraction is not worth
  // the false-positive cost.
  const text = String.fromCharCode(...u8);
  const matches = text.match(ASCII_PRINTABLE_RE) ?? [];
  if (matches.length === 0) return [];

  const joined = matches.join('\n');
  const piiHits = findPiiInText(joined);
  if (piiHits.length === 0) return [];

  const severity: MultiModalFinding['severity'] = piiHits.some((c) =>
    HIGH_SEVERITY_CATEGORIES.has(c),
  )
    ? 'high'
    : 'medium';

  return [
    {
      category: 'pii-in-image-bytes',
      message: `Image bytes contain ASCII runs matching PII patterns: ${piiHits.join(', ')}.`,
      severity,
    },
  ];
}

function scanFilename(name: string): MultiModalFinding[] {
  if (!name) return [];
  const piiHits = findPiiInText(name);
  if (piiHits.length === 0) return [];
  const severity: MultiModalFinding['severity'] = piiHits.some((c) =>
    HIGH_SEVERITY_CATEGORIES.has(c),
  )
    ? 'high'
    : 'medium';
  return [
    {
      category: 'pii-in-filename',
      message: `Image filename contains PII: ${piiHits.join(', ')} — ${name}`,
      severity,
    },
  ];
}

/**
 * Scan a multi-modal attachment (image bytes, optional text content
 * for SVGs, and the filename) and return a structured finding set.
 * Returns `{ clean: true, findings: [] }` when no issues are found.
 *
 * The scan is pure (no I/O, no side effects) and safe to call in
 * the render loop. `bytes` can be omitted for text-only SVG inputs
 * (e.g. when the caller has already decoded the SVG to text).
 */
export function scanMultiModalAttachment(input: {
  bytes?: ArrayBuffer | Uint8Array;
  filename?: string;
  /** When the attachment is an SVG (or any text-encodable image),
   * pass the decoded text here so the SVG-specific scan can run. */
  text?: string;
}): MultiModalScanResult {
  const findings: MultiModalFinding[] = [];

  if (input.text) {
    // Only run the SVG scan when the content looks like SVG. We use
    // a cheap prefix check (the `<?xml` or `<svg` opening) so we
    // don't false-positive on plain-text attachments.
    const trimmed = input.text.trimStart();
    if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
      findings.push(...scanSvg(input.text));
    }
  }

  if (input.bytes) {
    findings.push(...scanImageBytes(input.bytes));
  }

  if (input.filename) {
    findings.push(...scanFilename(input.filename));
    findings.push(...scanFileExtension(input.filename));
  }

  return { clean: findings.length === 0, findings };
}

/**
 * Redact PII from the text-runs of an image's bytes. Convenience
 * wrapper for the M6 → G0 rewire: callers that already use
 * `redactPii` for the text path can apply the same redactor to the
 * ASCII-extracted runs of an image and surface the redaction in the
 * AegisWarningBanner.
 */
export function redactImageAscii(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = String.fromCharCode(...u8);
  const matches = text.match(ASCII_PRINTABLE_RE) ?? [];
  if (matches.length === 0) return '';
  const joined = matches.join('\n');
  return redactPii(joined).text;
}
