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
import { YjsPersistenceService } from '../../realtime/yjs-persistence.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import { HttpError } from './errors.js';

interface SyncedMemoryRecord {
  state: Uint8Array;
  unsynced: boolean;
  updatedAt: string;
}

function parseUuidV7OrThrow(raw: unknown): string {
  const result = uuidV7Schema.safeParse(raw);
  if (!result.success) {
    throw new HttpError(400, 'validation_error', 'Invalid UUIDv7 parameter', {
      issues: result.error.issues,
    });
  }
  return result.data;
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
  const unsyncedGroups = new Set<string>();

  const keyFor = (workspaceId: string, syncGroupId: string) => `${workspaceId}:${syncGroupId}`;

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
      const state = await persistence.loadDocument(workspaceId, syncGroupId);
      if (!state) {
        throw new HttpError(404, 'not_found', `Synced block group ${syncGroupId} not found`);
      }
      return reply.status(200).send(
        SyncedBlockStateSchema.parse({
          sync_group_id: syncGroupId,
          workspace_id: workspaceId,
          state_base64: Buffer.from(state).toString('base64'),
          unsynced: unsyncedGroups.has(key),
          updated_at: new Date().toISOString(),
        }),
      );
    }

    const record = memoryStore.get(key);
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
    const parsed = UpsertSyncedBlockRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'validation_error', 'Invalid synced block payload', {
        issues: parsed.error.issues,
      });
    }

    const { workspace_id: workspaceId, state_base64: stateBase64 } = parsed.data;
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
      const existing = await persistence.loadDocument(workspaceId, syncGroupId);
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
          unsynced: unsyncedGroups.has(key),
          updated_at: now,
        }),
      );
    }

    const prev = memoryStore.get(key);
    const merged =
      prev && prev.state.byteLength > 0
        ? Y.mergeUpdates([prev.state, incomingUpdate])
        : incomingUpdate;
    memoryStore.set(key, {
      state: merged,
      unsynced: false,
      updatedAt: now,
    });

    return reply.status(200).send(
      SyncedBlockStateSchema.parse({
        sync_group_id: syncGroupId,
        workspace_id: workspaceId,
        state_base64: Buffer.from(merged).toString('base64'),
        unsynced: false,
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

    unsyncedGroups.add(key);
    const existing = memoryStore.get(key);
    if (existing) {
      memoryStore.set(key, {
        ...existing,
        unsynced: true,
        updatedAt: new Date().toISOString(),
      });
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
