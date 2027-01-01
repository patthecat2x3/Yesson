import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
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

test.describe('P-M19-03: Settings -> Admin -> Search & RAG Infrastructure Panel', () => {
  test('configures default-OFF RAG providers, teamspace opt-out, Qdrant settings, live backfill controls & passes WCAG 2.1 AA in Light/Dark with zero AI writer UI', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const mockEmbedPort = await getFreePort();
    const workspaceId = createUuidV7();
    const tsLegalId = createUuidV7();
    const tsEngId = createUuidV7();
    const page1Id = createUuidV7();
    const page2Id = createUuidV7();

    // Lightweight local OpenAI-compatible mock embedding server on 127.0.0.1
    const mockEmbedServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        if (req.url?.includes('/embeddings')) {
          const body = JSON.parse(raw || '{}') as { model?: string; input?: string[] };
          const inputs = Array.isArray(body.input) ? body.input : [''];
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              model: body.model ?? 'nomic-embed-text',
              data: inputs.map((_t, index) => ({ index, embedding: [0.25, 0.5, 0.25, 0.5] })),
              usage: { prompt_tokens: inputs.length * 10, total_tokens: inputs.length * 10 },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) =>
      mockEmbedServer.listen(mockEmbedPort, '127.0.0.1', resolve),
    );

    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    let ownerUserId: string | null = null;

    try {
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `ms19-ui-${workspaceId.slice(-8)}`,
        'MS19 RAG Admin Workspace',
      ]);

      await pool.query(
        `INSERT INTO teamspace (id, workspace_id, name, icon, description, visibility, is_default)
         VALUES ($1, $2, 'Engineering', '🛠️', 'Eng team', 'open', true),
                ($3, $2, 'Legal Vault', '⚖️', 'Opt-out team', 'open', false)`,
        [tsEngId, workspaceId, tsLegalId],
      );

      const now = new Date();
      const seededChunkId = createUuidV7();
      const seededBlockId = createUuidV7();
      const seededText = 'Initial indexed chunk text for live Chunk Inspector E2E.';
      const seededHash = crypto.createHash('sha256').update(seededText, 'utf8').digest('hex');
      await pool.query(
        `INSERT INTO block (id, workspace_id, teamspace_id, type, title, sort_key, created_at, updated_at)
         VALUES ($1, $2, $3, 'page', 'Architecture Spec', 'a0', $5, $5),
                ($4, $2, $6, 'page', 'Legal Agreement', 'a1', $5, $5)`,
        [page1Id, workspaceId, tsEngId, page2Id, now, tsLegalId],
      );
      await pool.query(
        `INSERT INTO rag_chunk (id, workspace_id, page_id, start_block_uuid, end_block_uuid, heading_path, chunk_index, content, content_hash, token_estimate, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4, $5::jsonb, 0, $6, $7, 15, $8, $8)`,
        [
          seededChunkId,
          workspaceId,
          page1Id,
          seededBlockId,
          JSON.stringify(['Architecture']),
          seededText,
          seededHash,
          now,
        ],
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
            REQUIRE_AUTH: 'false',
            CORS_ALLOWED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:5173',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );

      const apiOrigin = `http://localhost:${apiPort}`;
      await waitForHttpOk(`${apiOrigin}/health`, 25_000);

      // Sign up a real Workspace Owner and enroll them as workspace_owner so workspace_admin ACL passes
      const ownerEmail = `ms19-admin-${workspaceId.slice(-8)}@yesson.test`;
      const signUpRes = await page.request.post(`${apiOrigin}/api/auth/sign-up/email`, {
        data: {
          email: ownerEmail,
          password: 'StrongRagAdminPassword!2026',
          name: 'MS19 Admin',
        },
      });
      expect(signUpRes.status()).toBe(201);
      const signUpJson = (await signUpRes.json()) as { user: { id: string } };
      ownerUserId = signUpJson.user.id;
      await pool.query(
        `INSERT INTO workspace_member (id, workspace_id, user_id, role)
         VALUES ($1, $2, $3, 'workspace_owner')
         ON CONFLICT DO NOTHING`,
        [createUuidV7(), workspaceId, ownerUserId],
      );

      await page.goto(`/?ws=${workspaceId}&api=${encodeURIComponent(apiOrigin)}`);
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      const openSearchRagTab = async () => {
        await page.getByTestId('sidebar-more-btn').click();
        await page.getByTestId('open-settings-btn').click();
        await expect(page.getByTestId('settings-modal')).toBeVisible();
        const tabBtn = page.getByTestId('settings-tab-search-rag');
        await tabBtn.scrollIntoViewIfNeeded();
        await tabBtn.click();
        await expect(page.getByTestId('search-rag-admin-panel')).toBeVisible();
      };

      await openSearchRagTab();

      // 1. Default fresh install has MCP Ready, meaning-based search OFF (0 outbound calls), and strictly zero embedded AI writer/chat UI (R1)
      const panel = page.getByTestId('search-rag-admin-panel');
      await expect(page.getByTestId('rag-mcp-ready-badge')).toContainText('Ready');
      await expect(page.getByTestId('rag-status-badge')).toContainText(
        'Disabled · 0 outbound calls',
      );
      await expect(panel).not.toContainText(/Ask AI|Notion AI|AI Writer|AI Chat|Generate with AI/i);

      // 2. Expand Advanced indexing & vector settings to configure custom local endpoint + Qdrant + per-teamspace opt-out
      await page.getByTestId('rag-advanced-settings-trigger').click();
      await page.getByTestId('rag-embedding-mode-select').click();
      await page.getByRole('option', { name: /Local \/ Self-Hosted/i }).click();
      await expect(page.getByTestId('rag-unsaved-badge')).toBeVisible();
      await page.getByTestId('rag-embedding-base-url').fill(`http://127.0.0.1:${mockEmbedPort}/v1`);
      await page.getByTestId('rag-embedding-model').fill('nomic-embed-text');
      await page.getByTestId('rag-embedding-dimensions').fill('4');

      // Toggle Legal Vault teamspace external embedding opt-out
      const legalToggle = page.getByTestId(`rag-teamspace-optout-${tsLegalId}`);
      await legalToggle.click();
      await expect(legalToggle).toHaveAttribute('aria-checked', 'true');

      // Check Qdrant vector store fields render cleanly, then return to built-in pgvector for live backfill
      await page.getByTestId('rag-vector-store-kind-select').click();
      await page.getByRole('option', { name: /External Qdrant/i }).click();
      await expect(page.getByTestId('rag-vector-store-url')).toBeVisible();
      await page.getByTestId('rag-vector-store-url').fill('http://127.0.0.1:6333');
      await page.getByTestId('rag-vector-store-kind-select').click();
      await page.getByRole('option', { name: /Built-in PostgreSQL pgvector/i }).click();

      await page.getByTestId('rag-save-config-btn').click();
      await expect(page.getByTestId('rag-config-status')).toContainText('local_openai_compatible', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('rag-unsaved-badge')).toHaveCount(0);

      // 3. Reload page & verify settings persisted cleanly
      await page.reload();
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await openSearchRagTab();
      await expect(page.getByTestId(`rag-teamspace-optout-${tsLegalId}`)).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await page.getByTestId('rag-advanced-settings-trigger').click();
      await expect(page.getByTestId('rag-embedding-model')).toHaveValue('nomic-embed-text');

      // 4. Start live backfill and verify job progress card + telemetry appear
      await page.getByTestId('rag-backfill-rpm-input').fill('300');
      await page.getByTestId('rag-start-backfill-btn').click();
      await expect(page.getByTestId('rag-backfill-feedback')).toContainText('Backfill job queued', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('rag-backfill-jobs-list')).toContainText('Completed', {
        timeout: 15_000,
      });

      // 4b. P-M23D-05: In-App Indexed Chunks Inspector — refresh after backfill completes, inspect, manually edit + save, and delete
      await page.getByTestId('rag-chunks-refresh-btn').click();
      await expect(page.getByTestId(`rag-chunk-row-${seededChunkId}`)).toHaveCount(0, {
        timeout: 10_000,
      });
      const firstChunkRow = page.locator('[data-testid^="rag-chunk-row-"]').first();
      await expect(firstChunkRow).toBeVisible({ timeout: 10_000 });
      const chunkRowTestId = await firstChunkRow.getAttribute('data-testid');
      expect(chunkRowTestId).toBeTruthy();
      const liveChunkId = chunkRowTestId!.replace('rag-chunk-row-', '');

      await page.getByTestId(`rag-chunk-edit-btn-${liveChunkId}`).click();
      await page
        .getByTestId('rag-chunk-edit-textarea')
        .fill('Manually edited chunk content verified via Search & RAG Inspector.');
      await page.getByTestId('rag-chunk-save-btn').click();
      await expect(page.getByTestId('rag-chunk-edit-textarea')).toHaveCount(0, { timeout: 10_000 });
      await expect(page.getByTestId(`rag-chunk-row-${liveChunkId}`)).toContainText(
        'Manually edited chunk content verified via Search & RAG Inspector.',
        { timeout: 10_000 },
      );
      await page.getByTestId(`rag-chunk-delete-btn-${liveChunkId}`).click();
      await expect(page.getByTestId(`rag-chunk-row-${liveChunkId}`)).toHaveCount(0, {
        timeout: 10_000,
      });

      // 5. WCAG 2.1 AA Accessibility Audit (0 critical/serious violations in Light & Dark modes)
      const lightAxe = await new AxeBuilder({ page })
        .include('[data-testid="search-rag-admin-panel"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const lightSevere = lightAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(lightSevere, JSON.stringify(lightSevere, null, 2)).toHaveLength(0);

      // Switch to Dark mode via Preferences tab, then re-open Search & RAG
      await page.getByTestId('settings-tab-preferences').click();
      await page.getByTestId('theme-option-dark').click();
      const tabBtnDark = page.getByTestId('settings-tab-search-rag');
      await tabBtnDark.scrollIntoViewIfNeeded();
      await tabBtnDark.click();
      await expect(panel).toBeVisible();

      const darkAxe = await new AxeBuilder({ page })
        .include('[data-testid="search-rag-admin-panel"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      const darkSevere = darkAxe.violations.filter(
        (v) => v.impact === 'critical' || v.impact === 'serious',
      );
      expect(darkSevere, JSON.stringify(darkSevere, null, 2)).toHaveLength(0);
    } finally {
      await stopChildProcess(serverProc);
      await new Promise<void>((resolve) => mockEmbedServer.close(() => resolve()));
      await pool.query('DELETE FROM workspace WHERE id = $1', [workspaceId]).catch(() => {});
      if (ownerUserId) {
        await pool.query('DELETE FROM "user" WHERE id = $1', [ownerUserId]).catch(() => {});
      }
      await pool.end();
    }
  });
});
