import { createUuidV7, isUuidV7 } from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../db/types.js';
import { HttpError } from '../modules/blocks/errors.js';

export interface ParsedDocumentName {
  workspaceId: string;
  blockId: string;
}

/**
 * Parses Hocuspocus document names of the form `page:<workspaceId>:<blockId>`,
 * `sync:<workspaceId>:<syncGroupId>`, or `<workspaceId>:<blockId>`.
 */
export function parseYjsDocumentName(documentName: string): ParsedDocumentName {
  const parts = documentName.split(':');
  let workspaceId: string | undefined;
  let blockId: string | undefined;

  if (parts.length === 3 && (parts[0] === 'page' || parts[0] === 'sync')) {
    workspaceId = parts[1];
    blockId = parts[2];
  } else if (parts.length === 2) {
    workspaceId = parts[0];
    blockId = parts[1];
  }

  if (!workspaceId || !blockId || !isUuidV7(workspaceId) || !isUuidV7(blockId)) {
    throw new Error(
      `Invalid Yjs document name "${documentName}": expected "page:<workspaceUuidV7>:<blockUuidV7>" or "sync:<workspaceUuidV7>:<syncGroupUuidV7>"`,
    );
  }

  return { workspaceId, blockId };
}

export function formatYjsDocumentName(workspaceId: string, blockId: string): string {
  return `page:${workspaceId}:${blockId}`;
}

export function formatSyncedYjsDocumentName(workspaceId: string, syncGroupId: string): string {
  return `sync:${workspaceId}:${syncGroupId}`;
}

export interface YjsPersistenceOptions {
  /** Minimum elapsed ms before taking a new periodic `page_snapshot` (default: 5 minutes). */
  snapshotIntervalMs?: number;
  /** Take a new `page_snapshot` every N stored state vector versions (default: 10). */
  snapshotEveryNVersions?: number;
}

export interface StoreDocumentResult {
  version: number;
  compactedCount: number;
  snapshotCreated: boolean;
}

export class YjsPersistenceService {
  private readonly snapshotIntervalMs: number;
  private readonly snapshotEveryNVersions: number;

  constructor(
    private readonly db: Kysely<Database>,
    options: YjsPersistenceOptions = {},
  ) {
    this.snapshotIntervalMs = options.snapshotIntervalMs ?? 5 * 60 * 1000;
    this.snapshotEveryNVersions = options.snapshotEveryNVersions ?? 10;
  }

