import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CreateHostBackupResponseSchema,
  HostRestoreDrillReportSchema,
  RcloneRemoteSummarySchema,
  RcloneRemoteTestResponseSchema,
  RollbackHostUpgradeResponseSchema,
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
import {
  createProductionHostingExecutors,
  runAsyncRcloneRemoteTest,
  type AsyncExecFileFn,
} from './modules/hosting/dr-executors.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-p-m20a-04-auth-secret-minimum-32-bytes-len';
const TEST_HOST_ADMIN_TOKEN = 'yesson-p-m20a-04-host-admin-token-32bytes-minimum!';

function makeEnoentError(bin: string): NodeJS.ErrnoException {
  const err = new Error(`spawn ${bin} ENOENT`) as NodeJS.ErrnoException;
  err.code = 'ENOENT';
  return err;
}

describe('P-M20A-04: BUG-036 Real Async Hosting DR Executors & BUG-037 LocalOnly Reconciliation', () => {
  let db: Kysely<Database>;
  let tmpDir: string;
  const createdWorkspaceIds: string[] = [];

  const hostHeaders = { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN };

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-p-m20a-04-'));
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('BUG-036 (a): unwired backupExecutor and missing pg_dump fail explicitly with 501 and never claim database_included=true', async () => {
    const dataDir = path.join(tmpDir, 'unwired-data');
    const blobDir = path.join(tmpDir, 'unwired-blobs');
    const backupRoot = path.join(tmpDir, 'unwired-backups');
    fs.mkdirSync(blobDir, { recursive: true });
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });

    // 1. Server with live Postgres and NO backupExecutor/rollbackExecutor wired
    const unwiredApp = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        port: 0,
        databaseUrl: DATABASE_URL,
        valkeyUrl: undefined,
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminLoopbackOnly: true,
        localDataDir: dataDir,
        blobStoreLocalDir: blobDir,
        backupRoot,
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

    try {
      const res = await unwiredApp.inject({
        method: 'POST',
        url: '/host-admin/backups',
        headers: hostHeaders,
        payload: { kind: 'full', label: 'unwired-should-fail' },
      });
      expect(res.statusCode, res.body).toBe(501);
      expect(res.json().details?.database_included).toBe(false);
      expect(res.json().details?.reason).toBe('backup_executor_unavailable');
    } finally {
      await unwiredApp.close();
    }

    // 2. Production executors wired, but pg_dump binary is missing (ENOENT) -> 501, zero fake snapshots
    const missingBinExec: AsyncExecFileFn = async (file) => {
      throw makeEnoentError(file);
    };
    const missingCfg = loadConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      DATABASE_URL,
      AUTH_SECRET: TEST_AUTH_SECRET,
      HOST_ADMIN_TOKEN: TEST_HOST_ADMIN_TOKEN,
      YESSON_DATA_DIR: path.join(tmpDir, 'missing-bin-data'),
      BLOB_STORE_LOCAL_DIR: blobDir,
      BACKUP_ROOT: path.join(tmpDir, 'missing-bin-backups'),
    });
    const missingApp = await buildServer({
      config: {
        ...missingCfg,
        port: 0,
        valkeyUrl: undefined,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore,
      hosting: createProductionHostingExecutors(missingCfg, { execFileAsync: missingBinExec }),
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
      const res = await missingApp.inject({
        method: 'POST',
        url: '/host-admin/backups',
        headers: hostHeaders,
        payload: { kind: 'full', label: 'missing-pg-dump' },
      });
      expect(res.statusCode, res.body).toBe(501);
      expect(res.json().details?.database_included).toBe(false);
      expect(res.json().details?.reason).toBe('pg_dump_unavailable');

      const listed = await missingApp.inject({
        method: 'GET',
        url: '/host-admin/backups',
        headers: hostHeaders,
      });
      expect(listed.statusCode).toBe(200);
      expect(listed.json().results).toHaveLength(0);
    } finally {
      await missingApp.close();
    }
  });

  it('BUG-036 (b): real async pg_dump/pg_restore executors work, Gate 3 strictly fails on row-count mismatch, and Gate 2 fails when pg_restore is unavailable', async () => {
    const dataDir = path.join(tmpDir, 'dr-wired-data');
    const blobDir = path.join(tmpDir, 'dr-wired-blobs');
    const backupRoot = path.join(tmpDir, 'dr-wired-backups');
    fs.mkdirSync(blobDir, { recursive: true });
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });

    let pgRestoreMode: 'ok' | 'enoent' = 'ok';
    const recordedCalls: Array<{
      file: string;
      args: readonly string[];
      hasPgPasswordEnv: boolean;
    }> = [];

    const fakeExec: AsyncExecFileFn = async (file, args, options) => {
      recordedCalls.push({
        file,
        args,
        hasPgPasswordEnv: Boolean(options.env?.['PGPASSWORD']),
      });

      if (file === 'pg_dump') {
        const outFlagIdx = args.indexOf('-f');
        const dumpPath = outFlagIdx >= 0 ? args[outFlagIdx + 1] : undefined;
        expect(dumpPath).toBeTruthy();
        // Ensure raw DATABASE_URL password is NEVER leaked on CLI argv
        expect(args.join(' ')).not.toContain('postgres://');
        await fs.promises.writeFile(dumpPath!, 'PGDMP\x01\x0e\x00real-custom-dump-payload', 'utf8');
        return { stdout: '', stderr: '' };
      }

      if (file === 'pg_restore') {
        if (pgRestoreMode === 'enoent') {
          throw makeEnoentError(file);
        }
        if (args.includes('--list')) {
          return {
            stdout:
              '; Archive created\n1; 2615 2200 SCHEMA - public\n2; 1259 16384 TABLE public workspace\n',
            stderr: '',
          };
        }
        return { stdout: '', stderr: '' };
      }

      throw makeEnoentError(file);
    };

    const wiredCfg = loadConfig({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      DATABASE_URL,
      AUTH_SECRET: TEST_AUTH_SECRET,
      HOST_ADMIN_TOKEN: TEST_HOST_ADMIN_TOKEN,
      YESSON_DATA_DIR: dataDir,
      BLOB_STORE_LOCAL_DIR: blobDir,
      BACKUP_ROOT: backupRoot,
    });

    const app: FastifyInstance = await buildServer({
      config: {
        ...wiredCfg,
        port: 0,
        valkeyUrl: undefined,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore,
      hosting: createProductionHostingExecutors(wiredCfg, { execFileAsync: fakeExec }),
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
      // 1 & 2. Create backup via real async pg_dump executor & verify restore drill passes 5/5
      // when live counts match snapshot (retry up to 4× if a parallel Vitest worker mutates
      // shared `yesson_dev` rows in the brief window between backup and Gate 3 verification).
      let created!: ReturnType<typeof CreateHostBackupResponseSchema.parse>;
      let passDrill!: ReturnType<typeof HostRestoreDrillReportSchema.parse>;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const backupRes = await app.inject({
          method: 'POST',
          url: '/host-admin/backups',
          headers: hostHeaders,
          payload: { kind: 'full', label: `gate3-drift-test-${attempt}`, include_blobs: true },
        });
        expect(backupRes.statusCode, backupRes.body).toBe(201);
        created = CreateHostBackupResponseSchema.parse(backupRes.json());
        expect(created.snapshot.database_included).toBe(true);
        expect(created.snapshot.verified).toBe(true);
        expect(recordedCalls.some((c) => c.file === 'pg_dump')).toBe(true);

        // Verify SHA256SUMS.txt includes postgres/yesson.dump
        const sumsText = fs.readFileSync(
          path.join(backupRoot, created.snapshot.id, 'SHA256SUMS.txt'),
          'utf8',
        );
        expect(sumsText).toContain('postgres/yesson.dump');

        const passDrillRes = await app.inject({
          method: 'POST',
          url: '/host-admin/dr/restore-drill',
          headers: hostHeaders,
          payload: { backup_id: created.snapshot.id },
        });
        expect(passDrillRes.statusCode, passDrillRes.body).toBe(201);
        passDrill = HostRestoreDrillReportSchema.parse(passDrillRes.json());
        if (passDrill.status === 'pass') break;
        const failedIds = passDrill.gates.filter((g) => g.status !== 'pass').map((g) => g.id);
        if (failedIds.length !== 1 || failedIds[0] !== 'row_counts_match') break;
      }
      expect(passDrill.status).toBe('pass');
      expect(passDrill.gates.every((g) => g.status === 'pass')).toBe(true);

      // 3. Mutate workspace row count in Postgres -> Gate 3 MUST strictly fail (actual !== expectedCount)
      const wsId = createUuidV7();
      createdWorkspaceIds.push(wsId);
      await db
        .insertInto('workspace')
        .values({
          id: wsId,
          name: 'BUG-036 Gate 3 Drift WS',
          slug: `bug036-drift-${wsId.slice(-8)}`,
        })
        .execute();

      const driftDrillRes = await app.inject({
        method: 'POST',
        url: '/host-admin/dr/restore-drill',
        headers: hostHeaders,
        payload: { backup_id: created.snapshot.id },
      });
      expect(driftDrillRes.statusCode, driftDrillRes.body).toBe(201);
      const driftDrill = HostRestoreDrillReportSchema.parse(driftDrillRes.json());
      expect(driftDrill.status).toBe('fail');
      const gate3 = driftDrill.gates.find((g) => g.id === 'row_counts_match');
      expect(gate3?.status).toBe('fail');
      expect(gate3?.detail).toMatch(/workspace: expected \d+, got \d+/);

      // 4. When pg_restore binary is unavailable (ENOENT), Gate 2 MUST fail and rollback MUST return 501
      pgRestoreMode = 'enoent';
      const missingRestoreDrillRes = await app.inject({
        method: 'POST',
        url: '/host-admin/dr/restore-drill',
        headers: hostHeaders,
        payload: { backup_id: created.snapshot.id },
      });
      expect(missingRestoreDrillRes.statusCode).toBe(201);
      const missingRestoreDrill = HostRestoreDrillReportSchema.parse(missingRestoreDrillRes.json());
      expect(missingRestoreDrill.status).toBe('fail');
      expect(missingRestoreDrill.gates.find((g) => g.id === 'pg_restore')?.status).toBe('fail');

      const missingRbRes = await app.inject({
        method: 'POST',
        url: '/host-admin/upgrade/rollback',
        headers: hostHeaders,
        payload: { backup_id: created.snapshot.id },
      });
      expect(missingRbRes.statusCode, missingRbRes.body).toBe(501);
      expect(missingRbRes.json().details?.reason).toBe('pg_restore_unavailable');

      // 5. When pg_restore is available, rollback executes real async pg_restore and returns 200
      pgRestoreMode = 'ok';
      const okRbRes = await app.inject({
        method: 'POST',
        url: '/host-admin/upgrade/rollback',
        headers: hostHeaders,
        payload: { backup_id: created.snapshot.id, reason: 'BUG-036 real pg_restore test' },
      });
      expect(okRbRes.statusCode, okRbRes.body).toBe(200);
      const rbParsed = RollbackHostUpgradeResponseSchema.parse(okRbRes.json());
      expect(rbParsed.rolled_back_to_backup_id).toBe(created.snapshot.id);
      expect(recordedCalls.some((c) => c.file === 'pg_restore' && c.args.includes('--clean'))).toBe(
        true,
      );
    } finally {
      await app.close();
    }
  });

  it('BUG-036 (c): unreachable rclone remote and missing rclone binary fail testRemote (ok=false) with secrets redacted, and dr-manager.ts has zero sync fs/exec calls', async () => {
    const dataDir = path.join(tmpDir, 'rclone-unwired-data');
    const blobDir = path.join(tmpDir, 'rclone-unwired-blobs');
    const backupRoot = path.join(tmpDir, 'rclone-unwired-backups');
    fs.mkdirSync(blobDir, { recursive: true });
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });

    // No rcloneRemoteTester mock injected -> runs real async rclone check against bogus unreachable endpoint
    const app = await buildServer({
      config: {
        nodeEnv: 'test',
        host: '127.0.0.1',
        port: 0,
        databaseUrl: undefined,
        valkeyUrl: undefined,
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminLoopbackOnly: true,
        localDataDir: dataDir,
        blobStoreLocalDir: blobDir,
        backupRoot,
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

    try {
      const secretKey = 'BOGUS_R2_SECRET_NEVER_LEAK_999';
      const createRes = await app.inject({
        method: 'POST',
        url: '/host-admin/dr/remotes',
        headers: hostHeaders,
        payload: {
          name: 'unreachable-r2',
          type: 'r2',
          target_path: 'yesson/dr',
          bucket: 'nonexistent-bucket',
          endpoint: 'http://127.0.0.1:1',
          region: 'auto',
          encrypt_with_crypt: false,
          secrets: {
            access_key_id: 'BOGUS_AK_1234',
            secret_access_key: secretKey,
          },
        },
      });
      expect(createRes.statusCode, createRes.body).toBe(201);
      const remote = RcloneRemoteSummarySchema.parse(createRes.json());

      const testRes = await app.inject({
        method: 'POST',
        url: `/host-admin/dr/remotes/${remote.id}/test`,
        headers: hostHeaders,
        payload: {},
      });
      expect(testRes.statusCode, testRes.body).toBe(200);
      expect(testRes.body).not.toContain(secretKey);
      const tested = RcloneRemoteTestResponseSchema.parse(testRes.json());
      expect(tested.ok).toBe(false);

      // Direct unit check for ENOENT missing rclone binary
      const enoentRes = await runAsyncRcloneRemoteTest({
        remote,
        decryptedSecrets: { access_key_id: 'AK_1234', secret_access_key: secretKey },
        execFileAsync: async (file) => {
          throw makeEnoentError(file);
        },
      });
      expect(enoentRes.ok).toBe(false);
      expect(enoentRes.detail).toContain('rclone binary is unavailable');
      expect(enoentRes.detail).not.toContain(secretKey);
    } finally {
      await app.close();
    }

    // Static check: dr-manager.ts must not contain blocking sync exec/fs calls
    const drManagerSource = fs.readFileSync(
      path.resolve(import.meta.dirname, './modules/hosting/dr-manager.ts'),
      'utf8',
    );
    expect(drManagerSource).not.toMatch(/\bexecFileSync\b/);
    expect(drManagerSource).not.toMatch(/\breaddirSync\b/);
    expect(drManagerSource).not.toMatch(/\breadFileSync\b/);
  });

  it('BUG-037: reconciles LocalOnly + REQUIRE_AUTH=false in NODE_ENV=production without crash loop while keeping non-local production fail-closed', async () => {
    const localDataDir = path.join(tmpDir, 'local-only-prod');
    const localBlobDir = path.join(localDataDir, 'blobs');
    fs.mkdirSync(localBlobDir, { recursive: true });

    // 1. LocalOnly + loopback + REQUIRE_AUTH=false in production MUST succeed cleanly
    const localProdCfg = loadConfig({
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      YESSON_LOCAL_ONLY: 'true',
      YESSON_SECURITY_PRESET: 'local_only',
      REQUIRE_AUTH: 'false',
      AUTH_SECRET: TEST_AUTH_SECRET,
      YESSON_DATA_DIR: localDataDir,
      BLOB_STORE_LOCAL_DIR: localBlobDir,
    });
    expect(localProdCfg.nodeEnv).toBe('production');
    expect(localProdCfg.localOnly).toBe(true);
    expect(localProdCfg.requireAuth).toBe(false);
    expect(localProdCfg.allowActorSpoofing).toBe(false);

    const localProdApp = await buildServer({
      config: {
        ...localProdCfg,
        port: 0,
        databaseUrl: undefined,
        valkeyUrl: undefined,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: localBlobDir }),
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
      const healthRes = await localProdApp.inject({
        method: 'GET',
        url: '/health',
        headers: { host: '127.0.0.1:3001' },
      });
      expect(healthRes.statusCode).toBe(200);

      // Architecture-enforced local_only guard still blocks proxy headers and /v1/*
      const proxiedRes = await localProdApp.inject({
        method: 'GET',
        url: '/health',
        headers: { host: '127.0.0.1:3001', 'x-forwarded-for': '203.0.113.5' },
      });
      expect(proxiedRes.statusCode).toBe(403);

      const v1Res = await localProdApp.inject({
        method: 'GET',
        url: '/v1/meta',
        headers: { host: '127.0.0.1:3001' },
      });
      expect(v1Res.statusCode).toBe(403);
    } finally {
      await localProdApp.close();
    }

    // 2. Non-local-only production with REQUIRE_AUTH=false MUST STILL fail closed!
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        YESSON_LOCAL_ONLY: 'false',
        REQUIRE_AUTH: 'false',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/REQUIRE_AUTH=false is forbidden when NODE_ENV=production/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        HOST: '0.0.0.0',
        YESSON_LOCAL_ONLY: 'true',
        REQUIRE_AUTH: 'false',
        AUTH_SECRET: TEST_AUTH_SECRET,
      }),
    ).toThrow(/Local-only mode refuses to boot on non-loopback HOST/);
  });
});
