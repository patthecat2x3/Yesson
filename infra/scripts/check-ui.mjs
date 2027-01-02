#!/usr/bin/env node
/**
 * Yesson Notion-100% UI/UX Design Framework Static Verification Gate (`pnpm check:ui`).
 *
 * Enforces docs/NOTION_DESIGN_FRAMEWORK.md across apps/web/src and packages/ui/src:
 *  - no-raw-select: zero native <select> elements
 *  - no-raw-checkbox-radio: zero native <input type="checkbox"|"radio"> elements
 *  - no-jsx-backticks: zero literal Markdown backticks rendered in JSX text nodes
 *  - no-ai-slop-jargon: zero internal spec/engineering/cost/test jargon in user-facing UI
 *  - no-crushed-narrow-grid: zero grid-cols-4/5/6 in Settings or Hosting panels (<= 900px panes)
 *  - no-raw-button-title: zero native browser title= tooltips on interactive buttons (use <Tooltip>)
 *  - no-hardcoded-palette: zero hardcoded Tailwind neutral/color palette classes in UI chrome
 *
 * Modes:
 *  - default (strict): exits 1 if any violations are found.
 *  - --report: prints categorized counts & samples and exits 0 (useful during incremental migration).
 *  - --scope <subpath>: restricts scanning to files matching the relative path prefix.
 *  - Lines with `ui-check:ignore` are explicitly excluded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const BANNED_JARGON_REGEX =
  /\b(?:ADR-\d{4}|MS-\d{2}[A-Z]?|Zero-CASA|Production GA|Tier-2\/3|Architecture Note|1-Click|CryptoKeyring|GDriveBlobStore|ephemeral-serverless|Testing Only|Local Tests|fail-closed|tightening-only|Reciprocal Rank Fusion|AES-256-GCM|never Public Wi-Fi|RFC 9728|RFC-4180|headless Chromium|5-Gate|HOST_ADMIN_LOOPBACK_ONLY|REQUIRE_AUTH=true|PostgreSQL 17 sidecar)\b|\$0 CASA|Mode [1-4]\s+[—–-]|failed === 0/i;

const HARDCODED_PALETTE_REGEX =
  /\b(?:(?:dark|hover|focus|active):)*(?:bg|text|border)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)(?:\/\d+)?)\b/;

const CRUSHED_GRID_REGEX = /\b(?:sm:|md:|lg:|xl:)?grid-cols-[456]\b/;

const NARROW_PANE_PATH_REGEX =
  /apps\/web\/src\/components\/(?:hosting\/|SettingsModal\.tsx|SecuritySettingsPanel\.tsx|SearchRagAdminPanel\.tsx|WorkspaceAnalyticsPanel\.tsx|NotionImportPanel\.tsx|RetentionSettingsPanel\.tsx|TranslationSettingsPanel\.tsx|AuditLogSettingsPanel\.tsx|ConnectionsSettingsPanel\.tsx|PublicPagesSettingsPanel\.tsx|auth\/AccountSecuritySection\.tsx)/;

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

export function scanUiFile(relPath, content) {
  const violations = [];
  const lines = content.split(/\r?\n/);
  const isNarrowPane = NARROW_PANE_PATH_REGEX.test(relPath);
  const isPaletteExempt =
    relPath === 'apps/web/src/features/databases/types.ts' ||
    relPath.endsWith('/PageChrome.tsx') ||
    relPath.endsWith('/ChartView.tsx') ||
    relPath.endsWith('/GraphView.tsx');

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('{/*')
    ) {
      continue;
    }
    if (line.includes('ui-check:ignore')) continue;

    // 1. Raw <select>
    if (/<select\b/.test(line)) {
      violations.push({ rule: 'no-raw-select', file: relPath, line: lineNo, snippet: trimmed });
    }

    // 2. Raw checkbox / radio
    if (/type=["'](?:checkbox|radio)["']/.test(line)) {
      violations.push({
        rule: 'no-raw-checkbox-radio',
        file: relPath,
        line: lineNo,
        snippet: trimmed,
      });
    }

    // 3. Literal Markdown backticks in JSX text (single-line or multi-line prose)
    const isLikelyJsCodeLine =
      /^(?:const|let|var|return|throw|export|import|case|default|if|else|for|while|switch|type|interface)\b/.test(
        trimmed,
      ) ||
      /[=({[?:,]$/.test(trimmed) ||
      /\$\{/.test(line) ||
      /(?:className|style|href|src|key|id|data-testid|aria-[a-z-]+|placeholder|value|label|description|title|content|message|code|command|snippet|pattern|test|replace|match|split)\s*[:=]/.test(
        line,
      ) ||
      /^\s*`[^`]*`[,;)}\]]*\s*$/.test(line) ||
      /=>\s*`/.test(line) ||
      /\(\s*`/.test(line) ||
      /\?\s*`/.test(line) ||
      /:\s*`/.test(line);

    if (
      />[^<{}]*`[A-Za-z0-9_./:*@=-]+`[^<{}]*</.test(line) ||
      (!isLikelyJsCodeLine && /`[A-Za-z0-9_./:*@=-]+`/.test(line))
    ) {
      violations.push({ rule: 'no-jsx-backticks', file: relPath, line: lineNo, snippet: trimmed });
    }

    // 4. Banned AI-slop / internal spec jargon in JSX text or string labels
    if (BANNED_JARGON_REGEX.test(line) && !/data-testid|import\s|className=/.test(line)) {
      violations.push({ rule: 'no-ai-slop-jargon', file: relPath, line: lineNo, snippet: trimmed });
    }

    // 5. Crushed 4/5/6-column grids inside Settings or Hosting narrow panes
    if (isNarrowPane && CRUSHED_GRID_REGEX.test(line)) {
      violations.push({
        rule: 'no-crushed-narrow-grid',
        file: relPath,
        line: lineNo,
        snippet: trimmed,
      });
    }

    // 6. Native browser title= on interactive button lines
    if (/\btitle=(?:"[^"]+"|\{[^}]+\})/.test(line) && !/<svg|<span|<div|<p|<a\b/.test(line)) {
      // Only flag when inside a button / IconButton context (check 5 lines above)
      const ctx = lines.slice(Math.max(0, i - 6), i + 1).join(' ');
      if (
        /<(?:button|IconButton|Button)\b/.test(ctx) &&
        !/<\/(?:button|IconButton|Button)>/.test(ctx.slice(ctx.lastIndexOf('<button')))
      ) {
        violations.push({
          rule: 'no-raw-button-title',
          file: relPath,
          line: lineNo,
          snippet: trimmed,
        });
      }
    }

    // 7. Hardcoded Tailwind palette classes in UI chrome
    if (!isPaletteExempt && HARDCODED_PALETTE_REGEX.test(line)) {
      violations.push({
        rule: 'no-hardcoded-palette',
        file: relPath,
        line: lineNo,
        snippet: trimmed,
      });
    }
  }

  return violations;
}

export function runUiCheck(options = {}) {
  const { rootDir = REPO_ROOT, scope = null } = options;
  const dirs = [path.join(rootDir, 'apps/web/src'), path.join(rootDir, 'packages/ui/src')];
  const files = dirs.flatMap((d) => walkFiles(d));
  const violations = [];

  for (const full of files) {
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    if (scope && !rel.startsWith(scope)) continue;
    const content = fs.readFileSync(full, 'utf8');
    violations.push(...scanUiFile(rel, content));
  }

  return { filesScanned: files.length, violations };
}

function main() {
  const args = process.argv.slice(2);
  const reportOnly = args.includes('--report');
  const scopeIdx = args.indexOf('--scope');
  const scope = scopeIdx >= 0 ? args[scopeIdx + 1] : null;

  const { filesScanned, violations } = runUiCheck({ scope });
  const byRule = new Map();
  for (const v of violations) {
    const arr = byRule.get(v.rule) ?? [];
    arr.push(v);
    byRule.set(v.rule, arr);
  }

  console.log(
    `[check-ui] scanned ${filesScanned} TSX files${scope ? ` (scope: ${scope})` : ''} | violations: ${violations.length}`,
  );
  for (const [rule, list] of [...byRule.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`  - ${rule}: ${list.length}`);
    for (const item of list.slice(0, 5)) {
      console.log(`      ${item.file}:${item.line}  ${item.snippet.slice(0, 110)}`);
    }
    if (list.length > 5) {
      console.log(`      ... and ${list.length - 5} more`);
    }
  }

  if (!reportOnly && violations.length > 0) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main();
}
