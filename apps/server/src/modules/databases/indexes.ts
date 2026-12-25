import type { PropertyType } from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';

export type IndexedPropertyType = 'number' | 'date' | 'status';

const INDEXED_PROPERTY_TYPE_SET = new Set<IndexedPropertyType>(['number', 'date', 'status']);
const INDEXED_PROPERTY_TYPE_LIST: readonly IndexedPropertyType[] = ['number', 'date', 'status'];

export function isIndexedPropertyType(type: string): type is IndexedPropertyType {
  return INDEXED_PROPERTY_TYPE_SET.has(type as IndexedPropertyType);
}

/**
 * Returns the validated Postgres expression index name (`idx_block_prop_<32-hex>`)
 * for a property UUID, or `null` if the identifier is not a valid UUID.
 */
export function getPropertyExpressionIndexName(propertyId: string): string | null {
  const compactId = propertyId.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(compactId)) {
    return null;
  }
  return `idx_block_prop_${compactId}`;
}

/**
 * Applies ADR-0007 typed partial expression B-Tree indexes for hot sort/range property types
 * (`number`, `date`, `status`) using strictly validated UUID identifiers.
 */
export async function ensurePropertyExpressionIndex(
  db: Kysely<Database>,
  propertyId: string,
  propertyType: PropertyType,
): Promise<void> {
  const indexName = getPropertyExpressionIndexName(propertyId);
  if (!indexName || !isIndexedPropertyType(propertyType)) {
    return;
  }

  if (propertyType === 'number') {
    await sql
      .raw(
        `
      CREATE INDEX IF NOT EXISTS ${indexName}
      ON block (
        workspace_id,
        parent_id,
        ((CASE WHEN jsonb_typeof(properties->'${propertyId}') = 'number' THEN (properties->>'${propertyId}')::double precision ELSE NULL END)),
        id ASC
      )
      WHERE type = 'row' AND deleted_at IS NULL
    `,
      )
      .execute(db);
  } else if (propertyType === 'date') {
    await sql
      .raw(
        `
      CREATE INDEX IF NOT EXISTS ${indexName}
      ON block (
        workspace_id,
        parent_id,
        (properties->'${propertyId}'->>'start'),
        id ASC
      )
      WHERE type = 'row' AND deleted_at IS NULL
    `,
      )
      .execute(db);
  } else if (propertyType === 'status') {
    await sql
      .raw(
        `
      CREATE INDEX IF NOT EXISTS ${indexName}
      ON block (
        workspace_id,
        parent_id,
        (properties->>'${propertyId}'),
        id ASC
      )
      WHERE type = 'row' AND deleted_at IS NULL
    `,
      )
      .execute(db);
  }
}

async function dropValidatedIndexName(db: Kysely<Database>, indexName: string): Promise<void> {
  if (!/^idx_block_prop_[0-9a-f]{32}$/.test(indexName)) {
    return;
  }
  try {
    await sql.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${indexName}`).execute(db);
  } catch (err) {
    const pgCode = (err as { code?: string } | null)?.code;
    // Fallback if ever invoked inside a transaction block (25001 = active_sql_transaction)
    if (pgCode === '25001') {
      await sql.raw(`DROP INDEX IF EXISTS ${indexName}`).execute(db);
      return;
    }
    throw err;
  }
}

/**
 * Drops the per-property expression index on `block` for `propertyId` if it exists.
 * Must be called outside any open transaction so `DROP INDEX CONCURRENTLY` avoids
 * taking an `ACCESS EXCLUSIVE` lock on `block`.
 */
export async function dropPropertyExpressionIndex(
  db: Kysely<Database>,
  propertyId: string,
): Promise<void> {
  const indexName = getPropertyExpressionIndexName(propertyId);
  if (!indexName) return;
  await dropValidatedIndexName(db, indexName);
}

export async function dropPropertyExpressionIndexes(
  db: Kysely<Database>,
  propertyIds: readonly string[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(propertyIds));
  for (const propId of uniqueIds) {
    await dropPropertyExpressionIndex(db, propId);
  }
}

/**
 * Collects IDs of indexed properties (`number`, `date`, `status`) belonging to any
 * collection whose container block is in `blockIds`.
 */
export async function collectCollectionIndexedPropertyIds(
  dbOrTrx: Kysely<Database> | Transaction<Database>,
  workspaceId: string,
  blockIds: readonly string[],
): Promise<string[]> {
  if (blockIds.length === 0) return [];
  const rows = await dbOrTrx
    .selectFrom('property_def')
    .innerJoin('collection', 'collection.id', 'property_def.collection_id')
    .select(['property_def.id'])
    .where('property_def.workspace_id', '=', workspaceId)
    .where('collection.workspace_id', '=', workspaceId)
    .where('collection.block_id', 'in', [...blockIds])
    .where('property_def.type', 'in', [...INDEXED_PROPERTY_TYPE_LIST])
    .execute();
  return rows.map((r) => r.id);
}

/**
 * Re-ensures expression indexes for any active collections whose container block
 * is in `blockIds` (used when restoring a trashed database block).
 */
export async function ensureCollectionPropertyExpressionIndexes(
  db: Kysely<Database>,
  workspaceId: string,
  blockIds: readonly string[],
): Promise<void> {
  if (blockIds.length === 0) return;
  const rows = await db
    .selectFrom('property_def')
    .innerJoin('collection', 'collection.id', 'property_def.collection_id')
    .innerJoin('block', 'block.id', 'collection.block_id')
    .select(['property_def.id', 'property_def.type'])
    .where('property_def.workspace_id', '=', workspaceId)
    .where('collection.workspace_id', '=', workspaceId)
    .where('block.deleted_at', 'is', null)
    .where('collection.block_id', 'in', [...blockIds])
    .where('property_def.type', 'in', [...INDEXED_PROPERTY_TYPE_LIST])
    .execute();

  for (const row of rows) {
    await ensurePropertyExpressionIndex(db, row.id, row.type as PropertyType);
  }
}

/**
 * Finds and drops every `idx_block_prop_*` index on `public.block` that no longer
 * corresponds to an active (`deleted_at IS NULL`) collection's `number`/`date`/`status`
 * property definition.
 */
export async function cleanupOrphanPropertyExpressionIndexes(
  db: Kysely<Database>,
): Promise<{ dropped: string[] }> {
  const orphans = await sql<{ indexname: string }>`
    SELECT i.indexname
    FROM pg_indexes i
    WHERE i.schemaname = 'public'
      AND i.tablename = 'block'
      AND i.indexname LIKE 'idx_block_prop_%'
      AND NOT EXISTS (
        SELECT 1
        FROM property_def p
        INNER JOIN collection c ON c.id = p.collection_id
        INNER JOIN block b ON b.id = c.block_id
        WHERE 'idx_block_prop_' || replace(lower(p.id::text), '-', '') = i.indexname
          AND p.type IN ('number', 'date', 'status')
          AND b.deleted_at IS NULL
      )
  `.execute(db);

  const dropped: string[] = [];
  for (const row of orphans.rows) {
    if (!/^idx_block_prop_[0-9a-f]{32}$/.test(row.indexname)) {
      continue;
    }
    await dropValidatedIndexName(db, row.indexname);
    dropped.push(row.indexname);
  }
  return { dropped };
}
