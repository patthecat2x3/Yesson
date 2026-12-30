import { Migrator, type Migration, type MigrationProvider } from 'kysely';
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
};

class StaticMigrationProvider implements MigrationProvider {
  async getMigrations(): Promise<Record<string, Migration>> {
    return migrations;
  }
}

export async function runMigrations(databaseUrl: string): Promise<void> {
  const db = createDatabase(databaseUrl);
  try {
    const migrator = new Migrator({
      db,
      provider: new StaticMigrationProvider(),
    });

    const { error, results } = await migrator.migrateToLatest();

    for (const item of results ?? []) {
      if (item.status === 'Success') {
        console.log(`[migrate] applied ${item.migrationName}`);
      } else if (item.status === 'Error') {
        console.error(`[migrate] failed ${item.migrationName}`);
      }
    }

    if (error) {
      throw error;
    }
  } finally {
    await db.destroy();
  }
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
