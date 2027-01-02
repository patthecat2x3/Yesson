import fs from 'node:fs';
import path from 'node:path';
import { Migrator, type Migration, type MigrationProvider } from 'kysely';
import pg from 'pg';
import {
  defaultAsyncExecFile,
  isBinaryMissingError,
  parseDatabaseUrlToPgEnv,
  redactSecretStrings,
  sha256FileAsync,
  type AsyncExecFileFn,
} from '../modules/hosting/dr-executors.js';
import { createDatabase } from './client.js';
import * as m0001 from './migrations/0001_initial_workspace_and_healthcheck.js';
import * as m0002 from './migrations/0002_core_blocks_yjs_and_projections.js';
import * as m0003 from './migrations/0003_blob_assets.js';
import * as m0004 from './migrations/0004_search_reminders_and_inbox.js';
import * as m0005 from './migrations/0005_teamspaces.js';
import * as m0006 from './migrations/0006_databases_schema_engine.js';
import * as m0007 from './migrations/0007_identity_and_permissions.js';
import * as m0008 from './migrations/0008_comments_suggestions_updates_and_follows.js';
import * as m0009 from './migrations/0009_portability_import_jobs.js';
import * as m0010 from './migrations/0010_advanced_db_features.js';
import * as m0011 from './migrations/0011_automations.js';
import * as m0012 from './migrations/0012_system_templates_and_tasks_config.js';
import * as m0013 from './migrations/0013_integrations_and_oauth.js';
import * as m0014 from './migrations/0014_outbound_webhooks.js';
import * as m0015 from './migrations/0015_sso_scim_and_security_policies.js';
import * as m0016 from './migrations/0016_teamspaces_wiki_audit_analytics_retention.js';
import * as m0017 from './migrations/0017_publish_to_web_and_bulk_exports.js';
import * as m0018 from './migrations/0018_cleanup_orphan_property_expression_indexes.js';
import * as m0019 from './migrations/0019_mfa_and_session_controls.js';
import * as m0020 from './migrations/0020_security_profiles.js';
import * as m0021 from './migrations/0021_audit_hash_chain_and_key_metadata.js';
import * as m0022 from './migrations/0022_search_scale_indexes.js';
import * as m0023 from './migrations/0023_rag_chunks_and_embeddings.js';
import * as m0024 from './migrations/0024_blob_asset_block_ownership.js';
import * as m0025 from './migrations/0025_synced_block_state.js';
import * as m0026 from './migrations/0026_page_snapshot_label.js';
import * as m0027 from './migrations/0027_page_viewer_history.js';
import * as m0028 from './migrations/0028_notification_preferences_and_custom_emojis.js';
import * as m0029 from './migrations/0029_workspace_translation_configs.js';

export const migrations: Record<string, Migration> = {
  '0001_initial_workspace_and_healthcheck': m0001,
  '0002_core_blocks_yjs_and_projections': m0002,
  '0003_blob_assets': m0003,
  '0004_search_reminders_and_inbox': m0004,
  '0005_teamspaces': m0005,
  '0006_databases_schema_engine': m0006,
  '0007_identity_and_permissions': m0007,
  '0008_comments_suggestions_updates_and_follows': m0008,
  '0009_portability_import_jobs': m0009,
  '0010_advanced_db_features': m0010,
  '0011_automations': m0011,
  '0012_system_templates_and_tasks_config': m0012,
  '0013_integrations_and_oauth': m0013,
  '0014_outbound_webhooks': m0014,
  '0015_sso_scim_and_security_policies': m0015,
  '0016_teamspaces_wiki_audit_analytics_retention': m0016,
  '0017_publish_to_web_and_bulk_exports': m0017,
  '0018_cleanup_orphan_property_expression_indexes': m0018,
  '0019_mfa_and_session_controls': m0019,
  '0020_security_profiles': m0020,
  '0021_audit_hash_chain_and_key_metadata': m0021,
  '0022_search_scale_indexes': m0022,
  '0023_rag_chunks_and_embeddings': m0023,
  '0024_blob_asset_block_ownership': m0024,
  '0025_synced_block_state': m0025,
  '0026_page_snapshot_label': m0026,
  '0027_page_viewer_history': m0027,
  '0028_notification_preferences_and_custom_emojis': m0028,
  '0029_workspace_translation_configs': m0029,
};

/**
 * Stable 2-key PostgreSQL session advisory lock namespace dedicated to
 * serializing concurrent `AUTO_MIGRATE` container boots (ADR-0016 §2).
 */
export const AUTO_MIGRATE_ADVISORY_LOCK_KEY1 = 0x59455353; // "YESS"
export const AUTO_MIGRATE_ADVISORY_LOCK_KEY2 = 0x4d494752; // "MIGR"

