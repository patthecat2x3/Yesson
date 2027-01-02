import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ISOLATED_TEST_FILES } from '../../vitest.config';
import { bumpVersions, checkVersions, normalizeSemVer } from './bump-version.mjs';
import { BANNED_PACKAGES, evaluateSpdxExpression } from './check-licenses.mjs';
import { isForbiddenFilePath, scanTextForSecrets } from './check-secrets.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

function parseYamlScalar(raw: string): YamlValue {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    if (trimmed.length < 2) throw new Error(`Unclosed YAML quote: ${trimmed}`);
    return trimmed.slice(1, -1);
  }
  if (trimmed.startsWith("'") || trimmed.startsWith('"')) {
    throw new Error(`Unclosed YAML quote: ${trimmed}`);
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((part) => parseYamlScalar(part));
  }
  return trimmed;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i).trimEnd();
    }
  }
  if (inSingle || inDouble) {
    throw new Error(`Unbalanced quotes in YAML line: ${line}`);
  }
  return line;
}

/**
 * Deterministic structural YAML parser/validator for GitHub Actions workflow files.
 * Validates indentation (no tabs), balanced quotes, block scalars, duplicate keys,
 * and builds a nested JS object for strict trigger & DAG assertions.
 */
function parseWorkflowYaml(source: string): Record<string, YamlValue> {
  const lines = source.split(/\r?\n/);
  const root: Record<string, YamlValue> = {};
  const stack: Array<{ indent: number; container: Record<string, YamlValue> | YamlValue[] }> = [
    { indent: -1, container: root },
  ];

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    i += 1;

    if (!rawLine.trim() || rawLine.trimStart().startsWith('#')) continue;

    const leadingWs = /^([ \t]*)/.exec(rawLine)?.[1] ?? '';
    if (leadingWs.includes('\t')) {
      throw new Error(`Tab character used for YAML indentation at line ${i}`);
    }
    const indent = leadingWs.length;
    const stripped = stripInlineComment(rawLine.slice(indent));
    if (!stripped) continue;

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].container;

    const consumeBlockScalar = (parentIndent: number): string => {
      const collected: string[] = [];
      while (i < lines.length) {
        const nextRaw = lines[i];
        if (!nextRaw.trim()) {
          collected.push('');
          i += 1;
          continue;
        }
        const nextIndent = (/^( *)/.exec(nextRaw)?.[1] ?? '').length;
        if (nextIndent <= parentIndent) break;
        collected.push(nextRaw.slice(parentIndent + 2));
        i += 1;
      }
      return collected.join('\n');
    };

    const peekNextNonEmptyIndentAndList = (): { indent: number; isList: boolean } | null => {
      for (let j = i; j < lines.length; j += 1) {
        const candidate = lines[j];
        if (!candidate.trim() || candidate.trimStart().startsWith('#')) continue;
        const cIndent = (/^( *)/.exec(candidate)?.[1] ?? '').length;
        const content = candidate.slice(cIndent);
        return { indent: cIndent, isList: content.startsWith('- ') || content === '-' };
      }
      return null;
    };

    if (stripped.startsWith('- ') || stripped === '-') {
      if (!Array.isArray(parent)) {
        throw new Error(`Unexpected YAML sequence item inside mapping at line ${i}: ${rawLine}`);
      }
      const rest = stripped.slice(1).trim();
      const mapMatch = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(rest);
      if (mapMatch) {
        const itemObj: Record<string, YamlValue> = {};
        parent.push(itemObj);
        stack.push({ indent: indent + 1, container: itemObj });
        const [, key, valRaw] = mapMatch;
        if (valRaw === '|' || valRaw === '|-' || valRaw === '>' || valRaw === '>-') {
          itemObj[key] = consumeBlockScalar(indent + 2);
        } else if (valRaw !== undefined && valRaw !== '') {
          itemObj[key] = parseYamlScalar(valRaw);
        } else {
          const nextInfo = peekNextNonEmptyIndentAndList();
          const child: Record<string, YamlValue> | YamlValue[] =
            nextInfo && nextInfo.indent > indent + 2 && nextInfo.isList ? [] : {};
          itemObj[key] = child;
          stack.push({ indent: indent + 2, container: child });
        }
      } else {
        parent.push(parseYamlScalar(rest));
      }
      continue;
    }

    const kvMatch = /^(['"]?[A-Za-z0-9_.-]+['"]?):(?:\s+(.*))?$/.exec(stripped);
    if (!kvMatch) {
      throw new Error(`Malformed YAML mapping entry at line ${i}: ${rawLine}`);
    }
    if (Array.isArray(parent)) {
      throw new Error(`Unexpected mapping key inside YAML sequence at line ${i}: ${rawLine}`);
    }

    const key = kvMatch[1].replace(/^['"]|['"]$/g, '');
    const valRaw = kvMatch[2];
    if (Object.prototype.hasOwnProperty.call(parent, key)) {
      throw new Error(`Duplicate YAML key '${key}' at line ${i}`);
    }

    if (valRaw === '|' || valRaw === '|-' || valRaw === '>' || valRaw === '>-') {
      parent[key] = consumeBlockScalar(indent);
    } else if (valRaw !== undefined && valRaw !== '') {
      parent[key] = parseYamlScalar(valRaw);
    } else {
      const nextInfo = peekNextNonEmptyIndentAndList();
      const child: Record<string, YamlValue> | YamlValue[] =
        nextInfo && nextInfo.indent > indent && nextInfo.isList ? [] : {};
      parent[key] = child;
      stack.push({ indent, container: child });
    }
  }

  return root;
}

function githubTagPatternToRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, (ch) => {
    if (ch === '+' || ch === '[' || ch === ']' || ch === '-') return ch;
    if (ch === '*') return '.*';
    return `\\${ch}`;
  });
  return new RegExp(`^${escaped}$`);
}

