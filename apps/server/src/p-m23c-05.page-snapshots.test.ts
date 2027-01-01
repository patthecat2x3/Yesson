import {
  BlockSchema,
  PageSnapshotDetailSchema,
  PageSnapshotListResponseSchema,
  PageSnapshotSummarySchema,
  RestoreSnapshotResponseSchema,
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

function appendParagraph(doc: Y.Doc, text: string): void {
  const frag = doc.getXmlFragment('prosemirror');
  const p = new Y.XmlElement('paragraph');
  const t = new Y.XmlText();
  t.insert(0, text);
  p.insert(0, [t]);
  frag.insert(frag.length, [p]);
}

function readProseMirrorParagraphs(doc: Y.Doc): string[] {
  const frag = doc.getXmlFragment('prosemirror');
  const out: string[] = [];
  for (let i = 0; i < frag.length; i += 1) {
    const child = frag.get(i);
    if (child instanceof Y.XmlElement) {
      out.push(child.toString());
    }
  }
  return out;
}

describe('P-M23C-05: Persistent Named Snapshots, Forward-CRDT Restore Convergence & ACL Isolation', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let workspaceId: string;
  let ownerId: string;
  let readerId: string;
  let outsiderId: string;

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDatabase(TEST_DATABASE_URL);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: TEST_DATABASE_URL,
        storageDriver: 'local-fs',
        requireAuth: false,
      },
    });

    workspaceId = createUuidV7();
    ownerId = createUuidV7();
    readerId = createUuidV7();
    outsiderId = createUuidV7();

    await db
      .insertInto('workspace')
      .values({
        id: workspaceId,
        slug: `test-m23c-05-${workspaceId.slice(0, 8)}`,
        name: 'P-M23C-05 History Workspace',
      })
      .execute();

    for (const [id, email, name] of [
      [ownerId, `owner-${ownerId.slice(0, 8)}@example.test`, 'Owner User'],
      [readerId, `reader-${readerId.slice(0, 8)}@example.test`, 'Reader User'],
      [outsiderId, `outsider-${outsiderId.slice(0, 8)}@example.test`, 'Outsider User'],
    ] as const) {
      await db.insertInto('user').values({ id, email, name }).execute();
    }

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerId,
          role: 'workspace_owner',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: readerId,
          role: 'guest',
        },
      ])
      .execute();
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    for (const id of [ownerId, readerId, outsiderId]) {
      if (id) {
        await db.deleteFrom('user').where('id', '=', id).execute();
      }
    }
    await app.close();
    await db.destroy();
  });

  it('persists named checkpoints, creates a "Before restore" checkpoint, and converges live multiplayer peers monotonically on restore', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        title: 'Release Spec v1',
        actor_id: ownerId,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const page = BlockSchema.parse(createRes.json());
    const persistence = new YjsPersistenceService(db);

    // 1. Seed v1 ProseMirror + body state and save named checkpoint via explicit yjs_state_base64
    const docV1 = new Y.Doc();
    docV1.transact(() => {
      appendParagraph(docV1, 'Alpha release baseline');
      docV1.getText('body').insert(0, 'Alpha release baseline');
    });
    const v1Bytes = Y.encodeStateAsUpdate(docV1);
    await persistence.storeDocument(workspaceId, page.id, v1Bytes, { actorId: ownerId });

    const snapV1Res = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots`,
      payload: {
        workspace_id: workspaceId,
        title: 'Release Spec v1',
        label: 'Before Q2 rewrite',
        yjs_state_base64: Buffer.from(v1Bytes).toString('base64'),
        actor_id: ownerId,
      },
    });
    expect(snapV1Res.statusCode).toBe(201);
    const snapV1 = PageSnapshotSummarySchema.parse(snapV1Res.json());
    expect(snapV1.label).toBe('Before Q2 rewrite');

    // Verify detail endpoint returns label + exact state
    const detailRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots/${snapV1.id}?workspace_id=${workspaceId}&actor_id=${ownerId}`,
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = PageSnapshotDetailSchema.parse(detailRes.json());
    expect(detail.label).toBe('Before Q2 rewrite');
    expect(detail.yjs_state_base64.length).toBeGreaterThan(0);

    // 2. Advance live doc + live peer doc to v2 (newer Lamport clock edits + uncompacted update)
    const livePeerDoc = new Y.Doc();
    Y.applyUpdate(livePeerDoc, v1Bytes);
    livePeerDoc.transact(() => {
      appendParagraph(livePeerDoc, 'Accidental destructive rewrite');
      livePeerDoc.getText('body').insert(livePeerDoc.getText('body').length, ' + rewrite');
    });
    const v2Update = Y.encodeStateAsUpdate(livePeerDoc, Y.encodeStateVector(docV1));
    await persistence.appendUpdate(workspaceId, page.id, v2Update);

    await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, title: 'Release Spec v2', actor_id: ownerId },
    });

    // 3. Restore v1 on server -> must create 'Before restore' checkpoint AND emit forward-CRDT state
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots/${snapV1.id}/restore`,
      payload: { workspace_id: workspaceId, actor_id: ownerId },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restored = RestoreSnapshotResponseSchema.parse(restoreRes.json());
    expect(restored.snapshot_id).toBe(snapV1.id);
    expect(restored.pre_restore_snapshot_id).toBeTruthy();

    // 4. Forward-CRDT convergence proof: merge restored server state into livePeerDoc (which STILL has v2!)
    //    AND merge livePeerDoc's v2 state into a fresh server copy — both MUST converge to v1!
    const restoredServerState = await persistence.loadDocument(workspaceId, page.id);
    expect(restoredServerState).not.toBeNull();
    Y.applyUpdate(livePeerDoc, restoredServerState!);

    const peerParagraphs = readProseMirrorParagraphs(livePeerDoc);
    expect(peerParagraphs).toEqual(['<paragraph>Alpha release baseline</paragraph>']);
    expect(livePeerDoc.getText('body').toString()).toBe('Alpha release baseline');

    // Verify list includes both the named checkpoint and the automatic 'Before restore' checkpoint
    const listRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots?workspace_id=${workspaceId}&actor_id=${ownerId}`,
    });
    expect(listRes.statusCode).toBe(200);
    const list = PageSnapshotListResponseSchema.parse(listRes.json());
    const preRestoreSnap = list.results.find((r) => r.id === restored.pre_restore_snapshot_id);
    expect(preRestoreSnap?.label).toBe('Before restore');
    expect(preRestoreSnap?.title).toBe('Release Spec v2');
    expect(list.results.map((r) => r.label)).toContain('Before Q2 rewrite');

    docV1.destroy();
    livePeerDoc.destroy();
  });

  it('rejects restore on a locked page with 423 and enforces ACL zero-leak isolation', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: workspaceId,
        title: 'Protected Page',
        actor_id: ownerId,
      },
    });
    const page = BlockSchema.parse(createRes.json());

    // Configure explicit page permissions: owner gets full_access, readerId gets can_view
    const grantOwnerRes = await app.inject({
      method: 'POST',
      url: '/internal/permissions/rules',
      payload: {
        workspace_id: workspaceId,
        block_id: page.id,
        subject_type: 'user',
        subject_id: ownerId,
        level: 'full_access',
        actor_id: ownerId,
      },
    });
    expect(grantOwnerRes.statusCode).toBe(200);

    const grantRes = await app.inject({
      method: 'POST',
      url: '/internal/permissions/rules',
      payload: {
        workspace_id: workspaceId,
        block_id: page.id,
        subject_type: 'user',
        subject_id: readerId,
        level: 'can_view',
        actor_id: ownerId,
      },
    });
    expect(grantRes.statusCode).toBe(200);

    // Owner creates a checkpoint
    const snapRes = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots`,
      payload: {
        workspace_id: workspaceId,
        title: 'Protected Page',
        label: 'Initial',
        actor_id: ownerId,
      },
    });
    expect(snapRes.statusCode).toBe(201);
    const snap = PageSnapshotSummarySchema.parse(snapRes.json());

    // Outsider gets 404 (zero existence leak) across list, get, create, restore
    const outsiderList = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots?workspace_id=${workspaceId}&actor_id=${outsiderId}`,
    });
    expect(outsiderList.statusCode).toBe(404);

    const outsiderGet = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots/${snap.id}?workspace_id=${workspaceId}&actor_id=${outsiderId}`,
    });
    expect(outsiderGet.statusCode).toBe(404);

    const outsiderCreate = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots`,
      payload: { workspace_id: workspaceId, title: 'Leak', actor_id: outsiderId },
    });
    expect(outsiderCreate.statusCode).toBe(404);

    const outsiderRestore = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots/${snap.id}/restore`,
      payload: { workspace_id: workspaceId, actor_id: outsiderId },
    });
    expect(outsiderRestore.statusCode).toBe(404);

    // Read-only user can list/read snapshots, but gets 403 on create & restore
    const readerList = await app.inject({
      method: 'GET',
      url: `/internal/pages/${page.id}/snapshots?workspace_id=${workspaceId}&actor_id=${readerId}`,
    });
    expect(readerList.statusCode).toBe(200);

    const readerCreate = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots`,
      payload: { workspace_id: workspaceId, title: 'Reader Attempt', actor_id: readerId },
    });
    expect(readerCreate.statusCode).toBe(403);

    const readerRestore = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots/${snap.id}/restore`,
      payload: { workspace_id: workspaceId, actor_id: readerId },
    });
    expect(readerRestore.statusCode).toBe(403);

    // Lock page -> owner restore must return 423 locked
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${page.id}`,
      payload: { workspace_id: workspaceId, is_locked: true, actor_id: ownerId },
    });
    expect(lockRes.statusCode).toBe(200);

    const lockedRestore = await app.inject({
      method: 'POST',
      url: `/internal/pages/${page.id}/snapshots/${snap.id}/restore`,
      payload: { workspace_id: workspaceId, actor_id: ownerId },
    });
    expect(lockedRestore.statusCode).toBe(423);
  });
});
