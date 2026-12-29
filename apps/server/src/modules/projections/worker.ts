import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../../db/types.js';
import {
  type ExistingRagChunkMeta,
  type PageChunk,
  chunkYDoc,
  diffPageChunks,
} from '../rag/chunker.js';
import type { RagChunkIndexer } from '../rag/indexing-service.js';
import { extractProjectionsFromYDoc } from './extractor.js';

export const PROJECTIONS_WORKER_NAME = 'projections';

const PROJECTABLE_EVENT_TYPES = [
  'yjs.stored',
  'block.created',
  'block.updated',
  'block.trashed',
  'block.restored',
  'block.deleted',
] as const;

export interface ProjectPageResult {
  projectionsWritten: number;
  linksWritten: number;
  chunksWritten: number;
  chunksReused: number;
  chunksDeleted: number;
  chunksEmbedded?: number;
}

export interface ProcessEventsResult {
  eventsProcessed: number;
  pagesProjected: number;
  projectionsWritten: number;
  linksWritten: number;
  chunksWritten: number;
  chunksReused: number;
  chunksDeleted: number;
  chunksEmbedded?: number;
}

export interface RebuildProjectionsResult {
  workspacesProcessed: number;
  pagesProcessed: number;
  projectionsWritten: number;
  linksWritten: number;
  chunksWritten: number;
  chunksReused: number;
  chunksDeleted: number;
  chunksEmbedded?: number;
}

export interface ProjectionsWorkerOptions {
  readonly ragIndexer?: RagChunkIndexer;
  readonly maxTokensPerChunk?: number;
}

interface ExistingRagChunkQueryRow {
  id: string;
  chunk_index: number;
  start_block_uuid: string;
  end_block_uuid: string;
  heading_path: string[] | string;
  content_hash: string;
  embedding_model: string | null;
  embedding_dimensions: number | null;
  embedding_text: string | null;
  embedded_at: Date | string | null;
}

function parseHeadingPathArray(raw: string[] | string): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === 'string');
      }
    } catch {
      return [];
    }
  }
  return [];
}

function headingPathsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Single-writer asynchronous projections worker.
 *
 * Uses a PostgreSQL transaction-scoped advisory lock (`pg_advisory_xact_lock`)
 * per workspace so concurrent processes never race when mutating
 * `block_projection`, `link`, `rag_chunk`, or `projection_cursor`.
 */
