import { type NotionBlock, type NotionParent, createUuidV7 } from '@yesson/contracts';
import { type Kysely, type Transaction, sql } from 'kysely';
import * as Y from 'yjs';
import type { BlockRow, Database } from '../../db/types.js';
import { extractProjectionsFromYDoc } from '../projections/extractor.js';
import { NotionApiError } from './errors.js';
import {
  type BlockMetadataContext,
  applyPatchToYjsElement,
  collectChildYjsBlockElements,
  collectNestedChildrenOfBlockElement,
  insertNotionBlockIntoYjs,
  yjsElementToNotionBlock,
} from './mappers/blocks.js';
import type { NegotiatedNotionVersion } from './version.js';

export type ResolvedBlockTarget =
  | { kind: 'top_level'; pageId: string; blockRow: BlockRow }
  | { kind: 'inner_block'; pageId: string; pageRow: BlockRow; blockUuid: string };

export async function findBlockOwnerPage(
  db: Kysely<Database>,
  workspaceId: string,
  blockId: string,
): Promise<ResolvedBlockTarget | null> {
  const direct = await db
    .selectFrom('block')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('id', '=', blockId)
    .executeTakeFirst();

  if (direct) {
    return { kind: 'top_level', pageId: direct.id, blockRow: direct };
  }

  const proj = await db
    .selectFrom('block_projection')
    .select(['page_block_id', 'block_uuid'])
    .where('workspace_id', '=', workspaceId)
    .where('block_uuid', '=', blockId)
    .executeTakeFirst();

  if (!proj) return null;

  const pageRow = await db
    .selectFrom('block')
    .selectAll()
    .where('workspace_id', '=', workspaceId)
    .where('id', '=', proj.page_block_id)
    .executeTakeFirst();

  if (!pageRow) return null;

  return {
    kind: 'inner_block',
    pageId: pageRow.id,
    pageRow,
    blockUuid: proj.block_uuid,
  };
}

