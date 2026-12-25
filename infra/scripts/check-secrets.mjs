#!/usr/bin/env node
/**
 * Yesson Automated Repository Secret Scanner (CI & local verification gate).
 *
 * Scans git-tracked files (or `--staged` diff) for:
 *  - Forbidden secret files (.env*, *.pem, *.key, *.p12, *.pfx, *.jks, *.keystore)
 *  - Private key material (RSA/EC/DSA/OPENSSH/PGP/ENCRYPTED PRIVATE KEY)
 *  - Raw provider credentials (Notion, AWS, GitHub, Slack, Stripe, Google, OpenAI/Anthropic)
 *
 * Lines containing `secret-scan:ignore` (for explicit synthetic test vectors) are skipped.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_FILE_PATTERNS = [
  /(^|\/)\.env($|\.(?!example$))/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
];

export const SECRET_CONTENT_PATTERNS = [
  {
    id: 'private-key',
    label: 'Private key header',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/,
  },
  {
    id: 'notion-token',
    label: 'Notion API token',
    regex: /\b(?:ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,})\b/,
  },
  {
    id: 'aws-access-key',
    label: 'AWS Access Key ID',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    id: 'github-pat',
    label: 'GitHub Personal Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  },
  {
    id: 'slack-token',
    label: 'Slack API Token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    id: 'google-api-key',
    label: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/,
  },
  {
    id: 'stripe-live-key',
    label: 'Stripe Live Secret Key',
    regex: /\b(?:sk|rk)_live_[0-9a-zA-Z]{24,}\b/,
  },
  {
    id: 'llm-api-key',
    label: 'External LLM API Key',
    regex: /\bsk-(?:proj-[A-Za-z0-9_-]{24,}|ant-api\d{2}-[A-Za-z0-9_-]{24,})\b/,
  },
];

const IGNORED_PATH_PREFIXES = [
  '.githooks/',
  'infra/scripts/git-run.ps1',
  'infra/scripts/check-secrets.mjs',
  'infra/scripts/ci-gates.test.ts',
];

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.icns',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.zip',
  '.gz',
  '.tar',
  '.zst',
  '.pdf',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.exe',
  '.msi',
  '.dll',
  '.so',
  '.dylib',
  '.wasm',
]);

export function isForbiddenFilePath(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  return FORBIDDEN_FILE_PATTERNS.some((rx) => rx.test(normalized));
}

export function scanTextForSecrets(text, relPath) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes('secret-scan:ignore')) continue;
    for (const rule of SECRET_CONTENT_PATTERNS) {
      if (rule.regex.test(line)) {
        findings.push({
          file: relPath,
          line: i + 1,
          ruleId: rule.id,
          label: rule.label,
        });
      }
    }
  }
  return findings;
}

function listTrackedFiles(rootDir) {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  return out.split('\0').filter(Boolean);
}

export function scanRepository(rootDir) {
  const files = listTrackedFiles(rootDir);
  const findings = [];
  let scannedFiles = 0;

  for (const rel of files) {
    const normalized = rel.replace(/\\/g, '/');
    if (isForbiddenFilePath(normalized)) {
      findings.push({
        file: normalized,
        line: 0,
        ruleId: 'forbidden-file',
        label: 'Forbidden secret/key file tracked in git',
      });
      continue;
    }

    if (
      IGNORED_PATH_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(prefix))
    ) {
      continue;
    }

    const ext = path.extname(normalized).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) continue;

    const fullPath = path.join(rootDir, normalized);
    if (!fs.existsSync(fullPath)) continue;
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) continue;

    const buf = fs.readFileSync(fullPath);
    if (buf.includes(0)) continue; // skip binary files lacking known extension
    scannedFiles += 1;

    findings.push(...scanTextForSecrets(buf.toString('utf8'), normalized));
  }

  return { trackedFiles: files.length, scannedFiles, findings };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const asJson = args.has('--json');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const result = scanRepository(rootDir);

  if (asJson) {
    process.stdout.write(
      `${JSON.stringify({ ok: result.findings.length === 0, ...result }, null, 2)}\n`,
    );
  } else {
    console.log(
      `[check-secrets] scanned ${result.scannedFiles}/${result.trackedFiles} tracked files | findings: ${result.findings.length}`,
    );
    for (const f of result.findings) {
      const loc = f.line > 0 ? `${f.file}:${f.line}` : f.file;
      console.error(`  FAIL [${f.ruleId}] ${loc} — ${f.label}`);
    }
  }

  if (result.findings.length > 0) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main();
}