describe('CI Gate: OSI License Checker (check-licenses.mjs)', () => {
  it('accepts standard OSI-approved single and compound SPDX expressions', () => {
    for (const expr of [
      'MIT',
      'Apache-2.0',
      'ISC',
      'BSD-2-Clause',
      'BSD-3-Clause',
      'MPL-2.0',
      '0BSD',
      'Python-2.0',
      'PostgreSQL',
      'Zlib',
      'Unicode-3.0',
      '(MIT OR Apache-2.0)',
      '(MIT OR Apache-2.0) AND Unicode-3.0',
      'Apache-2.0 WITH LLVM-exception',
      'Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT',
      'Apache-2.0/MIT',
      'MIT/Apache-2.0',
      'Unlicense OR MIT',
      'CC0-1.0 OR MIT-0 OR Apache-2.0',
      'MIT OR Apache-2.0 OR LGPL-2.1-or-later',
      'MIT AND ISC AND BSD-3-Clause',
      'BlueOak-1.0.0',
      'CC0-1.0',
    ]) {
      expect(evaluateSpdxExpression(expr), expr).toEqual({ ok: true });
    }
  });

  it('accepts OR disjunction when at least one branch is OSI-approved', () => {
    expect(evaluateSpdxExpression('GPL-3.0-only OR MIT')).toEqual({ ok: true });
    expect(evaluateSpdxExpression('CC-BY-4.0 OR Apache-2.0')).toEqual({ ok: true });
  });

  it('rejects non-OSI, copyleft-only, source-available, missing, and malformed expressions', () => {
    for (const expr of [
      '',
      'Unknown',
      'UNLICENSED',
      'SEE LICENSE IN LICENSE.md',
      'CC-BY-4.0',
      'CDLA-Permissive-2.0',
      'GPL-3.0-only',
      'AGPL-3.0-or-later',
      'SSPL-1.0',
      'BUSL-1.1',
      'WTFPL',
      'MIT AND CC-BY-4.0',
      '(MIT OR Apache-2.0) AND CDLA-Permissive-2.0',
      'Apache-2.0 WITH Custom-Proprietary-Exception',
      '(MIT OR Apache-2.0',
    ]) {
      const result = evaluateSpdxExpression(expr);
      expect(result.ok, `expected "${expr}" to fail`).toBe(false);
    }
  });

  it('explicitly bans previously purged non-OSI packages', () => {
    expect(BANNED_PACKAGES.has('caniuse-lite')).toBe(true);
    expect(BANNED_PACKAGES.has('webpki-roots')).toBe(true);
  });
});

