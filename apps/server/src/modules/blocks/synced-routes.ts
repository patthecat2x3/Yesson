import {
  type PermissionAction,
  SyncedBlockStateSchema,
  UnsyncAllResponseSchema,
  UpsertSyncedBlockRequestSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { type Kysely, sql } from 'kysely';
import * as Y from 'yjs';
import type { Database } from '../../db/types.js';
import { parseOrThrow, toIso } from '../../lib/helpers.js';
import { YjsPersistenceService } from '../../realtime/yjs-persistence.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import { HttpError } from './errors.js';

interface SyncedMemoryRecord {
  state: Uint8Array;
  unsynced: boolean;
  updatedAt: string;
}

const MAX_MEMORY_SYNCED_GROUPS = 256;

function parseUuidV7OrThrow(raw: unknown): string {
  return parseOrThrow(uuidV7Schema, raw, 'Invalid UUIDv7 parameter');
}

function setBoundedMemoryRecord(
  store: Map<string, SyncedMemoryRecord>,
  key: string,
  record: SyncedMemoryRecord,
): void {
  if (store.has(key)) {
    store.delete(key);
  }
  store.set(key, record);
  while (store.size > MAX_MEMORY_SYNCED_GROUPS) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function getBoundedMemoryRecord(
  store: Map<string, SyncedMemoryRecord>,
  key: string,
): SyncedMemoryRecord | undefined {
  const existing = store.get(key);
  if (!existing) return undefined;
  store.delete(key);
  store.set(key, existing);
  return existing;
}

function resolveWorkspaceId(request: FastifyRequest): string {
  const query = request.query as Record<string, unknown> | undefined;
  const headerVal = request.headers['x-workspace-id'];
  const raw =
    (typeof query?.['workspace_id'] === 'string' ? query['workspace_id'] : undefined) ??
    (typeof headerVal === 'string' ? headerVal : undefined);
  return parseUuidV7OrThrow(raw);
}

async function assertSyncedBlockAccess(
  db: Kysely<Database> | null,
  permissionsService: PermissionsService | undefined,
  request: FastifyRequest,
  workspaceId: string,
  syncGroupId: string,
  action: PermissionAction,
  fallbackActorId?: unknown,
): Promise<void> {
  if (!db) {
    return;
  }
  if (!permissionsService) {
    throw new HttpError(403, 'forbidden', 'Permissions service unavailable for synced blocks');
  }

  const actorId = resolveRequestActorId(request, fallbackActorId);
  const backingBlock = await db
    .selectFrom('block')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('id', '=', syncGroupId)
    .executeTakeFirst();

  if (backingBlock) {
    await permissionsService.assertCan(workspaceId, syncGroupId, actorId, action);
    return;
  }

  // Check if this synced block group is referenced on any active page (link, Yjs snapshot, or uncompacted Yjs updates)
  const [linkRefs, yjsRefs, yjsUpdateRefs] = await Promise.all([
    sql<{ source_block_id: string }>`
      SELECT DISTINCT l.source_block_id
      FROM link l
      INNER JOIN block b ON b.id = l.source_block_id AND b.workspace_id = l.workspace_id
      WHERE l.workspace_id = ${workspaceId}::uuid
        AND b.deleted_at IS NULL
        AND l.kind = 'synced_block'
        AND (
          l.target_block_id = ${syncGroupId}::uuid
          OR l.source_inner_block_id = ${syncGroupId}::uuid
        )
    `.execute(db),
    sql<{ block_id: string }>`
      SELECT y.block_id
      FROM yjs_doc y
      INNER JOIN block b ON b.id = y.block_id AND b.workspace_id = y.workspace_id
      WHERE y.workspace_id = ${workspaceId}::uuid
        AND b.deleted_at IS NULL
        AND position(convert_to(${syncGroupId}, 'UTF8') in y.snapshot) > 0
    `.execute(db),
    sql<{ block_id: string }>`
      SELECT DISTINCT u.block_id
      FROM yjs_update u
      INNER JOIN block b ON b.id = u.block_id AND b.workspace_id = u.workspace_id
      WHERE u.workspace_id = ${workspaceId}::uuid
        AND b.deleted_at IS NULL
        AND position(convert_to(${syncGroupId}, 'UTF8') in u.update_blob) > 0
    `.execute(db),
  ]);

  const referencingPageIds = new Set<string>();
  for (const r of linkRefs.rows) referencingPageIds.add(r.source_block_id);
  for (const r of yjsRefs.rows) referencingPageIds.add(r.block_id);
  for (const r of yjsUpdateRefs.rows) referencingPageIds.add(r.block_id);

  if (referencingPageIds.size > 0) {
    let canReadAny = false;
    for (const pageId of referencingPageIds) {
      const eff = await permissionsService.evaluate(workspaceId, pageId, actorId);
      if (eff.capabilities.can_read) {
        canReadAny = true;
      }
      if (await permissionsService.can(workspaceId, pageId, actorId, action)) {
        return;
      }
    }
    if (canReadAny) {
      throw new HttpError(
        403,
        'forbidden',
        `Insufficient permission to perform "${action}" on synced block ${syncGroupId}`,
      );
    }
    throw new HttpError(404, 'not_found', `Synced block group ${syncGroupId} not found`);
  }

  const actor = await permissionsService.resolveActor(workspaceId, actorId);
  if (actor.isLegacyOpenWorkspace && !request.authSession && request.allowActorSpoofing) {
    return;
  }

  if (!actorId) {
    throw new HttpError(401, 'unauthorized', 'Authentication required');
  }

  if (!actor.isNonGuestMember) {
    throw new HttpError(404, 'not_found', `Synced block group ${syncGroupId} not found`);
  }
}

/**
 * Internal Synced Block resolution endpoints (SDD-01 §2.4, R2 workspace-scoped).
 * Enforces inherited `PermissionsService` ACLs on GET / PUT / unsync-all.
 * Persists shared Yjs sub-doc state in Postgres (`yjs_doc`) when configured, with a
 * clean workspace-scoped in-memory fallback when running without a database.
 */
export function registerSyncedBlockRoutes(
  app: FastifyInstance,
  db: Kysely<Database> | null,
  permissionsService?: PermissionsService,
): void {
  const persistence = db ? new YjsPersistenceService(db) : null;
  const memoryStore = new Map<string, SyncedMemoryRecord>();

  const keyFor = (workspaceId: string, syncGroupId: string) => `${workspaceId}:${syncGroupId}`;

  const getPersistedUnsyncedState = async (
    workspaceId: string,
    syncGroupId: string,
  ): Promise<{ unsynced: boolean; updatedAt: string | null }> => {
    if (!db) return { unsynced: false, updatedAt: null };
    const row = await db
      .selectFrom('synced_block_state')
      .select(['unsynced', 'updated_at'])
      .where('workspace_id', '=', workspaceId)
      .where('sync_group_id', '=', syncGroupId)
      .executeTakeFirst();
    if (!row) return { unsynced: false, updatedAt: null };
    return {
      unsynced: row.unsynced,
      updatedAt: toIso(row.updated_at),
    };
  };

  app.get('/internal/synced-blocks/:syncGroupId', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const syncGroupId = parseUuidV7OrThrow(params['syncGroupId']);
    const workspaceId = resolveWorkspaceId(request);
    await assertSyncedBlockAccess(
      db,
      permissionsService,
      request,
      workspaceId,
      syncGroupId,
      'read',
      query?.['actor_id'],
    );
    const key = keyFor(workspaceId, syncGroupId);

    if (persistence) {
      const [state, syncMeta] = await Promise.all([
        persistence.loadDocument(workspaceId, syncGroupId),
        getPersistedUnsyncedState(workspaceId, syncGroupId),
      ]);
      if (!state) {
        throw new HttpError(404, 'not_found', `Synced block group ${syncGroupId} not found`);
      }
      return reply.status(200).send(
        SyncedBlockStateSchema.parse({
          sync_group_id: syncGroupId,
          workspace_id: workspaceId,
          state_base64: Buffer.from(state).toString('base64'),
          unsynced: syncMeta.unsynced,
          updated_at: syncMeta.updatedAt ?? new Date().toISOString(),
        }),
      );
    }

    const record = getBoundedMemoryRecord(memoryStore, key);
    if (!record) {
      throw new HttpError(404, 'not_found', `Synced block group ${syncGroupId} not found`);
    }
    return reply.status(200).send(
      SyncedBlockStateSchema.parse({
        sync_group_id: syncGroupId,
        workspace_id: workspaceId,
        state_base64: Buffer.from(record.state).toString('base64'),
        unsynced: record.unsynced,
        updated_at: record.updatedAt,
      }),
    );
  });

  app.put('/internal/synced-blocks/:syncGroupId', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const syncGroupId = parseUuidV7OrThrow(params['syncGroupId']);
    const rawBody = (request.body ?? {}) as Record<string, unknown>;
    const parsed = parseOrThrow(
      UpsertSyncedBlockRequestSchema,
      request.body,
      'Invalid synced block payload',
    );

    const { workspace_id: workspaceId, state_base64: stateBase64 } = parsed;
    await assertSyncedBlockAccess(
      db,
      permissionsService,
      request,
      workspaceId,
      syncGroupId,
      'edit_content',
      rawBody['actor_id'],
    );
    const incomingUpdate = new Uint8Array(Buffer.from(stateBase64, 'base64'));
    const key = keyFor(workspaceId, syncGroupId);
    const now = new Date().toISOString();

    if (persistence) {
      const [existing, syncMeta] = await Promise.all([
        persistence.loadDocument(workspaceId, syncGroupId),
        getPersistedUnsyncedState(workspaceId, syncGroupId),
      ]);
      const merged =
        existing && existing.byteLength > 0
          ? Y.mergeUpdates([existing, incomingUpdate])
          : incomingUpdate;
      await persistence.storeDocument(workspaceId, syncGroupId, merged);
      return reply.status(200).send(
        SyncedBlockStateSchema.parse({
          sync_group_id: syncGroupId,
          workspace_id: workspaceId,
          state_base64: Buffer.from(merged).toString('base64'),
          unsynced: syncMeta.unsynced,
          updated_at: now,
        }),
      );
    }

    const prev = getBoundedMemoryRecord(memoryStore, key);
    const merged =
      prev && prev.state.byteLength > 0
        ? Y.mergeUpdates([prev.state, incomingUpdate])
        : incomingUpdate;
    setBoundedMemoryRecord(memoryStore, key, {
      state: merged,
      unsynced: prev?.unsynced ?? false,
      updatedAt: now,
    });

    return reply.status(200).send(
      SyncedBlockStateSchema.parse({
        sync_group_id: syncGroupId,
        workspace_id: workspaceId,
        state_base64: Buffer.from(merged).toString('base64'),
        unsynced: prev?.unsynced ?? false,
        updated_at: now,
      }),
    );
  });

  app.post('/internal/synced-blocks/:syncGroupId/unsync-all', async (request, reply) => {
    const params = request.params as Record<string, unknown>;
    const query = request.query as Record<string, unknown> | undefined;
    const syncGroupId = parseUuidV7OrThrow(params['syncGroupId']);
    const workspaceId = resolveWorkspaceId(request);
    await assertSyncedBlockAccess(
      db,
      permissionsService,
      request,
      workspaceId,
      syncGroupId,
      'edit',
      query?.['actor_id'],
    );
    const key = keyFor(workspaceId, syncGroupId);

    if (db) {
      const nowDate = new Date();
      await db
        .insertInto('synced_block_state')
        .values({
          workspace_id: workspaceId,
          sync_group_id: syncGroupId,
          unsynced: true,
          updated_at: nowDate,
        })
        .onConflict((oc) =>
          oc.columns(['workspace_id', 'sync_group_id']).doUpdateSet({
            unsynced: true,
            updated_at: nowDate,
          }),
        )
        .execute();
    } else {
      const existing = getBoundedMemoryRecord(memoryStore, key);
      if (existing) {
        setBoundedMemoryRecord(memoryStore, key, {
          ...existing,
          unsynced: true,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    return reply.status(200).send(
      UnsyncAllResponseSchema.parse({
        sync_group_id: syncGroupId,
        workspace_id: workspaceId,
        unsynced: true,
      }),
    );
  });
}
