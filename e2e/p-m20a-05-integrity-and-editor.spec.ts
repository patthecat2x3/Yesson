import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function createUuidV7(): string {
  const bytes = crypto.randomBytes(16);
  const now = BigInt(Date.now());
  bytes[0] = Number((now >> 40n) & 0xffn);
  bytes[1] = Number((now >> 32n) & 0xffn);
  bytes[2] = Number((now >> 24n) & 0xffn);
  bytes[3] = Number((now >> 16n) & 0xffn);
  bytes[4] = Number((now >> 8n) & 0xffn);
  bytes[5] = Number(now & 0xffn);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttpOk(url: string, timeoutMs = 25_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function stopChildProcess(child: ChildProcess | null): Promise<void> {
  if (!child || child.killed || child.pid === undefined) return;
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
      killer.on('exit', () => resolve());
      killer.on('error', () => resolve());
    });
  } else {
    child.kill('SIGTERM');
  }
}

test.describe('P-M20A-05: BUG-038 & BUG-041 Regression Suite', () => {
  test('BUG-038: 2-tab page creation merges via BroadcastChannel & IndexedDB with zero lost pages on reload', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    try {
      const tab1 = await context.newPage();
      const tab2 = await context.newPage();

      await tab1.goto('/?local=1');
      await tab2.goto('/?local=1');
      await expect(tab1.getByTestId('sidebar-new-page-btn')).toBeVisible();
      await expect(tab2.getByTestId('sidebar-new-page-btn')).toBeVisible();

      // Create & title a page in Tab 1
      await tab1.getByTestId('sidebar-new-page-btn').click();
      const title1 = tab1.getByTestId('page-title-input');
      await title1.fill('Tab1 Persistent Page');
      await expect(tab1.getByTestId('page-tree-sidebar')).toContainText('Tab1 Persistent Page');

      // Wait briefly for nav_tree IDB save + BroadcastChannel delivery
      await expect(tab2.getByTestId('page-tree-sidebar')).toContainText('Tab1 Persistent Page', {
        timeout: 5_000,
      });

      // Now create & title a second page in Tab 2 without reloading Tab 2
      await tab2.getByTestId('sidebar-new-page-btn').click();
      const title2 = tab2.getByTestId('page-title-input');
      await title2.fill('Tab2 Persistent Page');
      await expect(tab2.getByTestId('page-tree-sidebar')).toContainText('Tab2 Persistent Page');
      await expect(tab1.getByTestId('page-tree-sidebar')).toContainText('Tab2 Persistent Page', {
        timeout: 5_000,
      });

      // Give idle IDB persistence a moment, then hard reload BOTH tabs
      await tab1.waitForTimeout(450);
      await tab1.reload();
      await tab2.reload();

      await expect(tab1.getByTestId('page-tree-sidebar')).toContainText('Tab1 Persistent Page', {
        timeout: 10_000,
      });
      await expect(tab1.getByTestId('page-tree-sidebar')).toContainText('Tab2 Persistent Page');
      await expect(tab2.getByTestId('page-tree-sidebar')).toContainText('Tab1 Persistent Page', {
        timeout: 10_000,
      });
      await expect(tab2.getByTestId('page-tree-sidebar')).toContainText('Tab2 Persistent Page');
    } finally {
      await context.close();
    }
  });

  test('BUG-041: title max-length/height cap, rapid triple-click debounce, mobile/tablet touch targets & 768px Calendar tab visibility', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?local=1');
    await expect(page.getByTestId('workspace-topbar')).toBeVisible();

    // 1. Rapid triple-click New Page button creates only 1 new page, not 3 duplicates
    const sidebarItemsBefore = await page
      .locator('[data-testid="page-tree-sidebar"] [data-testid^="tree-row-"]')
      .count();
    const newPageBtn = page.getByTestId('sidebar-new-page-btn');
    await newPageBtn.click();
    await newPageBtn.click();
    await newPageBtn.click();
    const sidebarItemsAfter = await page
      .locator('[data-testid="page-tree-sidebar"] [data-testid^="tree-row-"]')
      .count();
    expect(sidebarItemsAfter).toBe(sidebarItemsBefore + 1);

    // 2. 5,000-character title is clamped and textarea height stays bounded (<= 260px)
    const titleInput = page.getByTestId('page-title-input');
    const hugeTitle = 'A'.repeat(5000);
    await titleInput.fill(hugeTitle);
    const actualTitleVal = await titleInput.inputValue();
    expect(actualTitleVal.length).toBeLessThanOrEqual(500);
    const titleBox = await titleInput.boundingBox();
    expect(titleBox).not.toBeNull();
    expect(titleBox!.height).toBeLessThanOrEqual(260);

    // 3. Mobile (375px) & Tablet (768px) topbar buttons meet >= 36px touch target
    for (const vp of [
      { width: 375, height: 812 },
      { width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const smallControls = await page.evaluate(() => {
        const header = document.querySelector('[data-testid="workspace-topbar"]');
        if (!header) return [];
        const buttons = Array.from(header.querySelectorAll('button, a[href], [role="button"]'));
        const bad: Array<{ testid: string | null; w: number; h: number }> = [];
        for (const el of buttons) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (rect.height < 36 || rect.width < 36) {
            bad.push({
              testid: el.getAttribute('data-testid'),
              w: Math.round(rect.width),
              h: Math.round(rect.height),
            });
          }
        }
        return bad;
      });
      expect(smallControls, `TopBar controls < 36px at ${vp.width}px`).toEqual([]);
    }

    // 4. At 768px tablet, inline database Calendar tab is fully visible without horizontal clipping
    await page.setViewportSize({ width: 768, height: 1024 });
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await pm.click();
    await page.keyboard.type('/database', { delay: 10 });
    await page.getByTestId('slash-option-database_inline').click();
    await expect(page.getByTestId('db-toolbar-row').first()).toBeVisible();
    const calTab = page.getByTestId('db-view-tab-calendar').first();
    await expect(calTab).toBeVisible();
    const calBox = await calTab.boundingBox();
    expect(calBox).not.toBeNull();
    expect(calBox!.x).toBeGreaterThanOrEqual(0);
    expect(calBox!.x + calBox!.width).toBeLessThanOrEqual(768);
  });

  test('BUG-038 & BUG-041 (full-stack): HTTP 500 rolls back optimistic mutations with error toasts, and Split/Peek panes sync live over Hocuspocus', async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const wsPort = await getFreePort();
    const workspaceId = createUuidV7();
    const page1Id = createUuidV7();
    const page2Id = createUuidV7();

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();

    try {
      await pool.query(
        `INSERT INTO workspace (id, name, slug) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
        [workspaceId, 'M20A05 Test WS', `m20a05-${workspaceId.slice(-8)}`],
      );
      await pool.query(
        `INSERT INTO block (id, workspace_id, parent_id, type, title, sort_key)
         VALUES ($1, $2, NULL, 'page', 'Primary Page', 'a0'),
                ($3, $2, NULL, 'page', 'Secondary Page', 'a1')`,
        [page1Id, workspaceId, page2Id],
      );

      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            NODE_ENV: 'test',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            ENABLE_HOCUSPOCUS: 'true',
            HOCUSPOCUS_PORT: String(wsPort),
            DATABASE_URL,
            REQUIRE_AUTH: 'false',
            CSRF_PROTECTION: 'false',
            VALKEY_URL: '',
            CORS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
          },
        },
      );

      const serverOrigin = `http://localhost:${apiPort}`;
      const wsOrigin = `ws://localhost:${wsPort}`;
      await waitForHttpOk(`${serverOrigin}/health`);

      const urlA = `/?ws=${workspaceId}&p=${page1Id}&api=${encodeURIComponent(serverOrigin)}&wsUrl=${encodeURIComponent(wsOrigin)}`;
      const urlB = `/?ws=${workspaceId}&p=${page2Id}&api=${encodeURIComponent(serverOrigin)}&wsUrl=${encodeURIComponent(wsOrigin)}`;

      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();
      await pageA.setViewportSize({ width: 1280, height: 800 });
      await pageB.setViewportSize({ width: 1280, height: 800 });

      await pageA.goto(urlA);
      await pageB.goto(urlB);
      await expect(pageA.getByTestId('page-title-input')).toHaveValue('Primary Page', {
        timeout: 15_000,
      });
      await expect(pageB.getByTestId('page-title-input')).toHaveValue('Secondary Page', {
        timeout: 15_000,
      });

      // --- Part 1 (BUG-041): Split View secondary pane syncs live over Hocuspocus to contextB ---
      await pageA.getByTestId('page-menu-trigger').click();
      await pageA.getByTestId('page-menu-search').fill('split');
      await pageA.getByTestId('page-action-split-view').click();
      const secondaryEditor = pageA.locator('[data-testid="yesson-editor-secondary"] .ProseMirror');
      await expect(secondaryEditor).toBeVisible({ timeout: 10_000 });
      await secondaryEditor.click();
      const splitSyncToken = `SPLIT_LIVE_SYNC_${Date.now()}`;
      await pageA.keyboard.type(splitSyncToken, { delay: 10 });

      await expect(pageB.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        splitSyncToken,
        { timeout: 15_000 },
      );

      // Exit Split View before testing Side Peek sync & HTTP 500 mutation rollback
      await pageA.getByTestId('page-menu-trigger').click();
      await pageA.getByTestId('page-menu-search').fill('split');
      await pageA.getByTestId('page-action-split-view').click();
      await expect(pageA.getByTestId('split-view-container')).toHaveCount(0);

      // --- Part 1b (BUG-041): Side Peek pane syncs live over Hocuspocus to contextB ---
      await pageA.getByTestId(`tree-row-${page2Id}`).hover();
      await pageA.getByTestId(`tree-more-${page2Id}`).click();
      await pageA.getByTestId(`tree-action-side-peek-${page2Id}`).click();
      const peekEditor = pageA.locator('[data-testid="yesson-editor-peek"] .ProseMirror');
      await expect(peekEditor).toBeVisible({ timeout: 10_000 });
      await peekEditor.click();
      const peekSyncToken = `PEEK_LIVE_SYNC_${Date.now()}`;
      await pageA.keyboard.type(` ${peekSyncToken}`, { delay: 10 });
      await expect(pageB.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        peekSyncToken,
        { timeout: 15_000 },
      );
      await pageA.getByTestId('peek-close-btn').click();
      await expect(pageA.getByTestId('peek-container')).toHaveCount(0);

      // --- Part 2 (BUG-038): HTTP 500 mutations roll back cleanly & show visible error toasts ---
      await pageA.route(`${serverOrigin}/**`, async (route) => {
        const method = route.request().method().toUpperCase();
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'internal_error', message: 'Simulated HTTP 500' }),
          });
          return;
        }
        await route.continue();
      });

      // 2a. Rename rolls back to 'Primary Page' and shows error toast
      await pageA.getByTestId('page-title-input').fill('Unsaved Renamed Title');
      await expect(pageA.getByTestId('global-toast').last()).toContainText(
        /Failed to rename page/i,
        {
          timeout: 10_000,
        },
      );
      await expect(pageA.getByTestId('page-title-input')).toHaveValue('Primary Page', {
        timeout: 5_000,
      });

      // 2b. Create page rolls back phantom page and shows error toast
      const sidebarCountBefore = await pageA
        .locator('[data-testid="page-tree-sidebar"] [data-testid^="tree-row-"]')
        .count();
      await pageA.getByTestId('sidebar-new-page-btn').click();
      await expect(pageA.getByTestId('global-toast').last()).toContainText(
        /Failed to create page/i,
        {
          timeout: 10_000,
        },
      );
      await expect(
        pageA.locator('[data-testid="page-tree-sidebar"] [data-testid^="tree-row-"]'),
      ).toHaveCount(sidebarCountBefore, { timeout: 5_000 });

      // 2c. Publish does NOT show "Publish settings saved"; shows failure toast instead
      await pageA.getByTestId('topbar-share-btn').click();
      await pageA.getByTestId('share-tab-publish').click();
      await pageA.getByTestId('publish-toggle-btn').click();
      await expect(pageA.getByTestId('global-toast').last()).toContainText(
        /Failed to save publish settings/i,
        { timeout: 10_000 },
      );
      await expect(pageA.getByTestId('toast-viewport')).not.toContainText('Publish settings saved');
    } finally {
      await contextA.close();
      await contextB.close();
      await stopChildProcess(serverProc);
      await pool.query('DELETE FROM workspace WHERE id = $1', [workspaceId]).catch(() => {});
      await pool.end();
    }
  });
});