  /**
   * Loads the authoritative Yjs state by merging `yjs_doc.snapshot` with any
   * uncompacted tail updates in `yjs_update`. Guarantees zero data loss even
   * after an abrupt crash prior to compaction.
   */
  async loadDocument(workspaceId: string, blockId: string): Promise<Uint8Array | null> {
    const docRow = await this.db
      .selectFrom('yjs_doc')
      .select(['snapshot'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .executeTakeFirst();

    const pendingUpdates = await this.db
      .selectFrom('yjs_update')
      .select(['update_blob'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .where('compacted', '=', false)
      .orderBy('id', 'asc')
      .execute();

    const chunks: Uint8Array[] = [];
    if (docRow && docRow.snapshot.byteLength > 0) {
      chunks.push(new Uint8Array(docRow.snapshot));
    }
    for (const row of pendingUpdates) {
      if (row.update_blob.byteLength > 0) {
        chunks.push(new Uint8Array(row.update_blob));
      }
    }

    if (chunks.length === 0) {
      return null;
    }
    if (chunks.length === 1) {
      return chunks[0]!;
    }
    return Y.mergeUpdates(chunks);
  }

  /**
   * Appends an incremental binary Yjs update to `yjs_update` for crash durability
   * before periodic compaction runs in `storeDocument`. Enforces server-side page lock.
   */
  async appendUpdate(workspaceId: string, blockId: string, update: Uint8Array): Promise<void> {
    if (update.byteLength === 0) {
      return;
    }
    const blockLock = await this.db
      .selectFrom('block')
      .select(['is_locked'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .executeTakeFirst();
    if (blockLock?.is_locked) {
      throw new HttpError(423, 'locked', `Page ${blockId} is locked; Yjs update rejected`);
    }
    await this.db
      .insertInto('yjs_update')
      .values({
        workspace_id: workspaceId,
        block_id: blockId,
        update_blob: Buffer.from(update),
        compacted: false,
      })
      .execute();
  }

  /**
   * Persists the full settled Yjs state into `yjs_doc`, compacts uncompacted
   * `yjs_update` rows, periodically writes a `page_snapshot` record, and emits
   * a transactional `yjs.stored` event to `event_outbox`. Enforces server-side page lock.
   */
  async storeDocument(
    workspaceId: string,
    blockId: string,
    stateUpdate: Uint8Array,
    options: { actorId?: string | null; forceSnapshot?: boolean } = {},
  ): Promise<StoreDocumentResult> {
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${blockId}))`.execute(trx);

      const blockLock = await trx
        .selectFrom('block')
        .select(['id', 'is_locked'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .executeTakeFirst();
      if (!blockLock) {
        throw new HttpError(
          404,
          'not_found',
          `Block ${blockId} not found in workspace ${workspaceId}; document store rejected`,
        );
      }
      if (blockLock.is_locked) {
        throw new HttpError(423, 'locked', `Page ${blockId} is locked; document store rejected`);
      }

      const existingDoc = await trx
        .selectFrom('yjs_doc')
        .select(['snapshot', 'state_vector_version'])
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .forUpdate()
        .executeTakeFirst();

      const uncompacted = await trx
        .selectFrom('yjs_update')
        .select(['id', 'update_blob'])
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .where('compacted', '=', false)
        .orderBy('id', 'asc')
        .execute();

      const chunks: Uint8Array[] = [];
      if (existingDoc && existingDoc.snapshot.byteLength > 0) {
        chunks.push(new Uint8Array(existingDoc.snapshot));
      }
      for (const row of uncompacted) {
        if (row.update_blob.byteLength > 0) {
          chunks.push(new Uint8Array(row.update_blob));
        }
      }
      if (stateUpdate.byteLength > 0) {
        chunks.push(stateUpdate);
      }

      const mergedBytes =
        chunks.length === 0
          ? Y.encodeStateAsUpdate(new Y.Doc())
          : chunks.length === 1
            ? chunks[0]!
            : Y.mergeUpdates(chunks);

      const mergedBuffer = Buffer.from(mergedBytes);
      const nextVersion = (existingDoc?.state_vector_version ?? 0) + 1;
      const now = new Date();

      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: blockId,
          workspace_id: workspaceId,
          snapshot: mergedBuffer,
          state_vector_version: nextVersion,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc
            .column('block_id')
            .doUpdateSet({
              snapshot: mergedBuffer,
              state_vector_version: nextVersion,
              updated_at: now,
            })
            .where('yjs_doc.workspace_id', '=', workspaceId),
        )
        .execute();

      let compactedCount = 0;
      if (uncompacted.length > 0) {
        const maxId = uncompacted[uncompacted.length - 1]!.id;
        await trx
          .deleteFrom('yjs_update')
          .where('workspace_id', '=', workspaceId)
          .where('block_id', '=', blockId)
          .where('id', '<=', maxId)
          .execute();
        compactedCount = uncompacted.length;
      }

      const lastSnapshot = await trx
        .selectFrom('page_snapshot')
        .select(['state_vector_version', 'created_at'])
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst();

      const shouldSnapshot =
        options.forceSnapshot === true ||
        !lastSnapshot ||
        now.getTime() - new Date(lastSnapshot.created_at).getTime() >= this.snapshotIntervalMs ||
        nextVersion - lastSnapshot.state_vector_version >= this.snapshotEveryNVersions;

      if (shouldSnapshot) {
        const blockRow = await trx
          .selectFrom('block')
          .select(['title'])
          .where('workspace_id', '=', workspaceId)
          .where('id', '=', blockId)
          .executeTakeFirst();

        await trx
          .insertInto('page_snapshot')
          .values({
            id: createUuidV7(),
            workspace_id: workspaceId,
            block_id: blockId,
            title: blockRow?.title ?? '',
            yjs_state: mergedBuffer,
            state_vector_version: nextVersion,
            actor_id: options.actorId ?? null,
          })
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'yjs.stored',
          actor_id: options.actorId ?? null,
          payload: JSON.stringify({
            block_id: blockId,
            state_vector_version: nextVersion,
            compacted_updates: compactedCount,
            snapshot_created: shouldSnapshot,
          }),
        })
        .execute();

      return {
        version: nextVersion,
        compactedCount,
        snapshotCreated: shouldSnapshot,
      };
    });
  }
}
