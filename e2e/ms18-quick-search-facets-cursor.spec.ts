import AxeBuilder from '@axe-core/playwright';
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

test.describe('P-M18-03: Quick Search Cursor Load-More, ts_headline <mark> Snippets & 5-Facet Filters', () => {
  test('wires server-backed GET /internal/search with cursor pagination, XSS-safe <mark> snippets, all 5 facets, zero AI Q&A & WCAG 2.1 AA', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const workspaceId = createUuidV7();
    const tsEngId = createUuidV7();
    const tsProdId = createUuidV7();
    const authorAliceId = createUuidV7();
    const authorBobId = createUuidV7();

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    const serverSearchCalls: Array<Record<string, unknown>> = [];

    try {
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `ms18-qs-${workspaceId.slice(-8)}`,
        'MS18 Quick Search Workspace',
      ]);

      await pool.query(
        `INSERT INTO teamspace (id, workspace_id, name, icon, description, visibility, is_default)
         VALUES ($1, $2, 'Engineering', '🛠️', 'Eng team', 'open', true),
                ($3, $2, 'Product', '🧭', 'Prod team', 'open', false)`,
        [tsEngId, workspaceId, tsProdId],
      );

      // Seed 25 Solaris pages (exceeds default pageSize=20 to exercise cursor "Load more"):
      // - 1 special XSS + diacritic body match in Engineering (recent, author Alice)
      // - 1 old 2025 Solaris page in Product (author Bob)
      // - 23 additional Solaris batch pages in Engineering (recent, author Alice)
      const specialPageId = createUuidV7();
      const oldProdPageId = createUuidV7();
      const batchPageIds: string[] = [];
      const now = new Date();
      const oldDate = new Date('2025-01-15T10:00:00.000Z');

      await pool.query(
        `INSERT INTO block (id, workspace_id, teamspace_id, type, title, sort_key, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, 'page', $4, 'a000', $5, $6, $6)`,
        [specialPageId, workspaceId, tsEngId, 'Café Security Telemetry', authorAliceId, now],
      );
      await pool.query(
        `INSERT INTO block_projection (workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at)
         VALUES ($1, $2, $3, 'paragraph', 1, $4, $5)`,
        [
          workspaceId,
          specialPageId,
          createUuidV7(),
          'Solaris telemetry payload <script>window.__xss=1</script> with Café Crème verification.',
          now,
        ],
      );

      await pool.query(
        `INSERT INTO block (id, workspace_id, teamspace_id, type, title, sort_key, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, 'page', $4, 'a001', $5, $6, $6)`,
        [oldProdPageId, workspaceId, tsProdId, 'Solaris 2025 Product Launch', authorBobId, oldDate],
      );
      await pool.query(
        `INSERT INTO block_projection (workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at)
         VALUES ($1, $2, $3, 'paragraph', 1, $4, $5)`,
        [
          workspaceId,
          oldProdPageId,
          createUuidV7(),
          'Historical Solaris product milestone archived in 2025.',
          oldDate,
        ],
      );

      for (let i = 1; i <= 23; i += 1) {
        const pid = createUuidV7();
        batchPageIds.push(pid);
        const ts = new Date(now.getTime() - i * 60_000);
        await pool.query(
          `INSERT INTO block (id, workspace_id, teamspace_id, type, title, sort_key, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, 'page', $4, $5, $6, $7, $7)`,
          [
            pid,
            workspaceId,
            tsEngId,
            `Solaris Batch Note ${String(i).padStart(2, '0')}`,
            `b${String(i).padStart(3, '0')}`,
            authorAliceId,
            ts,
          ],
        );
        await pool.query(
          `INSERT INTO block_projection (workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at)
           VALUES ($1, $2, $3, 'paragraph', 1, $4, $5)`,
          [
            workspaceId,
            pid,
            createUuidV7(),
            `Detailed Solaris engineering specification section ${i}.`,
            ts,
          ],
        );
      }

      // Seed 1 Database container + 1 Database row matching "Solaris" for the Type facet
      const dbBlockId = createUuidV7();
      const collectionId = createUuidV7();
      const rowBlockId = createUuidV7();
      await pool.query(
        `INSERT INTO block (id, workspace_id, teamspace_id, type, title, sort_key, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, 'database', 'Solaris Issues Database', 'c001', $4, $5, $5)`,
        [dbBlockId, workspaceId, tsEngId, authorAliceId, now],
      );
      await pool.query(
        `INSERT INTO collection (id, workspace_id, block_id, title) VALUES ($1, $2, $3, 'Solaris Issues Database')`,
        [collectionId, workspaceId, dbBlockId],
      );
      await pool.query(
        `INSERT INTO block (id, workspace_id, teamspace_id, parent_id, type, title, sort_key, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'row', 'Solaris Cursor Hotfix Row', 'c002', $5, $6, $6)`,
        [rowBlockId, workspaceId, tsEngId, dbBlockId, authorAliceId, now],
      );
      await pool.query(
        `INSERT INTO block_projection (workspace_id, page_block_id, block_uuid, block_type, position, plain_text, updated_at)
         VALUES ($1, $2, $3, 'paragraph', 1, 'Database row tracking Solaris cursor pagination.', $4)`,
        [workspaceId, rowBlockId, createUuidV7(), now],
      );

      // Boot live Fastify server in test mode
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
            ENABLE_HOCUSPOCUS: 'false',
            DATABASE_URL,
            REQUIRE_AUTH: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      const apiOrigin = `http://127.0.0.1:${apiPort}`;
      await waitForHttpOk(`${apiOrigin}/health`, 25_000);

      page.on('request', (req) => {
        if (req.url().includes('/internal/search') && req.method() === 'GET') {
          try {
            const parsed = new URL(req.url());
            const obj: Record<string, unknown> = {};
            parsed.searchParams.forEach((v, k) => {
              obj[k] = v;
            });
            serverSearchCalls.push(obj);
          } catch {
            // ignore
          }
        }
      });

      await page.goto(`/?ws=${workspaceId}&api=${encodeURIComponent(apiOrigin)}`);
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      // 1. Open Quick Search via Ctrl+K; verify zero AI Q&A (R1) & collapsed filters by default
      await page.keyboard.press('Control+k');
      const modal = page.getByTestId('quick-search-modal');
      await expect(modal).toBeVisible();
      await expect(modal).not.toContainText(/Ask AI|Notion AI|AI Q&A/i);
      await expect(page.getByTestId('quick-search-filter-bar')).toHaveCount(0);

      // 2. Query "Solaris" -> server POST /internal/search returns first 20 of 27 matches + "Load more"
      const input = page.getByTestId('quick-search-input');
      await input.fill('Solaris');
      const loadMoreBtn = page.getByTestId('quick-search-load-more');
      await expect(loadMoreBtn).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('quick-search-count')).toContainText('Showing 20 of 27');

      // Verify server ts_headline <mark> highlight rendered safely with zero XSS execution
      const marks = modal.locator('[data-testid="quick-search-mark"]');
      await expect(marks.first()).toBeVisible();
      await expect(marks.first()).toContainText(/Solaris/i);
      const xssExecuted = await page.evaluate(
        () => (window as unknown as { __xss?: number }).__xss ?? 0,
      );
      expect(xssExecuted).toBe(0);

      // 3. Click cursor "Load more" -> sends search_cursor and appends remaining 7 items with 0 duplicates
      await loadMoreBtn.click();
      await expect(loadMoreBtn).toHaveCount(0, { timeout: 10_000 });
      await expect(page.getByTestId('quick-search-count')).toContainText('27 results');
      expect(serverSearchCalls.some((c) => typeof c['search_cursor'] === 'string')).toBe(true);

      const renderedTestIds = await modal
        .locator('[data-testid^="quick-search-item-"], [data-testid^="quick-search-row-"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
      expect(renderedTestIds).toHaveLength(27);
      expect(new Set(renderedTestIds).size).toBe(27);

      // Verify XSS payload page is rendered safely as plain text with zero <script> DOM elements
      const specialRow = page.getByTestId(`quick-search-item-${specialPageId}`);
      await expect(specialRow).toBeVisible();
      await expect(specialRow).toContainText('window.__xss=1');
      await expect(specialRow.locator('script')).toHaveCount(0);

      // 4. Open 5-facet filter bar & verify all 5 facets: Title only, Type, Teamspace, Author, Date
      await page.getByTestId('quick-search-toggle-filters').click();
      await expect(page.getByTestId('quick-search-filter-bar')).toBeVisible();

      // 4a. Title only -> hides `specialPageId` (whose title is "Café Security Telemetry", matching Solaris only in body)
      await page.getByTestId('search-filter-title-only').click();
      await expect(page.getByTestId(`quick-search-item-${specialPageId}`)).toHaveCount(0, {
        timeout: 10_000,
      });
      await page.getByTestId('search-filter-title-only').click();
      await expect(page.getByTestId('quick-search-count')).toContainText('Showing 20 of 27');

      // 4b. Type facet -> "Database rows" returns ONLY rowBlockId; "Databases" returns ONLY dbBlockId
      await page.getByTestId('search-filter-type').click();
      await page.getByRole('option', { name: 'Database rows' }).click();
      await expect(page.getByTestId(`quick-search-row-${rowBlockId}`)).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('quick-search-count')).toContainText('1 result');

      await page.getByTestId('search-filter-type').click();
      await page.getByRole('option', { name: 'Databases' }).click();
      await expect(page.getByTestId(`quick-search-item-${dbBlockId}`)).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('quick-search-count')).toContainText('1 result');

      await page.getByTestId('search-filter-type').click();
      await page.getByRole('option', { name: 'Type: All' }).click();

      // 4c. Teamspace facet -> "Product" returns ONLY oldProdPageId
      await page.getByTestId('search-filter-scope').click();
      await page.getByTestId(`search-filter-scope-option-ts:${tsProdId}`).click();
      await expect(page.getByTestId(`quick-search-item-${oldProdPageId}`)).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('quick-search-count')).toContainText('1 result');

      // 4d. Date facet -> "Past 7 days" combined with Product excludes the 2025 page
      await page.getByTestId('search-filter-date').click();
      await page.getByRole('option', { name: 'Past 7 days' }).click();
      await expect(page.getByTestId('quick-search-empty')).toBeVisible({ timeout: 10_000 });

      // Reset filters -> verify Author facet (Bob -> only oldProdPageId)
      await page.getByTestId('search-filter-reset').click();
      await expect(page.getByTestId('quick-search-count')).toContainText('Showing 20 of 27', {
        timeout: 10_000,
      });

      await page.getByTestId('search-filter-created-by').click();
      await page.getByRole('option', { name: new RegExp(authorBobId.slice(-6)) }).click();
      await expect(page.getByTestId(`quick-search-item-${oldProdPageId}`)).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByTestId('quick-search-count')).toContainText('1 result');

      // 5. WCAG 2.1 AA Accessibility audit in Light & Dark modes (0 critical/serious violations)
      const lightAxe = await new AxeBuilder({ page })
        .include('[data-testid="quick-search-modal"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const lightSevere = lightAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(lightSevere, JSON.stringify(lightSevere, null, 2)).toEqual([]);

      // Toggle dark mode via app shortcut / root class and wait for theme transition to settle
      await page.evaluate(() => {
        document.documentElement.classList.add('dark');
        document.documentElement.setAttribute('data-theme', 'dark');
      });
      await page.waitForTimeout(300);
      const darkAxe = await new AxeBuilder({ page })
        .include('[data-testid="quick-search-modal"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const darkSevere = darkAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(darkSevere, JSON.stringify(darkSevere, null, 2)).toEqual([]);
    } finally {
      await stopChildProcess(serverProc);
      await pool.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId]).catch(() => {});
      await pool.end();
    }
  });
});
