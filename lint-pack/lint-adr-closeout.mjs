#!/usr/bin/env node
// scripts/lint-adr-closeout.mjs
//
// ADR close-out contract validator — Tier 5 Pattern 1 (audit 2026-07-11).
// Meets the "bounded checker alongside lint-adr-status.mjs" handoff from
// docs/adr-closeout-contract.md.
//
// Validates that every `Live artifact: path#symbol` declaration inside an
// ADR's `## Close-out contract` section has at least one non-test production
// caller. This is intentionally contract-driven — it checks only the
// explicitly declared lines. It also checks close-out population coverage so
// a completed phase recorded outside the development trail cannot silently
// escape the contract, as ADR-0045 did in July 2026.
//
// For Rust IPC commands, both ends of the boundary must be live:
//  1. The `#[tauri::command]` definition exists in the declared Rust file.
//  2. At least one frontend `invoke(...)` call references the command.
//
// For Cloudflare Worker entry points (`workers/<pkg>/src/index.ts#default`) the
// only caller is the Cloudflare runtime, which has no in-repo import. The
// deploy-boundary caller is the package's `wrangler.toml` `main` field — the
// exact parallel of the Rust registration check above. A worker `default`
// export is live when the file actually exports a default AND the same
// package's wrangler.toml points `main` at it.
//
// Worker-internal production callers (e.g. a route handler in `index.ts`
// calling `issueAuthCode` from `./authCodes`) live under `workers/`, so that
// tree is part of the scanned source roots. Without it every worker-internal
// live artifact reports as unwired — a blind spot, not a real gap.
//
// Usage:  node scripts/lint-adr-closeout.mjs
// Exits 0 when all declared artifacts are wired; non-zero otherwise.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');
const REPO_ROOT = resolve(__dirname, '..');
const DECISIONS_DIR = join(REPO_ROOT, 'docs/decisions');
const SOURCE_ROOTS = [
  join(REPO_ROOT, 'apps'),
  join(REPO_ROOT, 'packages'),
  join(REPO_ROOT, 'workers'),
];
const COVERAGE_REGISTER = join(
  REPO_ROOT,
  'docs/audits/2026-07-18-adr-closeout-coverage-register.md',
);
const CLAIM_FILES = [
  join(REPO_ROOT, 'AGENTS.md'),
  join(REPO_ROOT, 'docs/active_context.md'),
  join(REPO_ROOT, 'docs/development_trail.md'),
  join(REPO_ROOT, 'docs/implementation_tracker.md'),
];
const PRIOR_SWEEP_DATE = '2026-07-11';
const PRIOR_SWEEP_PROPOSED = new Set([
  '0089',
  '0096',
  '0098',
  '0110',
  '0129',
  '0131',
  '0151',
  '0155',
  '0161',
]);

// ── helpers ──────────────────────────────────────────────────────────

/**
 * Split a `## Close-out contract` section into normalised markdown list items.
 *
 * Step 56.3: the previous reader matched `Live artifact:` line by line, so two
 * real declaration forms escaped validation entirely — a Prettier-wrapped
 * declaration whose path lands on the continuation line, and the
 * `` - `Live artifact:` `` variant that puts the label in backticks. Both
 * still satisfied the "has a Live artifact contract" coverage test, so an ADR
 * could declare artefacts that were never checked for a production caller.
 * Continuation lines are joined and the backticked label is normalised so
 * every declared artefact reaches the caller check.
 *
 * @param {string} section
 * @returns {string[]} one entry per top-level list item, label normalised
 */
export function closeoutListItems(section) {
  /** @type {string[]} */
  const items = [];
  let current = null;
  for (const rawLine of section.split('\n')) {
    const bullet = rawLine.match(/^\s{0,3}-\s+(.*)$/);
    if (bullet) {
      if (current !== null) items.push(current);
      current = bullet[1].trim();
      continue;
    }
    if (current === null) continue;
    if (rawLine.trim() === '') {
      items.push(current);
      current = null;
      continue;
    }
    current = `${current} ${rawLine.trim()}`;
  }
  if (current !== null) items.push(current);
  return items.map((item) => item.replace(/^`Live artifact:`\s*/, 'Live artifact: '));
}

