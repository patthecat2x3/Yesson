import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  HostDrConfigResponseSchema,
  HostModeSwitchExecuteResponseSchema,
  HostModeSwitchPlanResponseSchema,
  HostRestoreDrillReportSchema,
  HostStatusResponseSchema,
  RcloneRemoteSummarySchema,
  RcloneRemoteTestResponseSchema,
  StorageCutoverResponseSchema,
  StorageMigrationJobSchema,
  StorageMigrationListResponseSchema,
  type StorageTargetConfig,
} from '@yesson/contracts';
import {
  BlobNotFoundError,
  LocalFsBlobStore,
  buildContentAddressedKey,
  bytesToStream,
  hashBytesSha256,
  streamToBytes,
  type BlobMeta,
  type BlobStore,
} from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_AUTH_SECRET = 'yesson-p-m17-02-auth-secret-minimum-32-bytes-len';
const TEST_HOST_ADMIN_TOKEN = 'yesson-p-m17-02-host-admin-token-32bytes-minimum!';

function createMockS3Store(_bucket: string, corruptOnRead = false) {
  const objects = new Map<string, { bytes: Uint8Array; meta: BlobMeta }>();

  const store: BlobStore = {
    async put(key, body, meta) {
      const bytes = await streamToBytes(body);
      objects.set(key, { bytes, meta });
    },
    async head(key) {
      return objects.get(key)?.meta ?? null;
    },
    async get(key) {
      const obj = objects.get(key);
      if (!obj) {
        throw new BlobNotFoundError(key);
      }
      const returnedBytes = corruptOnRead
        ? new TextEncoder().encode('CORRUPTED-S3-READBACK-PAYLOAD')
        : obj.bytes;
      return bytesToStream(returnedBytes);
    },
    async delete(key) {
      objects.delete(key);
    },
    async *list(prefix) {
      for (const key of Array.from(objects.keys()).sort()) {
        if (key.startsWith(prefix)) {
          yield key;
        }
      }
    },
  };

  return { store, objects };
}

