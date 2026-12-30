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

async function waitForHttpOk(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting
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

test.describe('P-M10-02: Offline Page Editing, Read-Only DB Cache & Reconnect Merge', () => {
  test('two disconnected browser contexts edit offline and converge 100% conflict-free with Postgres projection update on reconnect', async ({
    browser,
  }) => {
    test.setTimeout(60_000);

    const apiPort = await getFreePort();
    const wsPort = await getFreePort();
    const workspaceId = createUuidV7();
    const pageId = createUuidV7();

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();

    try {
      // Seed real workspace + page block in PostgreSQL 17
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `offline-e2e-${workspaceId.slice(-8)}`,
        'Offline E2E Workspace',
      ]);
      await pool.query(
        `INSERT INTO block (id, workspace_id, type, title, sort_key) VALUES ($1, $2, 'page', $3, 'a0')`,
        [pageId, workspaceId, 'Offline Merge Page'],
      );

      // Boot real Yesson server with Hocuspocus + Postgres persistence + ProjectionsWorker
      const serverLogs: string[] = [];
      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'test',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            ENABLE_HOCUSPOCUS: 'true',
            HOCUSPOCUS_PORT: String(wsPort),
            DATABASE_URL,
            REQUIRE_AUTH: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      serverProc.stdout?.on('data', (d) => serverLogs.push(String(d)));
      serverProc.stderr?.on('data', (d) => serverLogs.push(String(d)));

      await waitForHttpOk(`http://127.0.0.1:${apiPort}/health`, 25_000);

      const pageUrl = `/?ws=${workspaceId}&p=${pageId}&wsUrl=${encodeURIComponent(`ws://127.0.0.1:${wsPort}`)}`;
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();

      await Promise.all([pageA.goto(pageUrl), pageB.goto(pageUrl)]);

      const editorA = pageA.locator('[data-testid="yesson-editor"] .ProseMirror');
      const editorB = pageB.locator('[data-testid="yesson-editor"] .ProseMirror');
      await Promise.all([expect(editorA).toBeVisible(), expect(editorB).toBeVisible()]);

      // Wait for both clients to connect & sync to Hocuspocus (Offline/Syncing badge hidden)
      await expect(pageA.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 15_000 });
      await expect(pageB.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 15_000 });

      // Write shared baseline in Context A and confirm live sync to Context B
      await editorA.click();
      await pageA.keyboard.type('Shared baseline sentence');
      await pageA.keyboard.press('Enter');
      await expect(editorB).toContainText('Shared baseline sentence', { timeout: 10_000 });

      // Go completely offline in BOTH independent browser contexts
      await Promise.all([contextA.setOffline(true), contextB.setOffline(true)]);

      // Subtle TopBar Offline badge appears in both contexts
      await expect(pageA.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(pageA.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );
      await expect(pageB.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(pageB.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );

      // Edit concurrently in BOTH disconnected contexts
      await editorA.click();
      await pageA.keyboard.press('End');
      await pageA.keyboard.press('Enter');
      await pageA.keyboard.type('Alpha disconnected offline edit');

      await editorB.click();
      await pageB.keyboard.press('End');
      await pageB.keyboard.press('Enter');
      await pageB.keyboard.type('Beta disconnected offline edit');

      // Verify edits stay isolated locally while offline
      await expect(editorA).toContainText('Alpha disconnected offline edit');
      await expect(editorA).not.toContainText('Beta disconnected offline edit');
      await expect(editorB).toContainText('Beta disconnected offline edit');
      await expect(editorB).not.toContainText('Alpha disconnected offline edit');

      // Reconnect BOTH browser contexts
      await Promise.all([contextA.setOffline(false), contextB.setOffline(false)]);

      // Wait for conflict-free Yjs CRDT merge across both clients
      await expect(editorA).toContainText('Alpha disconnected offline edit', { timeout: 15_000 });
      await expect(editorA).toContainText('Beta disconnected offline edit', { timeout: 15_000 });
      await expect(editorB).toContainText('Alpha disconnected offline edit', { timeout: 15_000 });
      await expect(editorB).toContainText('Beta disconnected offline edit', { timeout: 15_000 });

      // TopBar Offline/Syncing badge clears once synced
      await expect(pageA.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 15_000 });
      await expect(pageB.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 15_000 });

      // Verify 100% identical CRDT document convergence between both browser contexts
      // (excluding ephemeral live-presence remote cursor label widgets)
      const readCleanDocText = async (editorLoc: typeof editorA) =>
        editorLoc.evaluate((el) => {
          const clone = el.cloneNode(true) as HTMLElement;
          clone
            .querySelectorAll(
              '.yesson-remote-cursor, .yesson-remote-cursor-label, [data-testid="remote-cursor"]',
            )
            .forEach((n) => n.remove());
          return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
        });
      const textA = await readCleanDocText(editorA);
      const textB = await readCleanDocText(editorB);
      expect(textA).toBe(textB);
      expect(textA).toContain('Shared baseline sentence');
      expect(textA).toContain('Alpha disconnected offline edit');
      expect(textA).toContain('Beta disconnected offline edit');

      // Verify PostgreSQL `yjs_doc` + `block_projection` updated automatically on reconnect
      await expect
        .poll(
          async () => {
            const res = await pool.query<{ plain_text: string }>(
              `SELECT plain_text FROM block_projection
               WHERE workspace_id = $1 AND page_block_id = $2
               ORDER BY position ASC`,
              [workspaceId, pageId],
            );
            return res.rows.map((r) => r.plain_text).join(' ');
          },
          {
            timeout: 15_000,
            intervals: [300, 500, 800],
            message: `Expected Postgres block_projection to include merged edits (server logs: ${serverLogs.slice(-5).join('')})`,
          },
        )
        .toEqual(
          expect.stringMatching(
            /Shared baseline sentence[\s\S]*Alpha disconnected offline edit|Alpha disconnected offline edit[\s\S]*Shared baseline sentence/,
          ),
        );

      const finalProj = await pool.query<{ plain_text: string }>(
        `SELECT plain_text FROM block_projection
         WHERE workspace_id = $1 AND page_block_id = $2
         ORDER BY position ASC`,
        [workspaceId, pageId],
      );
      const joinedProjection = finalProj.rows.map((r) => r.plain_text).join('\n');
      expect(joinedProjection).toContain('Shared baseline sentence');
      expect(joinedProjection).toContain('Alpha disconnected offline edit');
      expect(joinedProjection).toContain('Beta disconnected offline edit');
    } finally {
      await contextA.close();
      await contextB.close();
      await stopChildProcess(serverProc);
      await pool.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId]).catch(() => {});
      await pool.end();
    }
  });

  test('supports explicit Available offline toggle (+ sub-pages) and read-only offline database browsing', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    try {
      await page.goto('/');
      const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(editor).toBeVisible();

      // Write content into parent page
      await editor.click();
      await page.keyboard.type('Pinned offline handbook content');

      // Open Page Menu -> toggle Available offline + Include sub-pages
      await page.getByTestId('page-menu-trigger').click();
      await expect(page.getByTestId('page-toggle-available-offline')).toBeVisible();
      await page.getByTestId('page-toggle-available-offline').click();
      await expect(page.getByTestId('page-toggle-available-offline')).toHaveAttribute(
        'data-offline-pinned',
        'true',
      );
      await expect(page.getByTestId('page-toggle-offline-subpages')).toBeVisible();
      await page.getByTestId('page-toggle-offline-subpages').click();
      await page.keyboard.press('Escape');

      // Sidebar shows subtle offline-available badges on parent and child sub-page
      await expect(page.getByTestId('tree-offline-badge-page-1')).toBeVisible();
      await expect(page.getByTestId('tree-offline-badge-page-2')).toBeVisible();

      // Create an inline database via slash menu and wait for slice cache
      await editor.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('/database', { delay: 15 });
      const inlineDbOption = page.getByTestId('slash-option-database_inline');
      await expect(inlineDbOption).toBeVisible();
      await inlineDbOption.click();

      const inlineDb = page.locator('[data-db-mode="inline"]').first();
      await expect(inlineDb).toBeVisible();
      await page.waitForTimeout(400);

      // Go offline
      await context.setOffline(true);

      // Subtle TopBar Offline badge + clear read-only database indicators appear
      await expect(page.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );
      await expect(inlineDb.getByTestId('db-offline-readonly-banner')).toBeVisible();
      await expect(inlineDb.getByTestId('db-toolbar-offline-pill')).toBeVisible();
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeDisabled();
      await expect(inlineDb.getByTestId('db-add-view-btn')).toBeDisabled();

      // Read-only browsing (switching views & searching) still works offline!
      await inlineDb.getByTestId('db-search-btn').click();
      await inlineDb.getByTestId('db-search-input').fill('Virtualized');
      await expect(inlineDb).toContainText('Virtualized table engine');
      await inlineDb.getByTestId('db-search-input').press('Escape');

      // Navigate via cached sidebar tree to child page and edit page text offline
      await page.getByTestId('tree-row-page-2').click();
      const childEditor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(childEditor).toBeVisible();
      await childEditor.click();
      await page.keyboard.type('Edited child page while offline');
      await expect(childEditor).toContainText('Edited child page while offline');

      // Return online -> read-only indicator clears and DB mutations re-enable
      await context.setOffline(false);
      await page.getByTestId('tree-row-page-1').click();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 5_000 });
      await expect(inlineDb.getByTestId('db-offline-readonly-banner')).toHaveCount(0);
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeEnabled();

      expect(consoleErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('Workbox PWA Service Worker caches app shell for instant offline cold boot with IndexedDB restore', async ({
    browser,
  }) => {
    test.setTimeout(45_000);

    const previewPort = await getFreePort();
    let previewProc: ChildProcess | null = null;
    const context = await browser.newContext();

    try {
      previewProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        [
          '--filter',
          '@yesson/web',
          'preview',
          '--port',
          String(previewPort),
          '--host',
          '127.0.0.1',
          '--strictPort',
        ],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      const previewUrl = `http://127.0.0.1:${previewPort}`;
      await waitForHttpOk(previewUrl, 20_000);

      const page = await context.newPage();
      await page.goto(previewUrl);
      // Production preview without a backend displays Startup Mode Picker (zero silent ws-default drop)
      await expect(page.getByTestId('startup-mode-picker')).toBeVisible({ timeout: 10_000 });
      await page.getByTestId('startup-continue-local-btn').click();
      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 10_000 });

      // Wait for Workbox Service Worker to register, activate, and claim this client
      await page.evaluate(async () => {
        if (!('serviceWorker' in navigator)) {
          throw new Error('ServiceWorker API unavailable');
        }
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise<void>((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
              once: true,
            });
            setTimeout(resolve, 3_000);
          });
        }
      });

      const hasSwController = await page.evaluate(() =>
        Boolean(navigator.serviceWorker && navigator.serviceWorker.controller),
      );
      expect(hasSwController).toBe(true);

      // Edit page-1 and wait briefly for y-indexeddb + nav tree IndexedDB persistence
      const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await editor.click();
      await page.keyboard.type('Persisted across offline PWA cold boot');
      await page.waitForTimeout(600);

      // Sever network completely & perform cold reload from Workbox Service Worker cache
      await context.setOffline(true);
      await page.reload({ waitUntil: 'domcontentloaded' });

      // App shell boots offline immediately, badge shows Offline, and Yjs text restores from IndexedDB
      await expect(page.getByTestId('workspace-topbar')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );
      await expect(page.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Persisted across offline PWA cold boot',
        { timeout: 10_000 },
      );
    } finally {
      await context.close();
      await stopChildProcess(previewProc);
    }
  });
});
