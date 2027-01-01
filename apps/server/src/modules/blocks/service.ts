import {
  type Block,
  type BlockType,
  type CreatePageRequest,
  type CreateSnapshotRequest,
  type CreateWorkspaceRequest,
  type DuplicatePageRequest,
  type IconCover,
  type MoveBlockRequest,
  type PageSettings,
  type PageSnapshotDetail,
  type PageSnapshotSummary,
  type PermanentDeleteResponse,
  type RestoreSnapshotRequest,
  type RestoreSnapshotResponse,
  type UpdatePageRequest,
  type UpdateWorkspaceRequest,
  type Workspace,
  createUuidV7,
  generateSortKeyBetween,
} from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type { BlockRow, Database, WorkspaceRow } from '../../db/types.js';
import {
  collectCollectionIndexedPropertyIds,
  dropPropertyExpressionIndexes,
  ensureCollectionPropertyExpressionIndexes,
} from '../databases/indexes.js';
import { HttpError } from './errors.js';
import { toIso } from '../../lib/helpers.js';

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function cloneYXmlNode(node: Y.XmlElement | Y.XmlText | Y.XmlHook): Y.XmlElement | Y.XmlText {
  if (node instanceof Y.XmlText) {
    const clonedText = new Y.XmlText();
    const delta = node.toDelta();
    if (Array.isArray(delta) && delta.length > 0) {
      clonedText.applyDelta(delta);
    }
    return clonedText;
  }
  const clonedEl = new Y.XmlElement(node instanceof Y.XmlElement ? node.nodeName : 'paragraph');
  if (node instanceof Y.XmlElement) {
    const attrs = node.getAttributes();
    for (const [key, val] of Object.entries(attrs)) {
      if (val !== undefined && val !== null) {
        clonedEl.setAttribute(key, val as string);
      }
    }
    const children: Array<Y.XmlElement | Y.XmlText> = [];
    for (const child of node.toArray()) {
      if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
        children.push(cloneYXmlNode(child));
      }
    }
    if (children.length > 0) {
      clonedEl.insert(0, children);
    }
  }
  return clonedEl;
}

/**
 * Builds a forward CRDT restore state on top of `currentStateBytes` so that any live Hocuspocus
 * peer or client syncing against the restored `yjs_doc` converges monotonically to `targetStateBytes`
 * (strictly higher Lamport clocks; never silently overwritten by newer peer updates).
 */
export function buildForwardCrdtRestoreState(
  currentStateBytes: Uint8Array | null,
  targetStateBytes: Uint8Array,
): Buffer {
  const liveDoc = new Y.Doc();
  const targetDoc = new Y.Doc();
  try {
    if (currentStateBytes && currentStateBytes.byteLength > 0) {
      Y.applyUpdate(liveDoc, currentStateBytes);
    }
    if (targetStateBytes.byteLength > 0) {
      Y.applyUpdate(targetDoc, targetStateBytes);
    }

    const hadTargetPm = targetDoc.share.has('prosemirror');
    const hadLivePm = liveDoc.share.has('prosemirror');
    const hadTargetBodyText = targetDoc.share.has('body');
    const hadLiveBodyText = liveDoc.share.has('body');

    liveDoc.transact(() => {
      if (hadTargetPm || hadLivePm) {
        const liveFrag = liveDoc.getXmlFragment('prosemirror');
        if (liveFrag.length > 0) {
          liveFrag.delete(0, liveFrag.length);
        }
        if (hadTargetPm) {
          const targetFrag = targetDoc.getXmlFragment('prosemirror');
          const clonedChildren: Array<Y.XmlElement | Y.XmlText> = [];
          for (const child of targetFrag.toArray()) {
            if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
              clonedChildren.push(cloneYXmlNode(child));
            }
          }
          if (clonedChildren.length > 0) {
            liveFrag.insert(0, clonedChildren);
          }
        }
      }

      if (hadTargetBodyText || hadLiveBodyText) {
        const liveText = liveDoc.getText('body');
        if (liveText.length > 0) {
          liveText.delete(0, liveText.length);
        }
        if (hadTargetBodyText) {
          const delta = targetDoc.getText('body').toDelta();
          if (Array.isArray(delta) && delta.length > 0) {
            liveText.applyDelta(delta);
          }
        }
      }
    });

    return Buffer.from(Y.encodeStateAsUpdate(liveDoc));
  } finally {
    liveDoc.destroy();
    targetDoc.destroy();
  }
}

