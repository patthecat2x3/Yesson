#!/usr/bin/env node
/**
 * Yesson Version-Sync CLI (ADR-0016 §1 / MS-20B).
 *
 * Synchronizes strict SemVer (X.Y.Z) across:
 *  - root `package.json`
 *  - `apps/ * /package.json`
 *  - `packages/ * /package.json`
 *  - `apps/desktop/src-tauri/Cargo.toml` (`[package] version`)
 *  - `apps/desktop/src-tauri/Cargo.lock` (`yesson-desktop` entry, keeping `--locked` green)
 *  - `apps/desktop/src-tauri/tauri.conf.json`
 *  - `infra/docker-compose.prod.yml` (`${YESSON_VERSION:-vX.Y.Z}` defaults)
 *  - `infra/docker/Dockerfile.server` & `infra/docker/Dockerfile.mcp` (`ARG APP_VERSION=X.Y.Z`, if present)
 *  - `apps/web/src/lib/hosting-presets.ts`, `apps/web/src/lib/app-version.ts`, `apps/web/vite.config.ts`
 *  - `infra/scripts/install-server.ps1`, `infra/scripts/install-server.sh`, `infra/scripts/yesson-update.sh`
 *
 * Usage:
 *   node infra/scripts/bump-version.mjs 2.1.0
 *   node infra/scripts/bump-version.mjs --check
 *   node infra/scripts/bump-version.mjs --check --expect-version v2.1.0
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEMVER_REGEX = /^v?(\d+\.\d+\.\d+)$/;

export function normalizeSemVer(raw) {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid SemVer value: expected string, got ${typeof raw}`);
  }
  const trimmed = raw.trim();
  const match = SEMVER_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid SemVer '${raw}': expected strict stable X.Y.Z or vX.Y.Z (e.g. 2.1.0 or v2.1.0)`,
    );
  }
  return match[1];
}

function listWorkspacePackageJsons(rootDir, parentFolder) {
  const base = path.join(rootDir, parentFolder);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parentFolder, entry.name, 'package.json').replace(/\\/g, '/'))
    .filter((rel) => fs.existsSync(path.join(rootDir, rel)))
    .sort();
}

function detectLineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function readJsonVersion(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  return typeof parsed.version === 'string' ? parsed.version : null;
}

function writeJsonVersion(filePath, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  const current = typeof parsed.version === 'string' ? parsed.version : null;
  if (current === version) {
    return { changed: false, previous: current };
  }

  // Prefer surgical top-level replacement so Prettier-formatted inline arrays (e.g. tauri.conf.json) stay untouched
  const topLevelVersionRe = /^(\s{2}"version"\s*:\s*")([^"]+)(")/m;
  if (current !== null && topLevelVersionRe.test(raw)) {
    const updated = raw.replace(topLevelVersionRe, `$1${version}$3`);
    fs.writeFileSync(filePath, updated, 'utf8');
    return { changed: true, previous: current };
  }

  let updatedObj;
  if ('version' in parsed) {
    parsed.version = version;
    updatedObj = parsed;
  } else {
    // Insert `version` immediately after `name` (or at the top) for clean package.json layout
    const entries = Object.entries(parsed);
    const next = {};
    let inserted = false;
    for (const [k, v] of entries) {
      next[k] = v;
      if (!inserted && (k === 'name' || k === 'productName')) {
        next.version = version;
        inserted = true;
      }
    }
    if (!inserted) {
      updatedObj = { version, ...next };
    } else {
      updatedObj = next;
    }
  }

  const serialized = `${JSON.stringify(updatedObj, null, 2)}\n`;
  fs.writeFileSync(filePath, serialized, 'utf8');
  return { changed: true, previous: current };
}

function readCargoTomlVersion(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let inPackage = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage) {
      const m = /^version\s*=\s*"([^"]+)"/.exec(trimmed);
      if (m) return m[1];
    }
  }
  return null;
}

function writeCargoTomlVersion(filePath, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const eol = detectLineEnding(raw);
  const lines = raw.split(/\r?\n/);
  let inPackage = false;
  let found = false;
  let previous = null;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('[')) {
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage) {
      const m = /^(\s*version\s*=\s*")([^"]+)(".*)$/.exec(lines[i]);
      if (m) {
        previous = m[2];
        found = true;
        if (previous !== version) {
          lines[i] = `${m[1]}${version}${m[3]}`;
        }
        break;
      }
    }
  }

  if (!found) {
    throw new Error(`Could not locate [package] version in ${filePath}`);
  }
  if (previous === version) {
    return { changed: false, previous };
  }
  fs.writeFileSync(filePath, lines.join(eol), 'utf8');
  return { changed: true, previous };
}

function readCargoLockPackageVersion(filePath, packageName) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let inTargetPkg = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '[[package]]') {
      inTargetPkg = false;
      continue;
    }
    if (trimmed === `name = "${packageName}"`) {
      inTargetPkg = true;
      continue;
    }
    if (inTargetPkg) {
      const m = /^version\s*=\s*"([^"]+)"/.exec(trimmed);
      if (m) return m[1];
    }
  }
  return null;
}

function writeCargoLockPackageVersion(filePath, packageName, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const eol = detectLineEnding(raw);
  const lines = raw.split(/\r?\n/);
  let inTargetPkg = false;
  let found = false;
  let previous = null;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '[[package]]') {
      inTargetPkg = false;
      continue;
    }
    if (trimmed === `name = "${packageName}"`) {
      inTargetPkg = true;
      continue;
    }
    if (inTargetPkg) {
      const m = /^(\s*version\s*=\s*")([^"]+)(".*)$/.exec(lines[i]);
      if (m) {
        previous = m[2];
        found = true;
        if (previous !== version) {
          lines[i] = `${m[1]}${version}${m[3]}`;
        }
        break;
      }
    }
  }

  if (!found) {
    throw new Error(`Could not locate [[package]] name = "${packageName}" version in ${filePath}`);
  }
  if (previous === version) {
    return { changed: false, previous };
  }
  fs.writeFileSync(filePath, lines.join(eol), 'utf8');
  return { changed: true, previous };
}

function readComposeDefaultVersions(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const matches = [...raw.matchAll(/\$\{YESSON_VERSION:-([^}]+)\}/g)];
  return matches.map((m) => m[1]);
}

function writeComposeDefaultVersions(filePath, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const tag = `v${version}`;
  const found = readComposeDefaultVersions(filePath);
  if (found.length === 0) {
    throw new Error(`Could not locate any \${YESSON_VERSION:-...} defaults in ${filePath}`);
  }
  const previous = found[0];
  const allMatch = found.every((v) => v === tag);
  if (allMatch) {
    return { changed: false, previous };
  }
  const updated = raw.replace(/\$\{YESSON_VERSION:-[^}]+\}/g, `\${YESSON_VERSION:-${tag}}`);
  fs.writeFileSync(filePath, updated, 'utf8');
  return { changed: true, previous };
}

function readDockerfileAppVersion(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const m = /^ARG\s+APP_VERSION=([^\s#]+)/m.exec(raw);
  return m ? m[1] : null;
}

function writeDockerfileAppVersion(filePath, version) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const previous = readDockerfileAppVersion(filePath);
  if (previous === null) {
    throw new Error(`Could not locate ARG APP_VERSION=... in ${filePath}`);
  }
  if (previous === version) {
    return { changed: false, previous };
  }
  const updated = raw.replace(/^(ARG\s+APP_VERSION=)[^\s#]+/m, `$1${version}`);
  fs.writeFileSync(filePath, updated, 'utf8');
  return { changed: true, previous };
}

function readPatternVersions(filePath, pattern) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const re = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  return [...raw.matchAll(re)].map((m) => m[2]);
}

function writePatternVersions(filePath, pattern, version, useTag) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const desired = useTag ? `v${version}` : version;
  const found = readPatternVersions(filePath, pattern);
  if (found.length === 0) {
    throw new Error(`Could not locate version pattern in ${filePath}`);
  }
  const previous = found[0];
  if (found.every((v) => v === desired)) {
    return { changed: false, previous };
  }
  const re = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  const updated = raw.replace(re, `$1${desired}$3`);
  fs.writeFileSync(filePath, updated, 'utf8');
  return { changed: true, previous };
}

function collectVersionTargets(rootDir) {
  const targets = [
    { rel: 'package.json', kind: 'json', required: true },
    ...listWorkspacePackageJsons(rootDir, 'apps').map((rel) => ({
      rel,
      kind: 'json',
      required: true,
    })),
    ...listWorkspacePackageJsons(rootDir, 'packages').map((rel) => ({
      rel,
      kind: 'json',
      required: true,
    })),
    { rel: 'apps/desktop/src-tauri/Cargo.toml', kind: 'cargo-toml', required: true },
    {
      rel: 'apps/desktop/src-tauri/Cargo.lock',
      kind: 'cargo-lock',
      packageName: 'yesson-desktop',
      required: false,
    },
    { rel: 'apps/desktop/src-tauri/tauri.conf.json', kind: 'json', required: true },
    { rel: 'infra/docker-compose.prod.yml', kind: 'compose', required: true },
    { rel: 'infra/docker/Dockerfile.server', kind: 'dockerfile', required: false },
    { rel: 'infra/docker/Dockerfile.mcp', kind: 'dockerfile', required: false },
    {
      rel: 'apps/web/src/lib/hosting-presets.ts',
      kind: 'pattern',
      pattern: /(export const DEFAULT_STABLE_VERSION = ')(\d+\.\d+\.\d+)(';)/g,
      useTag: false,
      required: false,
    },
    {
      rel: 'apps/web/src/lib/app-version.ts',
      kind: 'pattern',
      pattern: /(:\s*')(\d+\.\d+\.\d+)(';)/g,
      useTag: false,
      required: false,
    },
    {
      rel: 'apps/web/vite.config.ts',
      kind: 'pattern',
      pattern: /((?:\?\s*pkg\.version\.trim\(\)\s*:\s*|return\s+)')(\d+\.\d+\.\d+)(')/g,
      useTag: false,
      required: false,
    },
    {
      rel: 'infra/scripts/install-server.ps1',
      kind: 'pattern',
      pattern: /((?:\[string\]\$Version = "|Get-EnvVal "YESSON_VERSION" "))(v\d+\.\d+\.\d+)(")/g,
      useTag: true,
      required: false,
    },
    {
      rel: 'infra/scripts/install-server.sh',
      kind: 'pattern',
      pattern: /((?:\$\{YESSON_VERSION:-|\(default: ))(v\d+\.\d+\.\d+)([})])/g,
      useTag: true,
      required: false,
    },
    {
      rel: 'infra/scripts/yesson-update.sh',
      kind: 'pattern',
      pattern: /(read_env_var YESSON_VERSION )(v\d+\.\d+\.\d+)(\))/g,
      useTag: true,
      required: false,
    },
  ];
  return targets;
}

export function checkVersions(rootDir, options = {}) {
  const targets = collectVersionTargets(rootDir);
  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootVersion = fs.existsSync(rootPkgPath) ? readJsonVersion(rootPkgPath) : null;

  let expected;
  if (options.expectVersion) {
    expected = normalizeSemVer(options.expectVersion);
  } else if (rootVersion && SEMVER_REGEX.test(rootVersion)) {
    expected = normalizeSemVer(rootVersion);
  } else {
    return {
      ok: false,
      expected: null,
      checked: [],
      mismatches: [
        {
          file: 'package.json',
          expected: '<valid SemVer X.Y.Z>',
          actual: rootVersion ?? '<missing>',
          reason: 'Root package.json is missing a valid SemVer "version" field',
        },
      ],
    };
  }

  const expectedTag = `v${expected}`;
  const checked = [];
  const mismatches = [];

  for (const target of targets) {
    const absPath = path.join(rootDir, target.rel);
    if (!fs.existsSync(absPath)) {
      if (target.required) {
        mismatches.push({
          file: target.rel,
          expected: target.kind === 'compose' ? expectedTag : expected,
          actual: '<missing file>',
          reason: 'Required version manifest file is missing',
        });
      }
      continue;
    }

    if (target.kind === 'json') {
      const actual = readJsonVersion(absPath);
      checked.push({ file: target.rel, actual });
      if (actual !== expected) {
        mismatches.push({
          file: target.rel,
          expected,
          actual: actual ?? '<missing>',
          reason: 'JSON "version" field mismatch',
        });
      }
    } else if (target.kind === 'cargo-toml') {
      const actual = readCargoTomlVersion(absPath);
      checked.push({ file: target.rel, actual });
      if (actual !== expected) {
        mismatches.push({
          file: target.rel,
          expected,
          actual: actual ?? '<missing>',
          reason: 'Cargo.toml [package] version mismatch',
        });
      }
    } else if (target.kind === 'cargo-lock') {
      const actual = readCargoLockPackageVersion(absPath, target.packageName);
      checked.push({ file: target.rel, actual });
      if (actual !== expected) {
        mismatches.push({
          file: target.rel,
          expected,
          actual: actual ?? '<missing>',
          reason: `Cargo.lock package "${target.packageName}" version mismatch`,
        });
      }
    } else if (target.kind === 'compose') {
      const values = readComposeDefaultVersions(absPath);
      checked.push({ file: target.rel, actual: values.join(', ') || '<none>' });
      if (values.length === 0 || !values.every((v) => v === expectedTag)) {
        mismatches.push({
          file: target.rel,
          expected: expectedTag,
          actual: values.length > 0 ? [...new Set(values)].join(', ') : '<missing>',
          reason: 'docker-compose.prod.yml default YESSON_VERSION mismatch',
        });
      }
    } else if (target.kind === 'dockerfile') {
      const actual = readDockerfileAppVersion(absPath);
      checked.push({ file: target.rel, actual });
      if (actual !== expected && actual !== expectedTag) {
        mismatches.push({
          file: target.rel,
          expected,
          actual: actual ?? '<missing>',
          reason: 'Dockerfile ARG APP_VERSION mismatch',
        });
      }
    } else if (target.kind === 'pattern') {
      const values = readPatternVersions(absPath, target.pattern);
      const want = target.useTag ? expectedTag : expected;
      checked.push({ file: target.rel, actual: values.join(', ') || '<none>' });
      if (values.length === 0 || !values.every((v) => v === want)) {
        mismatches.push({
          file: target.rel,
          expected: want,
          actual: values.length > 0 ? [...new Set(values)].join(', ') : '<missing>',
          reason: 'Hardcoded default version mismatch',
        });
      }
    }
  }

  return {
    ok: mismatches.length === 0,
    expected,
    checked,
    mismatches,
  };
}

export function bumpVersions(rootDir, rawVersion) {
  const version = normalizeSemVer(rawVersion);
  const targets = collectVersionTargets(rootDir);
  const results = [];

  for (const target of targets) {
    const absPath = path.join(rootDir, target.rel);
    if (!fs.existsSync(absPath)) {
      if (target.required) {
        throw new Error(`Required version target missing: ${target.rel}`);
      }
      continue;
    }

    let res;
    if (target.kind === 'json') {
      res = writeJsonVersion(absPath, version);
    } else if (target.kind === 'cargo-toml') {
      res = writeCargoTomlVersion(absPath, version);
    } else if (target.kind === 'cargo-lock') {
      res = writeCargoLockPackageVersion(absPath, target.packageName, version);
    } else if (target.kind === 'compose') {
      res = writeComposeDefaultVersions(absPath, version);
    } else if (target.kind === 'dockerfile') {
      res = writeDockerfileAppVersion(absPath, version);
    } else if (target.kind === 'pattern') {
      res = writePatternVersions(absPath, target.pattern, version, target.useTag);
    }

    results.push({
      file: target.rel,
      changed: res.changed,
      previous: res.previous,
      current:
        target.kind === 'compose' || (target.kind === 'pattern' && target.useTag)
          ? `v${version}`
          : version,
    });
  }

  return { version, tag: `v${version}`, results };
}

function parseArgs(argv) {
  const opts = {
    check: false,
    expectVersion: null,
    version: null,
    rootDir: null,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '-c') {
      opts.check = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--expect-version' || arg === '--tag') {
      opts.expectVersion = argv[++i] ?? null;
      if (!opts.expectVersion) {
        throw new Error(`${arg} requires a SemVer value (e.g. 2.1.0 or v2.1.0)`);
      }
    } else if (arg === '--root') {
      opts.rootDir = argv[++i] ?? null;
      if (!opts.rootDir) {
        throw new Error('--root requires a directory path');
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.version) {
      opts.version = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }
  return opts;
}

function printUsage() {
  console.log(`Yesson Version-Sync CLI (ADR-0016)

Usage:
  pnpm release:bump <X.Y.Z|vX.Y.Z>                  Synchronize SemVer across all workspace manifests
  pnpm release:bump --check                         Verify all workspace manifests share one SemVer
  pnpm release:bump --check --expect-version vX.Y.Z Verify all manifests match an exact release tag

Options:
  --check, -c                Validate synchronization without modifying files
  --expect-version <ver>     Assert all manifests equal <ver> (accepts X.Y.Z or vX.Y.Z)
  --root <dir>               Override workspace root directory
  --json                     Print structured JSON output
  -h, --help                 Show this help text`);
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[bump-version] ERROR: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  if (opts.help || (!opts.check && !opts.version)) {
    printUsage();
    if (!opts.help) process.exitCode = 1;
    return;
  }

  const rootDir = opts.rootDir
    ? path.resolve(opts.rootDir)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

  try {
    if (opts.check) {
      const report = checkVersions(rootDir, {
        expectVersion: opts.expectVersion ?? opts.version ?? undefined,
      });
      if (opts.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else if (report.ok) {
        console.log(
          `[bump-version] OK: ${report.checked.length} manifests synchronized at ${report.expected} (v${report.expected})`,
        );
      } else {
        console.error(
          `[bump-version] FAIL: ${report.mismatches.length} version mismatch(es) (expected ${report.expected ?? 'valid SemVer'}):`,
        );
        for (const m of report.mismatches) {
          console.error(
            `  - ${m.file}: found '${m.actual}', expected '${m.expected}' (${m.reason})`,
          );
        }
      }
      if (!report.ok) {
        process.exitCode = 1;
      }
      return;
    }

    const summary = bumpVersions(rootDir, opts.version);
    const verify = checkVersions(rootDir, { expectVersion: summary.version });
    if (!verify.ok) {
      throw new Error(
        `Post-bump verification failed with ${verify.mismatches.length} mismatch(es)`,
      );
    }

    if (opts.json) {
      process.stdout.write(`${JSON.stringify({ ok: true, ...summary }, null, 2)}\n`);
    } else {
      const changedCount = summary.results.filter((r) => r.changed).length;
      console.log(
        `[bump-version] Synced ${summary.results.length} manifests to ${summary.version} (${summary.tag}) — ${changedCount} updated`,
      );
      for (const r of summary.results) {
        const marker = r.changed
          ? `${r.previous ?? '<none>'} -> ${r.current}`
          : `${r.current} (unchanged)`;
        console.log(`  ${r.file}: ${marker}`);
      }
    }
  } catch (err) {
    console.error(`[bump-version] ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
