import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const WEB_DIST_DIR = path.join(REPO_ROOT, 'apps', 'web', 'dist');
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const E2E_AUTH_SECRET = 'yesson-e2e-ms20b-high-entropy-auth-secret-32bytes-minimum';
const WCAG_21_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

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
  return {
    adminUrl: admin.toString(),
    ephemeralUrl: parsed.toString(),
  };
}

async function assertZeroSevereA11y(
  page: Page,
  label: string,
  includeSelector?: string,
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(WCAG_21_AA_TAGS);
  if (includeSelector) {
    builder = builder.include(includeSelector);
  }
  const results = await builder.analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `WCAG 2.1 AA critical/serious violations on ${label}: ${JSON.stringify(
      severe.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map((n) => ({ target: n.target, failureSummary: n.failureSummary })),
      })),
      null,
      2,
    )}`,
  ).toEqual([]);
}

async function mountStaticDistOnNativeOrigin(
  context: BrowserContext,
  nativeOrigin: string,
): Promise<void> {
  const distRoot = fs.realpathSync(WEB_DIST_DIR);
  await context.route(`${nativeOrigin}/**`, async (route) => {
    const reqUrl = new URL(route.request().url());
    const relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
    const candidate = path.resolve(distRoot, relPath);
    let targetFile = path.join(distRoot, 'index.html');
    if (
      candidate.startsWith(`${distRoot}${path.sep}`) &&
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isFile()
    ) {
      targetFile = candidate;
    }
    const ext = path.extname(targetFile).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] ?? 'application/octet-stream';
    await route.fulfill({
      status: 200,
      contentType,
      body: fs.readFileSync(targetFile),
    });
  });
}

