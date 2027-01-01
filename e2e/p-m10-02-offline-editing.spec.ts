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

  test('supports explicit Available offline toggle (+ sub-pages) and editable local-only databases while offline', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    try {
      await page.goto('/?mode=local');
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

      // Create an inline database via slash menu
      await editor.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      await page.keyboard.type('/database', { delay: 15 });
      const inlineDbOption = page.getByTestId('slash-option-database_inline');
      await expect(inlineDbOption).toBeVisible();
      await inlineDbOption.click();

      const inlineDb = page.locator('[data-db-mode="inline"]').first();
      await expect(inlineDb).toBeVisible();
      const collectionId = await inlineDb.getAttribute('data-collection-id');
      expect(collectionId).toBeTruthy();
      await page.waitForTimeout(400);

      // Go offline — local-only databases remain fully editable
      await context.setOffline(true);

      // Subtle TopBar Offline badge still appears for network status
      await expect(page.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );
      await expect(inlineDb).toHaveAttribute('data-offline-readonly', 'false');
      await expect(inlineDb.getByTestId('db-offline-readonly-banner')).toHaveCount(0);
      await expect(inlineDb.getByTestId('db-toolbar-offline-pill')).toHaveCount(0);
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeEnabled();
      await expect(inlineDb.getByTestId('db-add-view-btn')).toBeEnabled();

      // Add a new row while offline and edit its title
      const initialRowCount = await inlineDb.locator('[data-testid^="table-row-"]').count();
      await inlineDb.getByTestId('db-new-row-btn').click();
      await expect(inlineDb.locator('[data-testid^="table-row-"]')).toHaveCount(
        initialRowCount + 1,
      );
      const createdRow = inlineDb.locator('[data-testid^="table-row-"]').last();
      const createdRowTestId = await createdRow.getAttribute('data-testid');
      const createdRowId = createdRowTestId!.replace('table-row-', '');
      const createdTitleCell = createdRow.locator('[data-testid^="table-cell-"]').first();
      await createdTitleCell.click();
      const titleInput = createdTitleCell.locator('input').first();
      await titleInput.fill('Offline local row');
      await titleInput.press('Enter');
      await expect(inlineDb).toContainText('Offline local row');

      // Open row peek while offline -> properties remain editable with zero read-only badge
      await createdTitleCell.hover();
      await createdTitleCell.getByTestId(`open-row-btn-${createdRowId}`).click();
      const propStack = page.getByTestId('row-property-stack');
      await expect(propStack).toBeVisible();
      await expect(propStack.getByTestId('row-props-offline-readonly')).toHaveCount(0);

      const pointsItem = propStack.getByTestId('row-prop-item-points');
      await pointsItem.click();
      const pointsInput = pointsItem.locator('input[type="number"]');
      await expect(pointsInput).toBeVisible();
      await pointsInput.fill('77');
      await pointsInput.press('Enter');
      await expect(pointsItem).toContainText('77');

      // Close peek drawer before continuing
      await page.keyboard.press('Escape');

      // Verify offline edits are persisted to IndexedDB `db_slices`
      await expect
        .poll(
          async () =>
            page.evaluate(async (targetCollectionId) => {
              const db = await new Promise<IDBDatabase | null>((resolve) => {
                const req = indexedDB.open('yesson-offline-cache-v1', 1);
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
              });
              if (!db) return null;
              try {
                const records = await new Promise<
                  Array<{
                    collectionId?: string;
                    collection?: {
                      rows?: Array<{
                        id?: string;
                        title?: string;
                        properties?: Record<string, unknown>;
                      }>;
                    };
                  }>
                >((resolve) => {
                  const tx = db.transaction('db_slices', 'readonly');
                  const req = tx.objectStore('db_slices').getAll();
                  req.onsuccess = () => resolve((req.result ?? []) as typeof records);
                  req.onerror = () => resolve([]);
                });
                const match = records.find((r) => r.collectionId === targetCollectionId);
                const row = match?.collection?.rows?.find((r) => r.title === 'Offline local row');
                if (!row) return null;
                return {
                  title: row.title,
                  hasPoints77: Object.values(row.properties ?? {}).includes(77),
                };
              } finally {
                db.close();
              }
            }, collectionId),
          { timeout: 10_000, intervals: [200, 350, 500] },
        )
        .toEqual({ title: 'Offline local row', hasPoints77: true });

      // Navigate via cached sidebar tree to child page and edit page text offline
      await page.getByTestId('tree-row-page-2').click();
      const childEditor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(childEditor).toBeVisible();
      await childEditor.click();
      await page.keyboard.type('Edited child page while offline');
      await expect(childEditor).toContainText('Edited child page while offline');

      // Return online -> TopBar offline badge clears and offline local edits stay intact
      await context.setOffline(false);
      await page.getByTestId('tree-row-page-1').click();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 5_000 });
      await expect(inlineDb).toContainText('Offline local row');
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeEnabled();

      expect(consoleErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('locks server-api databases read-only while offline and re-enables mutations on reconnect', async ({
    browser,
  }) => {
    test.setTimeout(60_000);

    const apiPort = await getFreePort();
    const wsPort = await getFreePort();
    const workspaceId = createUuidV7();
    const pageId = createUuidV7();

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const context = await browser.newContext();

    try {
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `offline-db-ro-${workspaceId.slice(-8)}`,
        'Offline Server DB Workspace',
      ]);
      await pool.query(
        `INSERT INTO block (id, workspace_id, type, title, sort_key) VALUES ($1, $2, 'page', $3, 'a0')`,
        [pageId, workspaceId, 'Server Offline DB Page'],
      );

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
            CORS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      serverProc.stdout?.on('data', (d) => serverLogs.push(String(d)));
      serverProc.stderr?.on('data', (d) => serverLogs.push(String(d)));

      const apiOrigin = `http://127.0.0.1:${apiPort}`;
      const wsOrigin = `ws://127.0.0.1:${wsPort}`;
      try {
        await waitForHttpOk(`${apiOrigin}/health`, 35_000);
      } catch (err) {
        throw new Error(
          `${err instanceof Error ? err.message : String(err)}\nServer logs:\n${serverLogs.join('')}`,
        );
      }

      const page = await context.newPage();
      const appUrl = `/?ws=${workspaceId}&p=${pageId}&api=${encodeURIComponent(apiOrigin)}&wsUrl=${encodeURIComponent(wsOrigin)}`;
      await page.goto(appUrl);

      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      const editor = page.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(editor).toBeVisible();

      // Create an inline database while online in server-api mode
      await editor.click();
      await page.keyboard.type('/database', { delay: 15 });
      const inlineDbOption = page.getByTestId('slash-option-database_inline');
      await expect(inlineDbOption).toBeVisible();
      await inlineDbOption.click();

      const inlineDb = page.locator('[data-db-mode="inline"]').first();
      await expect(inlineDb).toBeVisible({ timeout: 10_000 });
      await expect(inlineDb).toHaveAttribute('data-offline-readonly', 'false');
      await expect(inlineDb.getByTestId('database-title-input')).toBeVisible();
      await page.waitForTimeout(450);

      // Go offline -> server-api database locks read-only
      await context.setOffline(true);

      await expect(page.getByTestId('topbar-offline-badge')).toBeVisible();
      await expect(page.getByTestId('topbar-offline-badge')).toHaveAttribute(
        'data-sync-state',
        'offline',
      );
      await expect(inlineDb).toHaveAttribute('data-offline-readonly', 'true');
      await expect(inlineDb.getByTestId('db-offline-readonly-banner')).toBeVisible();
      await expect(inlineDb.getByTestId('db-toolbar-offline-pill')).toBeVisible();
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeDisabled();
      await expect(inlineDb.getByTestId('db-add-view-btn')).toBeDisabled();
      await expect(inlineDb.getByTestId('database-title-input')).toHaveCount(0);

      // Read-only browsing (searching) still works offline
      await inlineDb.getByTestId('db-search-btn').click();
      await inlineDb.getByTestId('db-search-input').fill('Virtualized');
      await expect(inlineDb).toContainText('Virtualized table engine');
      await inlineDb.getByTestId('db-search-input').press('Escape');

      // Opening a row in Side Peek shows the offline read-only properties badge
      const firstRow = inlineDb.locator('[data-testid^="table-row-"]').first();
      const firstRowTestId = await firstRow.getAttribute('data-testid');
      const firstRowId = firstRowTestId!.replace('table-row-', '');
      const firstTitleCell = firstRow.locator('[data-testid^="table-cell-"]').first();
      await firstTitleCell.hover();
      await firstTitleCell.getByTestId(`open-row-btn-${firstRowId}`).click();
      await expect(page.getByTestId('row-props-offline-readonly')).toBeVisible();
      await page.keyboard.press('Escape');

      // Reconnect -> read-only lock clears and mutations re-enable
      await context.setOffline(false);
      await expect(page.getByTestId('topbar-offline-badge')).toHaveCount(0, { timeout: 15_000 });
      await expect(inlineDb).toHaveAttribute('data-offline-readonly', 'false');
      await expect(inlineDb.getByTestId('db-offline-readonly-banner')).toHaveCount(0);
      await expect(inlineDb.getByTestId('db-toolbar-offline-pill')).toHaveCount(0);
      await expect(inlineDb.getByTestId('db-new-row-btn')).toBeEnabled();
      await expect(inlineDb.getByTestId('db-add-view-btn')).toBeEnabled();
      await expect(inlineDb.getByTestId('database-title-input')).toBeVisible();
    } finally {
      await context.close();
      await stopChildProcess(serverProc);
      await pool.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId]).catch(() => {});
      await pool.end();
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