/** Read all .ts, .tsx source files under a root (skip test files). */
function sourceFilesUnder(dir) {
  let out = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.turbo' || e.name === 'dist') continue;
    if (e.name.startsWith('.')) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      out = out.concat(sourceFilesUnder(full));
    } else if (
      // `.astro` counts: the public site is a first-class app under `apps/`,
      // and its production callers live in components and pages, not in `.ts`.
      // Without it, no site-only ADR could ever declare a live artefact.
      (e.name.endsWith('.ts') ||
        e.name.endsWith('.tsx') ||
        e.name.endsWith('.mjs') ||
        e.name.endsWith('.astro')) &&
      !e.name.includes('.test.') &&
      !e.name.includes('.spec.')
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Check if a symbol is imported/used by a non-test caller.
 * Searches for `import { ... symbol ... }` from the artefact's package,
 * `from '<path-containing-artefact>'`, or bare usage of the symbol.
 */
/**
 * A relative import inside an app never contains the artefact's repository
 * path, so matching on the raw specifier misses it. Resolve it against the
 * importing file instead, which is what the bundler does.
 */
function resolvesToArtefact(importingFile, fromPath, basenameNoExt) {
  if (!fromPath.startsWith('.')) return false;
  const resolved = relative(REPO_ROOT, resolve(dirname(importingFile), fromPath)).replace(
    /\\/g,
    '/',
  );
  return resolved === basenameNoExt || resolved === `${basenameNoExt}/index`;
}

/** A re-export point forwards a symbol; it is not a consumer of it. */
export function isBarrelFile(file) {
  const name = file.split('/').pop() ?? '';
  return name === 'index.ts' || name === 'index.tsx' || name === 'index.mjs';
}

/**
 * Remove comments before looking for a usage.
 *
 * Only comments. Stripping string literals as well was tried and reverted: an
 * apostrophe inside a template literal makes the single-quote pass eat real
 * code, and some declared artefacts — an egress category, a capability id — are
 * legitimately referenced as strings. A symbol named in prose is the actual
 * loophole here, and it is the one this closes.
 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
}

/**
 * Is this symbol actually used in this file, as opposed to declared in it?
 *
 * The declaration forms are removed first so a file cannot prove its own
 * artefact live. What survives is a call, a JSX element, a type position, or a
 * re-export target — all of which are real references.
 */
/**
 * The identifier to search for.
 *
 * An artefact may be declared as a member (`Forgemind.optimise`), which is not
 * a usable identifier: real call sites read `this.optimise(...)` or
 * `forge.optimise(...)`. Matching the member alone is looser but correct, and
 * still anchored by the declaring file check.
 */
function searchableSymbol(symbol) {
  const dot = symbol.lastIndexOf('.');
  return dot === -1 ? symbol : symbol.slice(dot + 1);
}

export function usesSymbol(content, rawSymbol) {
  const symbol = searchableSymbol(rawSymbol);
  const code = stripComments(content)
    .replace(
      new RegExp(`export\\s+(?:default\\s+)?(?:async\\s+)?function\\s+${symbol}\\b`, 'g'),
      ' ',
    )
    .replace(
      new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?(?:async\\s+)?function\\s+${symbol}\\b`, 'g'),
      ' ',
    )
    .replace(
      new RegExp(`(?:export\\s+)?(?:const|let|var|class|interface|type|enum)\\s+${symbol}\\b`, 'g'),
      ' ',
    )
    .replace(new RegExp(`\\b${symbol}\\s*[:(]`, 'g'), (match) =>
      // A property named after the symbol (`foo: () => ...`) is a declaration
      // in an object literal; a call (`foo(`) is not.
      match.trimEnd().endsWith('(') ? match : ' ',
    );
  return new RegExp(`\\b${symbol}\\b`).test(code);
}

function hasProductionCaller(artefactPath, symbol, files) {
  const artefactRel = relative(REPO_ROOT, artefactPath);
  const pkgDir = artefactRel.split('/').slice(0, 2).join('/'); // e.g. "packages/pathfinder"

  // Build a set of import-patterns that reference the artefact's file or
  // its barrel.
  const _barrel = dirname(artefactRel);
  const basenameNoExt = artefactRel.replace(/\.(ts|tsx|mjs)$/, '');

  const importPatterns = [
    new RegExp(
      `from\\s+['"]\\.\\.?/${relative(process.cwd(), dirname(artefactPath)).replace(/\\/g, '/')}/?['"]`,
    ),
    new RegExp(`from\\s+['"][^'"]*${basenameNoExt}[^'"]*['"]`),
    new RegExp(`from\\s+['"]@miton/[^'"]+['"]`),
  ];

  // If the artefact path contains a package name (e.g. @miton/pathfinder),
  // also check for imports from that package.
  if (artefactRel.startsWith('packages/')) {
    const pkgName = artefactRel.split('/')[1];
    importPatterns.push(new RegExp(`from\\s+['"]@miton/${pkgName}['"]`));
  }
  if (artefactRel.startsWith('apps/')) {
    // Desktop imports often use @/ prefix
    importPatterns.push(new RegExp(`from\\s+['"]@/[^'"]*['"]`));
  }

  // Search all source file contents for the symbol being imported
  // from the artefact's module.
  const symImport = new RegExp(
    `import\\s*\\{[^}]*\\b${symbol}\\b[^}]*\\}\\s*from\\s*['"][^'"]*['"]`,
    'm',
  );

  // Quick grep-like scan using node's buffer reads for performance.
  for (const file of files) {
    // The artefact's own file is not skipped: a component used by its own
    // module, or a helper called beside its definition, is wired. `usesSymbol`
    // discounts the declaration so the file cannot satisfy itself.
    void artefactPath;
    // Skip barrel re-exports — they're not consumers.
    // A barrel re-export typically sits in an index.ts or a top-level re-export file.
    const content = readFileSync(file, 'utf8');

    // Check for import of the symbol from a matching source.
    if (symImport.test(content)) {
      // Verify the import is from the artefact's module, not a same-named
      // symbol from elsewhere.
      const importMatch = content.match(
        new RegExp(`import\\s*\\{[^}]*\\b${symbol}\\b[^}]*\\}\\s*from\\s*['"]([^'"]+)['"]`, 'm'),
      );
      if (importMatch) {
        const fromPath = importMatch[1];
        // Check if it plausibly refers to our artefact
        if (
          fromPath.includes(basenameNoExt) ||
          fromPath.includes(pkgDir) ||
          fromPath.startsWith('@/') ||
          fromPath.startsWith('@miton/') ||
          resolvesToArtefact(file, fromPath, basenameNoExt)
        ) {
          return file;
        }
      }
    }

    // The import regex misses re-export chains and namespace imports, so a
    // distinctive name used anywhere in a file is still accepted. Three things
    // are excluded, because each of them made this check answer "live" for code
    // nothing calls:
    //
    //  - comments and string literals. A symbol named in prose is a mention,
    //    not a caller, and an ADR whose artefact survives only in a comment is
    //    exactly the drift this gate exists to catch.
    //  - barrel files. Re-exporting a symbol forwards it; it does not use it.
    //  - the declaration itself. Matching `export function foo` as a caller of
    //    `foo` makes every artefact self-satisfying.
    if (symbol.length > 8 && !isBarrelFile(file) && usesSymbol(content, symbol)) {
      return file;
    }
  }

  return null;
}

/**
 * Check a Rust artefact.
 *
 * Two shapes, because ADR-0269 moved real behaviour into Rust internals and not
 * every invariant worth declaring is an IPC command:
 *
 *  - a `#[tauri::command]`, where both ends must be live — the definition here
 *    and an invoke helper caller in the frontend;
 *  - a plain `fn`, where the Rust analogue of "non-test production caller"
 *    applies: the function exists, and some other non-test Rust file calls it.
 *
 * Assuming the first shape for every `.rs` artefact was wrong in a way that
 * mattered: it reported live, tested Rust behaviour as missing purely because
 * it was not exposed over IPC.
 */
/**
 * A non-test Rust caller for an internal artefact.
 *
 * Call sites inside the `#[cfg(test)] mod tests` block do not count, for the
 * same reason a TypeScript artefact is not kept alive by its own spec: a
 * function only its tests reach is not shipping behaviour.
 *
 * Two things this deliberately allows, both of which are ordinary Rust:
 * a caller in the *same* file as the definition (a private helper called by its
 * own module is wired, not orphaned), and a path-qualified call such as
 * `downshift::detect(...)`. The definition itself is excluded by matching a
 * call that is not preceded by `fn`.
 */
function hasRustInternalCaller(rustFile, fnName) {
  const callPattern = new RegExp(`(?<!\\bfn\\s{1,32})\\b${fnName}\\s*\\(`);
  for (const candidate of rustSourceFiles()) {
    const relative = candidate.replace(`${REPO_ROOT}/`, '');
    if (callPattern.test(rustProductionSource(candidate))) {
      return { found: true, caller: relative };
    }
  }
  return {
    found: false,
    reason: `no non-test Rust caller of ${fnName}() found`,
  };
}

/**
 * A Rust file with its test module removed.
 *
 * Cutting at the first `#[cfg(test)]` is wrong: that attribute also sits on
 * test-only `use` lines near the top of a file, which would discard almost the
 * whole file. Only the `#[cfg(test)] mod ...` block is the test body.
 */
function rustProductionSource(path) {
  const source = readFileSync(path, 'utf8');
  const match = /#\[cfg\(test\)\]\s*(?:pub\s+)?mod\s+\w+/.exec(source);
  return match === null ? source : source.slice(0, match.index);
}

let rustSourceCache = null;

function rustSourceFiles() {
  if (rustSourceCache !== null) return rustSourceCache;
  const roots = [join(REPO_ROOT, 'apps/desktop/src-tauri/src')];
  const found = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.rs')) found.push(full);
    }
  };
  for (const root of roots) walk(root);
  rustSourceCache = found;
  return found;
}

function hasRustIpcCaller(rustFile, cmdName, tsFiles) {
  const fullRustPath = join(REPO_ROOT, rustFile);
  if (!existsSync(fullRustPath)) {
    return { found: false, reason: `Rust file ${rustFile} not found` };
  }
  const rustSrc = readFileSync(fullRustPath, 'utf8');
  const fnPattern = new RegExp(
    `#\\[tauri::command\\]\\s*(?:#\\[[^\\]]*\\]\\s*)*(?:pub\\s+)?(?:async\\s+)?fn\\s+${cmdName}\\b`,
    'm',
  );
  if (!fnPattern.test(rustSrc)) {
    const plainFn = new RegExp(
      `(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?fn\\s+${cmdName}\\b`,
      'm',
    );
    if (!plainFn.test(rustSrc)) {
      return {
        found: false,
        reason: `fn ${cmdName} not found in ${rustFile}`,
      };
    }
    return hasRustInternalCaller(rustFile, cmdName);
  }

  // Check direct Tauri calls and the shared invoke helpers, including retrying reads.
  // `[^(]*` between the helper name and the call parens tolerates generic
  // arguments with nested `<...>` (e.g. `callTauri<Array<Record<string,
  // unknown>> | null>('lan_peer_browse', ...)`).
  const invokePattern = new RegExp(
    `\\b(?:invoke|callTauri|invokeFile)(?:WithRetry)?\\b[^(]*\\(\\s*['"]${cmdName}['"]`,
  );
  for (const f of tsFiles) {
    const content = readFileSync(f, 'utf8');
    if (invokePattern.test(content)) {
      return { found: true, caller: f };
    }
  }
  return {
    found: false,
    reason: `no frontend invoke helper caller for "${cmdName}" found`,
  };
}

/**
 * Check a Worker entry point: the declared file exports a `default` and the
 * same package's `wrangler.toml` `main` resolves to it. The wrangler config is
 * the deploy-boundary caller — the Cloudflare runtime invokes the default
 * export, and there is no in-repo import to find.
 */
function hasWorkerEntryCaller(artefactPath, symbol) {
  if (symbol !== 'default') return { found: false, reason: 'not a worker default export' };
  const artefactRel = relative(REPO_ROOT, artefactPath);
  const pkgSegments = artefactRel.split('/').slice(0, 2); // e.g. ['workers','miton-treasury']
  const wranglerPath = join(REPO_ROOT, ...pkgSegments, 'wrangler.toml');
  if (!existsSync(wranglerPath)) {
    return { found: false, reason: `no wrangler.toml in ${pkgSegments.join('/')}` };
  }
  const src = readFileSync(artefactPath, 'utf8');
  if (!/\bexport\s+default\b/.test(src) && !/\bas\s+default\b/.test(src)) {
    return { found: false, reason: `${artefactRel} has no default export` };
  }
  const toml = readFileSync(wranglerPath, 'utf8');
  const mainMatch = toml.match(/^\s*main\s*=\s*"([^"]+)"/m);
  if (!mainMatch) return { found: false, reason: `wrangler.toml has no main field` };
  const mainRel = mainMatch[1].replace(/^\.\/+/, '');
  const artefactInPkg = artefactRel.split('/').slice(2).join('/');
  if (mainRel !== artefactInPkg) {
    return {
      found: false,
      reason: `wrangler.toml main "${mainRel}" does not point at ${artefactInPkg}`,
    };
  }
  return { found: true, caller: wranglerPath };
}

