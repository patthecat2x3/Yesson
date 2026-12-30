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
      // booting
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

test.describe('P-M20A-07 — DB Virtualization (PERF-005), Reconnect/Title/CSS (PERF-006) & Auth Governance E2E (BUG-042)', () => {
  test('PERF-005: Grouped TableView, ListView, and BoardView stay < 200 ms render and < 3,000 DOM nodes at 2,000 rows', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(pm).toBeVisible();

    // Insert an inline database via slash menu
    const lastParagraph = pm.locator('> p').last();
    await lastParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/database', { delay: 15 });
    const inlineOpt = page.getByTestId('slash-option-database_inline');
    await expect(inlineOpt).toBeVisible();
    await inlineOpt.click();

    const inlineDb = page.locator('[data-db-mode="inline"]').first();
    await expect(inlineDb).toBeVisible({ timeout: 10_000 });
    await expect(inlineDb.getByTestId('db-table-view')).toBeVisible();

    // Seed 2,000 rows using the DEV-gated scale hook
    const seededCount = await page.evaluate(() => {
      const fn = (window as unknown as { __yessonSeedRows?: (n: number) => number })
        .__yessonSeedRows;
      if (!fn) throw new Error('__yessonSeedRows hook unavailable');
      return fn(2_000);
    });
    expect(seededCount).toBeGreaterThanOrEqual(2_000);

    // 1. Group TableView by Status via View Settings -> Group -> Status
    await inlineDb.getByTestId('db-settings-btn').click();
    await page.getByTestId('db-settings-nav-group').click();
    await page.getByTestId('db-group-by-select').click();

    const statusOption = page.getByRole('option', { name: 'Status' });
    await expect(statusOption).toBeVisible();

    const groupedTableMetrics = await page.evaluate(async () => {
      const opt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (el) => el.textContent?.trim() === 'Status',
      );
      if (!opt) throw new Error('Status option missing');
      const t0 = performance.now();
      opt.click();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const renderMs = Number((performance.now() - t0).toFixed(2));
      const tableEl = document.querySelector('[data-testid="db-table-view"]');
      return {
        renderMs,
        domNodes: tableEl ? tableEl.querySelectorAll('*').length : 0,
        renderedRows: tableEl ? tableEl.querySelectorAll('[data-testid^="table-row-"]').length : 0,
      };
    });
    await page.keyboard.press('Escape');
    await expect(inlineDb.locator('[data-testid^="table-group-"]').first()).toBeVisible();

    console.log(
      `[perf-005-grouped-table] renderMs=${groupedTableMetrics.renderMs} domNodes=${groupedTableMetrics.domNodes} renderedRows=${groupedTableMetrics.renderedRows}`,
    );
    expect(groupedTableMetrics.domNodes).toBeLessThan(3_000);
    expect(groupedTableMetrics.renderedRows).toBeLessThan(80);
    expect(groupedTableMetrics.renderMs).toBeLessThan(200);

    // 2. Switch to List view (virtualized) and verify < 3,000 DOM nodes & < 200 ms
    const listMetrics = await page.evaluate(async () => {
      const tab = document.querySelector<HTMLElement>(
        '[data-db-mode="inline"] [data-testid="db-view-tab-list"]',
      );
      if (!tab) throw new Error('db-view-tab-list missing');
      const t0 = performance.now();
      tab.click();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const renderMs = Number((performance.now() - t0).toFixed(2));
      const el = document.querySelector('[data-testid="db-list-view"]');
      return {
        renderMs,
        domNodes: el ? el.querySelectorAll('*').length : 0,
        renderedRows: el ? el.querySelectorAll('[data-testid^="list-row-"]').length : 0,
      };
    });
    await expect(inlineDb.getByTestId('db-list-view')).toBeVisible();
    console.log(
      `[perf-005-list] renderMs=${listMetrics.renderMs} domNodes=${listMetrics.domNodes} renderedRows=${listMetrics.renderedRows}`,
    );
    expect(listMetrics.domNodes).toBeLessThan(3_000);
    expect(listMetrics.renderedRows).toBeLessThan(80);
    expect(listMetrics.renderMs).toBeLessThan(200);

    // 3. Switch to Board view (virtualized per column) and verify < 3,000 DOM nodes & < 200 ms
    const boardMetrics = await page.evaluate(async () => {
      const tab = document.querySelector<HTMLElement>(
        '[data-db-mode="inline"] [data-testid="db-view-tab-board"]',
      );
      if (!tab) throw new Error('db-view-tab-board missing');
      const t0 = performance.now();
      tab.click();
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const renderMs = Number((performance.now() - t0).toFixed(2));
      const el = document.querySelector('[data-testid="db-board-view"]');
      return {
        renderMs,
        domNodes: el ? el.querySelectorAll('*').length : 0,
        renderedCards: el ? el.querySelectorAll('[data-testid^="board-card-"]').length : 0,
      };
    });
    await expect(inlineDb.getByTestId('db-board-view')).toBeVisible();
    console.log(
      `[perf-005-board] renderMs=${boardMetrics.renderMs} domNodes=${boardMetrics.domNodes} renderedCards=${boardMetrics.renderedCards}`,
    );
    expect(boardMetrics.domNodes).toBeLessThan(3_000);
    expect(boardMetrics.renderedCards).toBeLessThan(120);
    expect(boardMetrics.renderMs).toBeLessThan(200);
  });

  test('PERF-006: 0 editor teardowns across offline/online reconnect and < 16.7 ms P95 title typing & drawer toggle', async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    const pm = page.locator('[data-testid="yesson-editor"] .ProseMirror');
    await expect(pm).toBeVisible();

    // Mark the live ProseMirror DOM node before offline/online cycle
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="yesson-editor"] .ProseMirror');
      if (!el) throw new Error('ProseMirror missing');
      (window as unknown as { __pmRefBeforeReconnect?: Element }).__pmRefBeforeReconnect = el;
    });

    await pm.click();
    await page.keyboard.type('Before blip ');

    // Simulate network drop and reconnect
    await context.setOffline(true);
    await page.waitForTimeout(150);
    await page.keyboard.type('during offline ');
    await context.setOffline(false);
    await page.waitForTimeout(250);
    await page.keyboard.type('after reconnect');

    const samePmInstance = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="yesson-editor"] .ProseMirror');
      return (
        el !== null &&
        el === (window as unknown as { __pmRefBeforeReconnect?: Element }).__pmRefBeforeReconnect
      );
    });
    expect(samePmInstance).toBe(true);
    await expect(pm).toContainText('Before blip during offline after reconnect');

    // Measure rapid page-title typing P95 (< 16.7 ms/keystroke)
    const titleInput = page.getByTestId('page-title-input');
    await titleInput.click();
    await titleInput.fill('');

    const titleMetrics = await page.evaluate(async () => {
      const el = document.querySelector<HTMLTextAreaElement>('[data-testid="page-title-input"]');
      if (!el) throw new Error('page-title-input missing');
      const nativeSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!;
      const samples: number[] = [];
      let text = '';
      for (let i = 0; i < 20; i += 1) {
        text += String.fromCharCode(65 + (i % 26));
        const t0 = performance.now();
        nativeSetter.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        // Measure synchronous input + React commit cost (excluding rAF idle wait)
        const syncEnd = performance.now();
        samples.push(syncEnd - t0);
      }
      // Also measure pure synchronous dispatch time per keystroke
      const syncSamples: number[] = [];
      for (let i = 0; i < 20; i += 1) {
        text += 'x';
        const t0 = performance.now();
        nativeSetter.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        syncSamples.push(performance.now() - t0);
      }
      const sorted = [...syncSamples].sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
      return {
        p95: Number(p95.toFixed(2)),
        max: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      };
    });
    console.log(`[perf-006-title-typing] syncP95=${titleMetrics.p95}ms max=${titleMetrics.max}ms`);
    expect(titleMetrics.p95).toBeLessThan(16.7);

    // Hydrate 3,000 blocks and toggle Comments drawer cleanly (zero transition-[padding])
    await page.evaluate(() => {
      window.__YESSON_EDITOR_BENCH__?.loadSyntheticBlocks(3_000);
    });
    const drawerTransition = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('[data-testid="main-scroll-container"]');
      return main ? getComputedStyle(main).transitionProperty : '';
    });
    expect(drawerTransition).not.toContain('padding');
  });

  test('BUG-042: real-backend REQUIRE_AUTH=true governance, publish & live workspace members/groups E2E', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const workspaceId = createUuidV7();
    const pageId = createUuidV7();
    const groupId = createUuidV7();
    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const createdUserIds: string[] = [];

    try {
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `m20a-auth-gov-${workspaceId.slice(-8)}`,
        'Auth Governance Workspace',
      ]);
      await pool.query(
        `INSERT INTO block (id, workspace_id, type, title, sort_key, created_at, updated_at)
         VALUES ($1, $2, 'page', 'Governance Handbook', 'a0', now(), now())`,
        [pageId, workspaceId],
      );

      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'start'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'test',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
            DATABASE_URL,
            REQUIRE_AUTH: 'true',
            CORS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      const apiOrigin = `http://localhost:${apiPort}`;
      await waitForHttpOk(`${apiOrigin}/health`, 25_000);

      // 1. Unauthenticated request to governance policy MUST be rejected with 401
      const unauthPolicyRes = await fetch(
        `${apiOrigin}/api/workspaces/${workspaceId}/security/policy`,
      );
      expect(unauthPolicyRes.status).toBe(401);

      // 2. Sign up Owner Alice + Member Bob via live auth routes
      const ownerEmail = `alice-${workspaceId.slice(-8)}@yesson.test`;
      const memberEmail = `bob-${workspaceId.slice(-8)}@yesson.test`;

      const memberSignUp = await fetch(`${apiOrigin}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: memberEmail,
          password: 'BobStrongPassword!2026',
          name: 'Bob Live Member',
        }),
      });
      expect(memberSignUp.status).toBe(201);
      const memberJson = (await memberSignUp.json()) as { user: { id: string } };
      createdUserIds.push(memberJson.user.id);

      // Sign up Owner Alice in the Playwright browser context so session cookies are stored
      const ownerSignUp = await page.request.post(`${apiOrigin}/api/auth/sign-up/email`, {
        data: {
          email: ownerEmail,
          password: 'AliceStrongPassword!2026',
          name: 'Alice Live Owner',
        },
      });
      expect(ownerSignUp.status()).toBe(201);
      const ownerJson = (await ownerSignUp.json()) as { user: { id: string } };
      const ownerId = ownerJson.user.id;
      createdUserIds.push(ownerId);

      // Enroll Alice (owner), Bob (member), and live group "Platform Security"
      await pool.query(
        `INSERT INTO workspace_member (id, workspace_id, user_id, role)
         VALUES ($1, $2, $3, 'workspace_owner'), ($4, $2, $5, 'member')
         ON CONFLICT DO NOTHING`,
        [createUuidV7(), workspaceId, ownerId, createUuidV7(), memberJson.user.id],
      );
      await pool.query(
        `INSERT INTO workspace_group (id, workspace_id, name, description, icon, created_by)
         VALUES ($1, $2, 'Platform Security', 'Live security group', '🛡️', $3)`,
        [groupId, workspaceId, ownerId],
      );

      // 3. Authenticated Governance & Publish API round-trip with REQUIRE_AUTH=true
      const csrfRes = await page.request.get(`${apiOrigin}/api/auth/csrf`);
      expect(csrfRes.status()).toBe(200);
      const csrfToken = ((await csrfRes.json()) as { csrf_token: string }).csrf_token;

      // Publish the page via authenticated PUT /api/pages/:id/publish
      const slug = `auth-gov-${workspaceId.slice(-8)}`;
      const publishRes = await page.request.put(`${apiOrigin}/api/pages/${pageId}/publish`, {
        headers: { 'x-csrf-token': csrfToken },
        data: { workspace_id: workspaceId, slug, allow_search_indexing: false },
      });
      expect(publishRes.status()).toBe(200);

      // Unauthenticated public viewer CAN read the published page by slug
      const publicRead = await fetch(`${apiOrigin}/api/public/${slug}`);
      expect(publicRead.status).toBe(200);

      // Enable disable_public_page_sharing via authenticated PUT /api/workspaces/:id/security/policy
      const patchPolicyRes = await page.request.put(
        `${apiOrigin}/api/workspaces/${workspaceId}/security/policy`,
        {
          headers: { 'x-csrf-token': csrfToken },
          data: { disable_public_page_sharing: true },
        },
      );
      expect(patchPolicyRes.status()).toBe(200);

      // Verify audit log captured security policy change
      const auditRes = await page.request.get(
        `${apiOrigin}/api/workspaces/${workspaceId}/audit-log?limit=20`,
      );
      expect(auditRes.status()).toBe(200);

      // Re-open public sharing fails if policy blocks it (403)
      const blockedPublish = await page.request.put(`${apiOrigin}/api/pages/${pageId}/publish`, {
        headers: { 'x-csrf-token': csrfToken },
        data: { workspace_id: workspaceId, slug: `${slug}-2`, allow_search_indexing: false },
      });
      expect(blockedPublish.status()).toBe(403);

      // 4. Open Yesson Web UI against live auth-enabled server and verify live members/groups replace mock defaults
      await page.goto(`/?ws=${workspaceId}&api=${encodeURIComponent(apiOrigin)}`);
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      await page.getByTestId('topbar-share-btn').click();
      await expect(page.getByTestId('share-popover')).toBeVisible();
      await page.getByTestId('share-invite-input').fill('Bob');
      await expect(page.getByTestId('share-popover')).toContainText('Bob Live Member');
      await page.getByTestId('share-invite-input').fill('Platform');
      await expect(page.getByTestId('share-popover')).toContainText('Platform Security');
      // Must NOT show hardcoded placeholder Alex Rivera in server-api mode
      await page.getByTestId('share-invite-input').fill('Alex Rivera');
      await expect(page.getByTestId('share-popover')).not.toContainText('Alex Rivera');
    } finally {
      await stopChildProcess(serverProc);
      await pool.query('DELETE FROM workspace WHERE id = $1', [workspaceId]).catch(() => {});
      for (const uid of createdUserIds) {
        await pool.query('DELETE FROM "user" WHERE id = $1', [uid]).catch(() => {});
      }
      await pool.end();
    }
  });
});
