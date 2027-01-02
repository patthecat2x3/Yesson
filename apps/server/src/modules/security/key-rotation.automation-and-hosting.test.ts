import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createUuidV7,
  UpsertGDriveConfigRequestSchema,
  UpsertRcloneRemoteRequestSchema,
} from '@yesson/contracts';
import { type Kysely } from 'kysely';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../cli.js';
import { loadConfig } from '../../config.js';
import { createDatabase } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import type { Database } from '../../db/types.js';
import { HostDrManager } from '../hosting/dr-manager.js';
import { HostGDriveManager } from '../hosting/gdrive-manager.js';
import { rotateHostSecretFiles } from '../hosting/secret-rotation.js';
import { HostStorageMigrationManager } from '../hosting/storage-migration.js';
import { createCryptoKeyring, type CryptoKeyring } from './crypto-keyring.js';
import { rotateStoredSecrets } from './key-rotation.js';

const ADMIN_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const authSecret = 'host-key-rotation-test-auth-secret-32-bytes';
const k1 = crypto.randomBytes(32);
const k2 = crypto.randomBytes(32);
const beforeRotation = createCryptoKeyring({ authSecret, encryptionKeys: { k1 }, activeKid: 'k1' });
const duringRotation = createCryptoKeyring({
  authSecret,
  encryptionKeys: { k1, k2 },
  activeKid: 'k2',
});
const afterRemovingK1 = createCryptoKeyring({
  authSecret,
  encryptionKeys: { k2 },
  activeKid: 'k2',
});

const SECRETS = {
  webhook: 'whsec_automation_secret_123',
  header: 'Bearer automation-header-token',
  storage: 'storage-secret-access-key-123',
  backup: 'backup-secret-access-key-123',
  driveClient: 'drive-client-secret-123',
  driveRefresh: 'drive-refresh-token-123',
};

const allRotated = (count: number) => ({ scanned: count, rotated: count, skipped: 0, failed: 0 });
const allSkipped = (count: number) => ({ scanned: count, rotated: 0, skipped: count, failed: 0 });

