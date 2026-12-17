import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../../db/types.js';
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
}

export interface ProcessEventsResult {
  eventsProcessed: number;
  pagesProjected: number;
  projectionsWritten: number;
  linksWritten: number;
}

export interface RebuildProjectionsResult {
  workspacesProcessed: number;
  pagesProcessed: number;
  projectionsWritten: number;
  linksWritten: number;
}

/**
 * Single-writer asynchronous projections worker.
 *
 * Uses a PostgreSQL transaction-scoped advisory lock (`pg_advisory_xact_lock`)
 * per workspace so concurrent processes never race when mutating
 * `block_projection`, `link`, or `projection_cursor`.
 */
export class ProjectionsWorker {
  constructor(private readonly db: Kysely<Database>) {}

  private async acquireWorkspaceLock(
    trx: Transaction<Database>,
    workspaceId: string,
  ): Promise<void> {
    const lockKey = `yesson:${PROJECTIONS_WORKER_NAME}:${workspaceId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`.execute(trx);
  }

  private async projectPageInTx(
    trx: Transaction<Database>,
    workspaceId: string,
    pageBlockId: string,
  ): Promise<ProjectPageResult> {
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
      // Permanently deleted block: purge any outgoing/incoming links referencing it as well
      await trx
        .deleteFrom('link')
        .where('workspace_id', '=', workspaceId)
        .where((eb) =>
          eb.or([eb('source_block_id', '=', pageBlockId), eb('target_block_id', '=', pageBlockId)]),
        )
        .execute();
      return { projectionsWritten: 0, linksWritten: 0 };
    }

    if (block.deleted_at !== null) {
      await trx
        .deleteFrom('link')
        .where('workspace_id', '=', workspaceId)
        .where('source_block_id', '=', pageBlockId)
        .execute();
      return { projectionsWritten: 0, linksWritten: 0 };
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

      return {
        projectionsWritten: projections.length,
        linksWritten: links.length,
      };
    } finally {
      ydoc.destroy();
    }
  }

  async projectPage(workspaceId: string, pageBlockId: string): Promise<ProjectPageResult> {
    return this.db.transaction().execute(async (trx) => {
      await this.acquireWorkspaceLock(trx, workspaceId);
      return this.projectPageInTx(trx, workspaceId, pageBlockId);
    });
  }

  /**
   * Consumes settled `event_outbox` events since `projection_cursor.last_seq`
   * for a single workspace (or all workspaces if omitted) and updates projections.
   */
  async processPendingEvents(workspaceId?: string): Promise<ProcessEventsResult> {
    const workspaceIds = workspaceId
      ? [workspaceId]
      : (
          await this.db
            .selectFrom('workspace')
            .select(['id'])
            .orderBy('id', 'asc')
            .execute()
        ).map((w) => w.id);

    let eventsProcessed = 0;
    let pagesProjected = 0;
    let projectionsWritten = 0;
    let linksWritten = 0;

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
          return { events: 0, pages: 0, projections: 0, links: 0 };
        }

        const affectedBlockIds = new Set<string>();
        let maxSeq = lastSeq;

        for (const ev of events) {
          const seqBig = BigInt(ev.seq);
          if (seqBig > maxSeq) {
            maxSeq = seqBig;
          }

          if (
            !(PROJECTABLE_EVENT_TYPES as readonly string[]).includes(ev.event_type)
          ) {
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
        for (const blockId of affectedBlockIds) {
          const res = await this.projectPageInTx(trx, wsId, blockId);
          wsProjections += res.projectionsWritten;
          wsLinks += res.linksWritten;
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
        };
      });

      eventsProcessed += wsResult.events;
      pagesProjected += wsResult.pages;
      projectionsWritten += wsResult.projections;
      linksWritten += wsResult.links;
    }

    return {
      eventsProcessed,
      pagesProjected,
      projectionsWritten,
      linksWritten,
    };
  }

  /**
   * Idempotently rebuilds all `block_projection` and `link` rows from
   * authoritative `block` + `yjs_doc` + uncompacted `yjs_update` state.
   * Powers `yesson projections rebuild`.
   */
  async rebuildAll(workspaceId?: string): Promise<RebuildProjectionsResult> {
    const workspaceIds = workspaceId
      ? [workspaceId]
      : (
          await this.db
            .selectFrom('workspace')
            .select(['id'])
            .orderBy('id', 'asc')
            .execute()
        ).map((w) => w.id);

    let pagesProcessed = 0;
    let projectionsWritten = 0;
    let linksWritten = 0;

    for (const wsId of workspaceIds) {
      await this.db.transaction().execute(async (trx) => {
        await this.acquireWorkspaceLock(trx, wsId);

        await trx.deleteFrom('block_projection').where('workspace_id', '=', wsId).execute();
        await trx.deleteFrom('link').where('workspace_id', '=', wsId).execute();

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
    }

    return {
      workspacesProcessed: workspaceIds.length,
      pagesProcessed,
      projectionsWritten,
      linksWritten,
    };
  }
}