export class ProjectionsWorker {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly options: ProjectionsWorkerOptions = {},
  ) {}

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    const lockKey = `yesson:${PROJECTIONS_WORKER_NAME}:${workspaceId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  }

  private async syncRagChunksInTx(
    trx: Transaction<Database>,
    workspaceId: string,
    pageBlockId: string,
    nextChunks: readonly PageChunk[],
    now: Date,
  ): Promise<{ chunksWritten: number; chunksReused: number; chunksDeleted: number }> {
    const existingRes = await sql<ExistingRagChunkQueryRow>`
      SELECT
        id,
        chunk_index,
        start_block_uuid,
        end_block_uuid,
        heading_path,
        content_hash,
        embedding_model,
        embedding_dimensions,
        embedding::text AS embedding_text,
        embedded_at
      FROM rag_chunk
      WHERE workspace_id = ${workspaceId}::uuid
        AND page_id = ${pageBlockId}::uuid
      ORDER BY chunk_index ASC
    `.execute(trx);

    const existingRows = existingRes.rows;
    const existingMeta: ExistingRagChunkMeta[] = existingRows.map((row) => ({
      id: row.id,
      chunkIndex: Number(row.chunk_index),
      contentHash: row.content_hash,
      embeddingModel: row.embedding_model,
      embeddingDimensions: row.embedding_dimensions,
      embedding: row.embedding_text,
      embeddedAt:
        row.embedded_at instanceof Date
          ? row.embedded_at
          : row.embedded_at
            ? new Date(row.embedded_at)
            : null,
    }));

    const diff = diffPageChunks(existingMeta, nextChunks);

    // Fast-path no-op: identical chunk sequence, boundaries, heading paths, and hashes
    if (
      existingRows.length === diff.items.length &&
      diff.changedCount === 0 &&
      diff.deletedCount === 0 &&
      existingRows.every((row, idx) => {
        const next = diff.items[idx]!.chunk;
        return (
          row.chunk_index === next.chunkIndex &&
          row.content_hash === next.contentHash &&
          row.start_block_uuid === next.startBlockUuid &&
          row.end_block_uuid === next.endBlockUuid &&
          headingPathsEqual(parseHeadingPathArray(row.heading_path), next.headingPath)
        );
      })
    ) {
      return {
        chunksWritten: 0,
        chunksReused: diff.unchangedCount,
        chunksDeleted: 0,
      };
    }

    // Replace page chunks atomically inside the advisory-locked transaction while
    // preserving `id` and existing `embedding` for every unchanged `content_hash`.
    if (existingRows.length > 0) {
      await trx
        .deleteFrom('rag_chunk')
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageBlockId)
        .execute();
    }

    for (const item of diff.items) {
      const chunkId = item.reusedFromId ?? createUuidV7();
      const headingPathJson = JSON.stringify(item.chunk.headingPath);
      const reusedText = typeof item.reusedEmbedding === 'string' ? item.reusedEmbedding : null;
      const embeddingSql =
        reusedText === null
          ? sql`NULL`
          : reusedText.startsWith('[')
            ? sql`${reusedText}::vector`
            : sql`${reusedText}::real[]`;

      await sql`
        INSERT INTO rag_chunk (
          id,
          workspace_id,
          page_id,
          start_block_uuid,
          end_block_uuid,
          heading_path,
          chunk_index,
          content,
          content_hash,
          token_estimate,
          embedding_model,
          embedding_dimensions,
          embedding,
          embedded_at,
          created_at,
          updated_at
        )
        VALUES (
          ${chunkId}::uuid,
          ${workspaceId}::uuid,
          ${pageBlockId}::uuid,
          ${item.chunk.startBlockUuid}::uuid,
          ${item.chunk.endBlockUuid}::uuid,
          ${headingPathJson}::jsonb,
          ${item.chunk.chunkIndex},
          ${item.chunk.content},
          ${item.chunk.contentHash},
          ${item.chunk.tokenEstimate},
          ${item.reusedEmbeddingModel},
          ${item.reusedEmbeddingDimensions},
          ${embeddingSql},
          ${item.reusedEmbeddedAt},
          ${now},
          ${now}
        )
      `.execute(trx);
    }

    return {
      chunksWritten: diff.items.length,
      chunksReused: diff.unchangedCount,
      chunksDeleted: diff.deletedCount,
    };
  }

  private async projectPageInTx(
    trx: Transaction<Database>,
    workspaceId: string,
    pageBlockId: string,
  ): Promise<ProjectPageResult & { purged: boolean }> {
    // Remove previous derived rows for this page cleanly
    await trx
      .deleteFrom('block_projection')
      .where('workspace_id', '=', workspaceId)
      .where('page_block_id', '=', pageBlockId)
      .execute();

    await trx
      .deleteFrom('link')
      .where('workspace_id', '=', workspaceId)
      .where('source_block_id', '=', pageBlockId)
      .where('kind', '!=', 'relation')
      .execute();

    const block = await trx
      .selectFrom('block')
      .select(['id', 'title', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', pageBlockId)
      .executeTakeFirst();

    if (!block) {
      // Permanently deleted block: purge any outgoing/incoming links & RAG chunks immediately
      await trx
        .deleteFrom('link')
        .where('workspace_id', '=', workspaceId)
        .where((eb) =>
          eb.or([eb('source_block_id', '=', pageBlockId), eb('target_block_id', '=', pageBlockId)]),
        )
        .execute();
      const deletedChunks = await trx
        .deleteFrom('rag_chunk')
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageBlockId)
        .executeTakeFirst();
      return {
        projectionsWritten: 0,
        linksWritten: 0,
        chunksWritten: 0,
        chunksReused: 0,
        chunksDeleted: Number(deletedChunks.numDeletedRows ?? 0),
        purged: true,
      };
    }

    if (block.deleted_at !== null) {
      await trx
        .deleteFrom('link')
        .where('workspace_id', '=', workspaceId)
        .where('source_block_id', '=', pageBlockId)
        .execute();
      // Purge RAG chunks immediately on page trash so trashed content is never indexed
      const deletedChunks = await trx
        .deleteFrom('rag_chunk')
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageBlockId)
        .executeTakeFirst();
      return {
        projectionsWritten: 0,
        linksWritten: 0,
        chunksWritten: 0,
        chunksReused: 0,
        chunksDeleted: Number(deletedChunks.numDeletedRows ?? 0),
        purged: true,
      };
    }

    const docRow = await trx
      .selectFrom('yjs_doc')
      .select(['snapshot'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageBlockId)
      .executeTakeFirst();

    const pendingUpdates = await trx
      .selectFrom('yjs_update')
      .select(['update_blob'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageBlockId)
      .where('compacted', '=', false)
      .orderBy('id', 'asc')
      .execute();

    const ydoc = new Y.Doc();
    try {
      if (docRow && docRow.snapshot.byteLength > 0) {
        Y.applyUpdate(ydoc, new Uint8Array(docRow.snapshot));
      }
      for (const row of pendingUpdates) {
        if (row.update_blob.byteLength > 0) {
          Y.applyUpdate(ydoc, new Uint8Array(row.update_blob));
        }
      }

      const { projections, links } = extractProjectionsFromYDoc(ydoc, pageBlockId, block.title);
      const nextChunks = chunkYDoc(ydoc, pageBlockId, block.title, {
        ...(this.options.maxTokensPerChunk !== undefined
          ? { maxTokensPerChunk: this.options.maxTokensPerChunk }
          : {}),
      });

      const now = new Date();
      if (projections.length > 0) {
        await trx
          .insertInto('block_projection')
          .values(
            projections.map((p) => ({
              workspace_id: workspaceId,
              page_block_id: pageBlockId,
              block_uuid: p.blockUuid,
              block_type: p.blockType,
              position: p.position,
              plain_text: p.plainText,
              updated_at: now,
            })),
          )
          .execute();
      }

      if (links.length > 0) {
        await trx
          .insertInto('link')
          .values(
            links.map((l) => ({
              id: createUuidV7(),
              workspace_id: workspaceId,
              source_block_id: pageBlockId,
              source_inner_block_id: l.sourceInnerBlockId,
              target_block_id: l.targetBlockId,
              kind: l.kind,
            })),
          )
          .execute();
      }

      const chunkSync = await this.syncRagChunksInTx(
        trx,
        workspaceId,
        pageBlockId,
        nextChunks,
        now,
      );

      return {
        projectionsWritten: projections.length,
        linksWritten: links.length,
        chunksWritten: chunkSync.chunksWritten,
        chunksReused: chunkSync.chunksReused,
        chunksDeleted: chunkSync.chunksDeleted,
        purged: false,
      };
    } finally {
      ydoc.destroy();
    }
  }

  async projectPage(workspaceId: string, pageBlockId: string): Promise<ProjectPageResult> {
    const txRes = await this.db.transaction().execute(async (trx) => {
      await this.acquireWorkspaceLock(trx, workspaceId);
      return this.projectPageInTx(trx, workspaceId, pageBlockId);
    });

    let chunksEmbedded = 0;
    if (this.options.ragIndexer) {
      const syncRes = await this.options.ragIndexer.syncAfterProjection(workspaceId, {
        updatedPageIds: txRes.purged ? [] : [pageBlockId],
        purgedPageIds: txRes.purged ? [pageBlockId] : [],
      });
      chunksEmbedded = syncRes.chunksEmbedded;
    }

    return {
      projectionsWritten: txRes.projectionsWritten,
      linksWritten: txRes.linksWritten,
      chunksWritten: txRes.chunksWritten,
      chunksReused: txRes.chunksReused,
      chunksDeleted: txRes.chunksDeleted,
      chunksEmbedded,
    };
  }

  /**
   * Consumes settled `event_outbox` events since `projection_cursor.last_seq`
   * for a single workspace (or all workspaces if omitted) and updates projections.
   */
  async processPendingEvents(workspaceId?: string): Promise<ProcessEventsResult> {
    const workspaceIds = workspaceId
      ? [workspaceId]
      : (await this.db.selectFrom('workspace').select(['id']).orderBy('id', 'asc').execute()).map(
          (w) => w.id,
        );

    let eventsProcessed = 0;
    let pagesProjected = 0;
    let projectionsWritten = 0;
    let linksWritten = 0;
    let chunksWritten = 0;
    let chunksReused = 0;
    let chunksDeleted = 0;
    let chunksEmbedded = 0;

    for (const wsId of workspaceIds) {
      const wsResult = await this.db.transaction().execute(async (trx) => {
        await this.acquireWorkspaceLock(trx, wsId);

        const cursorRow = await trx
          .selectFrom('projection_cursor')
          .select(['last_seq'])
          .where('worker_name', '=', PROJECTIONS_WORKER_NAME)
          .where('workspace_id', '=', wsId)
          .executeTakeFirst();

        const lastSeq = cursorRow ? BigInt(cursorRow.last_seq) : 0n;

        const events = await trx
          .selectFrom('event_outbox')
          .select(['seq', 'event_type', 'payload'])
          .where('workspace_id', '=', wsId)
          .where(sql<boolean>`seq > ${lastSeq.toString()}::bigint`)
          .orderBy('seq', 'asc')
          .execute();

        if (events.length === 0) {
          return {
            events: 0,
            pages: 0,
            projections: 0,
            links: 0,
            chunksWritten: 0,
            chunksReused: 0,
            chunksDeleted: 0,
            updatedPageIds: [] as string[],
            purgedPageIds: [] as string[],
          };
        }

        const affectedBlockIds = new Set<string>();
        let maxSeq = lastSeq;

        for (const ev of events) {
          const seqBig = BigInt(ev.seq);
          if (seqBig > maxSeq) {
            maxSeq = seqBig;
          }

          if (!(PROJECTABLE_EVENT_TYPES as readonly string[]).includes(ev.event_type)) {
            continue;
          }

          const payload = ev.payload ?? {};
          const directId = payload['block_id'];
          if (typeof directId === 'string' && isUuidV7(directId)) {
            affectedBlockIds.add(directId);
          }

          for (const arrayKey of [
            'affected_block_ids',
            'restored_block_ids',
            'deleted_block_ids',
          ]) {
            const arr = payload[arrayKey];
            if (Array.isArray(arr)) {
              for (const item of arr) {
                if (typeof item === 'string' && isUuidV7(item)) {
                  affectedBlockIds.add(item);
                }
              }
            }
          }
        }

        let wsProjections = 0;
        let wsLinks = 0;
        let wsChunksWritten = 0;
        let wsChunksReused = 0;
        let wsChunksDeleted = 0;
        const updatedPageIds: string[] = [];
        const purgedPageIds: string[] = [];

        for (const blockId of affectedBlockIds) {
          const res = await this.projectPageInTx(trx, wsId, blockId);
          wsProjections += res.projectionsWritten;
          wsLinks += res.linksWritten;
          wsChunksWritten += res.chunksWritten;
          wsChunksReused += res.chunksReused;
          wsChunksDeleted += res.chunksDeleted;
          if (res.purged) {
            purgedPageIds.push(blockId);
          } else {
            updatedPageIds.push(blockId);
          }
        }

        await trx
          .insertInto('projection_cursor')
          .values({
            worker_name: PROJECTIONS_WORKER_NAME,
            workspace_id: wsId,
            last_seq: maxSeq.toString(),
            updated_at: new Date(),
          })
          .onConflict((oc) =>
            oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
              last_seq: maxSeq.toString(),
              updated_at: new Date(),
            }),
          )
          .execute();

        return {
          events: events.length,
          pages: affectedBlockIds.size,
          projections: wsProjections,
          links: wsLinks,
          chunksWritten: wsChunksWritten,
          chunksReused: wsChunksReused,
          chunksDeleted: wsChunksDeleted,
          updatedPageIds,
          purgedPageIds,
        };
      });

      if (
        this.options.ragIndexer &&
        (wsResult.updatedPageIds.length > 0 || wsResult.purgedPageIds.length > 0)
      ) {
        const syncRes = await this.options.ragIndexer.syncAfterProjection(wsId, {
          updatedPageIds: wsResult.updatedPageIds,
          purgedPageIds: wsResult.purgedPageIds,
        });
        chunksEmbedded += syncRes.chunksEmbedded;
      }

      eventsProcessed += wsResult.events;
      pagesProjected += wsResult.pages;
      projectionsWritten += wsResult.projections;
      linksWritten += wsResult.links;
      chunksWritten += wsResult.chunksWritten;
      chunksReused += wsResult.chunksReused;
      chunksDeleted += wsResult.chunksDeleted;
    }

    return {
      eventsProcessed,
      pagesProjected,
      projectionsWritten,
      linksWritten,
      chunksWritten,
      chunksReused,
      chunksDeleted,
      chunksEmbedded,
    };
  }

  /**
   * Idempotently rebuilds all `block_projection`, `link`, and `rag_chunk` rows
   * from authoritative `block` + `yjs_doc` + uncompacted `yjs_update` state,
   * preserving unchanged `content_hash` embeddings.
   * Powers `yesson projections rebuild`.
   */
  async rebuildAll(workspaceId?: string): Promise<RebuildProjectionsResult> {
    const workspaceIds = workspaceId
      ? [workspaceId]
      : (await this.db.selectFrom('workspace').select(['id']).orderBy('id', 'asc').execute()).map(
          (w) => w.id,
        );

    let pagesProcessed = 0;
    let projectionsWritten = 0;
    let linksWritten = 0;
    let chunksWritten = 0;
    let chunksReused = 0;
    let chunksDeleted = 0;
    let chunksEmbedded = 0;

    for (const wsId of workspaceIds) {
      const wsActivePageIds: string[] = [];
      const wsPurgedPageIds: string[] = [];

      await this.db.transaction().execute(async (trx) => {
        await this.acquireWorkspaceLock(trx, wsId);

        await trx.deleteFrom('block_projection').where('workspace_id', '=', wsId).execute();
        await trx.deleteFrom('link').where('workspace_id', '=', wsId).execute();

        // Purge any rag_chunk rows belonging to trashed/deleted pages
        const staleChunks = await sql<{ page_id: string }>`
          DELETE FROM rag_chunk rc
          WHERE rc.workspace_id = ${wsId}::uuid
            AND NOT EXISTS (
              SELECT 1 FROM block b
              WHERE b.id = rc.page_id
                AND b.workspace_id = rc.workspace_id
                AND b.deleted_at IS NULL
            )
          RETURNING rc.page_id
        `.execute(trx);
        chunksDeleted += staleChunks.rows.length;
        for (const r of staleChunks.rows) {
          wsPurgedPageIds.push(r.page_id);
        }

        const activeBlocks = await trx
          .selectFrom('block')
          .select(['id'])
          .where('workspace_id', '=', wsId)
          .where('deleted_at', 'is', null)
          .orderBy('id', 'asc')
          .execute();

        for (const blk of activeBlocks) {
          const res = await this.projectPageInTx(trx, wsId, blk.id);
          pagesProcessed += 1;
          projectionsWritten += res.projectionsWritten;
          linksWritten += res.linksWritten;
          chunksWritten += res.chunksWritten;
          chunksReused += res.chunksReused;
          chunksDeleted += res.chunksDeleted;
          wsActivePageIds.push(blk.id);
        }

        // Re-emit relation links from authoritative relation_edge table
        const relationEdges = await trx
          .selectFrom('relation_edge')
          .innerJoin('block as src', (join) =>
            join
              .onRef('src.id', '=', 'relation_edge.source_row_id')
              .onRef('src.workspace_id', '=', 'relation_edge.workspace_id'),
          )
          .innerJoin('block as tgt', (join) =>
            join
              .onRef('tgt.id', '=', 'relation_edge.target_row_id')
              .onRef('tgt.workspace_id', '=', 'relation_edge.workspace_id'),
          )
          .select([
            'relation_edge.source_row_id',
            'relation_edge.property_id',
            'relation_edge.target_row_id',
          ])
          .where('relation_edge.workspace_id', '=', wsId)
          .where('src.deleted_at', 'is', null)
          .where('tgt.deleted_at', 'is', null)
          .execute();

        for (const edge of relationEdges) {
          await sql`
            INSERT INTO link (id, workspace_id, source_block_id, source_inner_block_id, target_block_id, kind)
            VALUES (
              ${createUuidV7()}::uuid,
              ${wsId}::uuid,
              ${edge.source_row_id}::uuid,
              ${edge.property_id}::uuid,
              ${edge.target_row_id}::uuid,
              'relation'
            )
            ON CONFLICT DO NOTHING
          `.execute(trx);
          linksWritten += 1;
        }

        const latestEvent = await trx
          .selectFrom('event_outbox')
          .select(['seq'])
          .where('workspace_id', '=', wsId)
          .orderBy('seq', 'desc')
          .limit(1)
          .executeTakeFirst();

        const syncedSeq = latestEvent ? latestEvent.seq : '0';

        await trx
          .insertInto('projection_cursor')
          .values({
            worker_name: PROJECTIONS_WORKER_NAME,
            workspace_id: wsId,
            last_seq: syncedSeq,
            updated_at: new Date(),
          })
          .onConflict((oc) =>
            oc.columns(['worker_name', 'workspace_id']).doUpdateSet({
              last_seq: syncedSeq,
              updated_at: new Date(),
            }),
          )
          .execute();
      });

      if (this.options.ragIndexer && (wsActivePageIds.length > 0 || wsPurgedPageIds.length > 0)) {
        const syncRes = await this.options.ragIndexer.syncAfterProjection(wsId, {
          updatedPageIds: wsActivePageIds,
          purgedPageIds: Array.from(new Set(wsPurgedPageIds)),
        });
        chunksEmbedded += syncRes.chunksEmbedded;
      }
    }

    return {
      workspacesProcessed: workspaceIds.length,
      pagesProcessed,
      projectionsWritten,
      linksWritten,
      chunksWritten,
      chunksReused,
      chunksDeleted,
      chunksEmbedded,
    };
  }
}