describe('Key rotation of automation and hosting secrets', () => {
  // A rotation of the whole server would also reach the rows of tests that run at the same time.
  const databaseName = `yesson_rotation_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const databaseUrl = (() => {
    const url = new URL(ADMIN_DATABASE_URL);
    url.pathname = `/${databaseName}`;
    return url.href;
  })();
  let admin: pg.Client;
  let db: Kysely<Database>;
  let dataDir: string;
  let workspaceId: string;
  let ruleId: string;
  let backupRemoteId: string;

  const configFor = (dir: string) =>
    loadConfig({ NODE_ENV: 'test', AUTH_SECRET: authSecret, YESSON_DATA_DIR: dir });
  const fileAt = (name: string) => path.join(dataDir, name);
  const readFiles = () =>
    Object.fromEntries(
      fs.readdirSync(dataDir).map((name) => [name, fs.readFileSync(fileAt(name), 'utf8')]),
    );

  async function saveAutomation() {
    workspaceId = createUuidV7();
    const blockId = createUuidV7();
    const collectionId = createUuidV7();
    ruleId = createUuidV7();
    await db
      .insertInto('workspace')
      .values({ id: workspaceId, name: 'Rotation', slug: `rotation-${workspaceId}` })
      .execute();
    await db
      .insertInto('block')
      .values({
        id: blockId,
        workspace_id: workspaceId,
        parent_id: null,
        type: 'page',
        title: 'Database',
        sort_key: 'a0',
      })
      .execute();
    await db
      .insertInto('collection')
      .values({
        id: collectionId,
        workspace_id: workspaceId,
        block_id: blockId,
        title: 'Database',
      })
      .execute();
    await db
      .insertInto('automation_rule')
      .values({
        id: ruleId,
        workspace_id: workspaceId,
        collection_id: collectionId,
        name: 'Notify',
        trigger: JSON.stringify({ type: 'page_added' }),
        actions: JSON.stringify([
          { type: 'edit_property', assignments: [] },
          {
            type: 'send_webhook',
            url: 'https://hooks.example.com/a',
            headers: { 'X-Public-Tag': 'v1' },
            secret_encrypted: beforeRotation.encrypt(SECRETS.webhook, 'automation-secret'),
            secret_prefix: 'whsec_auto',
            headers_encrypted: {
              Authorization: beforeRotation.encrypt(SECRETS.header, 'automation-secret'),
            },
          },
        ]),
      })
      .execute();
  }

  async function saveHostingSettings() {
    const config = configFor(dataDir);
    const dr = new HostDrManager(config, beforeRotation, null, null);
    const remote = await dr.upsertRemote(
      UpsertRcloneRemoteRequestSchema.parse({
        name: 'offsite',
        type: 's3',
        target_path: 'backups',
        secrets: { secret_access_key: SECRETS.backup },
      }),
    );
    backupRemoteId = remote.id;
    await dr.upsertRemote(
      UpsertRcloneRemoteRequestSchema.parse({ name: 'nokey', type: 'local', target_path: '/mnt' }),
    );
    await new HostGDriveManager(config, beforeRotation, dr).upsertConfig(
      UpsertGDriveConfigRequestSchema.parse({
        mode: 'byo_oauth',
        sync_dr_remote: false,
        secrets: { client_secret: SECRETS.driveClient, refresh_token: SECRETS.driveRefresh },
      }),
    );
    fs.writeFileSync(
      fileAt('host-storage-config.json'),
      JSON.stringify({
        driver: 's3',
        redacted_uri: 's3://blobs',
        has_secrets: true,
        updated_at: '2026-12-01T00:00:00.000Z',
        cutover_from_job_id: null,
        env_snippet_redacted: 'BLOB_STORE_DRIVER=s3',
        target_public: { bucket: 'blobs', region: 'us-east-1' },
        secrets_encrypted: beforeRotation.encrypt(
          JSON.stringify({ access_key_id: 'AK', secret_access_key: SECRETS.storage }),
          'host-storage-secret',
        ),
      }),
    );
  }

  /** What the running server would read from the hosting settings with this keyring. */
  async function readHostingSecrets(keyring: CryptoKeyring) {
    const config = configFor(dataDir);
    let backup: Record<string, string> = {};
    let drive: Record<string, string> = {};
    const dr = new HostDrManager(config, keyring, null, null, {
      rcloneRemoteTester: async ({ decryptedSecrets }) => {
        backup = decryptedSecrets;
        return { ok: true, detail: 'ok', commandPreview: 'rclone lsd' };
      },
    });
    const storage = new HostStorageMigrationManager(config, keyring, null) as unknown as {
      activeTarget: Record<string, unknown>;
    };
    const gdrive = new HostGDriveManager(config, keyring, dr) as unknown as {
      readRecord(): object;
      decryptSecrets(record: object): Record<string, string>;
    };
    drive = gdrive.decryptSecrets(gdrive.readRecord());
    await dr.testRemote(backupRemoteId);
    return {
      storage: storage.activeTarget['secret_access_key'],
      backup: backup['secret_access_key'],
      driveClient: drive['client_secret'],
      driveRefresh: drive['refresh_token'],
    };
  }

  const savedHostingSecrets = {
    storage: SECRETS.storage,
    backup: SECRETS.backup,
    driveClient: SECRETS.driveClient,
    driveRefresh: SECRETS.driveRefresh,
  };

  async function storedRule() {
    const row = await db
      .selectFrom('automation_rule')
      .selectAll()
      .where('id', '=', ruleId)
      .executeTakeFirstOrThrow();
    const webhook = row.actions[1] as {
      secret_encrypted: string;
      headers_encrypted: Record<string, string>;
    };
    return { row, webhook };
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: ADMIN_DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    await runMigrations(databaseUrl);
    db = createDatabase(databaseUrl);
  }, 60_000);

  beforeEach(async () => {
    await db.deleteFrom('workspace').execute();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yesson-rotation-'));
    await saveAutomation();
    await saveHostingSettings();
    return () => fs.rmSync(dataDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    await db?.destroy();
    await admin?.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    await admin?.end();
  });

  it('rotates all of them with the rotate-keys command, so the old version can be removed', async () => {
    // Reading the backup remote records a test time in its file, so this comes first.
    expect(Object.values(await readHostingSecrets(afterRemovingK1)).filter(Boolean)).toEqual([]);
    const filesBefore = readFiles();
    const { row: ruleBefore } = await storedRule();

    const env = {
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      AUTH_SECRET: authSecret,
      YESSON_DATA_DIR: dataDir,
      ENCRYPTION_KEYS: `k1:hex:${k1.toString('hex')},k2:hex:${k2.toString('hex')}`,
    };
    const run = async (...flags: string[]) => {
      const res = await runCli(['security', 'rotate-keys', '--to-kid', 'k2', ...flags], env);
      expect(res.exitCode, res.output).toBe(0);
      for (const secret of Object.values(SECRETS)) expect(res.output).not.toContain(secret);
      return JSON.parse(res.output) as Record<string, unknown>;
    };

    expect(await run('--dry-run')).toMatchObject({
      automation_secrets: allRotated(2),
      host_secrets: allRotated(3),
    });
    expect(readFiles()).toEqual(filesBefore);
    expect((await storedRule()).row).toEqual(ruleBefore);

    expect(await run()).toMatchObject({
      automation_secrets: allRotated(2),
      host_secrets: allRotated(3),
      host_data_dir: path.resolve(dataDir),
      total_rotated: 5,
      total_failed: 0,
    });

    // Nothing but the encrypted values changed.
    const { row, webhook } = await storedRule();
    const withoutSecrets = (value: unknown) =>
      JSON.parse(JSON.stringify(value).replace(/k[12]:v1:[\w:-]+/g, 'encrypted')) as unknown;
    const settings = (files: Record<string, string>) =>
      Object.entries(files).map(([name, text]) => [name, withoutSecrets(JSON.parse(text))]);
    expect(withoutSecrets(row.actions)).toEqual(withoutSecrets(ruleBefore.actions));
    expect(settings(readFiles())).toEqual(settings(filesBefore));

    const read = (ciphertext: string) => afterRemovingK1.decrypt(ciphertext, 'automation-secret');
    expect(read(webhook.secret_encrypted)).toBe(SECRETS.webhook);
    expect(read(webhook.headers_encrypted['Authorization']!)).toBe(SECRETS.header);
    expect(await readHostingSecrets(afterRemovingK1)).toEqual(savedHostingSecrets);

    expect(await run()).toMatchObject({
      automation_secrets: allSkipped(2),
      host_secrets: allSkipped(3),
      total_rotated: 0,
    });
  });

  it('leaves hosting secrets alone when limited to one workspace', async () => {
    const filesBefore = readFiles();
    const result = await rotateStoredSecrets(db, duringRotation, {
      workspaceId,
      hostDataDir: dataDir,
    });
    expect(result).toMatchObject({
      automation_secrets: allRotated(2),
      host_secrets: allRotated(0),
      host_data_dir: null,
    });
    expect(readFiles()).toEqual(filesBefore);

    const events = await db
      .selectFrom('event_outbox')
      .select('payload')
      .where('event_type', '=', 'security.keys_rotated')
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ automation_rotated: 2 });
  });

  it('reports unreadable automation secrets and still rotates the others', async () => {
    const { row, webhook } = await storedRule();
    webhook.secret_encrypted = 'damaged';
    await db
      .updateTable('automation_rule')
      .set({ actions: JSON.stringify(row.actions) })
      .where('id', '=', ruleId)
      .execute();

    const result = await rotateStoredSecrets(db, duringRotation, { workspaceId });
    expect(result.automation_secrets).toEqual({ scanned: 2, rotated: 1, skipped: 0, failed: 1 });
    expect(result.errors).toEqual([
      {
        table: 'automation_rule',
        id: ruleId,
        message: expect.stringMatching(/^action 2 secret: /),
      },
    ]);
    const after = (await storedRule()).webhook;
    expect(after.secret_encrypted).toBe('damaged');
    expect(after.headers_encrypted['Authorization']).toMatch(/^k2:v1:/);
  });

  it('reports unreadable hosting files without changing them', async () => {
    fs.writeFileSync(fileAt('host-storage-config.json'), '{ broken');
    fs.rmSync(fileAt('host-gdrive-config.json'));
    const result = await rotateHostSecretFiles(dataDir, duringRotation, false);
    expect(result).toEqual({
      scanned: 1,
      rotated: 1,
      skipped: 0,
      failed: 1,
      errors: [
        {
          table: 'host-storage-config.json',
          id: 'host-storage-config.json',
          message: 'The file does not contain valid settings',
        },
      ],
    });
    expect(fs.readFileSync(fileAt('host-storage-config.json'), 'utf8')).toBe('{ broken');
    expect(fs.existsSync(fileAt('host-gdrive-config.json'))).toBe(false);
  });

  it('keeps settings that the server saves during the rotation', async () => {
    const drFile = fileAt('host-dr-config.json');
    const savedMeanwhile = fs.readFileSync(drFile, 'utf8').replace('offsite', 'renamed');
    const keyring: CryptoKeyring = {
      ...duringRotation,
      rotateCiphertext: (ciphertext, purpose) => {
        if (purpose === 'host-dr-secret') fs.writeFileSync(drFile, savedMeanwhile);
        return duringRotation.rotateCiphertext(ciphertext, purpose);
      },
    };
    const result = await rotateHostSecretFiles(dataDir, keyring, false);
    expect(result).toMatchObject({ scanned: 3, rotated: 2, failed: 1 });
    expect(result.errors[0]!.message).toContain('run it again');
    expect(fs.readFileSync(drFile, 'utf8')).toBe(savedMeanwhile);
    expect(fs.readdirSync(dataDir).filter((name) => name.includes('.tmp.'))).toEqual([]);

    expect(await rotateHostSecretFiles(dataDir, duringRotation, false)).toMatchObject({
      rotated: 1,
      failed: 0,
    });
  });
});