async function loadPageYDocWithExecutor(
  executor: Kysely<Database> | Transaction<Database>,
  workspaceId: string,
  pageId: string,
  forUpdate = false,
): Promise<{ ydoc: Y.Doc; existingVersion: number | null }> {
  const ydoc = new Y.Doc();
  let docQuery = executor
    .selectFrom('yjs_doc')
    .select(['snapshot', 'state_vector_version'])
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', pageId);
  if (forUpdate) {
    docQuery = docQuery.forUpdate();
  }
  const [docRow, updates] = await Promise.all([
    docQuery.executeTakeFirst(),
    executor
      .selectFrom('yjs_update')
      .select(['update_blob'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageId)
      .where('compacted', '=', false)
      .orderBy('id', 'asc')
      .execute(),
  ]);

  if (docRow?.snapshot && docRow.snapshot.length > 0) {
    Y.applyUpdate(ydoc, new Uint8Array(docRow.snapshot));
  }
  for (const u of updates) {
    if (u.update_blob && u.update_blob.length > 0) {
      Y.applyUpdate(ydoc, new Uint8Array(u.update_blob));
    }
  }
  return { ydoc, existingVersion: docRow ? docRow.state_vector_version : null };
}

export async function loadPageYDoc(
  db: Kysely<Database>,
  workspaceId: string,
  pageId: string,
): Promise<Y.Doc> {
  const { ydoc } = await loadPageYDocWithExecutor(db, workspaceId, pageId, false);
  return ydoc;
}

export function getPrimaryXmlFragment(ydoc: Y.Doc): Y.XmlFragment {
  const pm = ydoc.getXmlFragment('prosemirror');
  if (pm.length > 0) return pm;
  const def = ydoc.getXmlFragment('default');
  if (def.length > 0) return def;
  return pm;
}

async function persistPageYDocInTrx(
  trx: Transaction<Database>,
  workspaceId: string,
  pageId: string,
  pageTitle: string,
  ydoc: Y.Doc,
  beforeStateVector: Uint8Array,
  botUserId: string,
  existingVersion: number | null,
): Promise<{ updatedAt: Date }> {
  const diffBytes = Buffer.from(Y.encodeStateAsUpdate(ydoc, beforeStateVector));
  const fullSnapshot = Buffer.from(Y.encodeStateAsUpdate(ydoc));
  const extracted = extractProjectionsFromYDoc(ydoc, pageId, pageTitle);
  const now = new Date();
  const nextVersion = (existingVersion ?? 0) + 1;

  if (diffBytes.length > 0) {
    await trx
      .insertInto('yjs_update')
      .values({
        workspace_id: workspaceId,
        block_id: pageId,
        update_blob: diffBytes,
        compacted: true,
        created_at: now,
      })
      .execute();
  }

  await trx
    .updateTable('yjs_update')
    .set({ compacted: true })
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', pageId)
    .where('compacted', '=', false)
    .execute();

  if (existingVersion !== null) {
    await trx
      .updateTable('yjs_doc')
      .set({
        snapshot: fullSnapshot,
        state_vector_version: nextVersion,
        updated_at: now,
      })
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageId)
      .execute();
  } else {
    await trx
      .insertInto('yjs_doc')
      .values({
        block_id: pageId,
        workspace_id: workspaceId,
        snapshot: fullSnapshot,
        state_vector_version: nextVersion,
        updated_at: now,
      })
      .execute();
  }

  // Refresh block_projection rows for search & inner-block lookup
  await trx
    .deleteFrom('block_projection')
    .where('workspace_id', '=', workspaceId)
    .where('page_block_id', '=', pageId)
    .execute();

  if (extracted.projections.length > 0) {
    await trx
      .insertInto('block_projection')
      .values(
        extracted.projections.map((p) => ({
          workspace_id: workspaceId,
          page_block_id: pageId,
          block_uuid: p.blockUuid,
          block_type: p.blockType,
          position: p.position,
          plain_text: p.plainText,
          updated_at: now,
        })),
      )
      .execute();
  }

  // Refresh outgoing links
  await trx
    .deleteFrom('link')
    .where('workspace_id', '=', workspaceId)
    .where('source_block_id', '=', pageId)
    .execute();

  if (extracted.links.length > 0) {
    const targetIds = Array.from(new Set(extracted.links.map((l) => l.targetBlockId)));
    const existingTargets = await trx
      .selectFrom('block')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('id', 'in', targetIds)
      .execute();
    const validTargets = new Set(existingTargets.map((r) => r.id));

    const validLinks = extracted.links.filter((l) => validTargets.has(l.targetBlockId));
    if (validLinks.length > 0) {
      await trx
        .insertInto('link')
        .values(
          validLinks.map((l) => ({
            id: createUuidV7(),
            workspace_id: workspaceId,
            source_block_id: pageId,
            source_inner_block_id: l.sourceInnerBlockId,
            target_block_id: l.targetBlockId,
            kind: l.kind,
            created_at: now,
          })),
        )
        .execute();
    }
  }

  // Record bot-attributed Page History snapshot (1-click revertible)
  await trx
    .insertInto('page_snapshot')
    .values({
      id: createUuidV7(),
      workspace_id: workspaceId,
      block_id: pageId,
      title: pageTitle,
      yjs_state: fullSnapshot,
      state_vector_version: nextVersion,
      actor_id: botUserId,
      created_at: now,
    })
    .execute();

  await trx
    .updateTable('block')
    .set({ updated_at: now, updated_by: botUserId })
    .where('workspace_id', '=', workspaceId)
    .where('id', '=', pageId)
    .execute();

  await trx
    .insertInto('event_outbox')
    .values({
      workspace_id: workspaceId,
      event_type: 'block.updated',
      actor_id: botUserId,
      payload: JSON.stringify({
        block_id: pageId,
        source: 'public_api',
        state_vector_version: nextVersion,
      }),
      created_at: now,
    })
    .execute();

  return { updatedAt: now };
}

/**
 * Serializes a Yjs read-modify-write cycle under `pg_advisory_xact_lock(hashtext(pageId))`
 * (the exact same lock key used by Hocuspocus `YjsPersistenceService.storeDocument`) to
 * eliminate concurrent lost-update races on `/v1/*` Yjs writes (BUG-040).
 */
