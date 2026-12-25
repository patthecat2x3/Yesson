import {
  BlockSchema,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  PageSnapshotSummarySchema,
  RestoreSnapshotResponseSchema,
  WorkspaceSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { YjsPersistenceService } from './realtime/yjs-persistence.js';

const TEST_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M01-05: Server-Side Page Lock, Duplicate Page & Unlimited Page History Restore', () => {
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

    const slug = `test-m01-05-${createUuidV7().slice(0, 8)}`;
    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: { slug, name: 'P-M01-05 Test Workspace' },
    });
    expect(wsRes.statusCode).toBe(201);
    workspaceId = WorkspaceSchema.parse(wsRes.json()).id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    await app.close();
    await db.destroy();
  });

  it('enforces Lock page on both HTTP metadata updates and Yjs persistence writes', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        title: 'Lockable Spec',
        icon_cover: { icon: { type: 'lucide', value: 'shield', color: '#337ea9' } },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const page = BlockSchema.parse(createRes.json());

    // Lock the page
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, is_locked: true },
    });
    expect(lockRes.statusCode).toBe(200);
    expect(BlockSchema.parse(lockRes.json()).is_locked).toBe(true);

    // Attempting to edit title while locked -> 423 locked
    const blockedEdit = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, title: 'Should Be Rejected' },
    });
    expect(blockedEdit.statusCode).toBe(423);
    expect(blockedEdit.json().code).toBe('locked');

    // Attempting to persist Yjs updates while locked -> throws 423 HttpError
    const persistence = new YjsPersistenceService(db);
    const ydoc = new Y.Doc();
    ydoc.getText('content').insert(0, 'blocked write');
    const update = Y.encodeStateAsUpdate(ydoc);
    ydoc.destroy();

    await expect(persistence.appendUpdate(workspaceId, page.id, update)).rejects.toThrow(/locked/i);
    await expect(persistence.storeDocument(workspaceId, page.id, update)).rejects.toThrow(
      /locked/i,
    );

    // Unlocking re-enables both metadata and Yjs writes
    const unlockRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, is_locked: false, title: 'Unlocked Spec' },
    });
    expect(unlockRes.statusCode).toBe(200);
    const unlocked = BlockSchema.parse(unlockRes.json());
    expect(unlocked.is_locked).toBe(false);
    expect(unlocked.title).toBe('Unlocked Spec');

    const stored = await persistence.storeDocument(workspaceId, page.id, update);
    expect(stored.version).toBeGreaterThanOrEqual(1);
  });

  it('duplicates a page including its Yjs document state into a new UUIDv7 page', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Original Page' },
    });
    const original = BlockSchema.parse(createRes.json());

    const persistence = new YjsPersistenceService(db);
    const ydoc = new Y.Doc();
    ydoc.getText('body').insert(0, 'Duplicated Yjs content');
    await persistence.storeDocument(workspaceId, original.id, Y.encodeStateAsUpdate(ydoc));
    ydoc.destroy();

    const dupRes = await app.inject({
      method: 'POST',
      url: `/internal/pages/${original.id}/duplicate`,
      payload: { workspace_id: workspaceId },
    });
    expect(dupRes.statusCode).toBe(201);
    const copy = BlockSchema.parse(dupRes.json());
    expect(copy.id).not.toBe(original.id);
    expect(copy.title).toBe('Original Page (Copy)');

    // Verify Yjs state was cloned faithfully
    const copyState = await persistence.loadDocument(workspaceId, copy.id);
    expect(copyState).not.toBeNull();
    const restoredDoc = new Y.Doc();
    Y.applyUpdate(restoredDoc, copyState!);
    expect(restoredDoc.getText('body').toString()).toBe('Duplicated Yjs content');
    restoredDoc.destroy();
  });

  it('stores unlimited page snapshots and performs 1-click Restore with pre-restore checkpoint', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: { workspace_id: workspaceId, title: 'Versioned Doc v1' },
    });
    const page = BlockSchema.parse(createRes.json());
    const persistence = new YjsPersistenceService(db);

    // Save v1 content + explicit snapshot
    const docV1 = new Y.Doc();
    docV1.getText('body').insert(0, 'Version One Content');
    await persistence.storeDocument(workspaceId, page.id, Y.encodeStateAsUpdate(docV1), {
      forceSnapshot: true,
    });
    docV1.destroy();

    const snap1Res = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots`,
      payload: { workspace_id: workspaceId, title: 'Versioned Doc v1' },
    });
    expect(snap1Res.statusCode).toBe(201);
    const snap1 = PageSnapshotSummarySchema.parse(snap1Res.json());

    // Update page to v2
    await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, title: 'Versioned Doc v2' },
    });
    const docV2 = new Y.Doc();
    docV2.getText('body').insert(0, 'Version Two Overwritten');
    await persistence.storeDocument(workspaceId, page.id, Y.encodeStateAsUpdate(docV2), {
      forceSnapshot: true,
    });
    docV2.destroy();

    // List snapshots (unlimited history)
    const listRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots?workspace_id=${workspaceId}`,
    });
    expect(listRes.statusCode).toBe(200);
    const list = PageSnapshotListResponseSchema.parse(listRes.json());
    expect(list.results.length).toBeGreaterThanOrEqual(2);

    // Inspect specific snapshot detail
    const detailRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots/${snap1.id}?workspace_id=${workspaceId}`,
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = PageSnapshotDetailSchema.parse(detailRes.json());
    expect(detail.yjs_state_base64.length).toBeGreaterThan(0);

    // 1-click Restore to snap1
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots/${snap1.id}/restore`,
      payload: { workspace_id: workspaceId },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restored = RestoreSnapshotResponseSchema.parse(restoreRes.json());
    expect(restored.restored).toBe(true);
    expect(restored.pre_restore_snapshot_id).not.toBeNull();

    // Verify Yjs state and title were restored to v1
    const loadedBytes = await persistence.loadDocument(workspaceId, page.id);
    const verifyDoc = new Y.Doc();
    Y.applyUpdate(verifyDoc, loadedBytes!);
    expect(verifyDoc.getText('body').toString()).toBe('Version One Content');
    verifyDoc.destroy();

    const pageAfter = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}?workspace_id=${workspaceId}`,
    });
    expect(BlockSchema.parse(pageAfter.json()).title).toBe('Versioned Doc v1');
  });
});
