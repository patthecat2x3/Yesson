import type {
  Document,
  onChangePayload,
  onLoadDocumentPayload,
  onStoreDocumentPayload,
} from '@hocuspocus/server';
import {
  BlockListResponseSchema,
  BlockSchema,
  PermanentDeleteResponseSchema,
  WorkspaceSchema,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { runCli } from './cli.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { ProjectionsWorker } from './modules/projections/worker.js';
import { createPostgresPersistenceExtension } from './realtime/hocuspocus.js';
import { YjsPersistenceService, formatYjsDocumentName } from './realtime/yjs-persistence.js';

const TEST_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M01-01: Block Data Model, Yjs/Hocuspocus Persistence & Projections Worker', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let workspaceId: string;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDatabase(TEST_DATABASE_URL);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: TEST_DATABASE_URL,
        storageDriver: 'local-fs',
      },
    });

    const slug = `test-ws-${createUuidV7().slice(0, 8)}`;
    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: { slug, name: 'P-M01-01 Integration Workspace' },
    });
    expect(wsRes.statusCode).toBe(201);
    const ws = WorkspaceSchema.parse(wsRes.json());
    workspaceId = ws.id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    await app.close();
    await db.destroy();
  });

  it('creates all required workspace-scoped tables and composite/link indexes', async () => {
    const tablesRes = await sql<{ table_name: string }>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
    `.execute(db);
    const tableNames = new Set(tablesRes.rows.map((r) => r.table_name));

    for (const required of [
      'workspace',
      'block',
      'yjs_doc',
      'yjs_update',
      'block_projection',
      'link',
      'page_snapshot',
      'event_outbox',
      'projection_cursor',
    ]) {
      expect(tableNames.has(required)).toBe(true);
    }

    // Verify every non-workspace table is scoped by workspace_id (R2)
    for (const scoped of [
      'block',
      'yjs_doc',
      'yjs_update',
      'block_projection',
      'link',
      'page_snapshot',
      'event_outbox',
      'projection_cursor',
    ]) {
      const colRes = await sql<{ column_name: string }>`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${scoped} AND column_name = 'workspace_id'
      `.execute(db);
      expect(colRes.rows).toHaveLength(1);
    }

    const idxRes = await sql<{ indexname: string }>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
    `.execute(db);
    const indexNames = new Set(idxRes.rows.map((r) => r.indexname));
    expect(indexNames.has('idx_block_workspace_parent_deleted')).toBe(true);
    expect(indexNames.has('idx_link_workspace_source')).toBe(true);
    expect(indexNames.has('idx_link_workspace_target')).toBe(true);
    expect(indexNames.has('idx_block_projection_fts')).toBe(true);
  });

  it('supports Block CRUD, fractional reorder, cycle prevention, trash/restore, permanent delete, and outbox events', async () => {
    // Create 3 sibling root pages
    const createPage = async (title: string, parentId: string | null = null) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        payload: {
          workspace_id: workspaceId,
          parent_id: parentId,
          title,
          icon_cover: { icon: { type: 'emoji', value: '📄' } },
          page_settings: { full_width: false, font: 'default' },
        },
      });
      expect(res.statusCode).toBe(201);
      const parsed = BlockSchema.parse(res.json());
      expect(isUuidV7(parsed.id)).toBe(true);
      return parsed;
    };

    const pageA = await createPage('Page A');
    const pageB = await createPage('Page B');
    const pageC = await createPage('Page C');
    expect(pageA.sort_key < pageB.sort_key).toBe(true);
    expect(pageB.sort_key < pageC.sort_key).toBe(true);

    // Get metadata
    const getRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${pageA.id}?workspace_id=${workspaceId}`,
    });
    expect(getRes.statusCode).toBe(200);
    expect(BlockSchema.parse(getRes.json()).title).toBe('Page A');

    // Update page metadata & settings
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${pageA.id}`,
      payload: {
        workspace_id: workspaceId,
        title: 'Page A (Updated)',
        page_settings: { full_width: true, small_text: true, font: 'serif' },
        is_locked: true,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const updatedA = BlockSchema.parse(patchRes.json());
    expect(updatedA.title).toBe('Page A (Updated)');
    expect(updatedA.page_settings.full_width).toBe(true);
    expect(updatedA.is_locked).toBe(true);

    // Fractional reorder: move Page C between Page A and Page B
    const moveMiddleRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${pageC.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: null,
        before_block_id: pageA.id,
        after_block_id: pageB.id,
      },
    });
    expect(moveMiddleRes.statusCode).toBe(200);
    const movedC = BlockSchema.parse(moveMiddleRes.json());
    expect(pageA.sort_key < movedC.sort_key).toBe(true);
    expect(movedC.sort_key < pageB.sort_key).toBe(true);

    // Move Page B to the very front (before Page A)
    const moveFrontRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${pageB.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: null,
        after_block_id: pageA.id,
      },
    });
    expect(moveFrontRes.statusCode).toBe(200);

    const listRes = await app.inject({
      method: 'GET',
      url: `/internal/workspaces/${workspaceId}/pages?parent_id=null`,
    });
    expect(listRes.statusCode).toBe(200);
    const orderedIds = BlockListResponseSchema.parse(listRes.json()).results.map((b) => b.id);
    expect(orderedIds).toEqual([pageB.id, pageA.id, pageC.id]);

    // Cycle prevention: create child under Page A, then try to move Page A under child
    const childA1 = await createPage('Child A1', pageA.id);
    const cycleRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${pageA.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: childA1.id,
      },
    });
    expect(cycleRes.statusCode).toBe(409);

    // Soft-delete Page A to Trash (cascades deleted_at to Child A1)
    const trashRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${pageA.id}/trash`,
      payload: { workspace_id: workspaceId },
    });
    expect(trashRes.statusCode).toBe(200);
    expect(BlockSchema.parse(trashRes.json()).deleted_at).not.toBeNull();

    const childAfterTrash = await app.inject({
      method: 'GET',
      url: `/internal/pages/${childA1.id}?workspace_id=${workspaceId}`,
    });
    expect(BlockSchema.parse(childAfterTrash.json()).deleted_at).not.toBeNull();

    // Restore Page A from Trash (restores both Page A and Child A1)
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${pageA.id}/restore`,
      payload: { workspace_id: workspaceId },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(BlockSchema.parse(restoreRes.json()).deleted_at).toBeNull();

    const childrenAfterRestore = await app.inject({
      method: 'GET',
      url: `/internal/pages/${pageA.id}/children?workspace_id=${workspaceId}`,
    });
    expect(
      BlockListResponseSchema.parse(childrenAfterRestore.json()).results.map((b) => b.id),
    ).toEqual([childA1.id]);

    // Permanent delete Page C
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/internal/blocks/${pageC.id}?workspace_id=${workspaceId}`,
    });
    expect(deleteRes.statusCode).toBe(200);
    expect(PermanentDeleteResponseSchema.parse(deleteRes.json())).toEqual({
      deleted: true,
      id: pageC.id,
    });

    const getDeletedRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${pageC.id}?workspace_id=${workspaceId}`,
    });
    expect(getDeletedRes.statusCode).toBe(404);

    // Verify transactional event_outbox recorded all lifecycle mutations
    const outboxEvents = await db
      .selectFrom('event_outbox')
      .select(['event_type'])
      .where('workspace_id', '=', workspaceId)
      .orderBy('seq', 'asc')
      .execute();
    const types = outboxEvents.map((e) => e.event_type);
    expect(types).toContain('block.created');
    expect(types).toContain('block.updated');
    expect(types).toContain('block.moved');
    expect(types).toContain('block.trashed');
    expect(types).toContain('block.restored');
    expect(types).toContain('block.deleted');
  });

  it('guarantees zero data loss across simulated Hocuspocus crash/restart with compaction and periodic snapshots', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Crash Recovery Page' },
    });
    const page = BlockSchema.parse(createRes.json());
    const docName = formatYjsDocumentName(workspaceId, page.id);

    const persistenceA = new YjsPersistenceService(db, {
      snapshotEveryNVersions: 2,
      snapshotIntervalMs: 60_000,
    });
    const extA = createPostgresPersistenceExtension(persistenceA);

    // Session 1: Load doc, write initial content, store & compact (version 1 -> creates initial snapshot)
    const doc1 = new Y.Doc();
    await extA.onLoadDocument!({
      documentName: docName,
      document: doc1 as unknown as Document,
    } as onLoadDocumentPayload);

    const frag1 = doc1.getXmlFragment('prosemirror');
    const p1Id = createUuidV7();
    doc1.transact(() => {
      const p1 = new Y.XmlElement('paragraph');
      p1.setAttribute('blockId', p1Id);
      const t1 = new Y.XmlText();
      t1.insert(0, 'Committed paragraph before crash.');
      p1.insert(0, [t1]);
      frag1.insert(0, [p1]);
    });

    await extA.onStoreDocument!({
      documentName: docName,
      document: doc1 as unknown as Document,
    } as onStoreDocumentPayload);

    // Append an incremental update via onChange, then simulate abrupt crash BEFORE onStoreDocument!
    const p2Id = createUuidV7();
    let capturedUpdate: Uint8Array | null = null;
    doc1.on('update', (u: Uint8Array) => {
      capturedUpdate = u;
    });
    doc1.transact(() => {
      const p2 = new Y.XmlElement('paragraph');
      p2.setAttribute('blockId', p2Id);
      const t2 = new Y.XmlText();
      t2.insert(0, 'Uncompacted tail update saved right before crash!');
      p2.insert(0, [t2]);
      frag1.insert(1, [p2]);
    });
    expect(capturedUpdate).not.toBeNull();
    await extA.onChange!({
      documentName: docName,
      document: doc1 as unknown as Document,
      update: capturedUpdate!,
      transactionOrigin: 'client-1',
    } as onChangePayload);

    // Verify 1 uncompacted yjs_update row exists before crash
    const pendingBeforeRestart = await db
      .selectFrom('yjs_update')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', page.id)
      .where('compacted', '=', false)
      .execute();
    expect(pendingBeforeRestart).toHaveLength(1);

    // Simulate process crash by destroying doc1 without calling onStoreDocument
    doc1.destroy();

    // Session 2 (fresh server instance after restart): load from Postgres
    const persistenceB = new YjsPersistenceService(db, {
      snapshotEveryNVersions: 2,
      snapshotIntervalMs: 60_000,
    });
    const extB = createPostgresPersistenceExtension(persistenceB);
    const doc2 = new Y.Doc();
    await extB.onLoadDocument!({
      documentName: docName,
      document: doc2 as unknown as Document,
    } as onLoadDocumentPayload);

    const frag2 = doc2.getXmlFragment('prosemirror');
    expect(frag2.length).toBe(2);
    const recovered0 = frag2.get(0) as Y.XmlElement;
    const recovered1 = frag2.get(1) as Y.XmlElement;
    expect(recovered0.getAttribute('blockId')).toBe(p1Id);
    expect((recovered0.get(0) as Y.XmlText).toString()).toBe('Committed paragraph before crash.');
    expect(recovered1.getAttribute('blockId')).toBe(p2Id);
    expect((recovered1.get(0) as Y.XmlText).toString()).toBe(
      'Uncompacted tail update saved right before crash!',
    );

    // Now store on Session 2 -> compacts yjs_update and increments version
    await extB.onStoreDocument!({
      documentName: docName,
      document: doc2 as unknown as Document,
    } as onStoreDocumentPayload);

    const pendingAfterCompaction = await db
      .selectFrom('yjs_update')
      .select(['id'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', page.id)
      .where('compacted', '=', false)
      .execute();
    expect(pendingAfterCompaction).toHaveLength(0);

    // Store one more time to trigger periodic snapshot (snapshotEveryNVersions: 2 -> version 3)
    await extB.onStoreDocument!({
      documentName: docName,
      document: doc2 as unknown as Document,
    } as onStoreDocumentPayload);

    const snapshots = await db
      .selectFrom('page_snapshot')
      .select(['id', 'state_vector_version'])
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', page.id)
      .orderBy('created_at', 'asc')
      .execute();
    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots[0]!.state_vector_version).toBe(1);
    expect(snapshots[snapshots.length - 1]!.state_vector_version).toBe(3);

    doc2.destroy();
  });

  it('extracts block_projection + FTS + outgoing links and rebuilds idempotently via yesson projections rebuild', async () => {
    // Create target & source pages
    const targetRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Architecture Target Page' },
    });
    const targetPage = BlockSchema.parse(targetRes.json());

    const sourceRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Projection Source Page' },
    });
    const sourcePage = BlockSchema.parse(sourceRes.json());

    const h1Id = createUuidV7();
    const paraId = createUuidV7();
    const mentionBlockId = createUuidV7();

    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    ydoc.transact(() => {
      const h1 = new Y.XmlElement('heading');
      h1.setAttribute('blockId', h1Id);
      const h1Text = new Y.XmlText();
      h1Text.insert(0, 'Quantum Deterministic Search Engine');
      h1.insert(0, [h1Text]);

      const para = new Y.XmlElement('paragraph');
      para.setAttribute('blockId', paraId);
      const pText = new Y.XmlText();
      const prefix = `See linked spec [[${targetPage.id}]] and `;
      pText.insert(0, prefix);
      pText.insert(prefix.length, 'reference link', {
        link: { href: `/pages/${targetPage.id}` },
      });
      para.insert(0, [pText]);

      const mentionNode = new Y.XmlElement('mention');
      mentionNode.setAttribute('blockId', mentionBlockId);
      mentionNode.setAttribute('targetBlockId', targetPage.id);

      frag.insert(0, [h1, para, mentionNode]);
    });

    const persistence = new YjsPersistenceService(db);
    await persistence.storeDocument(workspaceId, sourcePage.id, Y.encodeStateAsUpdate(ydoc));
    ydoc.destroy();

    // Run single-writer projections worker on pending outbox events
    const worker = new ProjectionsWorker(db);
    const processed = await worker.processPendingEvents(workspaceId);
    expect(processed.eventsProcessed).toBeGreaterThan(0);

    // Verify FTS search works on projected block text
    const ftsMatches = await sql<{ block_uuid: string; block_type: string; plain_text: string }>`
      SELECT block_uuid, block_type, plain_text
      FROM block_projection
      WHERE workspace_id = ${workspaceId}::uuid
        AND page_block_id = ${sourcePage.id}::uuid
        AND fts_vector @@ plainto_tsquery('english', 'quantum deterministic')
    `.execute(db);
    expect(ftsMatches.rows).toHaveLength(1);
    expect(ftsMatches.rows[0]!.block_uuid).toBe(h1Id);
    expect(ftsMatches.rows[0]!.block_type).toBe('heading');

    // Verify outgoing link rows extracted (wikilink + mention)
    const readSnapshot = async () => {
      const projections = await db
        .selectFrom('block_projection')
        .select(['page_block_id', 'block_uuid', 'block_type', 'position', 'plain_text'])
        .where('workspace_id', '=', workspaceId)
        .orderBy('page_block_id', 'asc')
        .orderBy('position', 'asc')
        .execute();

      const links = await db
        .selectFrom('link')
        .select(['source_block_id', 'source_inner_block_id', 'target_block_id', 'kind'])
        .where('workspace_id', '=', workspaceId)
        .orderBy('source_block_id', 'asc')
        .orderBy('target_block_id', 'asc')
        .orderBy('kind', 'asc')
        .execute();

      return { projections, links };
    };

    const initialState = await readSnapshot();
    const sourceLinks = initialState.links.filter((l) => l.source_block_id === sourcePage.id);
    expect(sourceLinks).toEqual([
      {
        source_block_id: sourcePage.id,
        source_inner_block_id: mentionBlockId,
        target_block_id: targetPage.id,
        kind: 'mention',
      },
      {
        source_block_id: sourcePage.id,
        source_inner_block_id: paraId,
        target_block_id: targetPage.id,
        kind: 'wikilink',
      },
    ]);

    // Run `yesson projections rebuild --workspace <id>` twice and assert 100% idempotency
    const rebuild1 = await runCli(['projections', 'rebuild', '--workspace', workspaceId], {
      DATABASE_URL: TEST_DATABASE_URL,
    });
    expect(rebuild1.exitCode).toBe(0);
    const stateAfterRebuild1 = await readSnapshot();

    const rebuild2 = await runCli(['projections', 'rebuild', '--workspace', workspaceId], {
      DATABASE_URL: TEST_DATABASE_URL,
    });
    expect(rebuild2.exitCode).toBe(0);
    const stateAfterRebuild2 = await readSnapshot();

    expect(stateAfterRebuild1).toEqual(initialState);
    expect(stateAfterRebuild2).toEqual(stateAfterRebuild1);
  });

  it('BUG-008: persists nestedBlock/nestedChildren hierarchy, types, UUIDv7 IDs, and order in Yjs/Postgres', async () => {
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Nested Blocks Persistence' },
    });
    expect(pageRes.statusCode).toBe(201);
    const page = BlockSchema.parse(pageRes.json());

    const parentId = createUuidV7();
    const childH2Id = createUuidV7();
    const childPId = createUuidV7();

    const ydoc = new Y.Doc();
    const fragment = ydoc.getXmlFragment('prosemirror');
    const nestedBlockEl = new Y.XmlElement('nestedBlock');
    const parentEl = new Y.XmlElement('paragraph');
    parentEl.setAttribute('blockId', parentId);
    const parentText = new Y.XmlText('Parent block');
    parentEl.insert(0, [parentText]);

    const childrenEl = new Y.XmlElement('nestedChildren');
    const childH2El = new Y.XmlElement('heading');
    childH2El.setAttribute('blockId', childH2Id);
    childH2El.setAttribute('level', '2');
    childH2El.insert(0, [new Y.XmlText('Child heading')]);

    const childPEl = new Y.XmlElement('paragraph');
    childPEl.setAttribute('blockId', childPId);
    childPEl.insert(0, [new Y.XmlText('Child paragraph')]);

    childrenEl.insert(0, [childH2El, childPEl]);
    nestedBlockEl.insert(0, [parentEl, childrenEl]);
    fragment.insert(0, [nestedBlockEl]);

    const persistence = new YjsPersistenceService(db);
    await persistence.storeDocument(workspaceId, page.id, Y.encodeStateAsUpdate(ydoc));
    ydoc.destroy();

    const loadedBytes = await persistence.loadDocument(workspaceId, page.id);
    expect(loadedBytes).not.toBeNull();
    const reloaded = new Y.Doc();
    Y.applyUpdate(reloaded, loadedBytes!);
    const root = reloaded.getXmlFragment('prosemirror');
    expect(root.length).toBe(1);
    const nb = root.get(0) as Y.XmlElement;
    expect(nb.nodeName).toBe('nestedBlock');
    const pNode = nb.get(0) as Y.XmlElement;
    const ncNode = nb.get(1) as Y.XmlElement;
    expect(pNode.nodeName).toBe('paragraph');
    expect(pNode.getAttribute('blockId')).toBe(parentId);
    expect(ncNode.nodeName).toBe('nestedChildren');
    expect(ncNode.length).toBe(2);
    const c0 = ncNode.get(0) as Y.XmlElement;
    const c1 = ncNode.get(1) as Y.XmlElement;
    expect(c0.nodeName).toBe('heading');
    expect(c0.getAttribute('level')).toBe('2');
    expect(c0.getAttribute('blockId')).toBe(childH2Id);
    expect(c1.nodeName).toBe('paragraph');
    expect(c1.getAttribute('blockId')).toBe(childPId);
    reloaded.destroy();
  });
});