async function withLockedPageYDocMutation<T>(
  db: Kysely<Database>,
  workspaceId: string,
  pageRow: BlockRow,
  botUserId: string,
  mutate: (ydoc: Y.Doc, lockedPageRow: BlockRow) => T,
): Promise<{ result: T; updatedAt: Date }> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${pageRow.id}))`.execute(trx);

    const freshPage = await trx
      .selectFrom('block')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', pageRow.id)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();

    if (!freshPage) {
      throw new NotionApiError(404, 'object_not_found', `Could not find page ${pageRow.id}.`);
    }
    if (freshPage.is_locked) {
      throw new NotionApiError(
        400,
        'validation_error',
        `Page ${pageRow.id} is locked and cannot be modified.`,
      );
    }

    const { ydoc, existingVersion } = await loadPageYDocWithExecutor(
      trx,
      workspaceId,
      pageRow.id,
      true,
    );
    try {
      const beforeSv = Y.encodeStateVector(ydoc);
      const result = mutate(ydoc, freshPage);
      const { updatedAt } = await persistPageYDocInTrx(
        trx,
        workspaceId,
        pageRow.id,
        freshPage.title,
        ydoc,
        beforeSv,
        botUserId,
        existingVersion,
      );
      return { result, updatedAt };
    } finally {
      ydoc.destroy();
    }
  });
}

export async function persistPageYDoc(
  db: Kysely<Database>,
  workspaceId: string,
  pageId: string,
  pageTitle: string,
  ydoc: Y.Doc,
  beforeStateVector: Uint8Array,
  botUserId: string,
): Promise<{ updatedAt: Date }> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${pageId}))`.execute(trx);
    const existingDoc = await trx
      .selectFrom('yjs_doc')
      .select(['state_vector_version'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageId)
      .forUpdate()
      .executeTakeFirst();
    return persistPageYDocInTrx(
      trx,
      workspaceId,
      pageId,
      pageTitle,
      ydoc,
      beforeStateVector,
      botUserId,
      existingDoc ? existingDoc.state_vector_version : null,
    );
  });
}

export interface LocatedYjsElement {
  element: Y.XmlElement;
  container: Y.XmlFragment | Y.XmlElement;
  indexInContainer: number;
  wrapperContainer?: Y.XmlFragment | Y.XmlElement;
  wrapperIndex?: number;
  parentNotion: NotionParent;
  listKind?: 'bullet' | 'numbered' | 'todo';
}

export function locateYjsBlockById(
  fragment: Y.XmlFragment,
  pageId: string,
  targetBlockId: string,
): LocatedYjsElement | null {
  const normalizedTarget = targetBlockId.toLowerCase();

  const walk = (
    container: Y.XmlFragment | Y.XmlElement,
    parentNotion: NotionParent,
  ): LocatedYjsElement | null => {
    for (let i = 0; i < container.length; i += 1) {
      const node = container.get(i);
      if (!(node instanceof Y.XmlElement)) continue;

      if (
        node.nodeName === 'bulletList' ||
        node.nodeName === 'orderedList' ||
        node.nodeName === 'taskList'
      ) {
        const listKind =
          node.nodeName === 'bulletList'
            ? 'bullet'
            : node.nodeName === 'orderedList'
              ? 'numbered'
              : 'todo';
        for (let j = 0; j < node.length; j += 1) {
          const li = node.get(j);
          if (!(li instanceof Y.XmlElement)) continue;
          const liId = String(li.getAttribute('blockId') ?? '').toLowerCase();
          if (liId === normalizedTarget) {
            return {
              element: li,
              container: node,
              indexInContainer: j,
              wrapperContainer: container,
              wrapperIndex: i,
              parentNotion,
              listKind,
            };
          }
          const deeper = walk(li, { type: 'block_id', block_id: liId || pageId });
          if (deeper) return deeper;
        }
        continue;
      }

      const ownId = String(node.getAttribute('blockId') ?? '').toLowerCase();
      if (ownId === normalizedTarget) {
        return {
          element: node,
          container,
          indexInContainer: i,
          parentNotion,
        };
      }

      const nextParent: NotionParent = ownId ? { type: 'block_id', block_id: ownId } : parentNotion;
      const deeper = walk(node, nextParent);
      if (deeper) return deeper;
    }

    return null;
  };

  return walk(fragment, { type: 'page_id', page_id: pageId });
}