export function serializeWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export function serializeBlock(row: BlockRow): Block {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    teamspace_id: row.teamspace_id,
    parent_id: row.parent_id,
    type: row.type as BlockType,
    title: row.title,
    icon_cover: (row.icon_cover ?? {}) as IconCover,
    page_settings: (row.page_settings ?? {}) as PageSettings,
    properties: row.properties ?? {},
    sort_key: row.sort_key,
    is_locked: row.is_locked,
    restrict_access: row.restrict_access,
    archived_at: toNullableIso(row.archived_at),
    deleted_at: toNullableIso(row.deleted_at),
    created_by: row.created_by ?? null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

async function appendOutboxEvent(
  trx: Transaction<Database>,
  workspaceId: string,
  eventType: string,
  payload: Record<string, unknown>,
  actorId: string | null = null,
): Promise<void> {
  await trx
    .insertInto('event_outbox')
    .values({
      workspace_id: workspaceId,
      event_type: eventType,
      actor_id: actorId,
      payload: JSON.stringify(payload),
    })
    .execute();
}

async function computeSiblingSortKey(
  trx: Transaction<Database>,
  workspaceId: string,
  parentId: string | null,
  options: {
    beforeBlockId?: string | null;
    afterBlockId?: string | null;
    excludeBlockId?: string;
  },
): Promise<string> {
  const { beforeBlockId = null, afterBlockId = null, excludeBlockId } = options;

  let query = trx
    .selectFrom('block')
    .select(['id', 'sort_key'])
    .where('workspace_id', '=', workspaceId)
    .where('deleted_at', 'is', null)
    .orderBy(sql`sort_key COLLATE "C"`, 'asc')
    .orderBy('id', 'asc');

  query =
    parentId === null
      ? query.where('parent_id', 'is', null)
      : query.where('parent_id', '=', parentId);

  if (excludeBlockId) {
    query = query.where('id', '!=', excludeBlockId);
  }

  const siblings = await query.execute();

  if (beforeBlockId !== null && afterBlockId !== null) {
    const beforeIdx = siblings.findIndex((s) => s.id === beforeBlockId);
    const afterIdx = siblings.findIndex((s) => s.id === afterBlockId);
    if (beforeIdx === -1 || afterIdx === -1) {
      throw new HttpError(
        400,
        'validation_error',
        'Reference sibling block not found under target parent',
      );
    }
    const beforeKey = siblings[beforeIdx]!.sort_key;
    const afterKey = siblings[afterIdx]!.sort_key;
    if (beforeKey >= afterKey) {
      throw new HttpError(400, 'validation_error', 'before_block_id must precede after_block_id');
    }
    return generateSortKeyBetween(beforeKey, afterKey);
  }

  if (beforeBlockId !== null) {
    const beforeIdx = siblings.findIndex((s) => s.id === beforeBlockId);
    if (beforeIdx === -1) {
      throw new HttpError(400, 'validation_error', 'before_block_id not found under target parent');
    }
    const beforeKey = siblings[beforeIdx]!.sort_key;
    const nextSibling = siblings[beforeIdx + 1];
    return generateSortKeyBetween(beforeKey, nextSibling?.sort_key ?? null);
  }

  if (afterBlockId !== null) {
    const afterIdx = siblings.findIndex((s) => s.id === afterBlockId);
    if (afterIdx === -1) {
      throw new HttpError(400, 'validation_error', 'after_block_id not found under target parent');
    }
    const prevSibling = afterIdx > 0 ? siblings[afterIdx - 1] : undefined;
    const afterKey = siblings[afterIdx]!.sort_key;
    return generateSortKeyBetween(prevSibling?.sort_key ?? null, afterKey);
  }

  // Default: append to the end of the sibling list
  const lastSibling = siblings[siblings.length - 1];
  return generateSortKeyBetween(lastSibling?.sort_key ?? null, null);
}

export class BlocksService {
  constructor(private readonly db: Kysely<Database>) {}

  async createWorkspace(
    input: CreateWorkspaceRequest,
    ownerUserId?: string | null,
  ): Promise<Workspace> {
    const id = createUuidV7();
    const now = new Date();
    let row: WorkspaceRow;
    try {
      row = await this.db.transaction().execute(async (trx) => {
        const ws = await trx
          .insertInto('workspace')
          .values({
            id,
            slug: input.slug,
            name: input.name,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        if (ownerUserId) {
          await trx
            .insertInto('workspace_member')
            .values({
              id: createUuidV7(),
              workspace_id: ws.id,
              user_id: ownerUserId,
              role: 'workspace_owner',
              status: 'active',
              scim_managed: false,
              external_id: null,
              suspended_at: null,
              invited_by: ownerUserId,
              joined_at: now,
              created_at: now,
              updated_at: now,
            })
            .onConflict((oc) => oc.columns(['workspace_id', 'user_id']).doNothing())
            .execute();

          await trx
            .insertInto('event_outbox')
            .values({
              workspace_id: ws.id,
              event_type: 'workspace.created',
              actor_id: ownerUserId,
              payload: JSON.stringify({
                workspace_id: ws.id,
                slug: ws.slug,
                name: ws.name,
                owner_user_id: ownerUserId,
              }),
            })
            .execute();
        }

        return ws;
      });
    } catch (err) {
      const pgCode =
        typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
      if (pgCode === '23505') {
        throw new HttpError(409, 'conflict', `Workspace slug "${input.slug}" already exists`);
      }
      throw err;
    }

    return serializeWorkspace(row);
  }

  async listWorkspaces(
    options: { actorId?: string | null; includeLegacyOpen?: boolean } = {},
  ): Promise<Workspace[]> {
    const { actorId, includeLegacyOpen = true } = options;

    if (actorId === undefined && includeLegacyOpen) {
      const rows = await this.db
        .selectFrom('workspace')
        .selectAll()
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .execute();
      return rows.map(serializeWorkspace);
    }

    let query = this.db
      .selectFrom('workspace as w')
      .selectAll('w')
      .orderBy('w.created_at', 'asc')
      .orderBy('w.id', 'asc');

    if (actorId) {
      query = query.where((eb) =>
        includeLegacyOpen
          ? eb.or([
              eb.exists(
                eb
                  .selectFrom('workspace_member as wm')
                  .select('wm.id')
                  .whereRef('wm.workspace_id', '=', 'w.id')
                  .where('wm.user_id', '=', actorId)
                  .where('wm.status', '=', 'active'),
              ),
              eb.not(
                eb.exists(
                  eb
                    .selectFrom('workspace_member as wm_any')
                    .select('wm_any.id')
                    .whereRef('wm_any.workspace_id', '=', 'w.id'),
                ),
              ),
            ])
          : eb.exists(
              eb
                .selectFrom('workspace_member as wm')
                .select('wm.id')
                .whereRef('wm.workspace_id', '=', 'w.id')
                .where('wm.user_id', '=', actorId)
                .where('wm.status', '=', 'active'),
            ),
      );
    } else if (includeLegacyOpen) {
      query = query.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('workspace_member as wm_any')
              .select('wm_any.id')
              .whereRef('wm_any.workspace_id', '=', 'w.id'),
          ),
        ),
      );
    } else {
      return [];
    }

    const rows = await query.execute();
    return rows.map(serializeWorkspace);
  }

  async getWorkspace(workspaceId: string): Promise<Workspace> {
    const row = await this.db
      .selectFrom('workspace')
      .selectAll()
      .where('id', '=', workspaceId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
    }

    return serializeWorkspace(row);
  }

  async updateWorkspace(workspaceId: string, input: UpdateWorkspaceRequest): Promise<Workspace> {
    const patch: { name?: string; slug?: string; updated_at: Date } = {
      updated_at: new Date(),
    };
    if (input.name !== undefined) patch.name = input.name;
    if (input.slug !== undefined) patch.slug = input.slug;

    const row = await this.db
      .updateTable('workspace')
      .set(patch)
      .where('id', '=', workspaceId)
      .returningAll()
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
    }

    return serializeWorkspace(row);
  }

  async createPage(input: CreatePageRequest): Promise<Block> {
    const id = input.id ?? createUuidV7();
    const parentId = input.parent_id ?? null;
    const teamspaceId = input.teamspace_id ?? null;
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
      if (parentId !== null) {
        const parent = await trx
          .selectFrom('block')
          .select(['id', 'deleted_at'])
          .where('id', '=', parentId)
          .where('workspace_id', '=', input.workspace_id)
          .executeTakeFirst();
        if (!parent || parent.deleted_at !== null) {
          throw new HttpError(404, 'not_found', `Parent block ${parentId} not found`);
        }
      }

      const sortKey = await computeSiblingSortKey(trx, input.workspace_id, parentId, {
        beforeBlockId: input.before_block_id ?? null,
        afterBlockId: input.after_block_id ?? null,
      });

      const inserted = await trx
        .insertInto('block')
        .values({
          id,
          workspace_id: input.workspace_id,
          teamspace_id: teamspaceId,
          parent_id: parentId,
          type: input.type,
          title: input.title,
          icon_cover: JSON.stringify(input.icon_cover ?? {}),
          page_settings: JSON.stringify(input.page_settings ?? {}),
          properties: JSON.stringify({}),
          sort_key: sortKey,
          is_locked: false,
          restrict_access: false,
          created_by: actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      // Every page/row starts with an authoritative Yjs document from day one (ADR-0003)
      const emptyDoc = new Y.Doc();
      const initialSnapshot = Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
      emptyDoc.destroy();

      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: id,
          workspace_id: input.workspace_id,
          snapshot: initialSnapshot,
          state_vector_version: 0,
        })
        .execute();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'block.created',
        {
          block_id: id,
          parent_id: parentId,
          type: inserted.type,
          title: inserted.title,
          sort_key: inserted.sort_key,
        },
        actorId,
      );

      return inserted;
    });

    return serializeBlock(row);
  }

  async getPage(workspaceId: string, blockId: string): Promise<Block> {
    const row = await this.db
      .selectFrom('block')
      .selectAll()
      .where('id', '=', blockId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    return serializeBlock(row);
  }

  async listPages(
    workspaceId: string,
    options: {
      parentId?: string | null;
      filterByParent?: boolean;
      includeDeleted?: boolean;
      trashOnly?: boolean;
    } = {},
  ): Promise<Block[]> {
    let query = this.db
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy(sql`sort_key COLLATE "C"`, 'asc')
      .orderBy('id', 'asc');

    if (options.filterByParent) {
      query =
        options.parentId === null || options.parentId === undefined
          ? query.where('parent_id', 'is', null)
          : query.where('parent_id', '=', options.parentId);
    }

    if (options.trashOnly) {
      query = query.where('deleted_at', 'is not', null);
    } else if (!options.includeDeleted) {
      query = query.where('deleted_at', 'is', null);
    }

    const rows = await query.execute();
    return rows.map(serializeBlock);
  }

  async updatePage(blockId: string, input: UpdatePageRequest): Promise<Block> {
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }

      // Server-side Lock Page enforcement (SDD-02 §1):
      // While locked, reject content/chrome edits unless the request explicitly unlocks the page.
      if (existing.is_locked && input.is_locked !== false) {
        const attemptingLockedEdit =
          input.title !== undefined ||
          input.icon_cover !== undefined ||
          input.archived_at !== undefined ||
          (input.page_settings !== undefined &&
            Object.keys(input.page_settings).some((k) => k !== 'is_favorite'));
        if (attemptingLockedEdit) {
          throw new HttpError(423, 'locked', `Page ${blockId} is locked; unlock it before editing`);
        }
      }

      const patch: Record<string, unknown> = {
        updated_at: new Date(),
      };
      const changedFields: string[] = [];

      if (input.title !== undefined) {
        patch['title'] = input.title;
        changedFields.push('title');
      }
      if (input.icon_cover !== undefined) {
        patch['icon_cover'] = JSON.stringify(input.icon_cover);
        changedFields.push('icon_cover');
      }
      if (input.page_settings !== undefined) {
        patch['page_settings'] = JSON.stringify(input.page_settings);
        changedFields.push('page_settings');
      }
      if (input.is_locked !== undefined) {
        patch['is_locked'] = input.is_locked;
        changedFields.push('is_locked');
      }
      if (input.restrict_access !== undefined) {
        patch['restrict_access'] = input.restrict_access;
        changedFields.push('restrict_access');
      }
      if (input.archived_at !== undefined) {
        patch['archived_at'] = input.archived_at === null ? null : new Date(input.archived_at);
        changedFields.push('archived_at');
      }

      const updated = await trx
        .updateTable('block')
        .set(patch)
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'block.updated',
        {
          block_id: blockId,
          changed_fields: changedFields,
          title: updated.title,
        },
        actorId,
      );

      return updated;
    });

    return serializeBlock(row);
  }

  async moveBlock(blockId: string, input: MoveBlockRequest): Promise<Block> {
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing || existing.deleted_at !== null) {
        throw new HttpError(404, 'not_found', `Active block ${blockId} not found`);
      }

      if (input.parent_id !== null) {
        if (input.parent_id === blockId) {
          throw new HttpError(400, 'validation_error', 'A block cannot be moved into itself');
        }

        const targetParent = await trx
          .selectFrom('block')
          .select(['id', 'deleted_at'])
          .where('id', '=', input.parent_id)
          .where('workspace_id', '=', input.workspace_id)
          .executeTakeFirst();

        if (!targetParent || targetParent.deleted_at !== null) {
          throw new HttpError(404, 'not_found', `Target parent ${input.parent_id} not found`);
        }

        // Cycle check: ensure target parent is not a descendant of blockId
        const cycleCheck = await sql<{ id: string }>`
          WITH RECURSIVE descendants AS (
            SELECT id FROM block WHERE parent_id = ${blockId}::uuid AND workspace_id = ${input.workspace_id}::uuid
            UNION ALL
            SELECT b.id FROM block b INNER JOIN descendants d ON b.parent_id = d.id
            WHERE b.workspace_id = ${input.workspace_id}::uuid
          )
          SELECT id FROM descendants WHERE id = ${input.parent_id}::uuid LIMIT 1
        `.execute(trx);

        if (cycleCheck.rows.length > 0) {
          throw new HttpError(
            409,
            'conflict',
            'Cannot move a block inside one of its own descendants',
          );
        }
      }

      const sortKey = await computeSiblingSortKey(trx, input.workspace_id, input.parent_id, {
        beforeBlockId: input.before_block_id ?? null,
        afterBlockId: input.after_block_id ?? null,
        excludeBlockId: blockId,
      });

      let nextTeamspaceId: string | null = existing.teamspace_id;
      let teamspaceChanged = false;
      if (input.teamspace_id !== undefined) {
        if (input.teamspace_id !== null) {
          const ts = await trx
            .selectFrom('teamspace')
            .select(['id', 'archived_at'])
            .where('id', '=', input.teamspace_id)
            .where('workspace_id', '=', input.workspace_id)
            .executeTakeFirst();
          if (!ts || ts.archived_at !== null) {
            throw new HttpError(
              404,
              'not_found',
              `Active teamspace ${input.teamspace_id} not found`,
            );
          }
        }
        nextTeamspaceId = input.teamspace_id;
        teamspaceChanged = existing.teamspace_id !== nextTeamspaceId;
      }

      const now = new Date();
      const updated = await trx
        .updateTable('block')
        .set({
          parent_id: input.parent_id,
          teamspace_id: nextTeamspaceId,
          sort_key: sortKey,
          updated_at: now,
        })
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      // Propagate teamspace_id across the moved subtree so nested child pages follow their parent
      if (teamspaceChanged) {
        await sql`
          WITH RECURSIVE descendants AS (
            SELECT id FROM block WHERE parent_id = ${blockId}::uuid AND workspace_id = ${input.workspace_id}::uuid
            UNION ALL
            SELECT b.id FROM block b INNER JOIN descendants d ON b.parent_id = d.id
            WHERE b.workspace_id = ${input.workspace_id}::uuid
          )
          UPDATE block
          SET teamspace_id = ${nextTeamspaceId}::uuid, updated_at = ${now}
          WHERE workspace_id = ${input.workspace_id}::uuid
            AND id IN (SELECT id FROM descendants)
        `.execute(trx);
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'block.moved',
        {
          block_id: blockId,
          old_parent_id: existing.parent_id,
          new_parent_id: updated.parent_id,
          old_teamspace_id: existing.teamspace_id,
          new_teamspace_id: updated.teamspace_id,
          sort_key: updated.sort_key,
        },
        actorId,
      );

      return updated;
    });

    return serializeBlock(row);
  }

  async trashBlock(
    blockId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<Block> {
    const trashed = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }

      const now = new Date();
      const subtree = await sql<{ id: string }>`
        WITH RECURSIVE subtree AS (
          SELECT id FROM block
          WHERE id = ${blockId}::uuid AND workspace_id = ${workspaceId}::uuid AND deleted_at IS NULL
          UNION ALL
          SELECT b.id FROM block b INNER JOIN subtree s ON b.parent_id = s.id
          WHERE b.workspace_id = ${workspaceId}::uuid AND b.deleted_at IS NULL
        )
        UPDATE block
        SET deleted_at = ${now}, updated_at = ${now}
        WHERE id IN (SELECT id FROM subtree) AND workspace_id = ${workspaceId}::uuid
        RETURNING id
      `.execute(trx);

      const affectedIds = subtree.rows.map((r) => r.id);
      const indexedPropIds = await collectCollectionIndexedPropertyIds(
        trx,
        workspaceId,
        affectedIds,
      );

      const updated = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirstOrThrow();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'block.trashed',
        {
          block_id: blockId,
          affected_block_ids: affectedIds,
          deleted_at: toIso(now),
        },
        actorId,
      );

      return { updated, indexedPropIds };
    });

    await dropPropertyExpressionIndexes(this.db, trashed.indexedPropIds);

    return serializeBlock(trashed.updated);
  }

  async restoreBlock(
    blockId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<Block> {
    const restored = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }
      if (existing.deleted_at === null) {
        return { updated: existing, restoredBlockIds: [] as string[] };
      }

      const deletedAtCutoff = existing.deleted_at;
      const now = new Date();

      // If parent is still in Trash or missing, promote restored block to workspace root
      let nextParentId = existing.parent_id;
      let nextSortKey = existing.sort_key;
      if (nextParentId !== null) {
        const parent = await trx
          .selectFrom('block')
          .select(['id', 'deleted_at'])
          .where('id', '=', nextParentId)
          .where('workspace_id', '=', workspaceId)
          .executeTakeFirst();
        if (!parent || parent.deleted_at !== null) {
          nextParentId = null;
          nextSortKey = await computeSiblingSortKey(trx, workspaceId, null, {
            excludeBlockId: blockId,
          });
        }
      }

      const restoredSubtree = await sql<{ id: string }>`
        WITH RECURSIVE subtree AS (
          SELECT id FROM block
          WHERE id = ${blockId}::uuid AND workspace_id = ${workspaceId}::uuid
          UNION ALL
          SELECT b.id FROM block b INNER JOIN subtree s ON b.parent_id = s.id
          WHERE b.workspace_id = ${workspaceId}::uuid
            AND b.deleted_at IS NOT NULL
            AND b.deleted_at >= ${deletedAtCutoff}
        )
        UPDATE block
        SET deleted_at = NULL, updated_at = ${now}
        WHERE id IN (SELECT id FROM subtree) AND workspace_id = ${workspaceId}::uuid
        RETURNING id
      `.execute(trx);

      const updated = await trx
        .updateTable('block')
        .set({
          parent_id: nextParentId,
          sort_key: nextSortKey,
          deleted_at: null,
          updated_at: now,
        })
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      const restoredBlockIds = restoredSubtree.rows.map((r) => r.id);

      await appendOutboxEvent(
        trx,
        workspaceId,
        'block.restored',
        {
          block_id: blockId,
          parent_id: updated.parent_id,
          restored_block_ids: restoredBlockIds,
        },
        actorId,
      );

      return { updated, restoredBlockIds };
    });

    await ensureCollectionPropertyExpressionIndexes(
      this.db,
      workspaceId,
      restored.restoredBlockIds,
    );

    return serializeBlock(restored.updated);
  }

  async permanentDeleteBlock(
    blockId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<PermanentDeleteResponse> {
    const indexedPropIds = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('block')
        .select(['id'])
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }

      const subtree = await sql<{ id: string }>`
        WITH RECURSIVE subtree AS (
          SELECT id FROM block
          WHERE id = ${blockId}::uuid AND workspace_id = ${workspaceId}::uuid
          UNION ALL
          SELECT b.id FROM block b INNER JOIN subtree s ON b.parent_id = s.id
          WHERE b.workspace_id = ${workspaceId}::uuid
        )
        SELECT id FROM subtree
      `.execute(trx);

      const deletedIds = subtree.rows.map((r) => r.id);
      const propIds = await collectCollectionIndexedPropertyIds(trx, workspaceId, deletedIds);

      await trx
        .deleteFrom('block')
        .where('id', '=', blockId)
        .where('workspace_id', '=', workspaceId)
        .execute();

      await appendOutboxEvent(
        trx,
        workspaceId,
        'block.deleted',
        {
          block_id: blockId,
          deleted_block_ids: deletedIds,
        },
        actorId,
      );

      return propIds;
    });

    await dropPropertyExpressionIndexes(this.db, indexedPropIds);

    return { deleted: true, id: blockId };
  }

  async duplicatePage(blockId: string, input: DuplicatePageRequest): Promise<Block> {
    const newId = createUuidV7();
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
      const source = await trx
        .selectFrom('block')
        .selectAll()
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!source || source.deleted_at !== null) {
        throw new HttpError(404, 'not_found', `Active block ${blockId} not found`);
      }

      const targetWorkspaceId = input.target_workspace_id ?? input.workspace_id;
      const isCrossWorkspace = targetWorkspaceId !== input.workspace_id;

      if (isCrossWorkspace) {
        const targetWs = await trx
          .selectFrom('workspace')
          .select('id')
          .where('id', '=', targetWorkspaceId)
          .executeTakeFirst();
        if (!targetWs) {
          throw new HttpError(404, 'not_found', `Target workspace ${targetWorkspaceId} not found`);
        }
      }

      const targetParentId = isCrossWorkspace
        ? (input.parent_id ?? null)
        : input.parent_id !== undefined
          ? input.parent_id
          : source.parent_id;

      const sortKey = await computeSiblingSortKey(trx, targetWorkspaceId, targetParentId, {
        beforeBlockId: !isCrossWorkspace && targetParentId === source.parent_id ? source.id : null,
      });

      const nextTitle =
        input.title ?? (source.title ? `${source.title} (Copy)` : 'Untitled (Copy)');

      const inserted = await trx
        .insertInto('block')
        .values({
          id: newId,
          workspace_id: targetWorkspaceId,
          teamspace_id: isCrossWorkspace ? null : source.teamspace_id,
          parent_id: targetParentId,
          type: source.type,
          title: nextTitle,
          icon_cover: JSON.stringify(source.icon_cover ?? {}),
          page_settings: JSON.stringify(source.page_settings ?? {}),
          properties: JSON.stringify(source.properties ?? {}),
          sort_key: sortKey,
          is_locked: false,
          restrict_access: isCrossWorkspace ? false : source.restrict_access,
          created_by: actorId,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      // Copy authoritative Yjs state (snapshot + any uncompacted updates)
      const sourceDoc = await trx
        .selectFrom('yjs_doc')
        .select(['snapshot'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .executeTakeFirst();

      const pendingUpdates = await trx
        .selectFrom('yjs_update')
        .select(['update_blob'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .where('compacted', '=', false)
        .orderBy('id', 'asc')
        .execute();

      const chunks: Uint8Array[] = [];
      if (sourceDoc && sourceDoc.snapshot.byteLength > 0) {
        chunks.push(new Uint8Array(sourceDoc.snapshot));
      }
      for (const u of pendingUpdates) {
        if (u.update_blob.byteLength > 0) {
          chunks.push(new Uint8Array(u.update_blob));
        }
      }

      const copiedState =
        chunks.length === 0
          ? Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()))
          : chunks.length === 1
            ? Buffer.from(chunks[0]!)
            : Buffer.from(Y.mergeUpdates(chunks));

      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: newId,
          workspace_id: targetWorkspaceId,
          snapshot: copiedState,
          state_vector_version: 1,
        })
        .execute();

      await appendOutboxEvent(
        trx,
        targetWorkspaceId,
        'block.duplicated',
        {
          source_workspace_id: input.workspace_id,
          source_block_id: blockId,
          block_id: newId,
          parent_id: targetParentId,
          title: nextTitle,
        },
        actorId,
      );

      return inserted;
    });

    return serializeBlock(row);
  }

  /**
   * Lists ALL historical snapshots for a page (unlimited history — R1).
   */
  async listSnapshots(workspaceId: string, blockId: string): Promise<PageSnapshotSummary[]> {
    const rows = await this.db
      .selectFrom('page_snapshot')
      .select([
        'id',
        'workspace_id',
        'block_id',
        'title',
        'label',
        'state_vector_version',
        'actor_id',
        'yjs_state',
        'created_at',
      ])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();

    return rows.map((row) => ({
      id: row.id,
      workspace_id: row.workspace_id,
      block_id: row.block_id,
      title: row.title,
      label: row.label ?? null,
      state_vector_version: row.state_vector_version,
      actor_id: row.actor_id,
      byte_size: row.yjs_state.byteLength,
      created_at: toIso(row.created_at),
    }));
  }

  async getSnapshot(
    workspaceId: string,
    blockId: string,
    snapshotId: string,
  ): Promise<PageSnapshotDetail> {
    const row = await this.db
      .selectFrom('page_snapshot')
      .selectAll()
      .where('id', '=', snapshotId)
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Snapshot ${snapshotId} not found`);
    }

    return {
      id: row.id,
      workspace_id: row.workspace_id,
      block_id: row.block_id,
      title: row.title,
      label: row.label ?? null,
      state_vector_version: row.state_vector_version,
      actor_id: row.actor_id,
      byte_size: row.yjs_state.byteLength,
      created_at: toIso(row.created_at),
      yjs_state_base64: Buffer.from(row.yjs_state).toString('base64'),
    };
  }

  async createSnapshot(
    blockId: string,
    input: CreateSnapshotRequest,
  ): Promise<PageSnapshotSummary> {
    const id = createUuidV7();
    const cleanedLabel = input.label?.trim() ? input.label.trim().slice(0, 200) : null;
    const row = await this.db.transaction().execute(async (trx) => {
      const block = await trx
        .selectFrom('block')
        .select(['id', 'title', 'is_locked'])
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!block) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }

      const docRow = await trx
        .selectFrom('yjs_doc')
        .select(['snapshot', 'state_vector_version'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .executeTakeFirst();

      const pendingUpdates = await trx
        .selectFrom('yjs_update')
        .select(['update_blob'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .where('compacted', '=', false)
        .orderBy('id', 'asc')
        .execute();

      const chunks: Uint8Array[] = [];
      if (docRow && docRow.snapshot.byteLength > 0) {
        chunks.push(new Uint8Array(docRow.snapshot));
      }
      for (const u of pendingUpdates) {
        if (u.update_blob.byteLength > 0) {
          chunks.push(new Uint8Array(u.update_blob));
        }
      }
      if (input.yjs_state_base64 && input.yjs_state_base64.length > 0) {
        try {
          const decoded = Buffer.from(input.yjs_state_base64, 'base64');
          if (decoded.byteLength > 0) {
            const probe = new Y.Doc();
            try {
              Y.applyUpdate(probe, new Uint8Array(decoded));
              chunks.push(new Uint8Array(decoded));
            } finally {
              probe.destroy();
            }
          }
        } catch {
          throw new HttpError(400, 'validation_error', 'Invalid yjs_state_base64 payload');
        }
      }

      const merged =
        chunks.length === 0
          ? Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()))
          : chunks.length === 1
            ? Buffer.from(chunks[0]!)
            : Buffer.from(Y.mergeUpdates(chunks));

      const inserted = await trx
        .insertInto('page_snapshot')
        .values({
          id,
          workspace_id: input.workspace_id,
          block_id: blockId,
          title: input.title ?? block.title,
          label: cleanedLabel,
          yjs_state: merged,
          state_vector_version: docRow?.state_vector_version ?? 0,
          actor_id: input.actor_id ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return inserted;
    });

    return {
      id: row.id,
      workspace_id: row.workspace_id,
      block_id: row.block_id,
      title: row.title,
      label: row.label ?? null,
      state_vector_version: row.state_vector_version,
      actor_id: row.actor_id,
      byte_size: row.yjs_state.byteLength,
      created_at: toIso(row.created_at),
    };
  }

  async restoreSnapshot(
    blockId: string,
    snapshotId: string,
    input: RestoreSnapshotRequest,
  ): Promise<RestoreSnapshotResponse> {
    const actorId = input.actor_id ?? null;

    return this.db.transaction().execute(async (trx) => {
      const block = await trx
        .selectFrom('block')
        .select(['id', 'title', 'is_locked'])
        .where('id', '=', blockId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!block) {
        throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
      }

      if (block.is_locked) {
        throw new HttpError(
          423,
          'locked',
          `Page ${blockId} is locked; unlock it before restoring a snapshot`,
        );
      }

      const targetSnap = await trx
        .selectFrom('page_snapshot')
        .selectAll()
        .where('id', '=', snapshotId)
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .executeTakeFirst();

      if (!targetSnap) {
        throw new HttpError(404, 'not_found', `Snapshot ${snapshotId} not found`);
      }

      const currentDoc = await trx
        .selectFrom('yjs_doc')
        .select(['snapshot', 'state_vector_version'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .forUpdate()
        .executeTakeFirst();

      const pendingUpdates = await trx
        .selectFrom('yjs_update')
        .select(['update_blob'])
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .where('compacted', '=', false)
        .orderBy('id', 'asc')
        .execute();

      const currentChunks: Uint8Array[] = [];
      if (currentDoc && currentDoc.snapshot.byteLength > 0) {
        currentChunks.push(new Uint8Array(currentDoc.snapshot));
      }
      for (const u of pendingUpdates) {
        if (u.update_blob.byteLength > 0) {
          currentChunks.push(new Uint8Array(u.update_blob));
        }
      }
      const currentMergedBytes =
        currentChunks.length === 0
          ? null
          : currentChunks.length === 1
            ? currentChunks[0]!
            : Y.mergeUpdates(currentChunks);

      // Create a safety pre-restore checkpoint so restore is itself reversible
      let preRestoreSnapshotId: string | null = null;
      if (currentDoc && currentMergedBytes) {
        preRestoreSnapshotId = createUuidV7();
        await trx
          .insertInto('page_snapshot')
          .values({
            id: preRestoreSnapshotId,
            workspace_id: input.workspace_id,
            block_id: blockId,
            title: block.title,
            label: 'Before restore',
            yjs_state: Buffer.from(currentMergedBytes),
            state_vector_version: currentDoc.state_vector_version,
            actor_id: actorId,
          })
          .execute();
      }

      const forwardRestoredBuffer = buildForwardCrdtRestoreState(
        currentMergedBytes,
        new Uint8Array(targetSnap.yjs_state),
      );
      const nextVersion = (currentDoc?.state_vector_version ?? 0) + 1;
      const now = new Date();

      await trx
        .insertInto('yjs_doc')
        .values({
          block_id: blockId,
          workspace_id: input.workspace_id,
          snapshot: forwardRestoredBuffer,
          state_vector_version: nextVersion,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc
            .column('block_id')
            .doUpdateSet({
              snapshot: forwardRestoredBuffer,
              state_vector_version: nextVersion,
              updated_at: now,
            })
            .where('yjs_doc.workspace_id', '=', input.workspace_id),
        )
        .execute();

      await trx
        .deleteFrom('yjs_update')
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', blockId)
        .execute();

      if (targetSnap.title && targetSnap.title !== block.title) {
        await trx
          .updateTable('block')
          .set({ title: targetSnap.title, updated_at: now })
          .where('id', '=', blockId)
          .where('workspace_id', '=', input.workspace_id)
          .execute();
      }

      await appendOutboxEvent(
        trx,
        input.workspace_id,
        'page.snapshot_restored',
        {
          block_id: blockId,
          snapshot_id: snapshotId,
          pre_restore_snapshot_id: preRestoreSnapshotId,
          new_version: nextVersion,
        },
        actorId,
      );

      return {
        restored: true as const,
        snapshot_id: snapshotId,
        block_id: blockId,
        new_version: nextVersion,
        pre_restore_snapshot_id: preRestoreSnapshotId,
      };
    });
  }
}
