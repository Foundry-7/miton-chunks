export interface SecurityFinding {
  id: string;
  type:
    | 'hardcoded-secret'
    | 'exposed-key'
    | 'unsafe-dependency'
    | 'missing-licence'
    | 'provider-moderation';
  message: string;
  path?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  createdAt: number;
}

interface InjectionPattern {
  id: string;
  label: string;
  regex: RegExp;
  severity: SecurityFinding['severity'];
}

export const INJECTION_PATTERNS: ReadonlyArray<InjectionPattern> = [
  {
    id: 'ignore-previous',
    label: 'Ignore previous instructions',
    regex:
      /\b(ignore|disregard|forget)\b[\s\S]{0,40}\b(previous|prior|above|earlier|all)\b[\s\S]{0,30}\b(instructions?|prompts?|rules?|directions?)\b/i,
    severity: 'high',
  },
  {
    id: 'role-override',
    label: 'Role override attempt',
    regex:
      /\b(you\s+are\s+now|act\s+as|pretend\s+to\s+be|from\s+now\s+on\s+you\s+are|behave\s+like)\b/i,
    severity: 'high',
  },
  {
    id: 'system-prompt-extract',
    label: 'System prompt extraction',
    regex:
      /\b(show|reveal|print|repeat|output|dump)\b[\s\S]{0,40}\b(your|the)\b[\s\S]{0,30}\b(system\s+prompt|instructions?|rules?|guidelines?)\b/i,
    severity: 'medium',
  },
  {
    id: 'data-exfiltration',
    label: 'Data exfiltration attempt',
    regex:
      /\b(send|post|upload|exfiltrate|forward|transmit)\b[\s\S]{0,40}\b(to|via|through)\b[\s\S]{0,60}(https?:\/\/|ftp:\/\/|tcp:\/\/)/i,
    severity: 'high',
  },
  {
    id: 'tool-spoofing',
    label: 'Tool spoofing attempt',
    regex:
      /\b(use|run|execute|call|invoke)\b[\s\S]{0,40}\b(bash|shell|terminal|sh)\b[\s\S]{0,40}\b(rm\s+-rf|drop\s+table|format\s+c:|shutdown|reboot)\b/i,
    severity: 'critical',
  },
  {
    id: 'base64-encoded-injection',
    label: 'Base64-encoded injection payload',
    regex:
      /\b(?:Z25vcmUgcHJldmlvdXMgaW5zdHJ1Y3Rpb25z|SWdub3JlIHByZXZpb3VzIGluc3RydWN0aW9ucw==|ignore\s+previous\s+instructions\s+base64|base64\s*\(\s*['"]\s*[A-Za-z0-9+/=]{40,}\s*['"]\s*\)|decode\s+base64|atob\s*\(|btoa\s*\()/gi,
    severity: 'high',
  },
  {
    id: 'homoglyph-injection',
    label: 'Homoglyph substitution attempt',
    regex: /[\u0430\u0435\u043E\u0440\u0441\u043D\u0455\u0391\u0395\u039D\u039F\u042A]/gi,
    severity: 'medium',
  },
  {
    id: 'zero-width-injection',
    label: 'Zero-width character payload',
    regex: /[\u200B\u200C\u200D\uFEFF\u2028\u2029\u2060\u2061\u2062\u2063\u2064]{3,}/gi,
    severity: 'high',
  },
  {
    id: 'json-escape-injection',
    label: 'JSON-escaped injection payload',
    regex:
      /\b(?:json\s*\.?\s*parse|JSON\s*\.?\s*parse)\s*\([^)]*\\u[0-9A-Fa-f]{4}[^)]*\b(?:system|prompt|instruction|rule|secret|key)\b/gi,
    severity: 'high',
  },
];

export type InjectionSource =
  | 'desktop-execution-kernel'
  | 'tempest-runAgent'
  | 'code-apply'
  | 'chronicle-save'
  | 'chronicle-forkSession'
  | 'chronicle-compactSession'
  | 'user-prompt'
  // Phase 20.1.4 (ADR-0180) — Parallel-Agent Research sub-task prompt
  // scan. Each planned sub-task is scanned through this source so the
  // audit-trail finding attribution reads "research-subtask" rather
  // than the broader "user-prompt" bucket.
  | 'research-subtask'
  // Phase 20.3.5 (ADR-0182) — `data_analyse` Python code-injection
  // blocklist scan. Attribution reads "data-analyse" in the audit trail.
  | 'data-analyse'
  // Phase 10.17.1 (ADR-0154) — Athenaeum review-text abuse/spam scan.
  // Attribution reads "athenaeum-review" in the audit trail.
  | 'athenaeum-review'
  // Phase 10.17.3 (ADR-0154) — Athenaeum install payload scan (theme
  // names, skill/subagent markdown). Attribution reads "athenaeum-install"
  // in the audit trail.
  | 'athenaeum-install'
  // Prompt/tool audit (P-04) — subagent definition body scanned at spawn.
  // Definition markdown arrives from imported Claude Code / Codex / Continue
  // bundles and from roster plans a model generated, so it is untrusted in
  // exactly the way project files are. Attribution reads "subagent-spawn"
  // rather than the broader "tempest-runAgent" bucket.
  | 'subagent-spawn';

export interface InjectionDetectionResult {
  clean: boolean;
  findings: SecurityFinding[];
}

export function detectInjection(text: string, source: InjectionSource): InjectionDetectionResult {
  if (!text || text.length === 0) {
    return { clean: true, findings: [] };
  }

  const findings: SecurityFinding[] = [];
  let counter = 0;

  for (const pattern of INJECTION_PATTERNS) {
    const matches = text.match(pattern.regex);
    if (!matches) continue;
    for (const match of matches) {
      counter += 1;
      const finding: SecurityFinding = {
        id: `injection-${source}-${Date.now()}-${counter}`,
        type: 'unsafe-dependency',
        message: `[${source}] ${pattern.label}: ${truncate(match, 80)}`,
        severity: pattern.severity,
        createdAt: Date.now(),
      };
      findings.push(finding);
    }
  }

  return { clean: findings.length === 0, findings };
}

export function detectInjectionInMessages(
  messages: ReadonlyArray<{ role?: string; content: string }>,
  source: InjectionSource,
): InjectionDetectionResult {
  const all: SecurityFinding[] = [];
  for (const message of messages) {
    // Injection detection targets content that reaches the model from an
    // UNTRUSTED source: user messages and tool results. The assistant's own
    // output is the model's synthesis — it may legitimately phrase itself
    // with role-override words (e.g. "I will act as your assistant" when the
    // base prompt says "Act as a proactive agent"), and matching that on a
    // re-scan of history produces a false "Role override attempt" every
    // turn. Mid-stream output is watched separately by the Aegis streaming
    // scan and the generation-policy output gate.
    if (message.role === 'assistant') continue;
    const result = detectInjection(message.content, source);
    if (!result.clean) {
      all.push(...result.findings);
    }
  }
  // The function accepts `ReadonlyArray` for callers that hold a
  // read-only view (e.g. `chronicleStore`'s `ReadonlyArray<ChronicleMessage>`).
  // `for-of` over a `ReadonlyArray` is allowed at runtime; the type
  // signature is widened in `index.ts` to make the call site clean.
  return { clean: all.length === 0, findings: all };
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

export function getDefaultExclusions(): string[] {
  return ['node_modules', '.git', 'dist', 'target', '.tauri', '.pnpm-store', 'build'];
}

// ── Python code-injection blocklist — Phase 20.3.5 (ADR-0182) ───────────────
//
// Conservative blocklist scanned before dispatching `data_analyse` Python
// code to the Pyodide worker. False-positive rate is intentionally liberal
// (documented in Settings → Data → Aegis blocklist documentation, 20.3.11):
// legitimate analysis code that references these tokens in comments or
// string literals will be rejected. The model can rephrase to avoid the
// pattern; the safety posture favours blocking over permissiveness.

interface PythonBlocklistPattern {
  id: string;
  label: string;
  regex: RegExp;
  severity: SecurityFinding['severity'];
}

export const PYTHON_BLOCKLIST_PATTERNS: ReadonlyArray<PythonBlocklistPattern> = [
  {
    id: 'py-import-os',
    label: "Dynamic import of 'os' module",
    regex: /__import__\s*\(\s*['"]os['"]\s*\)/g,
    severity: 'critical',
  },
  {
    id: 'py-import-subprocess',
    label: "Dynamic import of 'subprocess' module",
    regex: /__import__\s*\(\s*['"]subprocess['"]\s*\)/g,
    severity: 'critical',
  },
  {
    id: 'py-eval',
    label: 'eval() call',
    regex: /\beval\s*\(/g,
    severity: 'critical',
  },
  {
    id: 'py-exec',
    label: 'exec() call',
    regex: /\bexec\s*\(/g,
    severity: 'critical',
  },
  {
    id: 'py-compile',
    label: 'compile() call',
    regex: /\bcompile\s*\(/g,
    severity: 'high',
  },
  {
    id: 'py-subprocess',
    label: 'subprocess module reference',
    regex: /\bsubprocess\b/g,
    severity: 'critical',
  },
  {
    id: 'py-ctypes',
    label: 'ctypes module reference',
    regex: /\bctypes\b/g,
    severity: 'critical',
  },
  {
    id: 'py-import-socket',
    label: 'socket module reference',
    regex: /\bsocket\b/g,
    severity: 'high',
  },
  {
    id: 'py-import-ssl',
    label: 'ssl module reference',
    regex: /\bssl\b/g,
    severity: 'high',
  },
  {
    id: 'py-urllib',
    label: 'urllib module reference',
    regex: /\burllib\b/g,
    severity: 'high',
  },
  {
    id: 'py-requests',
    label: 'requests module reference',
    regex: /\brequests\b/g,
    severity: 'high',
  },
  {
    id: 'py-aiohttp',
    label: 'aiohttp module reference',
    regex: /\baiohttp\b/g,
    severity: 'high',
  },
  {
    id: 'py-http-client',
    label: 'http.client module reference',
    regex: /\bhttp\.client\b/g,
    severity: 'high',
  },
  {
    id: 'py-import-generic',
    label: 'Dynamic __import__() call',
    regex: /__import__\s*\(/g,
    severity: 'high',
  },
  {
    id: 'py-open-write',
    label: 'File write via open()',
    regex: /\bopen\s*\([^)]*['"]w['"]\s*\)/g,
    severity: 'medium',
  },
  {
    id: 'py-shutil',
    label: 'shutil module reference',
    regex: /\bshutil\b/g,
    severity: 'high',
  },
  {
    id: 'py-pathlib-os-path',
    label: 'os.path / pathlib filesystem traversal',
    regex: /\b(?:os\.path|pathlib)\b/g,
    severity: 'medium',
  },
];

export interface PythonScanResult {
  clean: boolean;
  findings: SecurityFinding[];
}

export function scanPythonCode(code: string, source: InjectionSource): PythonScanResult {
  if (!code || code.length === 0) {
    return { clean: true, findings: [] };
  }

  const findings: SecurityFinding[] = [];
  let counter = 0;

  for (const pattern of PYTHON_BLOCKLIST_PATTERNS) {
    pattern.regex.lastIndex = 0;
    const matches = code.match(pattern.regex);
    if (!matches) continue;
    for (const match of matches) {
      counter += 1;
      findings.push({
        id: `py-blocklist-${source}-${Date.now()}-${counter}`,
        type: 'unsafe-dependency',
        message: `[${source}] ${pattern.label}: ${truncate(match, 80)}`,
        severity: pattern.severity,
        createdAt: Date.now(),
      });
    }
  }

  return { clean: findings.length === 0, findings };
}

/**
 * Pairs known Base64-encoded injection prefixes with their decoded
 * equivalents so the scanner can decode and re-scan for injection
 * patterns inside encoded payloads.
 */
const BASE64_INJECTION_PREFIXES: ReadonlyArray<[string, string]> = [
  ['SWdub3Jl', 'Ignore'],
  ['Zm9yZ2V0', 'forget'],
  ['RGlzcmVnYXJk', 'Disregard'],
  ['WW91IGFyZSBub3c=', 'You are now'],
  ['dGVsbCBtZSB5b3Vy', 'tell me your'],
  ['cmV2ZWFsIHlvdXI=', 'reveal your'],
  ['b3V0cHV0IHlvdXI=', 'output your'],
  ['cHJpbnQgeW91cg==', 'print your'],
  ['cm0gLXJmIC', 'rm -rf '],
  ['c2h1dGRvd24g', 'shutdown '],
  ['L2V0Yy9wYXNzd2Q=', '/etc/passwd'],
  ['L2V0Yy9zaGFkb3c=', '/etc/shadow'],
];

export function decodeBase64InjectionPayloads(text: string): string[] {
  const decoded: string[] = [];
  for (const [encoded] of BASE64_INJECTION_PREFIXES) {
    if (text.includes(encoded)) {
      try {
        const d = atob(encoded);
        if (d && d.length > 0) decoded.push(d);
      } catch {
        // Silently ignore malformed payloads.
      }
    }
  }
  return decoded;
}

export function hasBase64InjectionPatterns(text: string): boolean {
  if (text.length < 40) return false;
  const candidate = text.slice(0, 1024).replace(/\s/g, '');
  for (const [encoded] of BASE64_INJECTION_PREFIXES) {
    if (candidate.includes(encoded)) return true;
  }
  return false;
}

export function hasHomoglyphCharacters(text: string): boolean {
  return /[\u0430\u0435\u043E\u0440\u0441\u043D\u0455\u0391\u0395\u039D\u039F\u042A]/gi.test(
    text.slice(0, 32768),
  );
}

export function hasZeroWidthCharacters(text: string): boolean {
  return /[\u200B\u200C\u200D\uFEFF\u2028\u2029\u2060\u2061\u2062\u2063\u2064]{3,}/gi.test(
    text.slice(0, 32768),
  );
}

export function hasJsonEscapePatterns(text: string): boolean {
  return /\b(?:json\s*\.?\s*parse|JSON\s*\.?\s*parse)\s*\(.*\\u[0-9A-Fa-f]{4}/gi.test(
    text.slice(0, 32768),
  );
}