export function buildBlockMetadataContext(
  pageRow: BlockRow,
  version: NegotiatedNotionVersion,
): BlockMetadataContext {
  const createdTime =
    pageRow.created_at instanceof Date
      ? pageRow.created_at.toISOString()
      : new Date(pageRow.created_at).toISOString();
  const lastEditedTime =
    pageRow.updated_at instanceof Date
      ? pageRow.updated_at.toISOString()
      : new Date(pageRow.updated_at).toISOString();
  const createdById = pageRow.created_by ?? pageRow.workspace_id;
  const lastEditedById = pageRow.updated_by ?? createdById;
  return {
    pageId: pageRow.id,
    createdTime,
    lastEditedTime,
    createdById,
    lastEditedById,
    version,
  };
}

export function listYjsChildrenAsNotionBlocks(
  ydoc: Y.Doc,
  pageRow: BlockRow,
  targetBlockId: string,
  version: NegotiatedNotionVersion,
): NotionBlock[] {
  const fragment = getPrimaryXmlFragment(ydoc);
  const ctx = buildBlockMetadataContext(pageRow, version);

  if (targetBlockId.toLowerCase() === pageRow.id.toLowerCase()) {
    const parent: NotionParent = { type: 'page_id', page_id: pageRow.id };
    return collectChildYjsBlockElements(fragment).map(({ element, listKind }) =>
      yjsElementToNotionBlock(element, parent, ctx, listKind),
    );
  }

  const located = locateYjsBlockById(fragment, pageRow.id, targetBlockId);
  if (!located) {
    throw new NotionApiError(
      404,
      'object_not_found',
      `Could not find block with ID: ${targetBlockId}`,
    );
  }
  const parent: NotionParent = { type: 'block_id', block_id: targetBlockId };
  return collectNestedChildrenOfBlockElement(located.element, located.listKind).map(
    ({ element, listKind }) => yjsElementToNotionBlock(element, parent, ctx, listKind),
  );
}

export async function appendYjsChildren(
  db: Kysely<Database>,
  workspaceId: string,
  pageRow: BlockRow,
  targetBlockId: string,
  children: readonly Record<string, unknown>[],
  afterBlockId: string | undefined,
  botUserId: string,
  version: NegotiatedNotionVersion,
): Promise<NotionBlock[]> {
  if (children.length > 100) {
    throw new NotionApiError(
      400,
      'validation_error',
      'Cannot append more than 100 block children in a single request',
    );
  }

  const { result } = await withLockedPageYDocMutation(
    db,
    workspaceId,
    pageRow,
    botUserId,
    (ydoc, lockedPage) => {
      const fragment = getPrimaryXmlFragment(ydoc);
      let container: Y.XmlFragment | Y.XmlElement;
      let parentNotion: NotionParent;

      if (targetBlockId.toLowerCase() === pageRow.id.toLowerCase()) {
        container = fragment;
        parentNotion = { type: 'page_id', page_id: pageRow.id };
      } else {
        const located = locateYjsBlockById(fragment, pageRow.id, targetBlockId);
        if (!located) {
          throw new NotionApiError(
            404,
            'object_not_found',
            `Could not find block with ID: ${targetBlockId}`,
          );
        }
        container = located.element;
        parentNotion = { type: 'block_id', block_id: targetBlockId };
      }

      let insertAt = container.length;
      if (afterBlockId) {
        const afterLocated = locateYjsBlockById(fragment, pageRow.id, afterBlockId);
        if (!afterLocated) {
          throw new NotionApiError(
            400,
            'validation_error',
            `after block "${afterBlockId}" was not found under target block "${targetBlockId}"`,
          );
        }
        if (
          afterLocated.wrapperContainer === container &&
          afterLocated.wrapperIndex !== undefined
        ) {
          insertAt = afterLocated.wrapperIndex + 1;
        } else if (afterLocated.container === container) {
          insertAt = afterLocated.indexInContainer + 1;
        } else {
          throw new NotionApiError(
            400,
            'validation_error',
            `after block "${afterBlockId}" is not a direct child of "${targetBlockId}"`,
          );
        }
      }

      const createdItems: Array<{
        element: Y.XmlElement;
        listKind?: 'bullet' | 'numbered' | 'todo';
      }> = [];

      ydoc.transact(() => {
        for (const rawBlock of children) {
          const res = insertNotionBlockIntoYjs(container, insertAt, rawBlock);
          insertAt += 1;
          createdItems.push(res);
        }
      });

      const ctx = buildBlockMetadataContext(
        { ...lockedPage, updated_at: new Date(), updated_by: botUserId },
        version,
      );
      return createdItems.map(({ element, listKind }) =>
        yjsElementToNotionBlock(element, parentNotion, ctx, listKind),
      );
    },
  );

  return result;
}

