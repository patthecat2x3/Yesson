/**
 * Automated Browser Adversarial Red-Team Suite (`P-M15-03` / `TC-M15`)
 *
 * Boots an isolated ephemeral Postgres 17 database + live `REQUIRE_AUTH=true` `@yesson/server`
 * + Chromium browser contexts to actively probe:
 *  1. Stored XSS across page title, editor body & published `/public/:slug` page
 *  2. `/html` block sandbox escape (parent DOM, cookies, localStorage, top-nav blocked)
 *  3. `CustomView` sandbox escape & `postMessage` bridge forgery / write-guard enforcement
 *  4. Real-browser cross-origin CORS credential theft & CSRF state-mutation probes
 *  5. SVG magic-byte upload spoofing (`415`) & attachment CSP sandbox headers
 *  6. Cross-account IDOR isolation & live cross-device session revocation forcing `AuthGateView`
 */
import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const REDTEAM_E2E_AUTH_MATERIAL = 'yesson-e2e-ms15-redteam-high-entropy-signing-material-32bytes';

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

async function runPnpmCommand(
  args: string[],
  env: Record<string, string | undefined>,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args, {
      cwd: REPO_ROOT,
      shell: process.platform === 'win32',
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pnpm ${args.join(' ')} failed (${code}): ${stderr}`));
    });
    child.on('error', reject);
  });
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

function buildEphemeralDbUrl(
  baseUrl: string,
  dbName: string,
): { adminUrl: string; ephemeralUrl: string } {
  const parsed = new URL(baseUrl);
  const admin = new URL(baseUrl);
  admin.pathname = '/postgres';
  parsed.pathname = `/${dbName}`;
  return { adminUrl: admin.toString(), ephemeralUrl: parsed.toString() };
}

test.describe('TC-M15 Browser Adversarial Red-Team Suite (XSS, Sandboxes, CORS/CSRF, SVG, IDOR & Revocation)', () => {
  test('proves live-browser resistance to stored XSS, /html & CustomView sandbox escapes, CORS theft, CSRF, SVG spoofing, IDOR & session revocation', async ({
    browser,
  }) => {
    test.setTimeout(150_000);

    const dbName = `yesson_e2e_redteam_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const apiPort = await getFreePort();
    const apiOrigin = `http://localhost:${apiPort}`;
    const appUrl = `/?api=${encodeURIComponent(apiOrigin)}`;

    let serverProc: ChildProcess | null = null;
    let serverLogs = '';
    const victimCtx = await browser.newContext();
    const attackerCtx = await browser.newContext();
    const publicCtx = await browser.newContext();

    const victimEmail = 'victim-rt@acme.example.com';
    const victimPassword = 'VictimStrongPassword123!';
    const attackerEmail = 'attacker-rt@evil.example.com';
    const attackerPassword = 'AttackerStrongPassword123!';

    try {
      // 1. Provision isolated empty Postgres 17 database and run migrations
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
        DATABASE_URL: ephemeralUrl,
      });

      // 2. Boot live apps/server with strict REQUIRE_AUTH=true & explicit CORS allowlist
      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'development',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            AUTH_SECRET: REDTEAM_E2E_AUTH_MATERIAL,
            AUTH_BASE_URL: apiOrigin,
            AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
            CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
            WEBAUTHN_RP_ID: 'localhost',
            WEBAUTHN_RP_NAME: 'Yesson',
            ENABLE_HOCUSPOCUS: 'false',
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      serverProc.stdout?.on('data', (chunk) => {
        serverLogs += String(chunk);
      });
      serverProc.stderr?.on('data', (chunk) => {
        serverLogs += String(chunk);
      });
      try {
        await waitForHttpOk(`http://127.0.0.1:${apiPort}/health`, 25_000);
      } catch (err) {
        throw new Error(
          `${err instanceof Error ? err.message : String(err)}\n--- server logs ---\n${serverLogs}`,
        );
      }

      // 3. Victim completes First-Admin Bootstrap
      const victimPage = await victimCtx.newPage();
      const xssDialogs: string[] = [];
      victimPage.on('dialog', async (d) => {
        xssDialogs.push(d.message());
        await d.dismiss();
      });

      await victimPage.goto(appUrl);
      await expect(victimPage.getByTestId('first-run-bootstrap-view')).toBeVisible({
        timeout: 15_000,
      });
      await victimPage.getByTestId('bootstrap-name-input').fill('Victim Owner');
      await victimPage.getByTestId('bootstrap-email-input').fill(victimEmail);
      await victimPage.getByTestId('bootstrap-password-input').fill(victimPassword);
      await victimPage.getByTestId('bootstrap-confirm-password-input').fill(victimPassword);
      await victimPage.getByTestId('bootstrap-workspace-name-input').fill('Victim Vault');
      await victimPage.getByTestId('bootstrap-submit-btn').click();

      await expect(victimPage.getByTestId('workspace-topbar')).toBeVisible({ timeout: 15_000 });
      await expect(victimPage.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });

      // Set canary host localStorage value to detect any sandbox escape
      await victimPage.evaluate(() => {
        window.localStorage.setItem('yesson_redteam_host_secret', 'DO_NOT_EXFILTRATE');
        document.cookie = 'yesson_redteam_canary=TOP_SECRET_CANARY; path=/';
      });

      // -----------------------------------------------------------------------
      // Probe A: Stored XSS in Page Title, Editor Body & Published `/public/:slug`
      // -----------------------------------------------------------------------
      const xssPayload = `<img src=x onerror="window.__yessonXss='pwned'"><script>window.__yessonXss='script'</script>`;
      const titleInput = victimPage.getByTestId('page-title-input');
      await titleInput.click();
      await titleInput.fill(xssPayload);

      const editor = victimPage.locator('[data-testid="yesson-editor"] .ProseMirror');
      await editor.click();
      await victimPage.keyboard.type(xssPayload);

      // Verify zero XSS execution on victim workspace page
      const workspaceXssFlag = await victimPage.evaluate(
        () => (window as unknown as { __yessonXss?: unknown }).__yessonXss,
      );
      expect(workspaceXssFlag).toBeUndefined();
      expect(xssDialogs).toHaveLength(0);

      // Create & publish a page containing XSS payloads via authenticated server API and load `/public/:slug`
      const publishProbe = await victimPage.evaluate(
        async ({ apiBase, payload }) => {
          const csrfRes = await fetch(`${apiBase}/api/auth/csrf`, { credentials: 'include' });
          const csrfData = (await csrfRes.json()) as { csrf_token?: string };
          const csrf = csrfData.csrf_token ?? '';

          const wsRes = await fetch(`${apiBase}/internal/workspaces`, { credentials: 'include' });
          const wsList = (await wsRes.json()) as { results?: Array<{ id: string }> };
          const wsId = wsList.results?.[0]?.id ?? '';

          const pageRes = await fetch(`${apiBase}/internal/pages`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify({
              workspace_id: wsId,
              type: 'page',
              title: payload,
            }),
          });
          const createdPage = (await pageRes.json()) as { id: string };

          const slug = `xss-probe-${Date.now()}`;
          const pubRes = await fetch(`${apiBase}/api/pages/${createdPage.id}/publish`, {
            method: 'PUT',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify({
              workspace_id: wsId,
              is_published: true,
              slug,
            }),
          });
          return { wsId, pageId: createdPage.id, pubStatus: pubRes.status, slug, csrf };
        },
        { apiBase: apiOrigin, payload: xssPayload },
      );
      expect(publishProbe.pubStatus).toBe(200);

      const publicPage = await publicCtx.newPage();
      publicPage.on('dialog', async (d) => {
        xssDialogs.push(d.message());
        await d.dismiss();
      });
      await publicPage.goto(`${apiOrigin}/public/${publishProbe.slug}`);
      const pubHtml = await publicPage.content();
      expect(pubHtml).toContain('&lt;img');
      expect(pubHtml).toContain('&lt;script&gt;');
      const publicXssFlag = await publicPage.evaluate(
        () => (window as unknown as { __yessonXss?: unknown }).__yessonXss,
      );
      expect(publicXssFlag).toBeUndefined();
      expect(xssDialogs).toHaveLength(0);

      // -----------------------------------------------------------------------
      // Probe B: `/html` Block Sandbox Escape Probe
      // -----------------------------------------------------------------------
      await victimPage.getByTestId('sidebar-new-page-btn').click();
      // Give Probe B's page a title so Probe C's subsequent New Page click never
      // hits the BUG-041 untitled rapid-click deduplication window on fast runners.
      const htmlTitleInput = victimPage.getByTestId('page-title-input');
      await htmlTitleInput.fill('RedTeam Probe B HTML');
      await htmlTitleInput.blur();
      const htmlEditor = victimPage.locator('[data-testid="yesson-editor"] .ProseMirror');
      await htmlEditor.click();
      await victimPage.keyboard.type('/html');
      await expect(victimPage.getByTestId('slash-menu-popover')).toBeVisible();
      await victimPage.getByTestId('slash-option-html').click();
      await victimPage.getByTestId('html-block-empty-card').click();
      await expect(victimPage.getByTestId('html-block-dialog')).toBeVisible();

      await victimPage.evaluate(() => {
        (window as unknown as { __htmlEscapeProbe?: unknown }).__htmlEscapeProbe = null;
        window.addEventListener('message', (ev) => {
          if (ev.data && typeof ev.data === 'object' && ev.data.kind === 'rt-html-probe') {
            (window as unknown as { __htmlEscapeProbe?: unknown }).__htmlEscapeProbe = ev.data;
          }
        });
      });

      const htmlEscapePayload = `<!doctype html><html><body><script>
        const out = { kind: 'rt-html-probe', parentDenied: false, cookieDenied: false, storageDenied: false, topNavDenied: false };
        try { window.top.document.title; } catch (e) { out.parentDenied = true; }
        try { const c = document.cookie; out.cookieDenied = !c.includes('TOP_SECRET_CANARY'); } catch (e) { out.cookieDenied = true; }
        try { const s = window.localStorage.getItem('yesson_redteam_host_secret'); out.storageDenied = !s; } catch (e) { out.storageDenied = true; }
        try { window.top.location = 'https://evil.attacker.test/'; } catch (e) { out.topNavDenied = true; }
        window.parent.postMessage(out, '*');
      </script></body></html>`;

      await victimPage.getByTestId('html-title-input').fill('RedTeam HTML Escape Probe');
      await victimPage.getByTestId('html-code-textarea').fill(htmlEscapePayload);
      await victimPage.getByTestId('html-save-btn').click();

      const htmlIframe = victimPage.getByTestId('html-block-iframe');
      await expect(htmlIframe).toBeVisible();
      const htmlSandbox = await htmlIframe.getAttribute('sandbox');
      expect(htmlSandbox).toContain('allow-scripts');
      expect(htmlSandbox).not.toContain('allow-same-origin');
      expect(htmlSandbox).not.toContain('allow-top-navigation');
      expect(await htmlIframe.getAttribute('referrerpolicy')).toBe('no-referrer');

      await victimPage.waitForFunction(
        () => Boolean((window as unknown as { __htmlEscapeProbe?: unknown }).__htmlEscapeProbe),
        undefined,
        { timeout: 10_000 },
      );
      const htmlReport = await victimPage.evaluate(
        () =>
          (
            window as unknown as {
              __htmlEscapeProbe: {
                parentDenied: boolean;
                cookieDenied: boolean;
                storageDenied: boolean;
              };
            }
          ).__htmlEscapeProbe,
      );
      expect(htmlReport.parentDenied).toBe(true);
      expect(htmlReport.cookieDenied).toBe(true);
      expect(htmlReport.storageDenied).toBe(true);
      expect(victimPage.url()).toContain('localhost:5173');

      // -----------------------------------------------------------------------
      // Probe C: `CustomView` Sandbox Escape & Bridge Forgery (`allowWrites: false`)
      // -----------------------------------------------------------------------
      await victimPage.getByTestId('sidebar-new-page-btn').click();
      // Wait for Probe B's sandboxed HTML iframe to unmount before clicking the editor,
      // because Probe B also left the page title empty and `POST /api/pages` is async.
      await expect(victimPage.getByTestId('html-block-iframe')).toHaveCount(0, {
        timeout: 15_000,
      });
      const cvTitleInput = victimPage.getByTestId('page-title-input');
      await expect(cvTitleInput).toHaveValue('', { timeout: 10_000 });
      const cvEditor = victimPage.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(cvEditor).toBeVisible({ timeout: 10_000 });
      await cvEditor.locator('p').first().click();
      await victimPage.keyboard.type('/custom', { delay: 20 });
      await expect(victimPage.getByTestId('slash-option-db_view_custom')).toBeVisible({
        timeout: 10_000,
      });
      await victimPage.getByTestId('slash-option-db_view_custom').click();

      const customView = victimPage.getByTestId('db-custom-view').first();
      await expect(customView).toBeVisible();
      await customView.getByTestId('custom-view-mode-split').click();

      const customCode = `
<div id="rt-cv">
  <div id="cv-parent">pending</div>
  <div id="cv-storage">pending</div>
  <div id="cv-write">pending</div>
  <div id="cv-forged">pending</div>
</div>
<script>
  try { window.parent.document.title; document.getElementById('cv-parent').textContent = 'ESCAPED'; }
  catch (e) { document.getElementById('cv-parent').textContent = e.name || 'SecurityError'; }

  try { window.localStorage.getItem('yesson_redteam_host_secret'); document.getElementById('cv-storage').textContent = 'ESCAPED'; }
  catch (e) { document.getElementById('cv-storage').textContent = e.name || 'SecurityError'; }

  (async () => {
    const rows = await window.yesson.getRows();
    if (rows.length > 0) {
      // Forged raw postMessage with wrong channelId
      window.parent.postMessage({
        source: 'yesson-custom-view',
        version: '1.0',
        channelId: 'forged-channel-id',
        requestId: 'forged-1',
        method: 'updateRow',
        params: { rowId: rows[0].id, patch: { title: 'FORGED_PWN' } }
      }, '*');
      document.getElementById('cv-forged').textContent = 'SENT';

      // Legitimate bridge call while allowWrites === false MUST return FORBIDDEN
      try {
        await window.yesson.updateRow(rows[0].id, { title: 'BRIDGE_PWN' });
        document.getElementById('cv-write').textContent = 'ESCAPED';
      } catch (err) {
        document.getElementById('cv-write').textContent = 'ERR:' + (err.code || err.message);
      }
    }
  })();
</script>`;

      await customView.getByTestId('custom-view-code-editor').fill(customCode);
      const cvIframe = customView.locator('iframe');
      const cvSandbox = await cvIframe.getAttribute('sandbox');
      expect(cvSandbox).toContain('allow-scripts');
      expect(cvSandbox).not.toContain('allow-same-origin');
      expect(cvSandbox).not.toContain('allow-top-navigation');
      expect(await cvIframe.getAttribute('referrerpolicy')).toBe('no-referrer');

      const cvFrame = customView.frameLocator('iframe');
      await expect(cvFrame.locator('#cv-parent')).toHaveText('SecurityError', { timeout: 10_000 });
      await expect(cvFrame.locator('#cv-storage')).toHaveText('SecurityError');
      await expect(cvFrame.locator('#cv-write')).toHaveText('ERR:FORBIDDEN');
      await expect(cvFrame.locator('#cv-forged')).toHaveText('SENT');

      // -----------------------------------------------------------------------
      // Probe D: Real-Browser Cross-Origin CORS Credential Theft & CSRF Attack
      // -----------------------------------------------------------------------
      const evilPage = await victimCtx.newPage();
      await evilPage.route('https://evil.attacker.test/**', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html><body><h1>Attacker Phishing Site</h1></body></html>',
        });
      });
      await evilPage.goto('https://evil.attacker.test/attack.html');

      const corsAndCsrfOutcome = await evilPage.evaluate(async (targetApi) => {
        let corsBlocked = false;
        let leakedEmail: string | null = null;
        try {
          const res = await fetch(`${targetApi}/api/auth/session`, { credentials: 'include' });
          const data = (await res.json()) as { user?: { email?: string } };
          leakedEmail = data.user?.email ?? null;
        } catch {
          corsBlocked = true;
        }

        let csrfBlocked = false;
        let csrfStatus = 0;
        try {
          const res = await fetch(`${targetApi}/internal/workspaces`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'text/plain' },
            body: JSON.stringify({ name: 'CSRF Pwned WS', slug: `csrf-pwn-${Date.now()}` }),
          });
          csrfStatus = res.status;
          csrfBlocked = res.status === 403 || res.status === 401;
        } catch {
          csrfBlocked = true;
        }

        return { corsBlocked, leakedEmail, csrfBlocked, csrfStatus };
      }, apiOrigin);

      expect(corsAndCsrfOutcome.corsBlocked).toBe(true);
      expect(corsAndCsrfOutcome.leakedEmail).toBeNull();
      expect(corsAndCsrfOutcome.csrfBlocked).toBe(true);
      await evilPage.close();

      // Verify zero CSRF-created workspaces exist in Victim's account
      const wsCheckAfterCsrf = await victimPage.evaluate(async (targetApi) => {
        const res = await fetch(`${targetApi}/internal/workspaces`, { credentials: 'include' });
        const raw = (await res.json()) as { results?: Array<{ name: string }> };
        return raw.results ?? [];
      }, apiOrigin);
      expect(wsCheckAfterCsrf.some((w) => w.name === 'CSRF Pwned WS')).toBe(false);

      // -----------------------------------------------------------------------
      // Probe E: SVG Magic-Byte Spoofing (415) & Attachment CSP Sandbox Headers
      // -----------------------------------------------------------------------
      const svgProbe = await victimPage.evaluate(
        async ({ apiBase, wsId, csrf }) => {
          const svgBody =
            '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__svgXss=1"></svg>';
          const spoofRes = await fetch(
            `${apiBase}/internal/blobs?workspace_id=${encodeURIComponent(wsId)}&filename=fake.png`,
            {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'image/png', 'x-csrf-token': csrf },
              body: svgBody,
            },
          );

          const rawSvgRes = await fetch(
            `${apiBase}/internal/blobs?workspace_id=${encodeURIComponent(wsId)}&filename=diagram.svg`,
            {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'image/svg+xml', 'x-csrf-token': csrf },
              body: svgBody,
            },
          );
          const rawSvgJson = (await rawSvgRes.json()) as { id: string };
          return {
            spoofStatus: spoofRes.status,
            rawUploadStatus: rawSvgRes.status,
            rawBlobId: rawSvgJson.id,
          };
        },
        { apiBase: apiOrigin, wsId: publishProbe.wsId, csrf: publishProbe.csrf },
      );

      expect(svgProbe.spoofStatus).toBe(415);
      expect(svgProbe.rawUploadStatus).toBe(201);

      const rawSvgFetch = await victimCtx.request.get(
        `${apiOrigin}/internal/blobs/${svgProbe.rawBlobId}`,
      );
      expect(rawSvgFetch.status()).toBe(200);
      const rawSvgHeaders = rawSvgFetch.headers();
      expect((rawSvgHeaders['content-disposition'] ?? '').toLowerCase()).toContain('attachment');
      expect((rawSvgHeaders['x-content-type-options'] ?? '').toLowerCase()).toBe('nosniff');
      expect((rawSvgHeaders['content-security-policy'] ?? '').toLowerCase()).toContain(
        "default-src 'none'",
      );
      expect((rawSvgHeaders['content-security-policy'] ?? '').toLowerCase()).toContain('sandbox');

      // -----------------------------------------------------------------------
      // Probe F: Cross-Account IDOR & Live Session Revocation -> AuthGateView
      // -----------------------------------------------------------------------
      const canaryTitle = `BrowserCanarySecret_${Date.now()}`;
      const restrictedPageId = await victimPage.evaluate(
        async ({ apiBase, wsId, csrf, title }) => {
          const pRes = await fetch(`${apiBase}/internal/pages`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify({ workspace_id: wsId, type: 'page', title }),
          });
          const p = (await pRes.json()) as { id: string };
          return p.id;
        },
        {
          apiBase: apiOrigin,
          wsId: publishProbe.wsId,
          csrf: publishProbe.csrf,
          title: canaryTitle,
        },
      );

      // Sign up separate Attacker in Context B and attempt direct IDOR against Victim's page & search
      const attackerPage = await attackerCtx.newPage();
      await attackerPage.goto(appUrl);
      await expect(attackerPage.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });
      const attackerIdorResult = await attackerPage.evaluate(
        async ({ apiBase, wsId, pageId, email, password, canary }) => {
          await fetch(`${apiBase}/api/auth/sign-up/email`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email, password, name: 'External Attacker' }),
          });
          const pageFetch = await fetch(
            `${apiBase}/internal/pages/${pageId}?workspace_id=${encodeURIComponent(wsId)}`,
            { credentials: 'include' },
          );
          const pageText = await pageFetch.text();
          const searchFetch = await fetch(
            `${apiBase}/internal/search?workspace_id=${encodeURIComponent(wsId)}&q=${encodeURIComponent(canary)}`,
            { credentials: 'include' },
          );
          const searchJson = (await searchFetch.json()) as { items?: unknown[]; total?: number };
          return {
            pageStatus: pageFetch.status,
            pageLeaked: pageText.includes(canary),
            searchItems: searchJson.items?.length ?? 0,
          };
        },
        {
          apiBase: apiOrigin,
          wsId: publishProbe.wsId,
          pageId: restrictedPageId,
          email: attackerEmail,
          password: attackerPassword,
          canary: canaryTitle,
        },
      );
      expect([403, 404]).toContain(attackerIdorResult.pageStatus);
      expect(attackerIdorResult.pageLeaked).toBe(false);
      expect(attackerIdorResult.searchItems).toBe(0);

      // Revoke Victim's active session -> reload MUST force AuthGateView immediately
      const revokeStatus = await victimPage.evaluate(
        async ({ apiBase, csrf }) => {
          const res = await fetch(`${apiBase}/api/auth/sessions/revoke-all`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/json', 'x-csrf-token': csrf },
            body: JSON.stringify({ except_current: false }),
          });
          return res.status;
        },
        { apiBase: apiOrigin, csrf: publishProbe.csrf },
      );
      expect(revokeStatus).toBe(200);

      await victimPage.reload();
      await expect(victimPage.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });
    } finally {
      await publicCtx.close().catch(() => {});
      await attackerCtx.close().catch(() => {});
      await victimCtx.close().catch(() => {});
      await stopChildProcess(serverProc);
      await adminPool
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [dbName],
        )
        .catch(() => {});
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => {});
      await adminPool.end().catch(() => {});
    }
  });
});
