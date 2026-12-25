import {
  BacklinksResponseSchema,
  BlockSchema,
  GraphResponseSchema,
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
import { ProjectionsWorker } from './modules/projections/worker.js';

const TEST_DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

async function storeYDocForPage(
  db: Kysely<Database>,
  workspaceId: string,
  pageId: string,
  ydoc: Y.Doc,
): Promise<void> {
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(ydoc));
  await db
    .insertInto('yjs_doc')
    .values({
      block_id: pageId,
      workspace_id: workspaceId,
      snapshot,
      state_vector_version: 1,
      updated_at: new Date(),
    })
    .onConflict((oc) =>
      oc.column('block_id').doUpdateSet({
        snapshot,
        state_vector_version: 2,
        updated_at: new Date(),
      }),
    )
    .execute();

  await db
    .insertInto('event_outbox')
    .values({
      workspace_id: workspaceId,
      event_type: 'yjs.stored',
      actor_id: null,
      payload: { block_id: pageId },
    })
    .execute();
}

describe('P-M02-03: Backlinks Engine, Link Projections & Permission-Filtered /api/graph', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let worker: ProjectionsWorker;
  let workspaceId: string;
  let otherWorkspaceId: string;
  const aliceId = createUuidV7();
  const bobId = createUuidV7();
  const teamspaceEng = createUuidV7();
  const teamspaceDesign = createUuidV7();

  beforeAll(async () => {
    await runMigrations(TEST_DATABASE_URL);
    db = createDatabase(TEST_DATABASE_URL);
    worker = new ProjectionsWorker(db);
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-test',
        databaseUrl: TEST_DATABASE_URL,
        storageDriver: 'local-fs',
      },
    });

    const wsRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: {
        slug: `test-m02-03-${createUuidV7().slice(0, 8)}`,
        name: 'P-M02-03 Graph & Backlinks Workspace',
      },
    });
    expect(wsRes.statusCode).toBe(201);
    workspaceId = WorkspaceSchema.parse(wsRes.json()).id;

    const otherRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: {
        slug: `test-m02-03-other-${createUuidV7().slice(0, 8)}`,
        name: 'Isolated Other Workspace',
      },
    });
    expect(otherRes.statusCode).toBe(201);
    otherWorkspaceId = WorkspaceSchema.parse(otherRes.json()).id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
    }
    if (otherWorkspaceId) {
      await db.deleteFrom('workspace').where('id', '=', otherWorkspaceId).execute();
    }
    await app.close();
    await db.destroy();
  });

  async function createBlock(input: {
    wsId?: string;
    title: string;
    type?: 'page' | 'database' | 'row';
    parentId?: string | null;
    teamspaceId?: string | null;
    actorId?: string | null;
  }) {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      payload: {
        workspace_id: input.wsId ?? workspaceId,
        title: input.title,
        type: input.type ?? 'page',
        parent_id: input.parentId ?? null,
        teamspace_id: input.teamspaceId ?? null,
        actor_id: input.actorId ?? aliceId,
      },
    });
    expect(res.statusCode).toBe(201);
    return BlockSchema.parse(res.json());
  }

  it('synchronizes link table for [[wikilinks]], @page mentions, Link-to-Page, and Synced Blocks, and updates live titles on rename', async () => {
    const targetPage = await createBlock({ title: 'Architecture Spec', teamspaceId: teamspaceEng });
    const sourceWiki = await createBlock({ title: 'Roadmap', teamspaceId: teamspaceEng });
    const sourceMention = await createBlock({
      title: 'Weekly Notes',
      teamspaceId: teamspaceDesign,
    });
    const sourceSynced = await createBlock({ title: 'Runbook Copy', teamspaceId: teamspaceEng });
    const orphanPage = await createBlock({
      title: 'Standalone Scratchpad',
      teamspaceId: teamspaceDesign,
    });

    // 1. sourceWiki has [[wikilink]] mention + linkToPage block pointing to targetPage
    const wikiDoc = new Y.Doc();
    const wikiFrag = wikiDoc.getXmlFragment('prosemirror');
    const p1 = new Y.XmlElement('paragraph');
    const p1Id = createUuidV7();
    p1.setAttribute('blockId', p1Id);
    const t1 = new Y.XmlText();
    t1.insert(0, 'See the core design in ');
    const wikiMention = new Y.XmlElement('mention');
    wikiMention.setAttribute('kind', 'page');
    wikiMention.setAttribute('trigger', '[[');
    wikiMention.setAttribute('targetId', targetPage.id);
    wikiMention.setAttribute('label', targetPage.title);
    p1.insert(0, [t1, wikiMention]);

    const ltp = new Y.XmlElement('linkToPage');
    const ltpId = createUuidV7();
    ltp.setAttribute('blockId', ltpId);
    ltp.setAttribute('targetPageId', targetPage.id);
    ltp.setAttribute('title', targetPage.title);
    wikiFrag.insert(0, [p1, ltp]);
    await storeYDocForPage(db, workspaceId, sourceWiki.id, wikiDoc);
    wikiDoc.destroy();

    // 2. sourceMention has @page mention to targetPage AND a @person mention (which must NOT create a page link)
    const mentionDoc = new Y.Doc();
    const mentionFrag = mentionDoc.getXmlFragment('prosemirror');
    const p2 = new Y.XmlElement('paragraph');
    const p2Id = createUuidV7();
    p2.setAttribute('blockId', p2Id);
    const t2 = new Y.XmlText();
    t2.insert(0, 'Reviewed @Architecture Spec with ');
    const pageMention = new Y.XmlElement('mention');
    pageMention.setAttribute('kind', 'page');
    pageMention.setAttribute('trigger', '@');
    pageMention.setAttribute('targetId', targetPage.id);
    pageMention.setAttribute('label', targetPage.title);
    const personMention = new Y.XmlElement('mention');
    personMention.setAttribute('kind', 'person');
    personMention.setAttribute('trigger', '@');
    personMention.setAttribute('targetId', bobId);
    personMention.setAttribute('label', 'Bob');
    p2.insert(0, [t2, pageMention, personMention]);
    mentionFrag.insert(0, [p2]);
    await storeYDocForPage(db, workspaceId, sourceMention.id, mentionDoc);
    mentionDoc.destroy();

    // 3. sourceSynced has a syncedBlock referencing targetPage
    const syncedDoc = new Y.Doc();
    const syncedFrag = syncedDoc.getXmlFragment('prosemirror');
    const sb = new Y.XmlElement('syncedBlock');
    sb.setAttribute('blockId', createUuidV7());
    sb.setAttribute('syncGroupId', createUuidV7());
    sb.setAttribute('sourcePageId', targetPage.id);
    sb.setAttribute('isOriginal', 'false');
    const sbPara = new Y.XmlElement('paragraph');
    sbPara.setAttribute('blockId', createUuidV7());
    const sbText = new Y.XmlText();
    sbText.insert(0, 'Shared SLA checklist');
    sbPara.insert(0, [sbText]);
    sb.insert(0, [sbPara]);
    syncedFrag.insert(0, [sb]);
    await storeYDocForPage(db, workspaceId, sourceSynced.id, syncedDoc);
    syncedDoc.destroy();

    await worker.processPendingEvents(workspaceId);

    // Fetch backlinks for targetPage
    const blRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${targetPage.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
    });
    expect(blRes.statusCode).toBe(200);
    const bl = BacklinksResponseSchema.parse(blRes.json());
    const kinds = bl.results.map((r) => `${r.source_page_id}:${r.kind}`);
    expect(kinds).toContain(`${sourceWiki.id}:wikilink`);
    expect(kinds).toContain(`${sourceMention.id}:mention`);
    expect(kinds).toContain(`${sourceSynced.id}:synced_block`);
    // Person mention should NOT create a link
    expect(bl.results.every((r) => r.source_page_id !== bobId)).toBe(true);

    // Rename sourceWiki -> displayed title in Backlinks & Graph updates automatically!
    const renameRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${sourceWiki.id}`,
      payload: {
        workspace_id: workspaceId,
        title: 'Q4 Engineering Roadmap (Renamed)',
        actor_id: aliceId,
      },
    });
    expect(renameRes.statusCode).toBe(200);

    const blAfterRename = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${targetPage.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    const renamedEntry = blAfterRename.results.find((r) => r.source_page_id === sourceWiki.id);
    expect(renamedEntry?.source_title).toBe('Q4 Engineering Roadmap (Renamed)');

    // Move sourceWiki under sourceMention -> zero broken backlinks!
    const moveRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${sourceWiki.id}/move`,
      payload: {
        workspace_id: workspaceId,
        parent_id: sourceMention.id,
        actor_id: aliceId,
      },
    });
    expect(moveRes.statusCode).toBe(200);
    await worker.processPendingEvents(workspaceId);

    const blAfterMove = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${targetPage.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    expect(blAfterMove.results.some((r) => r.source_page_id === sourceWiki.id)).toBe(true);

    // Trash sourceMention (which also trashes child sourceWiki) -> zero broken backlinks!
    const trashRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${sourceMention.id}/trash`,
      payload: { workspace_id: workspaceId, actor_id: aliceId },
    });
    expect(trashRes.statusCode).toBe(200);
    await worker.processPendingEvents(workspaceId);

    const blAfterTrash = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${targetPage.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    expect(blAfterTrash.results.some((r) => r.source_page_id === sourceMention.id)).toBe(false);
    expect(blAfterTrash.results.some((r) => r.source_page_id === sourceWiki.id)).toBe(false);
    expect(blAfterTrash.results.some((r) => r.source_page_id === sourceSynced.id)).toBe(true);

    // Restore from trash -> backlinks cleanly return!
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/internal/blocks/${sourceMention.id}/restore`,
      payload: { workspace_id: workspaceId, actor_id: aliceId },
    });
    expect(restoreRes.statusCode).toBe(200);
    await worker.processPendingEvents(workspaceId);

    const blAfterRestore = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${targetPage.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    expect(blAfterRestore.results.some((r) => r.source_page_id === sourceMention.id)).toBe(true);
    expect(blAfterRestore.results.some((r) => r.source_page_id === sourceWiki.id)).toBe(true);

    // Verify Global Graph filters: include_orphans=false excludes orphanPage
    const graphNoOrphans = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}&actor_id=${aliceId}&include_orphans=false`,
        })
      ).json(),
    );
    expect(graphNoOrphans.nodes.some((n) => n.id === orphanPage.id)).toBe(false);
    expect(graphNoOrphans.nodes.some((n) => n.id === targetPage.id)).toBe(true);
  });

  it('strictly enforces permission filtering (restrict_access & workspace isolation) and 1..3 hop local graph depth', async () => {
    // Chain: A -> B -> C -> D, plus restricted secretPage -> A owned by aliceId
    const pageA = await createBlock({ title: 'Hop Center A', teamspaceId: teamspaceEng });
    const pageB = await createBlock({ title: 'Hop 1 B', teamspaceId: teamspaceEng });
    const pageC = await createBlock({ title: 'Hop 2 C', teamspaceId: teamspaceEng });
    const pageD = await createBlock({ title: 'Hop 3 D', teamspaceId: teamspaceEng });
    const secretPage = await createBlock({
      title: 'Alice Restricted Secret',
      teamspaceId: teamspaceEng,
      actorId: aliceId,
    });

    // Lock secretPage with restrict_access = true
    const patchSecret = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${secretPage.id}`,
      payload: {
        workspace_id: workspaceId,
        restrict_access: true,
        actor_id: aliceId,
      },
    });
    expect(patchSecret.statusCode).toBe(200);

    const linkPages = async (fromId: string, toId: string) => {
      const doc = new Y.Doc();
      const frag = doc.getXmlFragment('prosemirror');
      const p = new Y.XmlElement('paragraph');
      p.setAttribute('blockId', createUuidV7());
      const m = new Y.XmlElement('mention');
      m.setAttribute('kind', 'page');
      m.setAttribute('trigger', '[[');
      m.setAttribute('targetId', toId);
      m.setAttribute('label', 'Link');
      p.insert(0, [m]);
      frag.insert(0, [p]);
      await storeYDocForPage(db, workspaceId, fromId, doc);
      doc.destroy();
    };

    await linkPages(pageA.id, pageB.id);
    await linkPages(pageB.id, pageC.id);
    await linkPages(pageC.id, pageD.id);
    await linkPages(secretPage.id, pageA.id);
    await worker.processPendingEvents(workspaceId);

    // Alice CAN see secretPage in backlinks & graph
    const aliceBacklinks = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${pageA.id}/backlinks?workspace_id=${workspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    expect(aliceBacklinks.results.some((r) => r.source_page_id === secretPage.id)).toBe(true);

    // Bob MUST NOT see secretPage in backlinks or graph (strictly permission-filtered!)
    const bobBacklinks = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${pageA.id}/backlinks?workspace_id=${workspaceId}&actor_id=${bobId}`,
        })
      ).json(),
    );
    expect(bobBacklinks.results.some((r) => r.source_page_id === secretPage.id)).toBe(false);

    const bobGraph = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}&actor_id=${bobId}`,
        })
      ).json(),
    );
    expect(bobGraph.nodes.some((n) => n.id === secretPage.id)).toBe(false);
    expect(
      bobGraph.edges.some((e) => e.source === secretPage.id || e.target === secretPage.id),
    ).toBe(false);

    // Local Graph 1-hop vs 2-hop vs 3-hop from pageA (for Bob)
    const hop1 = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}&actor_id=${bobId}&center_id=${pageA.id}&depth=1`,
        })
      ).json(),
    );
    const hop1Ids = new Set(hop1.nodes.map((n) => n.id));
    expect(hop1Ids.has(pageA.id)).toBe(true);
    expect(hop1Ids.has(pageB.id)).toBe(true);
    expect(hop1Ids.has(pageC.id)).toBe(false);
    expect(hop1Ids.has(pageD.id)).toBe(false);

    const hop2 = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}&actor_id=${bobId}&center_id=${pageA.id}&depth=2`,
        })
      ).json(),
    );
    const hop2Ids = new Set(hop2.nodes.map((n) => n.id));
    expect(hop2Ids.has(pageC.id)).toBe(true);
    expect(hop2Ids.has(pageD.id)).toBe(false);

    const hop3 = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}&actor_id=${bobId}&center_id=${pageA.id}&depth=3`,
        })
      ).json(),
    );
    const hop3Ids = new Set(hop3.nodes.map((n) => n.id));
    expect(hop3Ids.has(pageD.id)).toBe(true);

    // Cross-workspace isolation
    const otherGraph = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${otherWorkspaceId}&actor_id=${aliceId}`,
        })
      ).json(),
    );
    expect(otherGraph.nodes).toHaveLength(0);
    expect(otherGraph.edges).toHaveLength(0);
  });
});
