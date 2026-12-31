import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, '../../../..');
const INDEX_CSS_PATH = join(REPO_ROOT, 'apps/web/src/index.css');

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      results.push(...walkSourceFiles(full));
    } else if (/\.(ts|tsx|css)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('P-M21-01 Design System, Focus Cascade, Scrollbars, Motion & Systemic Invariants', () => {
  const indexCss = readFileSync(INDEX_CSS_PATH, 'utf8');

  it('defines calm tokens, desktop tabbar height, tooltip z-index, layered focus cascade, arrowless scrollbars, and motion keyframes', () => {
    expect(indexCss).toContain('--yesson-control-border: rgba(15, 15, 15, 0.14);');
    expect(indexCss).toContain('--yesson-control-border: rgba(255, 255, 255, 0.14);');
    expect(indexCss).toContain('--yesson-control-border: #37352f;');
    expect(indexCss).toContain('--yesson-control-border: #b8b8b5;');
    expect(indexCss).toContain('--yesson-bg-hover: rgba(255, 255, 255, 0.075);');
    expect(indexCss).toContain('--yesson-bg-active: rgba(255, 255, 255, 0.11);');
    expect(indexCss).toContain('--yesson-tabbar-height: 0px;');
    expect(indexCss).toContain("[data-desktop-shell='true']");
    expect(indexCss).toContain('--yesson-tabbar-height: 38px;');
    expect(indexCss).toContain('--yesson-z-tooltip: 75;');

    // Focus cascade wrapped in @layer base + .yesson-input-shell container focus ring
    expect(indexCss).toMatch(/@layer\s+base\s*\{[\s\S]*?:where\([\s\S]*?\):focus-visible/);
    expect(indexCss).toContain('.yesson-input-shell:has(:focus-visible)');

    // WebView2/Chromium arrowless scrollbar scoping
    expect(indexCss).toMatch(
      /@supports\s+not\s+selector\(::-webkit-scrollbar\)\s*\{[\s\S]*?scrollbar-width:\s*thin;/,
    );
    expect(indexCss).toContain('*::-webkit-scrollbar-button');

    // Calm Notion motion keyframes + reduced-motion disable rule
    for (const keyframe of [
      'yesson-fade-in',
      'yesson-popover-in',
      'yesson-dialog-in',
      'yesson-drawer-right-in',
      'yesson-drawer-left-in',
      'yesson-toast-in',
      'yesson-tooltip-in',
    ]) {
      expect(indexCss).toContain(`@keyframes ${keyframe}`);
    }
    expect(indexCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('has zero undefined static var(--yesson-*) references across web, ui, and editor sources', () => {
    const defined = new Set<string>();
    for (const match of indexCss.matchAll(/(--yesson-[a-z0-9-]+)\s*:/g)) {
      if (match[1]) defined.add(match[1]);
    }
    expect(defined.size).toBeGreaterThan(70);

    const dirs = [
      join(REPO_ROOT, 'apps/web/src'),
      join(REPO_ROOT, 'packages/ui/src'),
      join(REPO_ROOT, 'packages/editor/src'),
    ];
    const undefinedRefs: string[] = [];
    for (const dir of dirs) {
      for (const file of walkSourceFiles(dir)) {
        const content = readFileSync(file, 'utf8');
        const lines = content.split(/\r?\n/);
        lines.forEach((line, idx) => {
          for (const match of line.matchAll(/var\((--yesson-[a-z0-9-]+)\s*[,)]/g)) {
            const token = match[1];
            if (token && !defined.has(token)) {
              undefinedRefs.push(`${relative(REPO_ROOT, file)}:${idx + 1}: ${token}`);
            }
          }
        });
      }
    }
    expect(undefinedRefs).toEqual([]);
  });

  it('has zero bare divide-y/divide-x white-divider bugs across web and ui sources', () => {
    const dirs = [join(REPO_ROOT, 'apps/web/src'), join(REPO_ROOT, 'packages/ui/src')];
    const bareDivides: string[] = [];
    for (const dir of dirs) {
      for (const file of walkSourceFiles(dir)) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (/\bdivide-[xy]\b/.test(line) && !line.includes('divide-[var(--yesson-border')) {
            bareDivides.push(`${relative(REPO_ROOT, file)}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(bareDivides).toEqual([]);
  });

  it('has zero inverted --yesson-z-* fallbacks and zero raw z-50 collisions', () => {
    const dirs = [join(REPO_ROOT, 'apps/web/src'), join(REPO_ROOT, 'packages/ui/src')];
    const violations: string[] = [];
    for (const dir of dirs) {
      for (const file of walkSourceFiles(dir)) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (
            line.includes('--yesson-z-modal,65') ||
            line.includes('--yesson-z-popover,55') ||
            /\bz-50\b/.test(line)
          ) {
            violations.push(`${relative(REPO_ROOT, file)}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(violations).toEqual([]);
  });

  it('has zero white-on-pastel-accent dark-mode contrast regressions', () => {
    const dirs = [join(REPO_ROOT, 'apps/web/src'), join(REPO_ROOT, 'packages/ui/src')];
    const regressions: string[] = [];
    for (const dir of dirs) {
      for (const file of walkSourceFiles(dir)) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (!/backgroundColor[^}\n]*['"]var\(--yesson-accent\)['"]/.test(line)) return;
          const windowText = lines.slice(Math.max(0, idx - 3), idx + 4).join('\n');
          if (/text-white|#ffffff|#fff\b/i.test(windowText)) {
            regressions.push(`${relative(REPO_ROOT, file)}:${idx + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(regressions).toEqual([]);
  });
});
