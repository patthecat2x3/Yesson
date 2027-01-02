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

test.describe('P-M12-02: Full-Stack Server Persistence Bridge & Two-Context Sync', () => {
  test('two independent browser contexts observe identical workspace/teamspace/page tree, DB rows, comments, and DB-only public page across hard reloads', async ({
    browser,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const wsPort = await getFreePort();
    const workspaceId = createUuidV7();
    const rootPageId = createUuidV7();
    const publicSlug = `ms12-release-${workspaceId.slice(-6)}`;

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const apiFailures: string[] = [];

    try {
      // Seed real UUIDv7 workspace + initial page in Postgres 17
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `ms12-sync-${workspaceId.slice(-8)}`,
        'MS12 Sync Workspace',
      ]);
      await pool.query(
        `INSERT INTO block (id, workspace_id, type, title, sort_key) VALUES ($1, $2, 'page', $3, 'i')`,
        [rootPageId, workspaceId, 'Workspace Home'],
      );

      // Boot live apps/server with Hocuspocus + Postgres persistence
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

      const apiOrigin = `http://localhost:${apiPort}`;
      const wsOrigin = `ws://localhost:${wsPort}`;
      await waitForHttpOk(`${apiOrigin}/health`, 25_000);

      const appUrl = `/?ws=${workspaceId}&api=${encodeURIComponent(apiOrigin)}&wsUrl=${encodeURIComponent(wsOrigin)}`;
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();
      for (const [label, pg] of [
        ['A', pageA],
        ['B', pageB],
      ] as const) {
        pg.on('response', async (res) => {
          if (!res.url().startsWith(apiOrigin)) return;
          const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(res.request().method());
          const isViewCounter = res.url().endsWith('/views');
          if (res.status() >= 500 || (isMutation && !isViewCounter && res.status() >= 400)) {
            const body = await res.text().catch(() => '');
            apiFailures.push(
              `[${label}] ${res.request().method()} ${res.url()} -> ${res.status()} ${body}`,
            );
          }
        });
      }

      await Promise.all([pageA.goto(appUrl), pageB.goto(appUrl)]);

      // 1. Verify server-api mode hydration with real workspace & page title (no synthetic Untitled Page)
      await expect(pageA.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageB.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageA.getByTestId(`tree-row-${rootPageId}`)).toContainText('Workspace Home', {
        timeout: 15_000,
      });
      await expect(pageB.getByTestId(`tree-row-${rootPageId}`)).toContainText('Workspace Home', {
        timeout: 15_000,
      });

      // 2. Context A creates a teamspace ("Engineering Sync")
      await pageA.getByTestId('create-teamspace-btn').click();
      await pageA.getByTestId('teamspace-name-input').fill('Engineering Sync');
      await pageA.getByTestId('teamspace-submit-btn').click();
      await expect(pageA.getByTestId('page-tree-sidebar')).toContainText('Engineering Sync');

      // 3. Context A creates a new page, renames it, adds body text, and creates a child page
      await pageA.getByTestId('sidebar-new-page-btn').click();
      const titleInputA = pageA.getByRole('textbox', { name: 'Page title' });
      await expect(titleInputA).toBeVisible();
      await titleInputA.fill('MS12 Sync Spec');
      await pageA.waitForTimeout(350);

      const editorA = pageA.locator('[data-testid="yesson-editor"] .ProseMirror');
      await editorA.click();
      await pageA.keyboard.type('Full-stack Yjs and Postgres sync verified');
      await pageA.waitForTimeout(500);

      // Create nested child page under MS12 Sync Spec via sidebar add-child button
      const specTreeRowA = pageA.locator('[data-testid^="tree-row-"]', {
        hasText: 'MS12 Sync Spec',
      });
      await expect(specTreeRowA).toBeVisible();
      const specRowTestId = await specTreeRowA.getAttribute('data-testid');
      const specPageId = specRowTestId!.replace('tree-row-', '');
      await specTreeRowA.hover();
      await pageA.getByTestId(`tree-add-child-${specPageId}`).click();
      await pageA.getByRole('textbox', { name: 'Page title' }).fill('Nested Sync Child');
      await pageA.waitForTimeout(350);

      // 4. Context A navigates back to MS12 Sync Spec and posts a comment + reply
      await pageA.getByTestId(`tree-row-${specPageId}`).click();
      await pageA.getByTestId('add-comment-btn').click({ force: true });
      const commentComposer = pageA.getByTestId('page-comment-input');
      await expect(commentComposer).toBeVisible({ timeout: 5_000 });
      await commentComposer.fill('Verified server comment persistence');
      await pageA.getByTestId('page-comment-submit').click();
      await expect(pageA.getByTestId('page-top-discussions')).toContainText(
        'Verified server comment persistence',
      );
      await pageA.waitForTimeout(400);

      // Open Comments sidebar and post a reply on the persisted thread
      await pageA.getByTestId('topbar-comments-btn').click();
      const commentsPanelA = pageA.getByTestId('comments-sidebar-panel');
      await expect(commentsPanelA).toContainText('Verified server comment persistence');
      const replyInputA = commentsPanelA.locator('[data-testid^="comment-reply-input-"]').first();
      await replyInputA.fill('Confirmed reply persisted');
      await commentsPanelA.locator('[data-testid^="comment-reply-submit-"]').first().click();
      await expect(commentsPanelA).toContainText('Confirmed reply persisted');
      await pageA.waitForTimeout(400);

      // 5. Context A creates a full-page database, adds a row, and publishes it to web
      await pageA.getByTestId('right-panel-collapse-btn').click();
      await pageA.getByTestId(`tree-row-${rootPageId}`).click();
      const homeEditorA = pageA.locator('[data-testid="yesson-editor"] .ProseMirror');
      await homeEditorA.click();
      await pageA.keyboard.type('/database', { delay: 15 });
      await pageA.getByTestId('slash-option-database_full_page').click();

      const fullDbViewA = pageA.locator('[data-db-mode="full-page"]');
      await expect(fullDbViewA).toBeVisible({ timeout: 10_000 });
      await pageA.waitForTimeout(400);

      // Add a row, set its title and Points property value
      await fullDbViewA.getByTestId('table-new-row-btn').click();
      const firstRowA = fullDbViewA.locator('[data-testid^="table-row-"]').first();
      await expect(firstRowA).toBeVisible();
      const firstTitleCellA = firstRowA.locator('[data-testid^="table-cell-"]').first();
      await firstTitleCellA.click();
      const titleCellInputA = firstTitleCellA.locator('input').first();
      await titleCellInputA.fill('Ship MS-12 Part 2');
      await titleCellInputA.press('Enter');
      await expect(fullDbViewA).toContainText('Ship MS-12 Part 2', { timeout: 10_000 });

      // Set Points (col index 4) to 42 to verify non-title property persistence
      const pointsCellA = firstRowA.getByTestId('table-cell-0-4');
      await pointsCellA.click();
      const numInputA = pointsCellA.locator('input[type="number"]');
      await numInputA.fill('42');
      await numInputA.press('Enter');
      await expect(fullDbViewA).toContainText('42');
      await pageA.waitForTimeout(500);

      // Publish the DB-only page to web, then save a custom slug while the first request is still
      // on its way: the custom slug must win
      let publishRequests = 0;
      let publishResponses = 0;
      await pageA.route('**/pages/*/publish', async (route) => {
        if (route.request().method() === 'PUT') {
          publishRequests += 1;
          if (publishRequests === 1) await new Promise((resolve) => setTimeout(resolve, 1_500));
        }
        await route.continue();
      });
      pageA.on('response', (res) => {
        if (res.request().method() === 'PUT' && res.url().endsWith('/publish')) {
          publishResponses += 1;
        }
      });
      await pageA.getByTestId('topbar-share-btn').click();
      await pageA.getByTestId('share-tab-publish').click();
      await pageA.getByTestId('publish-toggle-btn').click();
      await pageA.getByTestId('publish-slug-input').fill(publicSlug);
      await pageA.getByTestId('publish-slug-save-btn').click();
      await expect.poll(() => publishResponses, { timeout: 10_000 }).toBe(2);

      // 6. Hard-reload Context B and assert 100% parity across tree, Yjs body, comments, and DB rows
      await pageB.reload({ waitUntil: 'domcontentloaded' });
      await expect(pageB.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      const sidebarB = pageB.getByTestId('page-tree-sidebar');
      await expect(sidebarB).toContainText('Engineering Sync', { timeout: 15_000 });
      await expect(sidebarB).toContainText('MS12 Sync Spec', { timeout: 15_000 });

      // Expand MS12 Sync Spec in Context B to verify nested child page
      const expandSpecB = pageB.getByRole('button', { name: 'Expand MS12 Sync Spec' });
      if (await expandSpecB.isVisible().catch(() => false)) {
        await expandSpecB.click();
      }
      await expect(sidebarB).toContainText('Nested Sync Child', { timeout: 10_000 });

      // Open MS12 Sync Spec in Context B -> verify Yjs body & server-persisted comments + reply
      await pageB.getByTestId(`tree-row-${specPageId}`).click();
      await expect(pageB.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Full-stack Yjs and Postgres sync verified',
        { timeout: 15_000 },
      );

      await pageB.getByTestId('topbar-comments-btn').click();
      const commentsPanelB = pageB.getByTestId('comments-sidebar-panel');
      await expect(commentsPanelB).toContainText('Verified server comment persistence', {
        timeout: 15_000,
      });
      await expect(commentsPanelB).toContainText('Confirmed reply persisted', {
        timeout: 15_000,
      });

      // Open full-page DB in Context B -> verify row persisted from Postgres
      const expandRootB = pageB.getByRole('button', { name: 'Expand Workspace Home' });
      if (await expandRootB.isVisible().catch(() => false)) {
        await expandRootB.click();
      }
      const dbTreeRowB = pageB
        .locator('[data-testid^="tree-row-"]', { hasText: 'Untitled Database' })
        .first();
      await expect(dbTreeRowB).toBeVisible({ timeout: 10_000 });
      await dbTreeRowB.click();
      const fullDbViewB = pageB.locator('[data-db-mode="full-page"]');
      await expect(fullDbViewB).toBeVisible({ timeout: 10_000 });
      await expect(fullDbViewB).toContainText('Ship MS-12 Part 2', { timeout: 15_000 });
      await expect(fullDbViewB).toContainText('42', { timeout: 10_000 });

      // 7. Open DB-only public page in Context B -> assert HTTP 200 on /api/public/:slug & table rows
      const publicResponses: Array<{ url: string; status: number }> = [];
      pageB.on('response', (res) => {
        if (res.url().includes('/public')) {
          publicResponses.push({ url: res.url(), status: res.status() });
        }
      });

      await pageB.goto(
        `/public/${encodeURIComponent(publicSlug)}?api=${encodeURIComponent(apiOrigin)}`,
      );
      await expect(pageB.getByTestId('public-page-view')).toBeVisible({ timeout: 15_000 });
      const publicContent = pageB.getByTestId('public-page-content');
      await expect(publicContent.locator('table')).toBeVisible({ timeout: 15_000 });
      await expect(publicContent).toContainText('Ship MS-12 Part 2');
      await expect(publicContent).toContainText('42');
      expect(
        publicResponses.some(
          (r) => r.url.includes(`/api/public/${publicSlug}`) && r.status === 200,
        ),
      ).toBe(true);
      expect(publicResponses.some((r) => r.url.includes('/api/public-data/'))).toBe(false);
      expect(apiFailures).toEqual([]);
    } finally {
      if (apiFailures.length > 0) {
        console.error('API failures during ms12-fullstack-sync:', apiFailures);
      }
      await contextA.close();
      await contextB.close();
      await stopChildProcess(serverProc);
      await pool.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId]).catch(() => {});
      await pool.end();
    }
  });
});
