import crypto from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HostUpdatesCheckResponseSchema } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { type Kysely, type Migration, sql } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildServer } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { listPendingMigrations, runMigrations, runSafeAutoMigration } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import type { AsyncExecFileFn } from './modules/hosting/dr-executors.js';

const BASE_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm20b-02-auto-migrate-updates-auth-secret-32bytes';
const TEST_HOST_ADMIN_TOKEN = 'yesson-pm20b-02-host-admin-token-high-entropy-32bytes';

function buildDatabaseUrlForDbName(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
}

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

describe('P-M20B-02: Fail-Closed Pre-Migration Backup AUTO_MIGRATE & /host-admin/updates/check', () => {
  const tempDbName = `yesson_pm20b02_${crypto.randomBytes(4).toString('hex')}`;
  const tempDbUrl = buildDatabaseUrlForDbName(BASE_DATABASE_URL, tempDbName);

  let tmpRoot: string;
  let adminClient: pg.Client;
  let devDb: Kysely<Database>;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm20b02-'));
    await runMigrations(BASE_DATABASE_URL);
    devDb = createDatabase(BASE_DATABASE_URL);

    // Provision an isolated empty PostgreSQL database so migration tests never pollute yesson_dev
    adminClient = new pg.Client({ connectionString: BASE_DATABASE_URL });
    await adminClient.connect();
    await adminClient.query(`CREATE DATABASE "${tempDbName}"`);
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await devDb.deleteFrom('user').where('id', '=', userId).execute();
    }
    await devDb.destroy();

    if (adminClient) {
      await adminClient
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [tempDbName],
        )
        .catch(() => {});
      await adminClient.query(`DROP DATABASE IF EXISTS "${tempDbName}"`).catch(() => {});
      await adminClient.end().catch(() => {});
    }
    if (tmpRoot) {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('1. Parses AUTO_MIGRATE and AUTO_MIGRATE_BACKUP config defaults and overrides cleanly', () => {
    const defaults = loadConfig({
      NODE_ENV: 'test',
      AUTH_SECRET: TEST_AUTH_SECRET,
    });
    expect(defaults.autoMigrate).toBe(false);
    expect(defaults.autoMigrateBackup).toBe(true);

    const enabled = loadConfig({
      NODE_ENV: 'test',
      AUTH_SECRET: TEST_AUTH_SECRET,
      AUTO_MIGRATE: 'true',
      AUTO_MIGRATE_BACKUP: 'true',
    });
    expect(enabled.autoMigrate).toBe(true);
    expect(enabled.autoMigrateBackup).toBe(true);

    const backupDisabled = loadConfig({
      NODE_ENV: 'test',
      AUTH_SECRET: TEST_AUTH_SECRET,
      AUTO_MIGRATE: 'true',
      AUTO_MIGRATE_BACKUP: 'false',
    });
    expect(backupDisabled.autoMigrate).toBe(true);
    expect(backupDisabled.autoMigrateBackup).toBe(false);
  });

  it('2. Skips backup on an empty fresh DB, fails closed on pg_dump failure/empty output, creates valid dump + .sha256 before migrating, and serializes concurrent boots', async () => {
    const backupRoot = path.join(tmpRoot, 'auto-migrate-backups');
    const eventOrder: string[] = [];

    const m1: Migration = {
      async up(db) {
        eventOrder.push('migrate:0001');
        await sql`CREATE TABLE pm20b02_initial (id text primary key)`.execute(db);
      },
      async down(db) {
        await sql`DROP TABLE IF EXISTS pm20b02_initial`.execute(db);
      },
    };
    const m2: Migration = {
      async up(db) {
        eventOrder.push('migrate:0002');
        await sql`CREATE TABLE pm20b02_second (id text primary key)`.execute(db);
      },
      async down(db) {
        await sql`DROP TABLE IF EXISTS pm20b02_second`.execute(db);
      },
    };
    const m3: Migration = {
      async up(db) {
        eventOrder.push('migrate:0003');
        await sql`CREATE TABLE pm20b02_third (id text primary key)`.execute(db);
      },
      async down(db) {
        await sql`DROP TABLE IF EXISTS pm20b02_third`.execute(db);
      },
    };

    // (a) Empty fresh DB: kysely_migration does NOT exist -> backup is skipped, migration 0001 applies
    const initialCheck = await listPendingMigrations(tempDbUrl, {
      migrationsOverride: { '0001_init': m1 },
    });
    expect(initialCheck.schemaInitialized).toBe(false);
    expect(initialCheck.pending).toEqual(['0001_init']);

    const freshExecSpy = vi.fn<AsyncExecFileFn>();
    const freshRes = await runSafeAutoMigration({
      databaseUrl: tempDbUrl,
      backupRoot,
      appVersion: '2.1.0',
      requireBackup: true,
      execFileAsync: freshExecSpy,
      migrationsOverride: { '0001_init': m1 },
    });
    expect(freshRes.schemaWasInitialized).toBe(false);
    expect(freshRes.backupCreated).toBe(false);
    expect(freshRes.backupPath).toBeNull();
    expect(freshRes.appliedMigrations).toEqual(['0001_init']);
    expect(freshExecSpy).not.toHaveBeenCalled();

    // (b) Initialized DB with pending migration 0002: pg_dump error -> FAILS CLOSED with zero schema mutation
    const failingExec: AsyncExecFileFn = async (_file, args) => {
      const fIdx = args.indexOf('-f');
      if (fIdx >= 0 && args[fIdx + 1]) {
        fs.writeFileSync(args[fIdx + 1]!, 'partial-corrupt-dump', 'utf8');
      }
      const err = new Error('pg_dump: connection refused') as Error & { stderr?: string };
      err.stderr = 'pg_dump: error: simulated failure';
      throw err;
    };

    await expect(
      runSafeAutoMigration({
        databaseUrl: tempDbUrl,
        backupRoot,
        appVersion: '2.1.0',
        requireBackup: true,
        execFileAsync: failingExec,
        migrationsOverride: { '0001_init': m1, '0002_second': m2 },
      }),
    ).rejects.toThrow(/fail-closed abort.*pg_dump failed/i);

    // Verify 0002 was NOT applied and partial dump was cleaned up
    const afterFailPending = await listPendingMigrations(tempDbUrl, {
      migrationsOverride: { '0001_init': m1, '0002_second': m2 },
    });
    expect(afterFailPending.schemaInitialized).toBe(true);
    expect(afterFailPending.pending).toEqual(['0002_second']);
    expect(fs.readdirSync(backupRoot)).toEqual([]);

    // (c) Empty 0-byte pg_dump output -> ALSO FAILS CLOSED with zero schema mutation
    const emptyOutputExec: AsyncExecFileFn = async (_file, args) => {
      const fIdx = args.indexOf('-f');
      if (fIdx >= 0 && args[fIdx + 1]) {
        fs.writeFileSync(args[fIdx + 1]!, Buffer.alloc(0));
      }
      return { stdout: '', stderr: '' };
    };

    await expect(
      runSafeAutoMigration({
        databaseUrl: tempDbUrl,
        backupRoot,
        appVersion: '2.1.0',
        requireBackup: true,
        execFileAsync: emptyOutputExec,
        migrationsOverride: { '0001_init': m1, '0002_second': m2 },
      }),
    ).rejects.toThrow(/empty or missing dump file/i);

    const afterEmptyPending = await listPendingMigrations(tempDbUrl, {
      migrationsOverride: { '0001_init': m1, '0002_second': m2 },
    });
    expect(afterEmptyPending.pending).toEqual(['0002_second']);
    expect(fs.readdirSync(backupRoot)).toEqual([]);

    // (d) Valid pg_dump -> creates dump + .sha256 strictly BEFORE applying migration 0002
    const dumpPayload = Buffer.from('PGDMP-yesson-pm20b02-valid-custom-archive-bytes');
    const expectedSha = crypto.createHash('sha256').update(dumpPayload).digest('hex');
    const capturedCalls: Array<{
      file: string;
      args: readonly string[];
      env?: NodeJS.ProcessEnv;
    }> = [];

    const validExec: AsyncExecFileFn = async (file, args, opts) => {
      eventOrder.push('pg_dump:0002');
      capturedCalls.push({ file, args, ...(opts.env ? { env: opts.env } : {}) });
      const fIdx = args.indexOf('-f');
      fs.writeFileSync(args[fIdx + 1]!, dumpPayload);
      return { stdout: '', stderr: '' };
    };

    const fixedNow = new Date('2026-12-30T15:04:05.007Z');
    const migratedRes = await runSafeAutoMigration({
      databaseUrl: tempDbUrl,
      backupRoot,
      appVersion: 'v2.1.0',
      requireBackup: true,
      execFileAsync: validExec,
      migrationsOverride: { '0001_init': m1, '0002_second': m2 },
      now: () => fixedNow,
    });

    expect(migratedRes.schemaWasInitialized).toBe(true);
    expect(migratedRes.pendingCount).toBe(1);
    expect(migratedRes.appliedMigrations).toEqual(['0002_second']);
    expect(migratedRes.backupCreated).toBe(true);
    expect(migratedRes.backupSha256).toBe(expectedSha);
    expect(migratedRes.backupPath).toBe(
      path.join(backupRoot, 'pre-migrate-20261230-150405-007-v2.1.0.dump'),
    );
    expect(migratedRes.checksumPath).toBe(`${migratedRes.backupPath}.sha256`);

    // Verify dump & .sha256 contents on disk
    expect(fs.readFileSync(migratedRes.backupPath!)).toEqual(dumpPayload);
    expect(fs.readFileSync(migratedRes.checksumPath!, 'utf8').trim()).toBe(
      `${expectedSha}  pre-migrate-20261230-150405-007-v2.1.0.dump`,
    );

    // Verify pg_dump flags & password passed strictly via PGPASSWORD env (never argv)
    expect(capturedCalls).toHaveLength(1);
    expect(capturedCalls[0]!.file).toBe('pg_dump');
    expect(capturedCalls[0]!.args.slice(0, 6)).toEqual([
      '-Fc',
      '-Z',
      '9',
      '--no-owner',
      '--no-privileges',
      '-f',
    ]);
    expect(capturedCalls[0]!.args.join(' ')).not.toContain('yesson_dev_password_change_me');
    expect(capturedCalls[0]!.env?.['PGDATABASE']).toBe(tempDbName);

    // Verify ordering: pg_dump ran strictly BEFORE migration 0002
    expect(eventOrder.indexOf('pg_dump:0002')).toBeGreaterThan(-1);
    expect(eventOrder.indexOf('migrate:0002')).toBeGreaterThan(eventOrder.indexOf('pg_dump:0002'));

    // (e) Re-run when 0 migrations pending -> skips pg_dump completely
    const noopSpy = vi.fn<AsyncExecFileFn>();
    const noopRes = await runSafeAutoMigration({
      databaseUrl: tempDbUrl,
      backupRoot,
      appVersion: 'v2.1.0',
      requireBackup: true,
      execFileAsync: noopSpy,
      migrationsOverride: { '0001_init': m1, '0002_second': m2 },
    });
    expect(noopRes.pendingCount).toBe(0);
    expect(noopRes.appliedMigrations).toEqual([]);
    expect(noopRes.backupCreated).toBe(false);
    expect(noopSpy).not.toHaveBeenCalled();

    // (f) Concurrent container boots serialized via PostgreSQL session advisory lock
    let concurrentDumpCalls = 0;
    const slowDumpExec: AsyncExecFileFn = async (_file, args) => {
      concurrentDumpCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      const fIdx = args.indexOf('-f');
      fs.writeFileSync(args[fIdx + 1]!, dumpPayload);
      return { stdout: '', stderr: '' };
    };

    const [bootA, bootB] = await Promise.all([
      runSafeAutoMigration({
        databaseUrl: tempDbUrl,
        backupRoot,
        appVersion: '2.1.1',
        requireBackup: true,
        execFileAsync: slowDumpExec,
        migrationsOverride: { '0001_init': m1, '0002_second': m2, '0003_third': m3 },
      }),
      runSafeAutoMigration({
        databaseUrl: tempDbUrl,
        backupRoot,
        appVersion: '2.1.1',
        requireBackup: true,
        execFileAsync: slowDumpExec,
        migrationsOverride: { '0001_init': m1, '0002_second': m2, '0003_third': m3 },
      }),
    ]);

    expect(concurrentDumpCalls).toBe(1);
    const appliedCounts = [bootA.appliedMigrations.length, bootB.appliedMigrations.length].sort();
    expect(appliedCounts).toEqual([0, 1]);
  });

  it('3. Enforces host_admin trust boundary and Local-only zero-egress on GET /host-admin/updates/check', async () => {
    const blobDir = path.join(tmpRoot, 'blobs');
    const dataDir = path.join(tmpRoot, 'data');
    fs.mkdirSync(blobDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: blobDir });
    const authAdapter = new BetterAuthAdapter({
      db: devDb,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'https://notes.example.com',
    });

    let mockLatestTag = 'v2.2.0';
    const updatesFetchSpy = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          tag_name: mockLatestTag,
          html_url: `https://github.com/patthecat2x3/Yesson/releases/tag/${mockLatestTag}`,
          body: 'Multi-arch Docker & Easy Installer release',
          published_at: '2026-12-30T12:00:00Z',
          draft: false,
          prerelease: false,
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    });

    const hostApp: FastifyInstance = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '2.1.0',
        host: '0.0.0.0',
        port: 3001,
        databaseUrl: BASE_DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'https://notes.example.com',
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminAllowLoopback: false,
        hostAdminLoopbackOnly: false,
        localDataDir: dataDir,
        blobStoreLocalDir: blobDir,
        backupRoot: path.join(tmpRoot, 'host-backups'),
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      hosting: {
        updatesFetchFn: updatesFetchSpy,
      },
    });
    await hostApp.ready();

    try {
      // Anonymous request -> 401
      const anonRes = await hostApp.inject({
        method: 'GET',
        url: '/host-admin/updates/check',
      });
      expect(anonRes.statusCode).toBe(401);

      // Workspace user session cookie -> 403 (machine-level host_admin trust boundary)
      const email = `pm20b02-owner-${Date.now()}@yesson.test`;
      const signUpRes = await hostApp.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email, password: 'StrongPassword123!', name: 'Owner' },
      });
      expect(signUpRes.statusCode).toBe(201);
      const signUpBody = signUpRes.json() as { user: { id: string } };
      createdUserIds.push(signUpBody.user.id);
      const cookie = extractCookieHeader(signUpRes.headers['set-cookie']);

      const cookieRes = await hostApp.inject({
        method: 'GET',
        url: '/host-admin/updates/check',
        headers: { cookie },
      });
      expect(cookieRes.statusCode).toBe(403);
      expect(updatesFetchSpy).not.toHaveBeenCalled();

      // Valid HOST_ADMIN_TOKEN with newer tag v2.2.0 -> update_available
      const updateRes = await hostApp.inject({
        method: 'GET',
        url: '/host-admin/updates/check',
        headers: { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN },
      });
      expect(updateRes.statusCode, updateRes.body).toBe(200);
      const parsedUpdate = HostUpdatesCheckResponseSchema.parse(updateRes.json());
      expect(parsedUpdate.status).toBe('update_available');
      expect(parsedUpdate.current_version).toBe('2.1.0');
      expect(parsedUpdate.latest_version).toBe('2.2.0');
      expect(parsedUpdate.latest_tag).toBe('v2.2.0');
      expect(parsedUpdate.update_available).toBe(true);
      expect(parsedUpdate.release_url).toBe(
        'https://github.com/patthecat2x3/Yesson/releases/tag/v2.2.0',
      );
      expect(updatesFetchSpy).toHaveBeenCalledTimes(1);

      // Matching tag v2.1.0 -> up_to_date
      mockLatestTag = 'v2.1.0';
      const currentRes = await hostApp.inject({
        method: 'GET',
        url: '/host-admin/updates/check',
        headers: { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN },
      });
      expect(currentRes.statusCode).toBe(200);
      const parsedCurrent = HostUpdatesCheckResponseSchema.parse(currentRes.json());
      expect(parsedCurrent.status).toBe('up_to_date');
      expect(parsedCurrent.update_available).toBe(false);
    } finally {
      await hostApp.close();
    }

    // Local-only mode: MUST make ZERO outbound network calls
    const localOnlyFetchSpy = vi.fn<typeof fetch>(async () => {
      throw new Error('Outbound network call must never execute in Local-only mode');
    });

    const localOnlyApp = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '2.1.0',
        host: '127.0.0.1',
        port: 3001,
        localOnly: true,
        securityPreset: 'local_only',
        databaseUrl: undefined,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://127.0.0.1:3001',
        hostAdminToken: TEST_HOST_ADMIN_TOKEN,
        hostAdminAllowLoopback: false,
        hostAdminLoopbackOnly: true,
        localDataDir: path.join(tmpRoot, 'local-only-data'),
        blobStoreLocalDir: blobDir,
        backupRoot: path.join(tmpRoot, 'local-only-backups'),
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore,
      hosting: {
        updatesFetchFn: localOnlyFetchSpy,
      },
    });
    await localOnlyApp.ready();

    try {
      const localRes = await localOnlyApp.inject({
        method: 'GET',
        url: '/host-admin/updates/check',
        headers: {
          host: '127.0.0.1:3001',
          'x-host-admin-token': TEST_HOST_ADMIN_TOKEN,
        },
      });
      expect(localRes.statusCode, localRes.body).toBe(200);
      const parsedLocal = HostUpdatesCheckResponseSchema.parse(localRes.json());
      expect(parsedLocal.status).toBe('disabled_local_only');
      expect(parsedLocal.update_available).toBe(false);
      expect(parsedLocal.latest_tag).toBeNull();
      expect(parsedLocal.outbound_disabled_reason).toContain('local_only');
      expect(localOnlyFetchSpy).toHaveBeenCalledTimes(0);
    } finally {
      await localOnlyApp.close();
    }
  });
});