class StaticMigrationProvider implements MigrationProvider {
  constructor(private readonly migrationMap: Record<string, Migration> = migrations) {}

  async getMigrations(): Promise<Record<string, Migration>> {
    return this.migrationMap;
  }
}

export interface PendingMigrationsSummary {
  schemaInitialized: boolean;
  applied: string[];
  pending: string[];
}

export interface ListPendingMigrationsOptions {
  migrationsOverride?: Record<string, Migration>;
}

function formatPreMigrateTimestamp(date: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    '-',
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    '-',
    pad(date.getUTCMilliseconds(), 3),
  ].join('');
}

function sanitizeVersionTag(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : 'unknown';
}

function formatPgDumpFailure(err: unknown, secrets: Record<string, string>): string {
  if (!err || typeof err !== 'object') {
    return redactSecretStrings(String(err), secrets);
  }
  const e = err as Error & { stderr?: string | Buffer };
  const stderr =
    typeof e.stderr === 'string'
      ? e.stderr.trim()
      : Buffer.isBuffer(e.stderr)
        ? e.stderr.toString('utf8').trim()
        : '';
  return redactSecretStrings(stderr || e.message || String(err), secrets);
}

async function queryPendingMigrationsOnClient(
  client: pg.Client,
  migrationMap: Record<string, Migration>,
): Promise<PendingMigrationsSummary> {
  const allNames = Object.keys(migrationMap).sort();
  const tableCheck = await client.query<{ tbl: string | null }>(
    `SELECT to_regclass('kysely_migration')::text AS tbl`,
  );
  const schemaInitialized = Boolean(tableCheck.rows[0]?.tbl);

  if (!schemaInitialized) {
    return {
      schemaInitialized: false,
      applied: [],
      pending: allNames,
    };
  }

  const appliedRes = await client.query<{ name: string }>(
    `SELECT name FROM kysely_migration ORDER BY name ASC`,
  );
  const applied = appliedRes.rows.map((r) => r.name);
  const appliedSet = new Set(applied);
  const pending = allNames.filter((name) => !appliedSet.has(name));

  return {
    schemaInitialized: true,
    applied,
    pending,
  };
}

/**
 * Inspects `kysely_migration` against the compiled static migration registry
 * without mutating schema or creating any metadata tables.
 */
export async function listPendingMigrations(
  databaseUrl: string,
  options: ListPendingMigrationsOptions = {},
): Promise<PendingMigrationsSummary> {
  const migrationMap = options.migrationsOverride ?? migrations;
  const client = new pg.Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    return await queryPendingMigrationsOnClient(client, migrationMap);
  } finally {
    await client.end().catch(() => {});
  }
}

export interface RunSafeAutoMigrationOptions {
  databaseUrl: string;
  backupRoot: string;
  appVersion: string;
  requireBackup?: boolean;
  execFileAsync?: AsyncExecFileFn;
  pgDumpBin?: string;
  migrationsOverride?: Record<string, Migration>;
  now?: () => Date;
}

export interface RunSafeAutoMigrationResult {
  pendingCount: number;
  appliedMigrations: string[];
  schemaWasInitialized: boolean;
  backupCreated: boolean;
  backupPath: string | null;
  checksumPath: string | null;
  backupSha256: string | null;
}

/**
 * Fail-closed `AUTO_MIGRATE` startup routine (`ADR-0016` §2):
 *  1. Acquires a dedicated PostgreSQL session advisory lock to serialize concurrent boots.
 *  2. Checks pending migrations against `kysely_migration`.
 *  3. If `pending.length > 0`, `schemaInitialized === true`, and `requireBackup !== false`,
 *     executes async `pg_dump -Fc -Z 9 --no-owner --no-privileges` into
 *     `${backupRoot}/pre-migrate-${timestamp}-${appVersion}.dump` + `.sha256`.
 *  4. Fails closed (aborts startup with zero schema mutation) if `pg_dump` fails or produces
 *     an empty archive.
 *  5. Applies pending migrations via Kysely `Migrator` and releases the advisory lock.
 */