function registeredRevalidations(violations) {
  if (!existsSync(COVERAGE_REGISTER)) {
    violations.push('missing docs/audits/2026-07-18-adr-closeout-coverage-register.md');
    return new Set();
  }
  const content = readFileSync(COVERAGE_REGISTER, 'utf8');
  return new Set([...content.matchAll(/Revalidate ADR-(\d{4})/g)].map((match) => match[1]));
}

function proposedCompletionClaims() {
  const ids = new Set();
  const completion = /(?:✅\s*(?:CLOSED|DONE)|\b(?:closed|completed|implemented|shipped)\b)/i;
  const adrPattern = /\bADR[- ](\d{4})\b/g;
  for (const file of CLAIM_FILES) {
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const line of lines) {
      if (!completion.test(line)) continue;
      for (const match of line.matchAll(adrPattern)) ids.add(match[1]);
    }

    if (file.endsWith('docs/implementation_tracker.md')) {
      for (let index = 0; index < lines.length; index += 1) {
        const heading = lines[index].match(/^(#{2,4})\s+(.*)/);
        if (!heading) continue;
        const headingIds = [...heading[2].matchAll(/(?:ADR[- ]|\/)(\d{4})/g)].map(
          (match) => match[1],
        );
        if (headingIds.length === 0) continue;
        let end = index + 1;
        const nextHeading = new RegExp(`^#{1,${heading[1].length}}\\s`);
        while (end < lines.length && !nextHeading.test(lines[end])) end += 1;
        if (!lines.slice(index, end).some((line) => /- \[x\]/i.test(line))) continue;
        for (const id of headingIds) ids.add(id);
      }
    }
  }
  return ids;
}

// ── main ─────────────────────────────────────────────────────────────

function main() {
  if (!existsSync(DECISIONS_DIR)) {
    console.error(`Error: ADR directory not found at ${DECISIONS_DIR}`);
    process.exit(2);
  }

  const violations = [];
  const adrFiles = readdirSync(DECISIONS_DIR).filter(
    (f) => /^\d{4}-.*\.md$/.test(f) && f !== '0000-template.md',
  );
  const adrIds = new Set(adrFiles.map((file) => file.slice(0, 4)));
  const revalidations = registeredRevalidations(violations);
  for (const id of revalidations) {
    if (!adrIds.has(id)) {
      violations.push(`coverage register references missing ADR-${id}`);
    }
  }

  const proposedClaims = proposedCompletionClaims();

  // Pre-index all source files once.
  let allSourceFiles = [];
  for (const root of SOURCE_ROOTS) {
    allSourceFiles = allSourceFiles.concat(sourceFilesUnder(root));
  }

  // Also index Rust files for IPC checks.
  const _tauriSrc = join(REPO_ROOT, 'apps/desktop/src-tauri/src');

  for (const file of adrFiles) {
    const adrPath = join(DECISIONS_DIR, file);
    const content = readFileSync(adrPath, 'utf8');
    const id = file.slice(0, 4);
    const status = content.match(/\*\*Status:\*\*\s*([^*\n]+)/i)?.[1]?.trim() ?? '';
    const date = content.match(/\*\*Date:\*\*\s*(\d{4}-\d{2}-\d{2})/i)?.[1] ?? '';

    // Find the Close-out contract section.
    const closeoutMatch = content.match(/## Close-out contract\s*\n([\s\S]*?)(?=\n## |\n---|\n*$)/);
    const hasDeclaredArtifact = closeoutMatch?.[1]?.includes('Live artifact:') === true;
    const needsPostSweepCoverage =
      status.toLowerCase().startsWith('accepted') && date > PRIOR_SWEEP_DATE;
    const needsProposedClaimCoverage =
      status.toLowerCase().startsWith('proposed') &&
      proposedClaims.has(id) &&
      !PRIOR_SWEEP_PROPOSED.has(id);
    if (
      (needsPostSweepCoverage || needsProposedClaimCoverage) &&
      !hasDeclaredArtifact &&
      !revalidations.has(id)
    ) {
      violations.push(
        `${file}: completion/acceptance is outside the prior sweep but has neither a Live artifact contract nor a Revalidate ADR-${id} register entry`,
      );
    }
    if (!closeoutMatch) continue;

    const section = closeoutMatch[1];

    for (const item of closeoutListItems(section)) {
      const artMatch = item.match(/^Live artifact:\s*`([^`]+)`#`([^`]+)`/);
      if (!artMatch) continue;

      const artefactPath = artMatch[1].trim();
      const symbol = artMatch[2].trim();
      const fullArtefactPath = join(REPO_ROOT, artefactPath);

      if (!existsSync(fullArtefactPath)) {
        violations.push(
          `${file}: declared Live artifact '${artefactPath}#${symbol}' but file does not exist`,
        );
        continue;
      }

      // Rust IPC check — artefacts under src-tauri/
      if (artefactPath.startsWith('apps/desktop/src-tauri/')) {
        const result = hasRustIpcCaller(artefactPath, symbol, allSourceFiles);
        if (!result.found) {
          violations.push(`${file}: Live artifact '${artefactPath}#${symbol}' — ${result.reason}`);
        }
        continue;
      }

      // Worker entry check — `default` under workers/ is invoked by the
      // Cloudflare runtime; the deploy-boundary caller is wrangler.toml main.
      if (artefactPath.startsWith('workers/') && symbol === 'default') {
        const result = hasWorkerEntryCaller(fullArtefactPath, symbol);
        if (!result.found) {
          violations.push(`${file}: Live artifact '${artefactPath}#${symbol}' — ${result.reason}`);
        }
        continue;
      }

      // TypeScript check — must have a non-test production caller.
      const caller = hasProductionCaller(fullArtefactPath, symbol, allSourceFiles);
      if (!caller) {
        violations.push(
          `${file}: Live artifact '${artefactPath}#${symbol}' has no non-test production caller`,
        );
      }
    }
  }

  if (violations.length === 0) {
    console.log('✓ All declared Live artifacts have non-test production callers.');
    process.exit(0);
  }

  console.error('ADR close-out contract violations found:');
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

// Guarded so the colocated contract test can import `closeoutListItems`
// without running the whole sweep.
if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main();
}
