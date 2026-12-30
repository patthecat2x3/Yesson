import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CreateHostBackupResponseSchema,
  HostBackupListResponseSchema,
  HostNetworkDiagnosticsResponseSchema,
  HostStatusResponseSchema,
  HostUpgradeStatusResponseSchema,
  PrepareHostUpgradeResponseSchema,
  RollbackHostUpgradeResponseSchema,
  WorkspaceSchema,
  createUuidV7,
} from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import {
  REDACT_CENSOR,
  redactSensitiveObject,
  sanitizeHeadersForLog,
  sanitizeUrlForLog,
} from './modules/security/log-redaction.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-ms16-hosting-control-plane-auth-secret-32bytes-min';
const TEST_HOST_ADMIN_TOKEN = 'yesson-ms16-host-admin-token-high-entropy-minimum-32-bytes';

const HOST_ADMIN_ENDPOINTS: ReadonlyArray<{
  method: 'GET' | 'POST';
  url: string;
  payload?: Record<string, unknown>;
}> = [
  { method: 'GET', url: '/host-admin/status' },
  { method: 'GET', url: '/host-admin/diagnostics/network' },
  { method: 'GET', url: '/host-admin/backups' },
  { method: 'POST', url: '/host-admin/backups', payload: { kind: 'full', label: 'neg-test' } },
  { method: 'GET', url: '/host-admin/upgrade/status' },
  {
    method: 'POST',
    url: '/host-admin/upgrade/prepare',
    payload: { target_version: '0.2.0' },
  },
  {
    method: 'POST',
    url: '/host-admin/upgrade/rollback',
    payload: { backup_id: '20261227-120000-pre-upgrade-abc123' },
  },
];

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