describe('CI Gate: Secret Scanner (check-secrets.mjs)', () => {
  it('blocks sensitive env and private key filenames while allowing .env.example', () => {
    expect(isForbiddenFilePath('.env')).toBe(true);
    expect(isForbiddenFilePath('apps/server/.env.local')).toBe(true);
    expect(isForbiddenFilePath('certs/server.pem')).toBe(true);
    expect(isForbiddenFilePath('certs/private.key')).toBe(true);
    expect(isForbiddenFilePath('certs/bundle.p12')).toBe(true);
    expect(isForbiddenFilePath('android/yesson-release.keystore')).toBe(true);
    expect(isForbiddenFilePath('android/signing.jks')).toBe(true);
    expect(isForbiddenFilePath('.env.example')).toBe(false);
    expect(isForbiddenFilePath('apps/web/src/App.tsx')).toBe(false);
  });

  it('detects private keys and provider tokens while honoring inline secret-scan:ignore', () => {
    const fakeKeyHeader = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
    const fakeNotion = ['ntn_', '1234567890abcdefghij12345'].join('');
    const fakeAws = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const sample = [
      'const safe = "hello";',
      fakeKeyHeader,
      `const token = "${fakeNotion}";`,
      `const aws = "${fakeAws}";`,
      `const ignored = "${fakeNotion}"; // secret-scan:ignore`,
    ].join('\n');

    const findings = scanTextForSecrets(sample, 'sample.ts');
    expect(findings.map((f) => `${f.line}:${f.ruleId}`)).toEqual([
      '2:private-key',
      '3:notion-token',
      '4:aws-access-key',
    ]);
  });
});

describe('CI Gate: Tag-Only Release Workflow (.github/workflows/release.yml)', () => {
  const releasePath = path.join(REPO_ROOT, '.github', 'workflows', 'release.yml');

  it('parses as valid YAML and enforces strict tag-only SemVer triggers (never main pushes or ms-* tags)', () => {
    const raw = fs.readFileSync(releasePath, 'utf8');
    const doc = parseWorkflowYaml(raw);

    expect(doc.name).toBe('Release (Stable Tags Only)');
    const onBlock = doc.on as Record<string, YamlValue>;
    expect(onBlock).toBeTruthy();

    // Must NEVER trigger on pull_request or branch pushes (e.g. main)
    expect(onBlock.pull_request).toBeUndefined();
    const pushBlock = onBlock.push as Record<string, YamlValue>;
    expect(pushBlock).toBeTruthy();
    expect(pushBlock.branches).toBeUndefined();
    expect(pushBlock['branches-ignore']).toBeUndefined();

    const tags = pushBlock.tags as string[];
    expect(tags).toEqual(['v[0-9]+.[0-9]+.[0-9]+']);

    const tagRegex = githubTagPatternToRegex(tags[0]);
    expect(tagRegex.test('v2.1.0')).toBe(true);
    expect(tagRegex.test('v10.20.30')).toBe(true);
    expect(tagRegex.test('main')).toBe(false);
    expect(tagRegex.test('ms-20b')).toBe(false);
    expect(tagRegex.test('ms-20a')).toBe(false);
    expect(tagRegex.test('v2.1')).toBe(false);
    expect(tagRegex.test('v2.1.0-rc.1')).toBe(false);
    expect(tagRegex.test('2.1.0')).toBe(false);

    // Manual dry_run rehearsal trigger must default to true
    const dispatch = onBlock.workflow_dispatch as Record<string, YamlValue>;
    const inputs = dispatch.inputs as Record<string, Record<string, YamlValue>>;
    expect(inputs.dry_run.type).toBe('boolean');
    expect(inputs.dry_run.default).toBe(true);
  });

  it('defines all 6 release jobs with proper dependency DAG and dry-run publish guard', () => {
    const raw = fs.readFileSync(releasePath, 'utf8');
    const doc = parseWorkflowYaml(raw);
    const jobs = doc.jobs as Record<string, Record<string, YamlValue>>;

    expect(Object.keys(jobs)).toEqual([
      'verify-release-gate',
      'docker-multiarch',
      'windows-desktop',
      'linux-desktop',
      'android-apk',
      'publish-release',
    ]);

    expect(jobs['verify-release-gate']['runs-on']).toBe('ubuntu-latest');
    expect(jobs['docker-multiarch'].needs).toEqual(['verify-release-gate']);
    expect(jobs['windows-desktop']['runs-on']).toBe('windows-latest');
    expect(jobs['windows-desktop'].needs).toEqual(['verify-release-gate']);
    expect(jobs['linux-desktop']['runs-on']).toBe('ubuntu-latest');
    expect(jobs['linux-desktop'].needs).toEqual(['verify-release-gate']);
    expect(jobs['android-apk']['runs-on']).toBe('ubuntu-latest');
    expect(jobs['android-apk'].needs).toEqual(['verify-release-gate']);
    expect(jobs['publish-release'].needs).toEqual([
      'verify-release-gate',
      'docker-multiarch',
      'windows-desktop',
      'linux-desktop',
      'android-apk',
    ]);

    // Verify critical gate commands and artifact outputs are wired
    expect(raw).toContain('bump-version.mjs --check --expect-version');
    expect(raw).toContain('pnpm format:check');
    expect(raw).toContain('pnpm check:secrets');
    expect(raw).toContain('pnpm check:licenses');
    expect(raw).toContain('pnpm typecheck');
    expect(raw).toContain('pnpm lint');
    expect(raw).toContain('pnpm db:migrate');
    expect(raw).toContain('pnpm test');
    expect(raw).toContain('cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --locked');
    expect(raw).toContain('docker/setup-qemu-action@v3');
    expect(raw).toContain('docker/setup-buildx-action@v3');
    expect(raw).toContain('linux/amd64,linux/arm64');
    expect(raw).toContain('TAURI_SIGNING_PRIVATE_KEY');
    expect(raw).toContain('tauri build --bundles deb,appimage');
    expect(raw).toContain('linux-x86_64');
    expect(raw).toContain('aarch64-linux-android');
    expect(raw).toContain('tauri android init');
    expect(raw).toContain('tauri android build --apk');
    expect(raw).toContain('ANDROID_KEYSTORE_BASE64');
    expect(raw).toContain('latest.json');
    expect(raw).toContain('release-manifest.json');
    expect(raw).toContain('SHA256SUMS.txt');
    expect(raw).toContain("if: needs.verify-release-gate.outputs.dry_run != 'true'");
  });
});