describe('P-M17-02: Visual Storage Migration, rclone DR, 5-Gate Restore Drill & Host Mode Switcher', () => {
  let tmpRoot: string;
  let blobDir: string;
  let backupRoot: string;
  let app: FastifyInstance;
  let localStore: LocalFsBlobStore;
  const healthyS3 = createMockS3Store('yesson-prod-blobs', false);
  const corruptS3 = createMockS3Store('yesson-corrupt-blobs', true);
  const seededBlobs: Array<{ key: string; sha256: string; content: string }> = [];

  const hostHeaders = { 'x-host-admin-token': TEST_HOST_ADMIN_TOKEN };

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'yesson-p-m17-02-'));
    blobDir = path.join(tmpRoot, 'blobs');
    backupRoot = path.join(tmpRoot, 'backups');
    fs.mkdirSync(blobDir, { recursive: true });
    localStore = new LocalFsBlobStore({ rootDir: blobDir });

    const fixtures = [
      { content: 'alpha-doc-attachment-payload-001', type: 'text/plain', name: 'alpha.txt' },
      { content: 'beta-image-binary-payload-002', type: 'image/png', name: 'beta.png' },
      { content: 'gamma-pdf-export-payload-003', type: 'application/pdf', name: 'gamma.pdf' },
    ];
    for (const item of fixtures) {
      const bytes = new TextEncoder().encode(item.content);
      const sha256 = hashBytesSha256(bytes);
      const key = buildContentAddressedKey(sha256);
      await localStore.put(key, bytesToStream(bytes), {
        contentType: item.type,
        contentLength: bytes.byteLength,
        sha256,
        originalFilename: item.name,
      });
      seededBlobs.push({ key, sha256, content: item.content });
    }

    const blobStoreFactory = (target: StorageTargetConfig): BlobStore => {
      if (target.driver === 'local-fs') {
        return new LocalFsBlobStore({ rootDir: target.root_dir });
      }
      if (target.driver === 's3') {
        if (target.bucket === 'yesson-corrupt-blobs') {
          return corruptS3.store;
        }
        return healthyS3.store;
      }
      throw new Error(`Unexpected test driver: ${target.driver}`);
    };

    app = await buildServer({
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
        storageDriver: 'local-fs',
        localDataDir: tmpRoot,
        blobStoreLocalDir: blobDir,
        backupRoot,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      blobStore: localStore,
      hosting: {
        backupRoot,
        blobStoreFactory,
        rcloneRemoteTester: async ({ remote }) => ({
          ok: true,
          detail: `Mock rclone remote check passed for ${remote.redacted_target}`,
          commandPreview: `rclone sync <snapshot-dir> ${remote.encrypt_with_crypt ? `${remote.name}-crypt` : remote.name}:${remote.target_path.replace(/^\/+/, '')}/snapshots/<ts> --checksum --config [REDACTED]`,
        }),
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it('enforces ADR-0009 trust boundary (401 anonymous, 403 workspace cookie) on new P-M17-02 routes', async () => {
    const endpoints: Array<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string }> = [
      { method: 'GET', url: '/host-admin/storage/migrations' },
      { method: 'POST', url: '/host-admin/storage/migrations' },
      { method: 'POST', url: '/host-admin/storage/cutover' },
      { method: 'GET', url: '/host-admin/dr/config' },
      { method: 'PUT', url: '/host-admin/dr/config' },
      { method: 'POST', url: '/host-admin/dr/remotes' },
      { method: 'POST', url: '/host-admin/dr/restore-drill' },
      { method: 'POST', url: '/host-admin/mode-switch/plan' },
      { method: 'POST', url: '/host-admin/mode-switch/execute' },
    ];

    for (const ep of endpoints) {
      const anon = await app.inject({
        method: ep.method,
        url: ep.url,
        ...(ep.method === 'POST' || ep.method === 'PUT' ? { payload: {} } : {}),
      });
      expect(anon.statusCode, `Expected 401 anonymous on ${ep.method} ${ep.url}`).toBe(401);

      const cookieRes = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { cookie: 'better-auth.session_token=workspace-owner-cookie' },
        ...(ep.method === 'POST' || ep.method === 'PUT' ? { payload: {} } : {}),
      });
      expect(cookieRes.statusCode, `Expected 403 workspace cookie on ${ep.method} ${ep.url}`).toBe(
        403,
      );
    }
  });

  it('refuses live migration without --verify, blocks cutover on SHA-256 mismatch (409) & dry-run, and migrates local-fs -> s3 cleanly', async () => {
    // 1. Live migration with verify: false must be rejected with 400
    const noVerifyRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
      payload: {
        destination: { driver: 's3', bucket: 'yesson-prod-blobs', region: 'us-east-1' },
        dry_run: false,
        verify: false,
      },
    });
    expect(noVerifyRes.statusCode).toBe(400);

    // 2. Dry-run scan reports 3 blobs to transfer and blocks cutover with 409
    const dryRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
      payload: {
        destination: {
          driver: 's3',
          bucket: 'yesson-prod-blobs',
          region: 'us-east-1',
          access_key_id: 'AKIA_SUPER_SECRET_KEY',
          secret_access_key: 'SECRET_ACCESS_KEY_NEVER_LEAK',
        },
        dry_run: true,
        verify: true,
      },
    });
    expect(dryRes.statusCode, dryRes.body).toBe(201);
    expect(dryRes.body).not.toContain('AKIA_SUPER_SECRET_KEY');
    expect(dryRes.body).not.toContain('SECRET_ACCESS_KEY_NEVER_LEAK');
    const dryJob = StorageMigrationJobSchema.parse(dryRes.json());
    expect(dryJob.dry_run).toBe(true);
    expect(dryJob.total_scanned).toBe(3);
    expect(dryJob.migrated).toBe(3);
    expect(dryJob.verified).toBe(0);
    expect(dryJob.cutover_eligible).toBe(false);
    expect(healthyS3.objects.size).toBe(0);

    const dryCutover = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/cutover',
      headers: hostHeaders,
      payload: { job_id: dryJob.id, confirm_driver: 's3' },
    });
    expect(dryCutover.statusCode).toBe(409);

    // 3. Corrupt S3 readback triggers SHA-256 mismatch (failed > 0) and hard-locks cutover with 409
    const corruptRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
      payload: {
        destination: {
          driver: 's3',
          bucket: 'yesson-corrupt-blobs',
          region: 'us-east-1',
        },
        dry_run: false,
        verify: true,
      },
    });
    expect(corruptRes.statusCode, corruptRes.body).toBe(201);
    const corruptJob = StorageMigrationJobSchema.parse(corruptRes.json());
    expect(corruptJob.status).toBe('failed');
    expect(corruptJob.failed).toBe(3);
    expect(corruptJob.verified).toBe(0);
    expect(corruptJob.cutover_eligible).toBe(false);
    expect(corruptJob.failures[0]?.error).toContain('Destination SHA-256 verification failed');

    const refusedCutover = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/cutover',
      headers: hostHeaders,
      payload: { job_id: corruptJob.id, confirm_driver: 's3' },
    });
    expect(refusedCutover.statusCode).toBe(409);
    const refusedBody = refusedCutover.json() as { details?: { reason?: string; failed?: number } };
    expect(refusedBody.details?.reason).toBe('migration_verification_failed');
    expect(refusedBody.details?.failed).toBe(3);

    // Active driver must remain local-fs after refused cutover
    const statusBefore = HostStatusResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/host-admin/status', headers: hostHeaders })).json(),
    );
    expect(statusBefore.server.storage_driver).toBe('local-fs');

    // 4. Live async local-fs -> healthy s3 migration with mandatory --verify + polling + cutover
    const liveRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
      payload: {
        destination: {
          driver: 's3',
          bucket: 'yesson-prod-blobs',
          region: 'us-east-1',
          access_key_id: 'AKIA_PROD_SECRET_123',
          secret_access_key: 'PROD_S3_SECRET_456',
        },
        dry_run: false,
        verify: true,
        async: true,
      },
    });
    expect(liveRes.statusCode, liveRes.body).toBe(202);
    let polled = StorageMigrationJobSchema.parse(liveRes.json());
    for (let attempt = 0; attempt < 40 && polled.status === 'running'; attempt += 1) {
      await new Promise((r) => setTimeout(r, 25));
      const pollRes = await app.inject({
        method: 'GET',
        url: `/host-admin/storage/migrations/${polled.id}`,
        headers: hostHeaders,
      });
      expect(pollRes.statusCode).toBe(200);
      polled = StorageMigrationJobSchema.parse(pollRes.json());
    }
    expect(polled.status).toBe('completed');
    expect(polled.failed).toBe(0);
    expect(polled.migrated).toBe(3);
    expect(polled.verified).toBe(3);
    expect(polled.percent).toBe(100);
    expect(polled.cutover_eligible).toBe(true);

    // Verify migrated S3 bytes match source
    for (const item of seededBlobs) {
      const bytes = await streamToBytes(await healthyS3.store.get(item.key));
      expect(new TextDecoder().decode(bytes)).toBe(item.content);
    }

    // Cutover succeeds and persists encrypted storage config without leaking secrets
    const cutoverRes = await app.inject({
      method: 'POST',
      url: '/host-admin/storage/cutover',
      headers: hostHeaders,
      payload: { job_id: polled.id, confirm_driver: 's3' },
    });
    expect(cutoverRes.statusCode, cutoverRes.body).toBe(200);
    expect(cutoverRes.body).not.toContain('AKIA_PROD_SECRET_123');
    expect(cutoverRes.body).not.toContain('PROD_S3_SECRET_456');
    const cutover = StorageCutoverResponseSchema.parse(cutoverRes.json());
    expect(cutover.previous_driver).toBe('local-fs');
    expect(cutover.active_storage.driver).toBe('s3');
    expect(cutover.verified_blob_count).toBe(3);

    // Persisted file on disk must encrypt secrets (zero plaintext)
    const rawStorageFile = fs.readFileSync(path.join(tmpRoot, 'host-storage-config.json'), 'utf8');
    expect(rawStorageFile).not.toContain('AKIA_PROD_SECRET_123');
    expect(rawStorageFile).not.toContain('PROD_S3_SECRET_456');

    const statusAfter = HostStatusResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/host-admin/status', headers: hostHeaders })).json(),
    );
    expect(statusAfter.server.storage_driver).toBe('s3');

    const listRes = await app.inject({
      method: 'GET',
      url: '/host-admin/storage/migrations',
      headers: hostHeaders,
    });
    expect(listRes.statusCode).toBe(200);
    const listed = StorageMigrationListResponseSchema.parse(listRes.json());
    expect(listed.active_storage.driver).toBe('s3');
    expect(listed.results.length).toBeGreaterThanOrEqual(3);
  });

  it('encrypts & redacts Tier-3 rclone remote secrets, persists backup/mirror schedule, and runs 5-gate restore drills (PASS + tamper FAIL)', async () => {
    const secretAk = 'RCLONE_AK_SUPER_SENSITIVE_999';
    const secretSk = 'RCLONE_SK_SUPER_SENSITIVE_888';
    const cryptPw = 'RCLONE_CRYPT_PASSPHRASE_777';

    // Save remote
    const saveRemoteRes = await app.inject({
      method: 'POST',
      url: '/host-admin/dr/remotes',
      headers: hostHeaders,
      payload: {
        name: 'nightly-r2',
        type: 'r2',
        target_path: 'yesson/prod',
        bucket: 'yesson-dr-bucket',
        endpoint: 'https://account.r2.cloudflarestorage.com',
        region: 'auto',
        encrypt_with_crypt: true,
        secrets: {
          access_key_id: secretAk,
          secret_access_key: secretSk,
          crypt_password: cryptPw,
        },
      },
    });
    expect(saveRemoteRes.statusCode, saveRemoteRes.body).toBe(201);
    expect(saveRemoteRes.body).not.toContain(secretAk);
    expect(saveRemoteRes.body).not.toContain(secretSk);
    expect(saveRemoteRes.body).not.toContain(cryptPw);
    const savedRemote = RcloneRemoteSummarySchema.parse(saveRemoteRes.json());
    expect(savedRemote.has_secrets).toBe(true);
    expect(savedRemote.secret_keys_configured).toEqual([
      'access_key_id',
      'crypt_password',
      'secret_access_key',
    ]);

    // Persisted DR config on disk must NEVER store plaintext secrets
    const rawDrFile = fs.readFileSync(path.join(tmpRoot, 'host-dr-config.json'), 'utf8');
    expect(rawDrFile).not.toContain(secretAk);
    expect(rawDrFile).not.toContain(secretSk);
    expect(rawDrFile).not.toContain(cryptPw);

    // Test remote connectivity
    const testRemoteRes = await app.inject({
      method: 'POST',
      url: `/host-admin/dr/remotes/${savedRemote.id}/test`,
      headers: hostHeaders,
      payload: {},
    });
    expect(testRemoteRes.statusCode, testRemoteRes.body).toBe(200);
    expect(testRemoteRes.body).not.toContain(secretSk);
    const tested = RcloneRemoteTestResponseSchema.parse(testRemoteRes.json());
    expect(tested.ok).toBe(true);
    expect(tested.command_preview).toContain('nightly-r2-crypt:yesson/prod');

    // Update backup + Obsidian mirror schedule
    const schedRes = await app.inject({
      method: 'PUT',
      url: '/host-admin/dr/config',
      headers: hostHeaders,
      payload: {
        nightly_backup_enabled: true,
        nightly_backup_cron: '15 3 * * *',
        retention_days: 45,
        rclone_sync_enabled: true,
        rclone_remote_id: savedRemote.id,
        obsidian_mirror_enabled: true,
        obsidian_mirror_cron: '45 3 * * *',
        obsidian_mirror_workspace_id: 'ws-main',
        obsidian_mirror_out_dir: '/data/obsidian-vault',
      },
    });
    expect(schedRes.statusCode, schedRes.body).toBe(200);

    const cfgRes = await app.inject({
      method: 'GET',
      url: '/host-admin/dr/config',
      headers: hostHeaders,
    });
    expect(cfgRes.statusCode).toBe(200);
    expect(cfgRes.body).not.toContain(secretSk);
    const drConfig = HostDrConfigResponseSchema.parse(cfgRes.json());
    expect(drConfig.schedule.nightly_backup_cron).toBe('15 3 * * *');
    expect(drConfig.schedule.obsidian_mirror_enabled).toBe(true);
    expect(drConfig.schedule.rclone_remote_id).toBe(savedRemote.id);

    // Create a real backup snapshot (copies seeded local blobs into snapshotDir/blobs)
    const backupRes = await app.inject({
      method: 'POST',
      url: '/host-admin/backups',
      headers: hostHeaders,
      payload: { kind: 'full', label: 'dr-drill-test', include_blobs: true },
    });
    expect(backupRes.statusCode).toBe(201);
    const snapshotId = (backupRes.json() as { snapshot: { id: string } }).snapshot.id;

    // Run 5-gate restore drill -> 5/5 PASS with 3 verified content-addressed blobs
    const passDrillRes = await app.inject({
      method: 'POST',
      url: '/host-admin/dr/restore-drill',
      headers: hostHeaders,
      payload: { backup_id: snapshotId },
    });
    expect(passDrillRes.statusCode, passDrillRes.body).toBe(201);
    const passReport = HostRestoreDrillReportSchema.parse(passDrillRes.json());
    expect(passReport.status).toBe('pass');
    expect(passReport.verified_blobs).toBe(3);
    expect(passReport.gates).toHaveLength(5);
    expect(passReport.gates.every((g) => g.status === 'pass')).toBe(true);

    // Tamper one blob inside snapshotDir/blobs -> Gate 4 (blob_integrity) MUST fail!
    const firstBlob = seededBlobs[0]!;
    const tamperedBlobPath = path.join(backupRoot, snapshotId, 'blobs', firstBlob.key);
    fs.writeFileSync(tamperedBlobPath, 'TAMPERED-BLOB-DATA', 'utf8');

    const failDrillRes = await app.inject({
      method: 'POST',
      url: '/host-admin/dr/restore-drill',
      headers: hostHeaders,
      payload: { backup_id: snapshotId },
    });
    expect(failDrillRes.statusCode, failDrillRes.body).toBe(201);
    const failReport = HostRestoreDrillReportSchema.parse(failDrillRes.json());
    expect(failReport.status).toBe('fail');
    const gate4 = failReport.gates.find((g) => g.id === 'blob_integrity');
    expect(gate4?.status).toBe('fail');
    expect(failReport.errors.some((e) => e.includes('Corrupted blob'))).toBe(true);

    // Delete remote cleanly
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/host-admin/dr/remotes/${savedRemote.id}`,
      headers: hostHeaders,
    });
    expect(delRes.statusCode).toBe(200);
  });

  it('plans and executes verified Offline -> Local Host -> NAS/VPS mode switches and rejects tampered snapshots (409)', async () => {
    const planRes = await app.inject({
      method: 'POST',
      url: '/host-admin/mode-switch/plan',
      headers: hostHeaders,
      payload: {
        source_mode: 'offline_local_only',
        target_mode: 'nas_server',
        target_origin: 'https://yesson.home.arpa',
        target_storage_driver: 's3',
        target_storage_uri:
          's3://yesson-blobs?endpoint=http://seaweedfs:8333&secretAccessKey=HIDE_ME',
        include_blobs: true,
      },
    });
    expect(planRes.statusCode, planRes.body).toBe(201);
    expect(planRes.body).not.toContain('HIDE_ME');
    const plan = HostModeSwitchPlanResponseSchema.parse(planRes.json());
    expect(plan.ready_to_execute).toBe(true);
    expect(plan.transfer_snapshot.verified).toBe(true);
    expect(plan.security_changes.length).toBeGreaterThanOrEqual(2);
    expect(plan.env_template_redacted).toContain('YESSON_LOCAL_ONLY=false');
    expect(plan.env_template_redacted).toContain('REQUIRE_AUTH=true');

    const execRes = await app.inject({
      method: 'POST',
      url: '/host-admin/mode-switch/execute',
      headers: hostHeaders,
      payload: {
        backup_id: plan.transfer_snapshot.id,
        source_mode: 'offline_local_only',
        target_mode: 'nas_server',
        target_origin: 'https://yesson.home.arpa',
      },
    });
    expect(execRes.statusCode, execRes.body).toBe(200);
    const executed = HostModeSwitchExecuteResponseSchema.parse(execRes.json());
    expect(executed.verified_backup_id).toBe(plan.transfer_snapshot.id);
    expect(executed.verified_blob_count).toBe(3);
    expect(executed.post_switch_health_url).toBe('/health');

    // Tamper the snapshot manifest payload -> execute MUST fail with 409 Conflict
    const payloadFile = path.join(backupRoot, plan.transfer_snapshot.id, 'snapshot-metadata.json');
    fs.appendFileSync(payloadFile, '\n// tampered', 'utf8');

    const tamperedExec = await app.inject({
      method: 'POST',
      url: '/host-admin/mode-switch/execute',
      headers: hostHeaders,
      payload: {
        backup_id: plan.transfer_snapshot.id,
        source_mode: 'offline_local_only',
        target_mode: 'nas_server',
      },
    });
    expect(tamperedExec.statusCode).toBe(409);
  });
});
