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

test.describe('BUG-026 & BUG-027: Full-Stack Automations Persistence, DB Button Config UI & openPageId', () => {
  test('persists automation rules across reload, configures a DB Button property with edit_property + add_page + open_page, runs via server, mutates row, opens page & logs run', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const apiPort = await getFreePort();
    const workspaceId = createUuidV7();
    const pool = new Pool({ connectionString: DATABASE_URL });
    let serverProc: ChildProcess | null = null;
    let ownerUserId: string | null = null;

    try {
      await pool.query(`INSERT INTO workspace (id, slug, name) VALUES ($1, $2, $3)`, [
        workspaceId,
        `bug026-${workspaceId.slice(-8)}`,
        'BUG-026/027 E2E Workspace',
      ]);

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

      // Sign up workspace owner so full ACLs apply cleanly
      const signUpRes = await page.request.post(`${apiOrigin}/api/auth/sign-up/email`, {
        data: {
          email: `bug026-owner-${workspaceId.slice(-8)}@yesson.test`,
          password: 'StrongPassword!2026',
          name: 'Automation Owner',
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

      // Seed a real server-backed Database with Notes (text) property and 1 row
      const dbRes = await page.request.post(`${apiOrigin}/api/databases`, {
        headers: { 'x-actor-id': ownerUserId },
        data: {
          workspace_id: workspaceId,
          title: 'Launch Checklist DB',
          properties: [{ name: 'Notes', type: 'text' }],
        },
      });
      expect(dbRes.status()).toBe(201);
      const dbDetail = (await dbRes.json()) as {
        id: string;
        block_id: string;
        properties: Array<{ id: string; name: string; type: string }>;
      };
      const notesPropId = dbDetail.properties.find((p) => p.name === 'Notes')!.id;

      const rowRes = await page.request.post(`${apiOrigin}/api/databases/${dbDetail.id}/rows`, {
        headers: { 'x-actor-id': ownerUserId },
        data: {
          workspace_id: workspaceId,
          title: 'Initial Launch Task',
          properties: { [notesPropId]: 'Pending' },
        },
      });
      expect(rowRes.status()).toBe(201);
      const rowData = (await rowRes.json()) as { id: string };

      const apiLog: string[] = [];
      page.on('response', (res) => {
        if (res.url().includes('/api/')) {
          apiLog.push(`${res.request().method()} ${res.status()} ${res.url()}`);
        }
      });
      page.on('pageerror', (err) => {
        apiLog.push(`PAGEERROR: ${err.message}`);
      });

      // Navigate to the live Postgres-backed full-page Database
      await page.goto(
        `/?ws=${workspaceId}&page=${dbDetail.block_id}&api=${encodeURIComponent(apiOrigin)}`,
      );
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByTestId(`table-row-${rowData.id}`)).toBeVisible({ timeout: 15_000 });

      // -------------------------------------------------------------------
      // 1) BUG-026: Create automation rule via UI -> verify real POST -> reload -> persists via GET
      // -------------------------------------------------------------------
      await page.getByTestId('db-automations-btn').click();
      await expect(page.getByTestId('automations-modal')).toBeVisible();
      await page.getByTestId('automations-new-btn').click();
      await page.getByTestId('automation-name-input').fill('Persisted Server Rule');

      const createRuleReqPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/databases/${dbDetail.id}/automations`) &&
          res.request().method() === 'POST',
        { timeout: 10_000 },
      );
      await page.getByTestId('automation-save-btn').click();
      const createRuleResp = await createRuleReqPromise.catch((err) => {
        throw new Error(`createRule failed: ${String(err)}\nAPI log:\n${apiLog.join('\n')}`);
      });
      expect(createRuleResp.status(), await createRuleResp.text()).toBe(201);
      await expect(page.getByTestId('automations-modal')).toContainText('Persisted Server Rule');

      // Reload browser and confirm rule persisted in Postgres and loads via GET
      await page.reload();
      await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByTestId(`table-row-${rowData.id}`)).toBeVisible({ timeout: 15_000 });
      const listRulesPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/databases/${dbDetail.id}/automations?`) &&
          res.request().method() === 'GET',
        { timeout: 10_000 },
      );
      await page.getByTestId('db-automations-btn').click();
      const listRulesResp = await listRulesPromise.catch((err) => {
        throw new Error(`listRules failed: ${String(err)}\nAPI log:\n${apiLog.join('\n')}`);
      });
      expect(listRulesResp.status(), await listRulesResp.text()).toBe(200);
      await expect(page.getByTestId('automations-modal')).toContainText('Persisted Server Rule');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('automations-modal')).not.toBeVisible();

      // -------------------------------------------------------------------
      // 2) BUG-027 + BUG-026: Add Button property -> configure label & actions -> click -> server run + openPageId
      // -------------------------------------------------------------------
      const addPropReqPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/databases/${dbDetail.id}/properties`) &&
          res.request().method() === 'POST',
        { timeout: 10_000 },
      );
      await page.getByTestId('table-add-property-btn').click();
      await page.getByTestId('add-property-name-input').fill('Promote');
      await page.getByTestId('add-property-type-button').click();
      const addPropResp = await addPropReqPromise.catch((err) => {
        throw new Error(`addProp failed: ${String(err)}\nAPI log:\n${apiLog.join('\n')}`);
      });
      expect(addPropResp.status(), await addPropResp.text()).toBe(201);

      // Open Button column menu -> Edit property
      await page.getByTestId('table-header-btn-promote').click();
      await page.getByTestId('property-menu-edit-btn').click();
      await expect(page.getByTestId('property-button-config')).toBeVisible();

      // Configure label
      await page.getByTestId('button-prop-label-input').fill('Promote & Open');

      const pickSelectOption = async (testId: string, label: string) => {
        await page.getByTestId(testId).click();
        await page.getByRole('option', { name: label, exact: true }).click();
      };

      // Step 1: edit_property -> Notes = "Promoted via Server"
      await pickSelectOption('button-action-add-select', 'Edit property');
      await pickSelectOption('button-action-edit-prop-0-0', 'Notes');
      await page.getByTestId('button-action-edit-val-0-0').fill('Promoted via Server');

      // Step 2: add_page -> "Follow-up Page"
      await pickSelectOption('button-action-add-select', 'Add page to database');
      await page.getByTestId('button-action-add-page-title-1').fill('Follow-up Page');

      // Step 3: open_page -> new_page in side peek
      const finalPatchPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/databases/${dbDetail.id}/properties/`) &&
          res.request().method() === 'PATCH',
        { timeout: 10_000 },
      );
      await pickSelectOption('button-action-add-select', 'Open page');
      const finalPatchResp = await finalPatchPromise.catch((err) => {
        throw new Error(`finalPatch failed: ${String(err)}\nAPI log:\n${apiLog.join('\n')}`);
      });
      expect(finalPatchResp.status(), await finalPatchResp.text()).toBe(200);

      // Close property popover
      await page.keyboard.press('Escape');

      // Click the configured Button cell on row 1 -> verify server /buttons/:propertyId/run call
      const runBtnPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/databases/${dbDetail.id}/rows/${rowData.id}/buttons/`) &&
          res.url().endsWith('/run') &&
          res.request().method() === 'POST',
        { timeout: 10_000 },
      );
      const rowButton = page
        .getByTestId(`table-row-${rowData.id}`)
        .getByRole('button', { name: /Promote & Open/i });
      await expect(rowButton).toBeVisible();
      await rowButton.click();

      const runBtnResp = await runBtnPromise.catch((err) => {
        throw new Error(`runBtn failed: ${String(err)}\nAPI log:\n${apiLog.join('\n')}`);
      });
      expect(runBtnResp.status(), await runBtnResp.text()).toBe(200);
      const runBtnJson = (await runBtnResp.json()) as {
        status: string;
        open_page_id: string | null;
      };
      expect(runBtnJson.status).toBe('succeeded');
      expect(runBtnJson.open_page_id).toBeTruthy();

      // Verify row 1 mutated to "Promoted via Server" AND Side Peek opened the newly created "Follow-up Page"
      await expect(page.getByTestId(`table-row-${rowData.id}`)).toContainText(
        'Promoted via Server',
      );
      await expect(page.getByTestId('peek-container')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('peek-container')).toContainText('Follow-up Page');

      // Close peek and verify real server run log appears in Automations -> Run Logs
      await page.keyboard.press('Escape');
      await page.getByTestId('db-automations-btn').click();
      await page.getByTestId('automations-tab-logs').click();
      await expect(page.getByTestId('automation-run-logs')).toBeVisible();
      await expect(page.getByTestId('automation-run-logs')).toContainText('Button property');
    } finally {
      await stopChildProcess(serverProc);
      try {
        await pool.query(`DELETE FROM workspace WHERE id = $1`, [workspaceId]);
        if (ownerUserId) {
          await pool.query(`DELETE FROM "user" WHERE id = $1`, [ownerUserId]);
        }
      } finally {
        await pool.end();
      }
    }
  });
});