describe('CI Gate: Version-Sync CLI (infra/scripts/bump-version.mjs)', () => {
  it('validates the live repository manifests pass --check cleanly', () => {
    const report = checkVersions(REPO_ROOT);
    expect(report.ok, JSON.stringify(report.mismatches, null, 2)).toBe(true);
    expect(report.mismatches).toEqual([]);
    expect(report.checked.length).toBeGreaterThanOrEqual(14);

    const cliOut = execFileSync(
      process.execPath,
      [path.join(REPO_ROOT, 'infra/scripts/bump-version.mjs'), '--check'],
      { encoding: 'utf8' },
    );
    expect(cliOut).toContain('[bump-version] OK:');
  });

  it('synchronizes all target manifests in an isolated workspace and detects drift', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-bump-test-'));
    try {
      const write = (rel: string, content: string) => {
        const full = path.join(tmpDir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, 'utf8');
      };

      write('package.json', JSON.stringify({ name: 'yesson', private: true }, null, 2) + '\n');
      write(
        'apps/web/package.json',
        JSON.stringify({ name: '@yesson/web', version: '0.1.0' }, null, 2) + '\n',
      );
      write(
        'apps/server/package.json',
        JSON.stringify({ name: '@yesson/server', version: '0.1.0' }, null, 2) + '\n',
      );
      write(
        'packages/contracts/package.json',
        JSON.stringify({ name: '@yesson/contracts', version: '0.1.0' }, null, 2) + '\n',
      );
      write(
        'apps/desktop/src-tauri/Cargo.toml',
        '[package]\nname = "yesson-desktop"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1" }\n',
      );
      write(
        'apps/desktop/src-tauri/Cargo.lock',
        '[[package]]\nname = "serde"\nversion = "1.0.200"\n\n[[package]]\nname = "yesson-desktop"\nversion = "0.1.0"\n',
      );
      write(
        'apps/desktop/src-tauri/tauri.conf.json',
        JSON.stringify({ productName: 'Yesson', version: '0.1.0' }, null, 2) + '\n',
      );
      write(
        'infra/docker-compose.prod.yml',
        'services:\n  yesson-server:\n    image: ghcr.io/patthecat2x3/yesson-server:${YESSON_VERSION:-v0.1.0}\n    environment:\n      APP_VERSION: ${APP_VERSION:-${YESSON_VERSION:-v0.1.0}}\n',
      );
      write('infra/docker/Dockerfile.server', 'FROM node:22-alpine\nARG APP_VERSION=0.1.0\n');
      write(
        'apps/web/src/lib/hosting-presets.ts',
        "export const DEFAULT_STABLE_VERSION = '0.1.0';\n",
      );
      write(
        'infra/scripts/install-server.sh',
        'YESSON_VERSION="${YESSON_VERSION:-v0.1.0}"\n  --version <vX.Y.Z> (default: v0.1.0)\n',
      );

      const summary = bumpVersions(tmpDir, 'v2.4.1');
      expect(summary.version).toBe('2.4.1');
      expect(summary.tag).toBe('v2.4.1');

      expect(checkVersions(tmpDir)).toMatchObject({ ok: true, expected: '2.4.1', mismatches: [] });
      expect(checkVersions(tmpDir, { expectVersion: 'v2.4.1' }).ok).toBe(true);
      expect(checkVersions(tmpDir, { expectVersion: 'v9.9.9' }).ok).toBe(false);
      expect(
        fs.readFileSync(path.join(tmpDir, 'apps/web/src/lib/hosting-presets.ts'), 'utf8'),
      ).toContain("DEFAULT_STABLE_VERSION = '2.4.1'");
      expect(
        fs.readFileSync(path.join(tmpDir, 'infra/scripts/install-server.sh'), 'utf8'),
      ).toContain('YESSON_VERSION:-v2.4.1');

      // Dependency versions in Cargo.toml & Cargo.lock must NOT be touched
      expect(
        fs.readFileSync(path.join(tmpDir, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8'),
      ).toContain('serde = { version = "1" }');
      expect(
        fs.readFileSync(path.join(tmpDir, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8'),
      ).toContain('name = "serde"\nversion = "1.0.200"');

      // Introduce drift in docker-compose.prod.yml and verify --check catches it
      write(
        'infra/docker-compose.prod.yml',
        'services:\n  yesson-server:\n    image: ghcr.io/patthecat2x3/yesson-server:${YESSON_VERSION:-v2.0.0}\n',
      );
      const drifted = checkVersions(tmpDir);
      expect(drifted.ok).toBe(false);
      expect(drifted.mismatches).toHaveLength(1);
      expect(drifted.mismatches[0].file).toBe('infra/docker-compose.prod.yml');

      // Reject malformed SemVer inputs
      expect(() => normalizeSemVer('2.1')).toThrow();
      expect(() => normalizeSemVer('v2.1.0-beta.1')).toThrow();
      expect(() => normalizeSemVer('ms-20b')).toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('CI Gate: E2E specs that need Postgres (.github/workflows/ci.yml)', () => {
  it('runs them only in the job that has a database', () => {
    const workflow = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    const excluded = /const dbSpecs = new Set\(\[([^\]]*)\]\)/.exec(workflow)?.[1] ?? '';
    const fullstack =
      /Run Fullstack Live-Postgres E2E Specs([\s\S]*?)- name:/.exec(workflow)?.[1] ?? '';
    const specNames = (text: string) =>
      [...text.matchAll(/[\w.-]+\.spec\.ts/g)].map((m) => m[0]).sort();

    const e2eDir = path.join(REPO_ROOT, 'e2e');
    const needPostgres = fs
      .readdirSync(e2eDir)
      .filter((name) => name.endsWith('.spec.ts'))
      .filter((name) =>
        /from 'pg'|DATABASE_URL|helpers\/isolated-server/.test(
          fs.readFileSync(path.join(e2eDir, name), 'utf8'),
        ),
      )
      .sort();

    expect(specNames(excluded)).toEqual(needPostgres);
    expect(specNames(fullstack)).toEqual(needPostgres);
  });
});

describe('Vitest isolation of timing- and lock-sensitive tests', () => {
  it('lists every test file that measures time, runs a benchmark, issues ANALYZE, or counts all rows', () => {
    const needsIsolation =
      /performance\.now\(|benchmarks\/|`ANALYZE |createProductionHostingExecutors/;
    const sensitive = ['apps', 'packages']
      .flatMap((group) =>
        fs.readdirSync(path.join(REPO_ROOT, group)).map((name) => `${group}/${name}/src`),
      )
      .filter((srcDir) => fs.existsSync(path.join(REPO_ROOT, srcDir)))
      .flatMap((srcDir) =>
        fs
          .readdirSync(path.join(REPO_ROOT, srcDir), { recursive: true, encoding: 'utf8' })
          .filter((file) => file.endsWith('.test.ts'))
          .map((file) => `${srcDir}/${file.replace(/\\/g, '/')}`),
      )
      .filter((file) => needsIsolation.test(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')));

    expect([...ISOLATED_TEST_FILES].sort()).toEqual(sensitive.sort());
  });
});