describe('MS-16 P-M16-01: Host Control-Plane Trust Boundary (/host-admin/*) & ADR-0009 Enforcement', () => {
  let db: Kysely<Database>;
  let tmpDir: string;
  let tokenApp: FastifyInstance;
  let loopbackIpcApp: FastifyInstance;
  let bootstrapDbDownApp: FastifyInstance;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let workspaceOwner: { id: string; email: string; cookie: string };
  let workspaceAdmin: { id: string; email: string; cookie: string };
  let workspaceMember: { id: string; email: string; cookie: string };

  async function signUp(tag: string, name: string) {
    const email = `ms16-host-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@yesson.test`;
    const res = await tokenApp.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongPassword123!', name },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { user: { id: string; email: string } };
    createdUserIds.push(body.user.id);
    return {
      id: body.user.id,
      email: body.user.email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-ms16-hosting-'));

    const blobDir = path.join(tmpDir, 'blobs');
    const dataDir = path.join(tmpDir, 'data');
    const backupRoot = path.join(tmpDir, 'backups');
    fs.mkdirSync(blobDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://127.0.0.1:3001',
    });

    tokenApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '0.0.0.0',
        port: 3001,
        databaseUrl: DATABASE_URL,
        valkeyUrl: undefined,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'https://notes.example.com',
        usercontentOrigin: 'https://usercontent.example.com',
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminAllowLoopback: false,
        hostAdminLoopbackOnly: false,
        localDataDir: dataDir,
        blobStoreLocalDir: blobDir,
        backupRoot,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      hosting: {
        backupRoot,
        upgradeStatePath: path.join(dataDir, 'host-upgrade-state.json'),
        backupExecutor: async ({ snapshotDir, bootstrapMode }) => {
          if (bootstrapMode) {
            return { databaseIncluded: false, blobsIncluded: false };
          }
          const pgDir = path.join(snapshotDir, 'postgres');
          fs.mkdirSync(pgDir, { recursive: true });
          const dumpPath = path.join(pgDir, 'yesson.dump');
          fs.writeFileSync(dumpPath, 'PGDMP-ms16-test-fixture-dump', 'utf8');
          return {
            databaseIncluded: true,
            blobsIncluded: false,
            extraSizeBytes: fs.statSync(dumpPath).size,
          };
        },
        rollbackExecutor: async () => {
          // Deterministic test rollback executor
        },
        networkInterfacesProvider: () => ({
          eth0: [
            {
              address: '192.168.1.42',
              netmask: '255.255.255.0',
              family: 'IPv4',
              mac: '00:11:22:33:44:55',
              internal: false,
              cidr: '192.168.1.42/24',
            },
          ],
        }),
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await tokenApp.ready();

    loopbackIpcApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        port: 3001,
        databaseUrl: DATABASE_URL,
        valkeyUrl: undefined,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        hostAdminToken: undefined,
        hostAdminAllowLoopback: true,
        hostAdminLoopbackOnly: true,
        localDataDir: path.join(tmpDir, 'data-ipc'),
        blobStoreLocalDir: blobDir,
        backupRoot: path.join(tmpDir, 'backups-ipc'),
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await loopbackIpcApp.ready();

    // Bootstrap mode server with NO database configured (simulates Postgres stopped/unconfigured)
    bootstrapDbDownApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        port: 3001,
        databaseUrl: undefined,
        valkeyUrl: undefined,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminAllowLoopback: false,
        hostAdminLoopbackOnly: true,
        localDataDir: path.join(tmpDir, 'data-bootstrap'),
        blobStoreLocalDir: blobDir,
        backupRoot: path.join(tmpDir, 'backups-bootstrap'),
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await bootstrapDbDownApp.ready();

    // Provision Workspace Owner, Workspace Admin, and Workspace Member
    workspaceOwner = await signUp('owner', 'Workspace Owner');
    workspaceAdmin = await signUp('admin', 'Workspace Admin');
    workspaceMember = await signUp('member', 'Workspace Member');

    const wsRes = await tokenApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: workspaceOwner.cookie },
      payload: { name: 'MS16 Host Isolation WS', slug: `ms16-ws-${createUuidV7().slice(-8)}` },
    });
    expect(wsRes.statusCode, wsRes.body).toBe(201);
    const wsId = WorkspaceSchema.parse(wsRes.json()).id;
    createdWorkspaceIds.push(wsId);

    const addAdminRes = await tokenApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/members`,
      headers: { cookie: workspaceOwner.cookie },
      payload: { user_id: workspaceAdmin.id, role: 'workspace_owner' },
    });
    expect(addAdminRes.statusCode, addAdminRes.body).toBe(201);

    const addMemberRes = await tokenApp.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/members`,
      headers: { cookie: workspaceOwner.cookie },
      payload: { user_id: workspaceMember.id, role: 'member' },
    });
    expect(addMemberRes.statusCode, addMemberRes.body).toBe(201);
  });

  afterAll(async () => {
    await tokenApp?.close();
    await loopbackIpcApp?.close();
    await bootstrapDbDownApp?.close();
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    for (const uid of createdUserIds) {
      await db
        .deleteFrom('user')
        .where('id', '=', uid)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Rejects Workspace Owners, Workspace Admins, Members, and spoofed actors with HTTP 403 across 100% of /host-admin/* endpoints', async () => {
    for (const ep of HOST_ADMIN_ENDPOINTS) {
      // Workspace Owner cookie -> 403 on token-guarded server
      const ownerRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        headers: { cookie: workspaceOwner.cookie },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(ownerRes.statusCode, `Owner on ${ep.method} ${ep.url}: ${ownerRes.body}`).toBe(403);
      expect(ownerRes.json().details?.reason).toBe('host_admin_workspace_cookie_forbidden');

      // Workspace Admin cookie -> 403 on token-guarded server
      const adminRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        headers: { cookie: workspaceAdmin.cookie },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(adminRes.statusCode, `Admin on ${ep.method} ${ep.url}: ${adminRes.body}`).toBe(403);
      expect(adminRes.json().details?.reason).toBe('host_admin_workspace_cookie_forbidden');

      // Regular Member cookie -> 403
      const memberRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        headers: { cookie: workspaceMember.cookie },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(memberRes.statusCode, `Member on ${ep.method} ${ep.url}`).toBe(403);

      // Workspace Owner cookie MUST ALSO receive 403 even on loopback IPC server with X-Yesson-Host-Ipc: 1
      const ipcWithCookieRes = await loopbackIpcApp.inject({
        method: ep.method,
        url: ep.url,
        headers: {
          cookie: workspaceOwner.cookie,
          'x-yesson-host-ipc': '1',
          host: '127.0.0.1:3001',
        },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(
        ipcWithCookieRes.statusCode,
        `Owner cookie + IPC header on ${ep.method} ${ep.url}: ${ipcWithCookieRes.body}`,
      ).toBe(403);
      expect(ipcWithCookieRes.json().details?.reason).toBe('host_admin_workspace_cookie_forbidden');

      // x-actor-id spoofing header -> 403 even in non-strict mode
      const spoofRes = await loopbackIpcApp.inject({
        method: ep.method,
        url: ep.url,
        headers: {
          'x-actor-id': workspaceOwner.id,
          'x-yesson-host-ipc': '1',
          host: '127.0.0.1:3001',
        },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(spoofRes.statusCode, `Spoof x-actor-id on ${ep.method} ${ep.url}`).toBe(403);
    }
  });

  it('2. Rejects anonymous callers, invalid tokens, and query-string tokens with HTTP 401 and enforces fail-closed config length', async () => {
    for (const ep of HOST_ADMIN_ENDPOINTS) {
      const anonRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(anonRes.statusCode, `Anon on ${ep.method} ${ep.url}`).toBe(401);

      const badBearerRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: 'Bearer wrong-host-admin-token-value-1234567890' },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(badBearerRes.statusCode, `Bad Bearer on ${ep.method} ${ep.url}`).toBe(401);

      const badHeaderRes = await tokenApp.inject({
        method: ep.method,
        url: ep.url,
        headers: { 'x-host-admin-token': 'short-bad-token' },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(badHeaderRes.statusCode, `Bad X-Host-Admin-Token on ${ep.method} ${ep.url}`).toBe(401);
    }

    // Query-string token must always be rejected (401)
    const queryRes = await tokenApp.inject({
      method: 'GET',
      url: `/host-admin/status?host_admin_token=${encodeURIComponent(TEST_HOST_ADMIN_TOKEN)}`,
    });
    expect(queryRes.statusCode).toBe(401);
    expect(queryRes.json().details?.reason).toBe('host_admin_query_token_forbidden');

    // Fail-closed startup config rejects short HOST_ADMIN_TOKEN (< 32 bytes)
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        HOST_ADMIN_TOKEN: 'too-short-token',
      }),
    ).toThrow(/HOST_ADMIN_TOKEN must be at least 32 bytes/);
  });

  it('3. Authenticates via HOST_ADMIN_TOKEN (Bearer & X-Host-Admin-Token) and enforces loopback/proxy/origin boundaries', async () => {
    // Authorization: Bearer <HOST_ADMIN_TOKEN>
    const bearerRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: { authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}` },
    });
    expect(bearerRes.statusCode, bearerRes.body).toBe(200);
    const status = HostStatusResponseSchema.parse(bearerRes.json());
    expect(status.bootstrap_mode).toBe(false);
    expect(status.engine.dialect).toBe('postgresql');
    expect(status.engine.postgres_status).toBe('up');
    expect(status.engine.valkey_status).toBe('unconfigured');
    expect(status.trust_boundary.auth_method).toBe('host_token');
    expect(status.trust_boundary.workspace_cookies_accepted).toBe(false);

    // X-Host-Admin-Token header
    const headerRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/diagnostics/network',
      headers: { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN },
    });
    expect(headerRes.statusCode, headerRes.body).toBe(200);
    const diag = HostNetworkDiagnosticsResponseSchema.parse(headerRes.json());
    expect(diag.tls_status).toBe('https_verified');
    expect(diag.pwa_and_webauthn_ready).toBe(true);
    expect(diag.lan_addresses).toHaveLength(1);
    expect(diag.lan_addresses[0]?.address).toBe('192.168.1.42');
    expect(diag.supported_lan_tls_paths).toEqual([
      'caddy_local_ca',
      'custom_tls_cert',
      'tailscale_wireguard',
    ]);
    expect(diag.checks.find((c) => c.id === 'usercontent_origin_isolation')?.status).toBe('pass');

    // Cross-site Sec-Fetch-Site or untrusted Origin rejected with 403 even with valid token
    const crossSiteRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: {
        authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}`,
        'sec-fetch-site': 'cross-site',
      },
    });
    expect(crossSiteRes.statusCode).toBe(403);
    expect(crossSiteRes.json().details?.reason).toBe('host_admin_origin_rejected');

    const evilOriginRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: {
        authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}`,
        origin: 'https://evil.attacker.example',
      },
    });
    expect(evilOriginRes.statusCode).toBe(403);

    // Loopback IPC succeeds cleanly when no proxy headers and no workspace cookies are present
    const ipcOk = await loopbackIpcApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: { 'x-yesson-host-ipc': '1', host: '127.0.0.1:3001' },
    });
    expect(ipcOk.statusCode, ipcOk.body).toBe(200);
    const ipcStatus = HostStatusResponseSchema.parse(ipcOk.json());
    expect(ipcStatus.trust_boundary.auth_method).toBe('local_ipc');
    expect(ipcStatus.trust_boundary.loopback_ipc_enabled).toBe(true);

    // Loopback IPC rejects spoofed proxy forwarding headers (403) and non-loopback Host (403)
    const ipcProxied = await loopbackIpcApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: {
        'x-yesson-host-ipc': '1',
        host: '127.0.0.1:3001',
        'x-forwarded-for': '203.0.113.10',
      },
    });
    expect(ipcProxied.statusCode).toBe(403);
    expect(ipcProxied.json().details?.reason).toBe('host_admin_loopback_required');

    const ipcBadHost = await loopbackIpcApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: {
        'x-yesson-host-ipc': '1',
        host: 'attacker.example:3001',
      },
    });
    expect(ipcBadHost.statusCode).toBe(403);

    // Without X-Yesson-Host-Ipc: 1, anonymous loopback request still fails closed (401)
    const ipcNoHeader = await loopbackIpcApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: { host: '127.0.0.1:3001' },
    });
    expect(ipcNoHeader.statusCode).toBe(401);
  });

  it('4. Operates in bootstrap mode when PostgreSQL is stopped/unconfigured while still rejecting Workspace cookies (403) and flags insecure LAN HTTP', async () => {
    // Workspace cookie still gets 403 even when DB is down
    const cookieRes = await bootstrapDbDownApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: { cookie: workspaceOwner.cookie, host: '127.0.0.1:3001' },
    });
    expect(cookieRes.statusCode).toBe(403);

    // Valid token with proxy header rejected (403) because hostAdminLoopbackOnly=true
    const proxiedTokenRes = await bootstrapDbDownApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: {
        authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}`,
        host: '127.0.0.1:3001',
        'x-forwarded-for': '198.51.100.7',
      },
    });
    expect(proxiedTokenRes.statusCode).toBe(403);

    // Valid token on clean loopback returns bootstrap_mode=true
    const okRes = await bootstrapDbDownApp.inject({
      method: 'GET',
      url: '/host-admin/status',
      headers: { authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}`, host: '127.0.0.1:3001' },
    });
    expect(okRes.statusCode, okRes.body).toBe(200);
    const status = HostStatusResponseSchema.parse(okRes.json());
    expect(status.bootstrap_mode).toBe(true);
    expect(status.mode).toBe('bootstrap');
    expect(status.engine.postgres_status).toBe('unconfigured');
    expect(status.engine.valkey_status).toBe('unconfigured');

    // Verify insecure plain-HTTP LAN diagnostic warning on a non-loopback HTTP instance
    const lanHttpApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '0.0.0.0',
        port: 3001,
        databaseUrl: undefined,
        valkeyUrl: undefined,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://192.168.1.50:3001',
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminAllowLoopback: false,
        hostAdminLoopbackOnly: false,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    try {
      const diagRes = await lanHttpApp.inject({
        method: 'GET',
        url: '/host-admin/diagnostics/network',
        headers: { authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}` },
      });
      expect(diagRes.statusCode).toBe(200);
      const diag = HostNetworkDiagnosticsResponseSchema.parse(diagRes.json());
      expect(diag.tls_status).toBe('insecure_lan_http');
      expect(diag.pwa_and_webauthn_ready).toBe(false);
      expect(diag.checks.find((c) => c.id === 'lan_https_origin')?.status).toBe('fail');
    } finally {
      await lanHttpApp.close();
    }
  });

  it('5. Executes SHA-256 verified backup creation, mandatory pre-upgrade snapshot preparation, tamper-checked rollback, and log redaction', async () => {
    const authHeaders = { authorization: `Bearer ${TEST_HOST_ADMIN_TOKEN}` };

    // Create manual backup
    const createRes = await tokenApp.inject({
      method: 'POST',
      url: '/host-admin/backups',
      headers: authHeaders,
      payload: { kind: 'full', label: 'before-ms16-test' },
    });
    expect(createRes.statusCode, createRes.body).toBe(201);
    const created = CreateHostBackupResponseSchema.parse(createRes.json());
    expect(created.snapshot.verified).toBe(true);
    expect(created.snapshot.database_included).toBe(true);
    expect(created.snapshot.table_counts?.['workspace']).toBeGreaterThanOrEqual(1);

    // List backups includes created snapshot
    const listRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/backups',
      headers: authHeaders,
    });
    expect(listRes.statusCode).toBe(200);
    const listed = HostBackupListResponseSchema.parse(listRes.json());
    expect(listed.results.some((s) => s.id === created.snapshot.id && s.verified)).toBe(true);

    // Prepare upgrade enforces mandatory pre-upgrade backup snapshot
    const prepRes = await tokenApp.inject({
      method: 'POST',
      url: '/host-admin/upgrade/prepare',
      headers: authHeaders,
      payload: { target_version: '0.2.0' },
    });
    expect(prepRes.statusCode, prepRes.body).toBe(201);
    const prepared = PrepareHostUpgradeResponseSchema.parse(prepRes.json());
    expect(prepared.rollback_ready).toBe(true);
    expect(prepared.health_check_url).toBe('/health');
    expect(prepared.upgrade.phase).toBe('backup_created');
    expect(prepared.upgrade.pre_upgrade_backup_id).toBe(prepared.pre_upgrade_backup.id);

    // Upgrade status reflects persisted state
    const statusRes = await tokenApp.inject({
      method: 'GET',
      url: '/host-admin/upgrade/status',
      headers: authHeaders,
    });
    expect(statusRes.statusCode).toBe(200);
    const upgStatus = HostUpgradeStatusResponseSchema.parse(statusRes.json());
    expect(upgStatus.phase).toBe('backup_created');
    expect(upgStatus.rollback_available).toBe(true);

    // Path traversal backup_id rejected with 400
    const traversalRes = await tokenApp.inject({
      method: 'POST',
      url: '/host-admin/upgrade/rollback',
      headers: authHeaders,
      payload: { backup_id: '../outside-root' },
    });
    expect(traversalRes.statusCode).toBe(400);

    // Verified rollback succeeds
    const rbRes = await tokenApp.inject({
      method: 'POST',
      url: '/host-admin/upgrade/rollback',
      headers: authHeaders,
      payload: {
        backup_id: prepared.pre_upgrade_backup.id,
        reason: 'Post-upgrade health verification drill',
      },
    });
    expect(rbRes.statusCode, rbRes.body).toBe(200);
    const rolledBack = RollbackHostUpgradeResponseSchema.parse(rbRes.json());
    expect(rolledBack.rolled_back_to_backup_id).toBe(prepared.pre_upgrade_backup.id);
    expect(rolledBack.upgrade.phase).toBe('rolled_back');

    // Tampering with snapshot payload causes rollback to abort with 409 conflict
    const tamperedPayloadPath = path.join(
      tmpDir,
      'backups',
      created.snapshot.id,
      'snapshot-metadata.json',
    );
    fs.appendFileSync(tamperedPayloadPath, '\n// tampered\n', 'utf8');
    const tamperedRbRes = await tokenApp.inject({
      method: 'POST',
      url: '/host-admin/upgrade/rollback',
      headers: authHeaders,
      payload: { backup_id: created.snapshot.id },
    });
    expect(tamperedRbRes.statusCode).toBe(409);
    expect(tamperedRbRes.json().details?.reason).toBe('backup_checksum_mismatch');

    // Log redaction covers x-host-admin-token & host_admin_token
    const sanitizedHeaders = sanitizeHeadersForLog({
      'x-host-admin-token': TEST_HOST_ADMIN_TOKEN,
      'content-type': 'application/json',
    });
    expect(sanitizedHeaders['x-host-admin-token']).toBe(REDACT_CENSOR);
    expect(sanitizeUrlForLog(`/host-admin/status?host_admin_token=${TEST_HOST_ADMIN_TOKEN}`)).toBe(
      `/host-admin/status?host_admin_token=${encodeURIComponent(REDACT_CENSOR)}`,
    );
    expect(
      (
        redactSensitiveObject({ host_admin_token: TEST_HOST_ADMIN_TOKEN }) as Record<
          string,
          unknown
        >
      )['host_admin_token'],
    ).toBe(REDACT_CENSOR);
  });
});
