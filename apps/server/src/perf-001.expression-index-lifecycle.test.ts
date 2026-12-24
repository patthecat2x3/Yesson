import { createDefaultStatusConfig, createUuidV7 } from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BlocksService } from './modules/blocks/service.js';
import {
  cleanupOrphanPropertyExpressionIndexes,
  ensurePropertyExpressionIndex,
  getPropertyExpressionIndexName,
} from './modules/databases/indexes.js';
import { DatabasesService } from './modules/databases/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

async function getBlockIndexDef(db: Kysely<Database>, propertyId: string): Promise<string | null> {
  const indexName = getPropertyExpressionIndexName(propertyId);
  if (!indexName) return null;
  const res = await sql<{ indexdef: string }>`
    SELECT indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'block'
      AND indexname = ${indexName}
  `.execute(db);
  return res.rows[0]?.indexdef ?? null;
}

describe('PERF-001: Postgres property expression index lifecycle & orphan cleanup', () => {
  let db: Kysely<Database>;
  let databasesService: DatabasesService;
  let blocksService: BlocksService;
  const workspaceId = createUuidV7();
  const createdPropIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    databasesService = new DatabasesService(db);
    blocksService = new BlocksService(db);

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `perf001-idx-${workspaceId.slice(-8)}`,
        name: 'PERF-001 Index Lifecycle Test',
      })
      .execute();
  }, 30_000);

  afterAll(async () => {
    for (const id of createdPropIds) {
      const name = getPropertyExpressionIndexName(id);
      if (name) {
        await sql.raw(`DROP INDEX IF EXISTS ${name}`).execute(db);
      }
    }
    await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    await db.destroy();
  });

  it('drops indexes on property type change, property delete, and collection delete without leaving orphans', async () => {
    const col = await databasesService.createCollection({
      workspace_id: workspaceId,
      title: 'Lifecycle DB',
      description: '',
      icon_cover: {},
      is_inline: false,
      title_property_name: 'Name',
      properties: [
        { name: 'Score', type: 'number' },
        { name: 'Due', type: 'date' },
        { name: 'Status', type: 'status', config: createDefaultStatusConfig() },
      ],
      default_view_name: 'Table',
      default_view_type: 'table',
    });

    const score = col.properties.find((p) => p.name === 'Score')!;
    const due = col.properties.find((p) => p.name === 'Due')!;
    const status = col.properties.find((p) => p.name === 'Status')!;
    createdPropIds.push(score.id, due.id, status.id);

    // All 3 indexed properties have live expression indexes on block
    expect(await getBlockIndexDef(db, score.id)).toContain('double precision');
    expect(await getBlockIndexDef(db, due.id)).toContain("->> 'start'::text");
    expect(await getBlockIndexDef(db, status.id)).not.toBeNull();

    // 1. Retype Score (number -> text): old expression index MUST be dropped
    await databasesService.changePropertyType(col.id, score.id, {
      workspace_id: workspaceId,
      type: 'text',
      config: {},
    });
    expect(await getBlockIndexDef(db, score.id)).toBeNull();

    // 2. Retype Due (date -> number): old date expression index MUST be dropped & replaced by number expression
    await databasesService.changePropertyType(col.id, due.id, {
      workspace_id: workspaceId,
      type: 'number',
      config: {},
    });
    const dueAsNumberDef = await getBlockIndexDef(db, due.id);
    expect(dueAsNumberDef).toContain('double precision');
    expect(dueAsNumberDef).not.toContain("->> 'start'::text");

    // 3. Delete Status property: expression index MUST be dropped
    await databasesService.deleteProperty(workspaceId, col.id, status.id);
    expect(await getBlockIndexDef(db, status.id)).toBeNull();

    // 4. Delete collection: remaining indexed property (Due) MUST have its expression index dropped
    await databasesService.deleteCollection(workspaceId, col.id);
    expect(await getBlockIndexDef(db, due.id)).toBeNull();
  });

  it('drops indexes on block trash/permanent delete and recreates on restore', async () => {
    const col = await databasesService.createCollection({
      workspace_id: workspaceId,
      title: 'Trash & Restore DB',
      description: '',
      icon_cover: {},
      is_inline: false,
      title_property_name: 'Name',
      properties: [{ name: 'Metric', type: 'number' }],
      default_view_name: 'Table',
      default_view_type: 'table',
    });

    const metric = col.properties.find((p) => p.name === 'Metric')!;
    createdPropIds.push(metric.id);
    expect(await getBlockIndexDef(db, metric.id)).toContain('double precision');

    // Trash drops the index
    await blocksService.trashBlock(col.block_id, workspaceId);
    expect(await getBlockIndexDef(db, metric.id)).toBeNull();

    // Restore recreates the index
    await blocksService.restoreBlock(col.block_id, workspaceId);
    expect(await getBlockIndexDef(db, metric.id)).toContain('double precision');

    // Permanent delete drops the index
    await blocksService.permanentDeleteBlock(col.block_id, workspaceId);
    expect(await getBlockIndexDef(db, metric.id)).toBeNull();
  });

  it('cleanupOrphanPropertyExpressionIndexes sweeps historical orphan indexes while preserving live ones', async () => {
    const liveCol = await databasesService.createCollection({
      workspace_id: workspaceId,
      title: 'Live DB',
      description: '',
      icon_cover: {},
      is_inline: false,
      title_property_name: 'Name',
      properties: [{ name: 'LiveScore', type: 'number' }],
      default_view_name: 'Table',
      default_view_type: 'table',
    });
    const liveProp = liveCol.properties.find((p) => p.name === 'LiveScore')!;
    const orphanPropId = createUuidV7();
    createdPropIds.push(liveProp.id, orphanPropId);

    // Manually synthesize a historical orphan index (no matching property_def row)
    await ensurePropertyExpressionIndex(db, orphanPropId, 'number');
    expect(await getBlockIndexDef(db, orphanPropId)).not.toBeNull();

    const { dropped } = await cleanupOrphanPropertyExpressionIndexes(db);
    expect(dropped).toContain(getPropertyExpressionIndexName(orphanPropId));
    expect(await getBlockIndexDef(db, orphanPropId)).toBeNull();
    // Live index MUST remain untouched
    expect(await getBlockIndexDef(db, liveProp.id)).toContain('double precision');

    await databasesService.deleteCollection(workspaceId, liveCol.id);
    expect(await getBlockIndexDef(db, liveProp.id)).toBeNull();
  });
});