export async function runSafeAutoMigration(
  options: RunSafeAutoMigrationOptions,
): Promise<RunSafeAutoMigrationResult> {
  const requireBackup = options.requireBackup !== false;
  const execFn = options.execFileAsync ?? defaultAsyncExecFile;
  const pgDumpBin = options.pgDumpBin ?? 'pg_dump';
  const migrationMap = options.migrationsOverride ?? migrations;
  const nowFn = options.now ?? (() => new Date());

  const lockClient = new pg.Client({
    connectionString: options.databaseUrl,
    connectionTimeoutMillis: 10_000,
  });
  await lockClient.connect();

  let lockAcquired = false;
  try {
    await lockClient.query(`SELECT pg_advisory_lock($1, $2)`, [
      AUTO_MIGRATE_ADVISORY_LOCK_KEY1,
      AUTO_MIGRATE_ADVISORY_LOCK_KEY2,
    ]);
    lockAcquired = true;

    const status = await queryPendingMigrationsOnClient(lockClient, migrationMap);
    if (status.pending.length === 0) {
      return {
        pendingCount: 0,
        appliedMigrations: [],
        schemaWasInitialized: status.schemaInitialized,
        backupCreated: false,
        backupPath: null,
        checksumPath: null,
        backupSha256: null,
      };
    }

    let backupCreated = false;
    let backupPath: string | null = null;
    let checksumPath: string | null = null;
    let backupSha256: string | null = null;

    if (status.schemaInitialized && requireBackup) {
      const resolvedBackupRoot = path.resolve(options.backupRoot);
      await fs.promises.mkdir(resolvedBackupRoot, { recursive: true, mode: 0o700 });

      const timestamp = formatPreMigrateTimestamp(nowFn());
      const safeVersion = sanitizeVersionTag(options.appVersion);
      const dumpFilename = `pre-migrate-${timestamp}-${safeVersion}.dump`;
      const dumpPath = path.join(resolvedBackupRoot, dumpFilename);
      const shaPath = `${dumpPath}.sha256`;
      const pgConn = parseDatabaseUrlToPgEnv(options.databaseUrl);

      try {
        await execFn(
          pgDumpBin,
          ['-Fc', '-Z', '9', '--no-owner', '--no-privileges', '-f', dumpPath],
          { env: pgConn.env, timeout: 300_000 },
        );
      } catch (err) {
        await fs.promises.unlink(dumpPath).catch(() => {});
        if (isBinaryMissingError(err)) {
          throw new Error(
            `AUTO_MIGRATE fail-closed abort: pg_dump binary ("${pgDumpBin}") is unavailable; refusing to mutate schema without a verified pre-migration backup.`,
          );
        }
        throw new Error(
          `AUTO_MIGRATE fail-closed abort: pre-migration pg_dump failed (schema untouched): ${formatPgDumpFailure(err, pgConn.secrets)}`,
        );
      }

      const dumpStat = await fs.promises.stat(dumpPath).catch(() => null);
      if (!dumpStat || dumpStat.size <= 0) {
        await fs.promises.unlink(dumpPath).catch(() => {});
        throw new Error(
          'AUTO_MIGRATE fail-closed abort: pre-migration pg_dump produced an empty or missing dump file (schema untouched).',
        );
      }

      backupSha256 = await sha256FileAsync(dumpPath);
      await fs.promises.writeFile(shaPath, `${backupSha256}  ${dumpFilename}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });

      backupCreated = true;
      backupPath = dumpPath;
      checksumPath = shaPath;
    }

    const appliedMigrations = await executeMigrations(options.databaseUrl, migrationMap);

    return {
      pendingCount: status.pending.length,
      appliedMigrations,
      schemaWasInitialized: status.schemaInitialized,
      backupCreated,
      backupPath,
      checksumPath,
      backupSha256,
    };
  } finally {
    if (lockAcquired) {
      await lockClient
        .query(`SELECT pg_advisory_unlock($1, $2)`, [
          AUTO_MIGRATE_ADVISORY_LOCK_KEY1,
          AUTO_MIGRATE_ADVISORY_LOCK_KEY2,
        ])
        .catch(() => {});
    }
    await lockClient.end().catch(() => {});
  }
}

async function executeMigrations(
  databaseUrl: string,
  migrationMap: Record<string, Migration> = migrations,
): Promise<string[]> {
  const db = createDatabase(databaseUrl);
  try {
    const migrator = new Migrator({
      db,
      provider: new StaticMigrationProvider(migrationMap),
    });

    const { error, results } = await migrator.migrateToLatest();
    const applied: string[] = [];

    for (const item of results ?? []) {
      if (item.status === 'Success') {
        applied.push(item.migrationName);
        console.log(`[migrate] applied ${item.migrationName}`);
      } else if (item.status === 'Error') {
        console.error(`[migrate] failed ${item.migrationName}`);
      }
    }

    if (error) {
      throw error;
    }

    return applied;
  } finally {
    await db.destroy();
  }
}

export async function runMigrations(databaseUrl: string): Promise<void> {
  await executeMigrations(databaseUrl, migrations);
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('migrate.ts') || process.argv[1].endsWith('migrate.js'));

if (isDirectExecution) {
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    console.error('[migrate] DATABASE_URL is required');
    process.exit(1);
  }
  runMigrations(databaseUrl)
    .then(() => {
      console.log('[migrate] complete');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[migrate] error:', err);
      process.exit(1);
    });
}