export async function updateInnerYjsBlock(
  db: Kysely<Database>,
  workspaceId: string,
  pageRow: BlockRow,
  targetBlockId: string,
  patchBody: Record<string, unknown>,
  botUserId: string,
  version: NegotiatedNotionVersion,
): Promise<NotionBlock> {
  const wantsTrash = patchBody['in_trash'] === true || patchBody['archived'] === true;
  if (wantsTrash) {
    return deleteInnerYjsBlock(db, workspaceId, pageRow, targetBlockId, botUserId, version);
  }

  const { result } = await withLockedPageYDocMutation(
    db,
    workspaceId,
    pageRow,
    botUserId,
    (ydoc, lockedPage) => {
      const fragment = getPrimaryXmlFragment(ydoc);
      const located = locateYjsBlockById(fragment, pageRow.id, targetBlockId);
      if (!located) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${targetBlockId}`,
        );
      }

      ydoc.transact(() => {
        applyPatchToYjsElement(located.element, patchBody, located.listKind);
      });

      const ctx = buildBlockMetadataContext(
        { ...lockedPage, updated_at: new Date(), updated_by: botUserId },
        version,
      );
      return yjsElementToNotionBlock(located.element, located.parentNotion, ctx, located.listKind);
    },
  );

  return result;
}

export async function deleteInnerYjsBlock(
  db: Kysely<Database>,
  workspaceId: string,
  pageRow: BlockRow,
  targetBlockId: string,
  botUserId: string,
  version: NegotiatedNotionVersion,
): Promise<NotionBlock> {
  const { result, updatedAt } = await withLockedPageYDocMutation(
    db,
    workspaceId,
    pageRow,
    botUserId,
    (ydoc, lockedPage) => {
      const fragment = getPrimaryXmlFragment(ydoc);
      const located = locateYjsBlockById(fragment, pageRow.id, targetBlockId);
      if (!located) {
        throw new NotionApiError(
          404,
          'object_not_found',
          `Could not find block with ID: ${targetBlockId}`,
        );
      }

      const ctxBefore = buildBlockMetadataContext(lockedPage, version);
      const deletedSnapshot = yjsElementToNotionBlock(
        located.element,
        located.parentNotion,
        ctxBefore,
        located.listKind,
        true,
      );

      ydoc.transact(() => {
        located.container.delete(located.indexInContainer, 1);
        // Clean up empty list wrapper if this was the last listItem
        if (
          located.wrapperContainer &&
          located.wrapperIndex !== undefined &&
          located.container.length === 0
        ) {
          located.wrapperContainer.delete(located.wrapperIndex, 1);
        }
      });

      return deletedSnapshot;
    },
  );

  return {
    ...result,
    last_edited_time: updatedAt.toISOString(),
    last_edited_by: { object: 'user', id: botUserId },
    in_trash: true,
    ...(version.usesArchivedAlias ? { archived: true } : {}),
  };
}
