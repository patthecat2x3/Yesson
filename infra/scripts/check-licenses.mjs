#!/usr/bin/env node
/**
 * Yesson R1 Automated OSI License Checker (JS/TS pnpm workspaces + Rust Cargo metadata).
 *
 * Usage:
 *   node infra/scripts/check-licenses.mjs [--json] [--skip-rust]
 *
 * Exits 0 when 100% of JS packages and Rust crates satisfy allowed OSI / permissive licenses
 * and zero banned non-OSI packages are present. Exits 1 otherwise.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Canonical OSI-approved SPDX identifiers allowed under Governance Law R1. */
export const OSI_APPROVED_LICENSES = new Set([
  '0BSD',
  'AFL-2.1',
  'AFL-3.0',
  'Apache-2.0',
  'Artistic-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSD-3-Clause-Clear',
  'BSL-1.0',
  'EPL-2.0',
  'ISC',
  'LGPL-2.1-only',
  'LGPL-2.1-or-later',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'MS-PL',
  'NCSA',
  'OFL-1.1',
  'PostgreSQL',
  'Python-2.0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'UPL-1.0',
  'Zlib',
]);

/**
 * Permissive public-domain / model licenses cleared alongside OSI licenses
 * (e.g. CC0-1.0 tiny-keccak in Tauri, BlueOak-1.0.0 minimatch/graceful-fs in ESLint/npm tooling).
 * Strictly excludes CC-BY-*, CDLA-*, GPL-*, AGPL-*, SSPL-*, BUSL-*, WTFPL, and proprietary licenses.
 */
export const PERMISSIVE_PUBLIC_DOMAIN_LICENSES = new Set(['BlueOak-1.0.0', 'CC0-1.0', 'Unlicense']);

export const ALLOWED_LICENSES = new Set([
  ...OSI_APPROVED_LICENSES,
  ...PERMISSIVE_PUBLIC_DOMAIN_LICENSES,
]);

export const ALLOWED_EXCEPTIONS = new Set([
  'Classpath-exception-2.0',
  'Font-exception-2.0',
  'GCC-exception-3.1',
  'LLVM-exception',
]);

/** Packages previously removed under BUG-003 / MS-10 R1 audits that must never re-enter. */
export const BANNED_PACKAGES = new Set(['caniuse-lite', 'webpki-roots']);

const CANONICAL_BY_LOWER = new Map(
  Array.from(ALLOWED_LICENSES).map((id) => [id.toLowerCase(), id]),
);

const CANONICAL_EXCEPTION_BY_LOWER = new Map(
  Array.from(ALLOWED_EXCEPTIONS).map((id) => [id.toLowerCase(), id]),
);

/**
 * Tokenize an SPDX license expression (supporting standard OR/AND/WITH/parentheses
 * as well as legacy Cargo `/` disjunction syntax like `MIT/Apache-2.0`).
 */
function tokenizeSpdx(raw) {
  const tokens = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === '/') {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    let j = i;
    while (j < raw.length && !/[\s()/]/.test(raw[j])) {
      j += 1;
    }
    const word = raw.slice(i, j);
    const upper = word.toUpperCase();
    if (upper === 'AND' || upper === 'OR' || upper === 'WITH') {
      tokens.push({ type: upper, value: word });
    } else {
      tokens.push({ type: 'IDENT', value: word });
    }
    i = j;
  }
  return tokens;
}

/**
 * Evaluate whether an SPDX license expression satisfies Yesson's R1 license policy.
 * - `A OR B` / `A / B` passes if at least one branch is allowed.
 * - `A AND B` passes only if every branch is allowed.
 * - `A WITH E` passes only if `A` is allowed and `E` is an allowed exception.
 */