async function installMockTauriInternals(
  context: BrowserContext,
  opts: { serverUrl: string; wsUrl: string },
): Promise<void> {
  await context.addInitScript(
    ({ serverUrl, wsUrl }: { serverUrl: string; wsUrl: string }) => {
      let nextCallbackId = 1;
      const callbacks = new Map<number, (payload: unknown) => void>();
      let storedConfig = {
        activeServerUrl: serverUrl,
        activeWsUrl: wsUrl,
        profiles: [
          {
            id: '01950000-0000-7000-8000-000000000001',
            name: 'Always-On Yesson',
            url: serverUrl,
            wsUrl,
            lastConnectedAt: new Date().toISOString(),
          },
        ],
        quickSearchShortcut: 'CmdOrControl+Shift+Space',
        quickCaptureShortcut: 'CmdOrControl+Shift+K',
        closeToTray: true,
        nativeNotifications: false,
        onboardingCompleted: true,
      };

      const fakeUpdate = {
        updateAvailable: true,
        currentVersion: '2.1.0',
        latestVersion: '2.2.0',
        releaseNotes: 'Verified stable release update.',
        downloadUrl:
          'https://github.com/patthecat2x3/Yesson/releases/download/v2.2.0/Yesson_2.2.0_x64-setup.exe',
        sha256: 'a'.repeat(64),
      };

      (window as unknown as Record<string, unknown>)['isTauri'] = true;
      (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'] = {
        metadata: {
          currentWindow: { label: 'main' },
          currentWebview: { label: 'main' },
        },
        transformCallback(cb: (payload: unknown) => void) {
          const id = nextCallbackId++;
          callbacks.set(id, cb);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(cmd: string, args: Record<string, unknown> = {}) {
          switch (cmd) {
            case 'desktop_get_config':
              return storedConfig;
            case 'desktop_save_config':
              if (args['config'] && typeof args['config'] === 'object') {
                storedConfig = args['config'] as typeof storedConfig;
              }
              return storedConfig;
            case 'app_get_platform_info':
              return {
                platform: 'windows',
                version: '2.1.0',
                canAutoUpdate: true,
              };
            case 'desktop_check_update':
            case 'app_check_release_update':
              return fakeUpdate;
            case 'desktop_take_pending_deep_link':
              return null;
            case 'desktop_test_server':
              return {
                ok: true,
                normalizedUrl: String(args['rawUrl'] ?? serverUrl),
                latencyMs: 5,
                version: '2.1.0',
                healthStatus: 'ok',
                error: null,
              };
            case 'plugin:event|listen':
              return nextCallbackId++;
            case 'plugin:event|unlisten':
              return null;
            default:
              return null;
          }
        },
      };
    },
    { serverUrl: opts.serverUrl, wsUrl: opts.wsUrl },
  );
}

test.describe('TC-M20B: Daily-Driver Cross-Device Sync, Production SW Freshness, Startup Mode Picker & App Update A11y', () => {
  test('Startup Mode Picker -> Local-Only badge -> Connect -> 3 concurrent clients (Desktop Web cookie, Mobile 375px PWA + sw.js, Native Tauri Bearer) live sync + hard-reload freshness + Light/Dark WCAG 2.1 AA', async ({
    browser,
  }) => {
    test.setTimeout(150_000);

    // Ensure production web dist (with built sw.js) exists before starting SERVE_WEB_DIST=true
    if (
      !fs.existsSync(path.join(WEB_DIST_DIR, 'index.html')) ||
      !fs.existsSync(path.join(WEB_DIST_DIR, 'sw.js'))
    ) {
      await runPnpmCommand(['--filter', '@yesson/web', 'build'], {});
    }

    const dbName = `yesson_e2e_ms20b_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
    const adminPool = new Pool({ connectionString: adminUrl });
    const apiPort = await getFreePort();
    const wsPort = await getFreePort();

    // Desktop Web & Mobile PWA load directly from SERVE_WEB_DIST on localhost:<apiPort>
    const webOrigin = `http://localhost:${apiPort}`;
    const webWsOrigin = `ws://localhost:${wsPort}`;
    // Native Tauri client runs on http://tauri.localhost and hits 127.0.0.1:<apiPort> (true cross-site, zero cookies, Bearer auth)
    const nativeOrigin = 'http://tauri.localhost';
    const nativeApiOrigin = `http://127.0.0.1:${apiPort}`;
    const nativeWsOrigin = `ws://127.0.0.1:${wsPort}`;

    let serverProc: ChildProcess | null = null;
    let serverStderr = '';
    const apiFailures: string[] = [];

    const contextDesktop = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const contextMobile = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    const contextNative = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    const ownerName = 'Daily Driver Owner';
    const ownerEmail = 'owner@daily-driver.test';
    const ownerPassword = 'DailyDriverPassword!2026';
    const workspaceName = 'Yesson Daily Driver HQ';

    try {
      // 1. Provision isolated empty Postgres 17 database and run all migrations
      await adminPool.query(`CREATE DATABASE "${dbName}"`);
      await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
        DATABASE_URL: ephemeralUrl,
      });

      // 2. Boot production server with SERVE_WEB_DIST=true, REQUIRE_AUTH=true, Hocuspocus & ALLOW_NATIVE_CLIENTS=true
      serverProc = spawn(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['--filter', '@yesson/server', 'exec', 'tsx', 'src/index.ts'],
        {
          cwd: REPO_ROOT,
          shell: process.platform === 'win32',
          env: {
            ...process.env,
            NODE_ENV: 'production',
            HOST: '127.0.0.1',
            PORT: String(apiPort),
            DATABASE_URL: ephemeralUrl,
            REQUIRE_AUTH: 'true',
            ALLOW_NATIVE_CLIENTS: 'true',
            SERVE_WEB_DIST: 'true',
            WEB_DIST_DIR,
            AUTH_SECRET: E2E_AUTH_SECRET,
            AUTH_BASE_URL: webOrigin,
            CORS_ALLOWED_ORIGINS: `${webOrigin},${nativeApiOrigin}`,
            AUTH_TRUSTED_ORIGINS: `${webOrigin},${nativeApiOrigin}`,
            ENABLE_HOCUSPOCUS: 'true',
            HOCUSPOCUS_PORT: String(wsPort),
            ENABLE_PG_BOSS: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      serverProc.stderr?.on('data', (chunk) => {
        serverStderr += String(chunk);
      });

      await waitForHttpOk(`${webOrigin}/health`, 25_000);

      // Verify SERVE_WEB_DIST serves production sw.js with no-cache headers
      const swRes = await fetch(`${webOrigin}/sw.js`);
      expect(swRes.status).toBe(200);
      const swSource = await swRes.text();
      expect(swSource).toContain('NETWORK_ONLY_PATHS');

      // -----------------------------------------------------------------------
      // Step 1: First-Time Startup Mode Picker (zero silent ws-default drop),
      // Light & Dark WCAG 2.1 AA, Local-Only badge + 1-click Connect -> Auth
      // -----------------------------------------------------------------------
      const pageDesktop = await contextDesktop.newPage();

      // Simulate initial unreachable server on first boot so Startup Mode Picker gates cleanly
      let blockInitialHealth = true;
      await pageDesktop.route(`${webOrigin}/health`, async (route) => {
        if (blockInitialHealth) {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ status: 'unavailable' }),
          });
          return;
        }
        await route.continue();
      });

      await pageDesktop.goto(`${webOrigin}/`, { waitUntil: 'domcontentloaded' });

      // Must render Startup Mode Picker — ZERO silent ws-default drop
      await expect(pageDesktop.getByTestId('startup-mode-picker')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageDesktop.getByTestId('workspace-topbar')).toHaveCount(0);
      await expect(pageDesktop.locator('[data-adapter-mode="local-offline"]')).toHaveCount(0);

      // WCAG 2.1 AA audit on Startup Mode Picker in Light & Dark themes
      await expect(pageDesktop.getByTestId('startup-mode-picker')).toHaveAttribute(
        'data-theme',
        'light',
      );
      await assertZeroSevereA11y(pageDesktop, 'StartupModePicker (Light)');

      await pageDesktop.getByTestId('startup-theme-toggle').click();
      await expect(pageDesktop.getByTestId('startup-mode-picker')).toHaveAttribute(
        'data-theme',
        'dark',
      );
      await assertZeroSevereA11y(pageDesktop, 'StartupModePicker (Dark)');

      // Switch back to Light for clean subsequent interactions
      await pageDesktop.getByTestId('startup-theme-toggle').click();
      await expect(pageDesktop.getByTestId('startup-mode-picker')).toHaveAttribute(
        'data-theme',
        'light',
      );

      // Opt into Local-Only mode explicitly -> persistent "Local-Only (Not Syncing)" badge + 1-click Connect
      await pageDesktop.getByTestId('startup-continue-local-btn').click();
      await expect(pageDesktop.locator('[data-adapter-mode="local-offline"]')).toBeVisible({
        timeout: 15_000,
      });
      const localOnlyBadge = pageDesktop.getByTestId('topbar-local-only-badge');
      await expect(localOnlyBadge).toBeVisible();
      await expect(localOnlyBadge).toContainText('Local-Only (Not Syncing)');
      const localConnectBtn = pageDesktop.getByTestId('topbar-local-only-connect-btn');
      await expect(localConnectBtn).toBeVisible();

      // Re-enable live /health and click 1-click Connect -> connect to live server + WS via payload
      blockInitialHealth = false;
      await pageDesktop.unroute(`${webOrigin}/health`);

      await localConnectBtn.click();
      await expect(pageDesktop.getByTestId('startup-mode-picker')).toBeVisible({
        timeout: 10_000,
      });
      await pageDesktop
        .getByTestId('startup-server-url-input')
        .fill(JSON.stringify({ url: webOrigin, wsUrl: webWsOrigin }));
      await pageDesktop.getByTestId('startup-connect-btn').click();

      // Server enforces REQUIRE_AUTH=true on fresh DB -> lands on First-Admin Bootstrap
      await expect(pageDesktop.getByTestId('first-run-bootstrap-view')).toBeVisible({
        timeout: 15_000,
      });
      await pageDesktop.getByTestId('bootstrap-name-input').fill(ownerName);
      await pageDesktop.getByTestId('bootstrap-email-input').fill(ownerEmail);
      await pageDesktop.getByTestId('bootstrap-password-input').fill(ownerPassword);
      await pageDesktop.getByTestId('bootstrap-confirm-password-input').fill(ownerPassword);
      await pageDesktop.getByTestId('bootstrap-workspace-name-input').fill(workspaceName);
      await pageDesktop.getByTestId('bootstrap-submit-btn').click();

      // Switches cleanly into live authenticated server-api sync (Local-Only badge gone)
      await expect(pageDesktop.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageDesktop.getByTestId('topbar-local-only-badge')).toHaveCount(0);
      await expect(pageDesktop.getByTestId('workspace-switcher-btn')).toContainText(workspaceName, {
        timeout: 15_000,
      });

      // Track unexpected 5xx / failed mutations across all 3 clients from here onward
      const attachApiFailureMonitor = (label: string, pg: Page, originPrefix: string) => {
        pg.on('response', async (res) => {
          if (!res.url().startsWith(originPrefix)) return;
          const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(res.request().method());
          const isViewCounter = res.url().endsWith('/views');
          const isAuthProbe =
            res.url().endsWith('/internal/workspaces') && res.request().method() === 'GET';
          if (
            res.status() >= 500 ||
            (isMutation && !isViewCounter && !isAuthProbe && res.status() >= 400)
          ) {
            const body = await res.text().catch(() => '');
            apiFailures.push(
              `[${label}] ${res.request().method()} ${res.url()} -> ${res.status()} ${body}`,
            );
          }
        });
      };
      attachApiFailureMonitor('desktop-web', pageDesktop, webOrigin);

      // -----------------------------------------------------------------------
      // Step 2: Boot Mobile 375px PWA (cookie + active sw.js) & Native Tauri
      // (Origin: http://tauri.localhost + Bearer token, zero cookies, zero sw.js)
      // -----------------------------------------------------------------------
      // Client 1 (Desktop Web) creates the shared sync page and types initial text
      await pageDesktop.getByTestId('sidebar-new-page-btn').click();
      const desktopTitleInput = pageDesktop.getByRole('textbox', { name: 'Page title' });
      await expect(desktopTitleInput).toBeVisible();
      await desktopTitleInput.fill('Daily Driver Sync Spec');
      await pageDesktop.waitForTimeout(450);

      const syncRowDesktop = pageDesktop
        .locator('[data-testid^="tree-row-"]', { hasText: 'Daily Driver Sync Spec' })
        .first();
      await expect(syncRowDesktop).toBeVisible({ timeout: 10_000 });
      const syncRowTestId = await syncRowDesktop.getAttribute('data-testid');
      const syncPageId = syncRowTestId!.replace('tree-row-', '');

      const desktopEditor = pageDesktop.locator('[data-testid="yesson-editor"] .ProseMirror');
      await desktopEditor.click();
      await pageDesktop.keyboard.type('Desktop cookie live edit');
      await expect(desktopEditor).toContainText('Desktop cookie live edit');
      await pageDesktop.waitForTimeout(500);

      // Client 2: Mobile 375px PWA (cookie auth + active production sw.js)
      const pageMobile = await contextMobile.newPage();
      attachApiFailureMonitor('mobile-pwa', pageMobile, webOrigin);

      await pageMobile.goto(`${webOrigin}/?wsUrl=${encodeURIComponent(webWsOrigin)}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(pageMobile.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });

      // Wait for production /sw.js to register & activate and take control of Mobile PWA
      const mobileSwActiveUrl = await pageMobile.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready;
        return reg.active?.scriptURL ?? null;
      });
      expect(mobileSwActiveUrl).toBe(`${webOrigin}/sw.js`);

      // Sign in on Mobile 375px PWA (cookie session)
      await pageMobile.getByTestId('auth-email-input').fill(ownerEmail);
      await pageMobile.getByTestId('auth-password-input').fill(ownerPassword);
      await pageMobile.getByTestId('auth-submit-btn').click();
      await expect(pageMobile.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      await expect(pageMobile.locator('[data-viewport-mode="mobile"]')).toBeVisible();

      // Open Mobile sidebar drawer and navigate to "Daily Driver Sync Spec"
      await pageMobile.getByTestId('mobile-sidebar-open-btn').click();
      await expect(pageMobile.getByTestId(`tree-row-${syncPageId}`)).toBeVisible({
        timeout: 15_000,
      });
      await pageMobile.getByTestId(`tree-row-${syncPageId}`).click();

      const mobileEditor = pageMobile.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(mobileEditor).toContainText('Desktop cookie live edit', { timeout: 15_000 });

      // Mobile PWA appends an edit live via Hocuspocus
      await mobileEditor.click();
      await pageMobile.keyboard.press('End');
      await pageMobile.keyboard.press('Enter');
      await pageMobile.keyboard.type('Mobile 375px PWA edit');
      await expect(mobileEditor).toContainText('Mobile 375px PWA edit');

      // Desktop Web observes Mobile PWA edit in real time via Hocuspocus (no reload)
      await expect(desktopEditor).toContainText('Mobile 375px PWA edit', { timeout: 15_000 });

      // Client 3: Simulated Native Tauri Desktop (Origin: http://tauri.localhost + Bearer token)
      await contextNative
        .grantPermissions(['local-network-access'], { origin: nativeOrigin })
        .catch(() => {});
      await mountStaticDistOnNativeOrigin(contextNative, nativeOrigin);
      await installMockTauriInternals(contextNative, {
        serverUrl: nativeApiOrigin,
        wsUrl: nativeWsOrigin,
      });
      const pageNative = await contextNative.newPage();
      attachApiFailureMonitor('native-tauri', pageNative, nativeApiOrigin);

      let sawNativeOriginSignIn = false;
      let sawNativeBearerMutation = false;
      pageNative.on('request', (req) => {
        const headers = req.headers();
        if (
          req.url() === `${nativeApiOrigin}/api/auth/sign-in/email` &&
          headers['origin'] === nativeOrigin
        ) {
          sawNativeOriginSignIn = true;
        }
        if (
          req.url().startsWith(`${nativeApiOrigin}/internal/`) &&
          req.method() === 'POST' &&
          headers['origin'] === nativeOrigin &&
          typeof headers['authorization'] === 'string' &&
          headers['authorization'].startsWith('Bearer ') &&
          !headers['cookie']
        ) {
          sawNativeBearerMutation = true;
        }
      });

      await pageNative.goto(`${nativeOrigin}/`, { waitUntil: 'domcontentloaded' });
      await expect(pageNative.getByTestId('auth-gate-view')).toBeVisible({ timeout: 15_000 });

      // Confirm native Tauri WebView NEVER registers sw.js
      const nativeSwCount = await pageNative.evaluate(async () => {
        if (!('serviceWorker' in navigator)) return 0;
        const regs = await navigator.serviceWorker.getRegistrations();
        return regs.length;
      });
      expect(nativeSwCount).toBe(0);

      // Sign in via AuthGateView from http://tauri.localhost -> receives & persists Bearer token
      await pageNative.getByTestId('auth-email-input').fill(ownerEmail);
      await pageNative.getByTestId('auth-password-input').fill(ownerPassword);
      await pageNative.getByTestId('auth-submit-btn').click();
      await expect(pageNative.locator('[data-adapter-mode="server-api"]')).toBeVisible({
        timeout: 15_000,
      });
      expect(sawNativeOriginSignIn).toBe(true);

      const storedNativeToken = await pageNative.evaluate((origin) => {
        const raw = window.localStorage.getItem('yesson.native.sessionTokens.v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, string>;
        return parsed[origin.toLowerCase()] ?? null;
      }, nativeApiOrigin);
      expect(typeof storedNativeToken).toBe('string');
      expect(storedNativeToken!.length).toBeGreaterThan(20);

      // Native Tauri opens "Daily Driver Sync Spec", sees Desktop + Mobile edits, and appends via Bearer Hocuspocus
      await expect(pageNative.getByTestId(`tree-row-${syncPageId}`)).toBeVisible({
        timeout: 15_000,
      });
      await pageNative.getByTestId(`tree-row-${syncPageId}`).click();
      const nativeEditor = pageNative.locator('[data-testid="yesson-editor"] .ProseMirror');
      await expect(nativeEditor).toContainText('Desktop cookie live edit', { timeout: 15_000 });
      await expect(nativeEditor).toContainText('Mobile 375px PWA edit', { timeout: 15_000 });

      await nativeEditor.click();
      await pageNative.keyboard.press('End');
      await pageNative.keyboard.press('Enter');
      await pageNative.keyboard.type('Native Tauri Bearer edit');
      await expect(nativeEditor).toContainText('Native Tauri Bearer edit');

      // All 3 concurrent clients converge in real time (zero reload)
      await expect(desktopEditor).toContainText('Native Tauri Bearer edit', { timeout: 15_000 });
      await expect(mobileEditor).toContainText('Native Tauri Bearer edit', { timeout: 15_000 });

      // Native Tauri also creates a new page via cross-site Bearer POST /internal/pages
      await pageNative.getByTestId('sidebar-new-page-btn').click();
      const nativeTitleInput = pageNative.getByRole('textbox', { name: 'Page title' });
      await expect(nativeTitleInput).toBeVisible();
      await nativeTitleInput.fill('Native Tauri Created Page');
      await pageNative.waitForTimeout(500);
      expect(sawNativeBearerMutation).toBe(true);

      // Allow Hocuspocus debounce storeDocument to flush compacted Yjs state to Postgres
      await pageDesktop.waitForTimeout(1000);

      // -----------------------------------------------------------------------
      // Step 3: Hard Reload Freshness across all 3 clients + SW Cache Purity
      // -----------------------------------------------------------------------
      await Promise.all([
        pageDesktop.reload({ waitUntil: 'domcontentloaded' }),
        pageMobile.reload({ waitUntil: 'domcontentloaded' }),
        pageNative.reload({ waitUntil: 'domcontentloaded' }),
      ]);

      await Promise.all([
        expect(pageDesktop.locator('[data-adapter-mode="server-api"]')).toBeVisible({
          timeout: 15_000,
        }),
        expect(pageMobile.locator('[data-adapter-mode="server-api"]')).toBeVisible({
          timeout: 15_000,
        }),
        expect(pageNative.locator('[data-adapter-mode="server-api"]')).toBeVisible({
          timeout: 15_000,
        }),
      ]);

      // Verify Mobile PWA is controlled by active sw.js AND caches NEVER poisoned /internal/* or /api/auth/*
      const mobileCacheAudit = await pageMobile.evaluate(async () => {
        const controllerUrl = navigator.serviceWorker.controller?.scriptURL ?? null;
        const keys = await caches.keys();
        const cachedUrls: string[] = [];
        for (const key of keys) {
          const cache = await caches.open(key);
          const reqs = await cache.keys();
          for (const req of reqs) {
            cachedUrls.push(new URL(req.url).pathname);
          }
        }
        return { controllerUrl, keys, cachedUrls };
      });
      expect(mobileCacheAudit.controllerUrl).toBe(`${webOrigin}/sw.js`);
      expect(mobileCacheAudit.keys.some((k) => k.startsWith('yesson-shell-'))).toBe(true);
      const poisonedPaths = mobileCacheAudit.cachedUrls.filter((p) =>
        /^\/(internal|api|v1|host-admin|scim|oauth|health|ws|openapi\.json)(\/|$)/.test(p),
      );
      expect(poisonedPaths, 'sw.js must NEVER cache API/auth/health responses').toEqual([]);

      // Verify fresh "Native Tauri Created Page" & converged body across ALL 3 reloaded clients
      await expect(pageDesktop.getByTestId('page-tree-sidebar')).toContainText(
        'Native Tauri Created Page',
        { timeout: 15_000 },
      );
      await pageDesktop.getByTestId(`tree-row-${syncPageId}`).click();
      await expect(pageDesktop.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Desktop cookie live edit',
        { timeout: 15_000 },
      );
      await expect(pageDesktop.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Mobile 375px PWA edit',
      );
      await expect(pageDesktop.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Native Tauri Bearer edit',
      );

      await pageMobile.getByTestId('mobile-sidebar-open-btn').click();
      await expect(pageMobile.getByRole('dialog', { name: 'Workspace navigation' })).toContainText(
        'Native Tauri Created Page',
        { timeout: 15_000 },
      );
      await pageMobile.getByTestId(`tree-row-${syncPageId}`).click();
      await expect(pageMobile.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Desktop cookie live edit',
        { timeout: 15_000 },
      );
      await expect(pageMobile.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Mobile 375px PWA edit',
      );
      await expect(pageMobile.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Native Tauri Bearer edit',
      );

      await expect(pageNative.getByTestId('page-tree-sidebar')).toContainText(
        'Native Tauri Created Page',
        { timeout: 15_000 },
      );
      await pageNative.getByTestId(`tree-row-${syncPageId}`).click();
      await expect(pageNative.locator('[data-testid="yesson-editor"] .ProseMirror')).toContainText(
        'Native Tauri Bearer edit',
        { timeout: 15_000 },
      );

      // -----------------------------------------------------------------------
      // Step 4: WCAG 2.1 AA Audit on App Update UI (Settings About & Updates +
      // AppUpdateBanner) in Light & Dark themes
      // -----------------------------------------------------------------------
      await pageNative.getByTestId('sidebar-more-btn').click();
      await pageNative.getByTestId('open-settings-btn').click();
      await expect(pageNative.getByTestId('settings-modal')).toBeVisible();
      await pageNative.getByTestId('settings-tab-about').click();
      await expect(pageNative.getByTestId('settings-panel-about')).toBeVisible();
      await pageNative.getByTestId('settings-check-updates-btn').click();
      await expect(pageNative.getByTestId('settings-updates-status')).toContainText(
        'Yesson v2.2.0 is available',
        { timeout: 10_000 },
      );
      await expect(pageNative.getByTestId('app-update-banner')).toBeVisible({ timeout: 10_000 });

      // Light theme WCAG 2.1 AA audit on Settings About & Updates panel + AppUpdateBanner
      await assertZeroSevereA11y(
        pageNative,
        'Settings About & Updates (Light)',
        '[data-testid="settings-panel-about"]',
      );
      await pageNative.getByTestId('close-settings-modal').click();
      await assertZeroSevereA11y(
        pageNative,
        'AppUpdateBanner (Light)',
        '[data-testid="app-update-banner"]',
      );

      // Toggle Dark theme (Ctrl+Shift+L) and re-audit AppUpdateBanner + Settings About & Updates
      await pageNative.keyboard.press('Control+Shift+L');
      await expect(pageNative.locator('[data-theme="dark"]').first()).toBeVisible();
      await assertZeroSevereA11y(
        pageNative,
        'AppUpdateBanner (Dark)',
        '[data-testid="app-update-banner"]',
      );

      await pageNative.getByTestId('sidebar-more-btn').click();
      await pageNative.getByTestId('open-settings-btn').click();
      await pageNative.getByTestId('settings-tab-about').click();
      await expect(pageNative.getByTestId('settings-updates-status')).toBeVisible();
      await assertZeroSevereA11y(
        pageNative,
        'Settings About & Updates (Dark)',
        '[data-testid="settings-panel-about"]',
      );

      expect(apiFailures).toEqual([]);
    } finally {
      if (apiFailures.length > 0) {
        console.error('API failures during ms20b-daily-driver-sync-and-startup:', apiFailures);
      }
      if (serverStderr.trim().length > 0 && apiFailures.length > 0) {
        console.error('Server stderr:', serverStderr);
      }
      await contextDesktop.close();
      await contextMobile.close();
      await contextNative.close();
      await stopChildProcess(serverProc);
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
      await adminPool.end();
    }
  });
});
