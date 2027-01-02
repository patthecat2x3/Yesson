import { type Browser, expect, type Page } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Pool } from 'pg';

const REPO_ROOT = path.resolve(process.cwd());
const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const PASSWORD = 'CorrectHorseBattery123!';

export async function getFreePort(): Promise<number> {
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

async function waitForHttpOk(url: string, timeoutMs = 60_000): Promise<void> {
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
): {
  adminUrl: string;
  ephemeralUrl: string;
} {
  const parsed = new URL(baseUrl);
  const admin = new URL(baseUrl);
  admin.pathname = '/postgres';
  parsed.pathname = `/${dbName}`;
  return {
    adminUrl: admin.toString(),
    ephemeralUrl: parsed.toString(),
  };
}

/**
 * Runs `use` on the setup screen of a new server; `signUp` creates its owner and the workspace
 * "Acme". The server has an empty database of its own; `env` adds to its settings.
 */
export async function withNewServer(
  browser: Browser,
  env: Record<string, string>,
  use: (page: Page, signUp: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const dbName = `yesson_e2e_isolated_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const { adminUrl, ephemeralUrl } = buildEphemeralDbUrl(BASE_DATABASE_URL, dbName);
  const adminPool = new Pool({ connectionString: adminUrl });
  const apiPort = await getFreePort();
  const apiOrigin = `http://localhost:${apiPort}`;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Fail well before the test timeout, so cleanup below always gets to run.
  context.setDefaultTimeout(10_000);
  let serverProc: ChildProcess | null = null;
  try {
    await adminPool.query(`CREATE DATABASE "${dbName}"`);
    await runPnpmCommand(['--filter', '@yesson/server', 'db:migrate'], {
      DATABASE_URL: ephemeralUrl,
    });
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
          AUTH_SECRET: 'yesson-e2e-isolated-high-entropy-auth-secret-32bytes',
          AUTH_BASE_URL: apiOrigin,
          AUTH_TRUSTED_ORIGINS: 'http://localhost:5173',
          ENABLE_HOCUSPOCUS: 'false',
          ENABLE_PG_BOSS: 'false',
          ...env,
        },
        stdio: 'ignore',
      },
    );
    await waitForHttpOk(`${apiOrigin}/health`);
    const page = await context.newPage();
    await page.goto(`/?api=${encodeURIComponent(apiOrigin)}`);
    await use(page, async () => {
      await page.getByTestId('bootstrap-name-input').fill('Olivia Owner');
      await page.getByTestId('bootstrap-email-input').fill('olivia@example.com');
      await page.getByTestId('bootstrap-password-input').fill(PASSWORD);
      await page.getByTestId('bootstrap-confirm-password-input').fill(PASSWORD);
      await page.getByTestId('bootstrap-workspace-name-input').fill('Acme');
      await page.getByTestId('bootstrap-submit-btn').click();
    });
  } finally {
    await context.close();
    await stopChildProcess(serverProc);
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
    await adminPool.end();
  }
}

/** Runs `use` on the first page of a new workspace, signed in as its owner. */
export async function withServer(
  browser: Browser,
  env: Record<string, string>,
  use: (page: Page) => Promise<void>,
): Promise<void> {
  await withNewServer(browser, env, async (page, signUp) => {
    await signUp();
    await expect(page.locator('[data-adapter-mode="server-api"]')).toBeVisible({
      timeout: 15_000,
    });
    await page.waitForLoadState('networkidle');
    await use(page);
  });
}