export function evaluateSpdxExpression(rawExpression) {
  if (typeof rawExpression !== 'string' || rawExpression.trim().length === 0) {
    return { ok: false, reason: 'missing license expression' };
  }
  const trimmed = rawExpression.trim();
  if (/^(unknown|unlicensed|proprietary|custom|none)$/i.test(trimmed)) {
    return { ok: false, reason: `disallowed license "${trimmed}"` };
  }
  if (/^see license in\b/i.test(trimmed)) {
    return { ok: false, reason: `unverified file reference "${trimmed}"` };
  }

  const tokens = tokenizeSpdx(trimmed);
  if (tokens.length === 0) {
    return { ok: false, reason: 'empty license expression' };
  }

  let cursor = 0;

  function parseOr() {
    let result = parseAnd();
    while (
      cursor < tokens.length &&
      (tokens[cursor].type === 'OR' || tokens[cursor].type === '/')
    ) {
      cursor += 1;
      const right = parseAnd();
      result = {
        ok: result.ok || right.ok,
        disallowed: result.ok || right.ok ? [] : [...result.disallowed, ...right.disallowed],
      };
    }
    return result;
  }

  function parseAnd() {
    let result = parsePrimary();
    while (cursor < tokens.length && tokens[cursor].type === 'AND') {
      cursor += 1;
      const right = parsePrimary();
      result = {
        ok: result.ok && right.ok,
        disallowed: [...result.disallowed, ...right.disallowed],
      };
    }
    return result;
  }

  function parsePrimary() {
    const tok = tokens[cursor];
    if (!tok) {
      throw new Error(`Unexpected end of license expression "${trimmed}"`);
    }
    if (tok.type === '(') {
      cursor += 1;
      const inner = parseOr();
      if (!tokens[cursor] || tokens[cursor].type !== ')') {
        throw new Error(`Unclosed "(" in license expression "${trimmed}"`);
      }
      cursor += 1;
      return inner;
    }
    if (tok.type !== 'IDENT') {
      throw new Error(`Unexpected token "${tok.value}" in license expression "${trimmed}"`);
    }
    cursor += 1;
    const baseOk = CANONICAL_BY_LOWER.has(tok.value.toLowerCase());
    let excOk = true;
    let display = tok.value;
    if (cursor < tokens.length && tokens[cursor].type === 'WITH') {
      cursor += 1;
      const excTok = tokens[cursor];
      if (!excTok || excTok.type !== 'IDENT') {
        throw new Error(`Expected exception identifier after WITH in "${trimmed}"`);
      }
      cursor += 1;
      excOk = CANONICAL_EXCEPTION_BY_LOWER.has(excTok.value.toLowerCase());
      display = `${tok.value} WITH ${excTok.value}`;
    }
    if (baseOk && excOk) {
      return { ok: true, disallowed: [] };
    }
    return { ok: false, disallowed: [display] };
  }

  try {
    const outcome = parseOr();
    if (cursor !== tokens.length) {
      return {
        ok: false,
        reason: `unexpected trailing token "${tokens[cursor].value}" in "${trimmed}"`,
      };
    }
    if (outcome.ok) {
      return { ok: true };
    }
    const uniqueDisallowed = Array.from(new Set(outcome.disallowed));
    return {
      ok: false,
      reason: `disallowed license(s): ${uniqueDisallowed.join(', ')}`,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

function runPnpmLicensesList(cwd) {
  const execOpts = {
    cwd,
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  if (process.platform === 'win32') {
    return execFileSync(
      'cmd.exe',
      ['/d', '/s', '/c', 'pnpm', '-r', 'licenses', 'list', '--json'],
      execOpts,
    );
  }
  return execFileSync('pnpm', ['-r', 'licenses', 'list', '--json'], execOpts);
}

function runCargoMetadata(manifestPath, includeLocked, cwd) {
  const args = ['metadata', '--manifest-path', manifestPath, '--format-version', '1'];
  if (includeLocked) {
    args.push('--locked');
  }
  return execFileSync('cargo', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function checkJsLicenses(rootDir) {
  const raw = runPnpmLicensesList(rootDir);
  const parsed = JSON.parse(raw);
  const violations = [];
  let totalPackages = 0;

  for (const [licenseBucket, entries] of Object.entries(parsed)) {
    if (!Array.isArray(entries)) continue;
    for (const pkg of entries) {
      totalPackages += 1;
      const name = String(pkg.name ?? 'unknown');
      const versions = Array.isArray(pkg.versions)
        ? pkg.versions.join(',')
        : String(pkg.version ?? '');
      const license = String(pkg.license ?? licenseBucket ?? '');

      if (BANNED_PACKAGES.has(name)) {
        violations.push({
          ecosystem: 'pnpm',
          package: `${name}@${versions}`,
          license,
          reason: `banned non-OSI package "${name}"`,
        });
        continue;
      }

      const evalResult = evaluateSpdxExpression(license);
      if (!evalResult.ok) {
        violations.push({
          ecosystem: 'pnpm',
          package: `${name}@${versions}`,
          license,
          reason: evalResult.reason ?? 'disallowed license',
        });
      }
    }
  }

  // Defense-in-depth: also assert banned packages do not appear in pnpm-lock.yaml
  const lockPath = path.join(rootDir, 'pnpm-lock.yaml');
  if (fs.existsSync(lockPath)) {
    const lockText = fs.readFileSync(lockPath, 'utf8');
    for (const banned of BANNED_PACKAGES) {
      const rx = new RegExp(`(?:^|[\\s/'"])${banned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}@`, 'm');
      if (rx.test(lockText)) {
        violations.push({
          ecosystem: 'pnpm-lock',
          package: banned,
          license: 'BANNED',
          reason: `banned package "${banned}" detected in pnpm-lock.yaml`,
        });
      }
    }
  }

  return { totalPackages, violations };
}

export function checkRustLicenses(rootDir, manifestRelPath = 'apps/desktop/src-tauri/Cargo.toml') {
  const manifestPath = path.join(rootDir, manifestRelPath);
  if (!fs.existsSync(manifestPath)) {
    return { totalCrates: 0, violations: [] };
  }

  const lockPath = path.join(path.dirname(manifestPath), 'Cargo.lock');
  const raw = runCargoMetadata(manifestPath, fs.existsSync(lockPath), rootDir);
  const metadata = JSON.parse(raw);
  const packages = Array.isArray(metadata.packages) ? metadata.packages : [];
  const workspaceMemberIds = new Set(
    Array.isArray(metadata.workspace_members) ? metadata.workspace_members : [],
  );
  const violations = [];
  let checkedCount = 0;

  for (const pkg of packages) {
    if (workspaceMemberIds.has(pkg.id)) {
      continue;
    }
    checkedCount += 1;
    const name = String(pkg.name ?? 'unknown');
    const version = String(pkg.version ?? '');
    const license = pkg.license ? String(pkg.license) : '';

    if (BANNED_PACKAGES.has(name)) {
      violations.push({
        ecosystem: 'cargo',
        package: `${name}@${version}`,
        license: license || '(none)',
        reason: `banned non-OSI crate "${name}"`,
      });
      continue;
    }

    const evalResult = evaluateSpdxExpression(license);
    if (!evalResult.ok) {
      violations.push({
        ecosystem: 'cargo',
        package: `${name}@${version}`,
        license: license || (pkg.license_file ? `FILE:${pkg.license_file}` : '(none)'),
        reason: evalResult.reason ?? 'disallowed license',
      });
    }
  }

  return { totalCrates: checkedCount, violations };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const asJson = args.has('--json');
  const skipRust = args.has('--skip-rust');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

  const jsResult = checkJsLicenses(rootDir);
  const rustResult = skipRust
    ? { totalCrates: 0, violations: [], skipped: true }
    : checkRustLicenses(rootDir);

  const violations = [...jsResult.violations, ...rustResult.violations];
  const summary = {
    ok: violations.length === 0,
    pnpmPackagesChecked: jsResult.totalPackages,
    cargoCratesChecked: rustResult.totalCrates,
    rustSkipped: skipRust,
    violationCount: violations.length,
    violations,
  };

  if (asJson) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    const rustNote = skipRust
      ? 'Cargo: skipped (--skip-rust)'
      : `Cargo: ${rustResult.totalCrates}/${rustResult.totalCrates - rustResult.violations.length === rustResult.totalCrates ? rustResult.totalCrates : rustResult.totalCrates - rustResult.violations.length} crates checked`;
    console.log(
      `[check-licenses] pnpm: ${jsResult.totalPackages} packages checked | ${rustNote} | violations: ${violations.length}`,
    );
    for (const v of violations) {
      console.error(`  FAIL [${v.ecosystem}] ${v.package} (${v.license}) — ${v.reason}`);
    }
  }

  if (violations.length > 0) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
