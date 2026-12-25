import { Readable } from 'node:stream';
import { createUuidV7 } from '@yesson/contracts';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { AuditLogWorker } from './modules/audit/worker.js';
import { BlobAssetService } from './modules/media/blobs.js';
import { readZipEntries } from './modules/portability/zip-reader.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

// Minimal valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

function buildSimpleYDoc(
  lines: string[],
  extraBlockBuilder?: (frag: Y.XmlFragment) => void,
): Buffer {
  const ydoc = new Y.Doc();
  const frag = ydoc.getXmlFragment('prosemirror');
  for (const line of lines) {
    const p = new Y.XmlElement('paragraph');
    const txt = new Y.XmlText();
    txt.insert(0, line);
    p.insert(0, [txt]);
    frag.insert(frag.length, [p]);
  }
  if (extraBlockBuilder) {
    extraBlockBuilder(frag);
  }
  return Buffer.from(Y.encodeStateAsUpdate(ydoc));
}

describe('P-M09-03: Publish to Web, Bulk Workspace Exports (Markdown/CSV, HTML & Playwright PDF) & Security Isolation', () => {
  let app: FastifyInstance;
  let db: ReturnType<typeof createDatabase>;
  let tmpBlobDir: string;

  const workspaceId = createUuidV7();
  const targetWorkspaceId = createUuidV7();
  const ownerId = createUuidV7();
  const memberId = createUuidV7();
  const externalUserId = createUuidV7();

  const rootPageId = createUuidV7();
  const publicChildPageId = createUuidV7();
  const restrictedChildPageId = createUuidV7();
  const unpublishedSiblingPageId = createUuidV7();
  const maliciousNamePageId = createUuidV7();
  const dbBlockId = createUuidV7();
  const dbRowId = createUuidV7();
  let uploadedImageBlobId = '';

  const uniqueSlug = `handbook-${workspaceId.slice(-8)}`;
  const secondSlug = `sibling-${workspaceId.slice(-8)}`;

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-p-m09-03-blobs-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });

    const now = new Date();
    const suffix = workspaceId.slice(-10);

    await db
      .insertInto('workspace')
      .values([
        {
          id: workspaceId,
          name: 'P-M09-03 Source Workspace',
          slug: `p-m09-03-src-${suffix}`,
          created_at: now,
          updated_at: now,
        },
        {
          id: targetWorkspaceId,
          name: 'P-M09-03 Target Workspace',
          slug: `p-m09-03-dst-${suffix}`,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto('user')
      .values([
        {
          id: ownerId,
          email: `owner-${suffix}@yesson.test`,
          email_verified: true,
          name: 'Owner User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: memberId,
          email: `member-${suffix}@yesson.test`,
          email_verified: true,
          name: 'Member User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
        {
          id: externalUserId,
          email: `external-${suffix}@yesson.test`,
          email_verified: true,
          name: 'External Workspace User',
          avatar_url: null,
          is_bot: false,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerId,
          role: 'workspace_owner',
          created_at: now,
          updated_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: memberId,
          role: 'member',
          created_at: now,
          updated_at: now,
        },
        {
          id: createUuidV7(),
          workspace_id: targetWorkspaceId,
          user_id: externalUserId,
          role: 'workspace_owner',
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    // Upload a real PNG into BlobStore so exports bundle & inline it
    const blobAssetService = new BlobAssetService(db, blobStore);
    const uploaded = await blobAssetService.uploadStream({
      workspaceId,
      originalFilename: 'diagram.png',
      mimeType: 'image/png',
      createdBy: ownerId,
      stream: Readable.from(TINY_PNG),
    });
    uploadedImageBlobId = uploaded.id;

    // Seed page tree: root -> public child + restricted child; plus unpublished sibling, malicious title page, and database
    await db
      .insertInto('block')
      .values([
        {
          id: rootPageId,
          workspace_id: workspaceId,
          parent_id: null,
          teamspace_id: null,
          type: 'page',
          title: 'Public Handbook Root',
          sort_key: 'a0',
          icon_cover: JSON.stringify({ icon: '📘' }),
          page_settings: JSON.stringify({ font: 'sans' }),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: publicChildPageId,
          workspace_id: workspaceId,
          parent_id: rootPageId,
          teamspace_id: null,
          type: 'page',
          title: 'Published Getting Started',
          sort_key: 'a1',
          icon_cover: JSON.stringify({ icon: '🚀' }),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: restrictedChildPageId,
          workspace_id: workspaceId,
          parent_id: rootPageId,
          teamspace_id: null,
          type: 'page',
          title: 'TOP SECRET Salary Ledger',
          sort_key: 'a2',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: true,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: unpublishedSiblingPageId,
          workspace_id: workspaceId,
          parent_id: null,
          teamspace_id: null,
          type: 'page',
          title: 'Unpublished M&A Draft',
          sort_key: 'a3',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: maliciousNamePageId,
          workspace_id: workspaceId,
          parent_id: null,
          teamspace_id: null,
          type: 'page',
          title: '../../CON:evil?.md',
          sort_key: 'a4',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: dbBlockId,
          workspace_id: workspaceId,
          parent_id: null,
          teamspace_id: null,
          type: 'database',
          title: 'Release Tracker',
          sort_key: 'a5',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
        {
          id: dbRowId,
          workspace_id: workspaceId,
          parent_id: dbBlockId,
          teamspace_id: null,
          type: 'database_row',
          title: 'Ship MS-09',
          sort_key: 'a0',
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          is_locked: false,
          restrict_access: false,
          created_by: ownerId,
          created_at: now,
          updated_at: now,
        },
      ])
      .execute();

    // Grant owner full access on restrictedChildPageId (so member cannot read it)
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        block_id: restrictedChildPageId,
        subject_type: 'user',
        subject_id: ownerId,
        level: 'full_access',
        created_by: ownerId,
        created_at: now,
        updated_at: now,
      })
      .execute();

    // Seed collection + property for database export
    const collectionId = createUuidV7();
    const statusPropId = createUuidV7();
    await db
      .insertInto('collection')
      .values({
        id: collectionId,
        workspace_id: workspaceId,
        block_id: dbBlockId,
        title: 'Release Tracker',
        is_inline: false,
        is_locked: false,
        description: 'Release database',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .insertInto('property_def')
      .values({
        id: statusPropId,
        workspace_id: workspaceId,
        collection_id: collectionId,
        name: 'Status',
        type: 'status',
        config: JSON.stringify({}),
        sort_key: 'a1',
        created_at: now,
        updated_at: now,
      })
      .execute();

    await db
      .updateTable('block')
      .set({ properties: JSON.stringify({ [statusPropId]: 'Done' }) })
      .where('id', '=', dbRowId)
      .execute();

    // Seed Yjs content: root page includes an imageBlock + linkToPage to published child + linkToPage to unpublished sibling
    const rootSnap = buildSimpleYDoc(
      ['Welcome to the public Yesson engineering handbook.'],
      (frag) => {
        const img = new Y.XmlElement('imageBlock');
        img.setAttribute('blobId', uploadedImageBlobId);
        img.setAttribute('src', `/internal/blobs/${uploadedImageBlobId}`);
        img.setAttribute('caption', 'Architecture diagram');
        frag.insert(frag.length, [img]);

        const pubLink = new Y.XmlElement('linkToPage');
        pubLink.setAttribute('targetPageId', publicChildPageId);
        pubLink.setAttribute('title', 'Published Getting Started');
        frag.insert(frag.length, [pubLink]);

        const secretLink = new Y.XmlElement('linkToPage');
        secretLink.setAttribute('targetPageId', unpublishedSiblingPageId);
        secretLink.setAttribute('title', 'Unpublished M&A Draft');
        frag.insert(frag.length, [secretLink]);
      },
    );

    const childSnap = buildSimpleYDoc([
      'Step 1: Install pnpm and run migrations. UniqueKeywordAlpha.',
    ]);
    const restrictedSnap = buildSimpleYDoc([
      'Confidential compensation table UniqueKeywordSecret.',
    ]);
    const siblingSnap = buildSimpleYDoc(['Unpublished sibling draft UniqueKeywordSibling.']);

    await db
      .insertInto('yjs_doc')
      .values([
        {
          block_id: rootPageId,
          workspace_id: workspaceId,
          snapshot: rootSnap,
          state_vector_version: 1,
          updated_at: now,
        },
        {
          block_id: publicChildPageId,
          workspace_id: workspaceId,
          snapshot: childSnap,
          state_vector_version: 1,
          updated_at: now,
        },
        {
          block_id: restrictedChildPageId,
          workspace_id: workspaceId,
          snapshot: restrictedSnap,
          state_vector_version: 1,
          updated_at: now,
        },
        {
          block_id: unpublishedSiblingPageId,
          workspace_id: workspaceId,
          snapshot: siblingSnap,
          state_vector_version: 1,
          updated_at: now,
        },
      ])
      .execute();

    await db
      .insertInto('block_projection')
      .values([
        {
          workspace_id: workspaceId,
          page_block_id: rootPageId,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 0,
          plain_text: 'Welcome to the public Yesson engineering handbook.',
          updated_at: now,
        },
        {
          workspace_id: workspaceId,
          page_block_id: publicChildPageId,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 0,
          plain_text: 'Step 1: Install pnpm and run migrations. UniqueKeywordAlpha.',
          updated_at: now,
        },
        {
          workspace_id: workspaceId,
          page_block_id: restrictedChildPageId,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 0,
          plain_text: 'Confidential compensation table UniqueKeywordSecret.',
          updated_at: now,
        },
        {
          workspace_id: workspaceId,
          page_block_id: unpublishedSiblingPageId,
          block_uuid: createUuidV7(),
          block_type: 'paragraph',
          position: 0,
          plain_text: 'Unpublished sibling draft UniqueKeywordSibling.',
          updated_at: now,
        },
      ])
      .execute();
  }, 60_000);

  afterAll(async () => {
    await app.close();
    await db.deleteFrom('workspace').where('id', 'in', [workspaceId, targetWorkspaceId]).execute();
    await db.deleteFrom('user').where('id', 'in', [ownerId, memberId, externalUserId]).execute();
    await db.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Publishes a page with custom slug, enforces robots meta & X-Robots-Tag, rejects slug collisions, and unpublishes cleanly', async () => {
    const pubRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        slug: uniqueSlug,
        include_subpages: true,
        allow_editing: true,
        allow_comments: true,
        allow_duplicate_as_template: true,
        allow_search_indexing: false,
      },
    });
    expect(pubRes.statusCode).toBe(200);
    const published = pubRes.json() as {
      slug: string;
      public_url: string;
      allow_search_indexing: boolean;
    };
    expect(published.slug).toBe(uniqueSlug);
    expect(published.public_url).toBe(`/public/${uniqueSlug}`);
    expect(published.allow_search_indexing).toBe(false);

    // Anonymous fetch returns 200 with noindex, nofollow
    const anonRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}`,
    });
    expect(anonRes.statusCode).toBe(200);
    expect(anonRes.headers['x-robots-tag']).toBe('noindex, nofollow');
    const anonBody = anonRes.json() as {
      robots_meta: string;
      page: { title: string; html: string };
      viewer_capabilities: { can_edit: boolean; can_comment: boolean; can_duplicate: boolean };
    };
    expect(anonBody.robots_meta).toBe('noindex, nofollow');
    expect(anonBody.page.title).toBe('Public Handbook Root');
    // Anonymous user NEVER gets can_edit=true even when allow_editing=true
    expect(anonBody.viewer_capabilities.can_edit).toBe(false);
    expect(anonBody.viewer_capabilities.can_duplicate).toBe(true);

    // Toggle search engine indexing ON and verify HTML <meta name="robots"> + X-Robots-Tag
    const idxRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        allow_search_indexing: true,
      },
    });
    expect(idxRes.statusCode).toBe(200);

    const htmlRes = await app.inject({
      method: 'GET',
      url: `/public/${uniqueSlug}`,
    });
    expect(htmlRes.statusCode).toBe(200);
    expect(htmlRes.headers['x-robots-tag']).toBe('index, follow');
    expect(htmlRes.body).toContain('<meta name="robots" content="index, follow" />');

    // Slug collision returns 409 conflict
    const collisionRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${unpublishedSiblingPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        slug: uniqueSlug,
      },
    });
    expect(collisionRes.statusCode).toBe(409);

    // Publish + unpublish sibling page cleanly
    const pubSib = await app.inject({
      method: 'PUT',
      url: `/api/pages/${unpublishedSiblingPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, slug: secondSlug },
    });
    expect(pubSib.statusCode).toBe(200);

    const unpubSib = await app.inject({
      method: 'DELETE',
      url: `/api/pages/${unpublishedSiblingPageId}/publish?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(unpubSib.statusCode).toBe(200);

    const afterUnpub = await app.inject({
      method: 'GET',
      url: `/api/public/${secondSlug}`,
    });
    expect(afterUnpub.statusCode).toBe(404);
  });

  it('2. Guarantees zero leakage of restricted children, unpublished siblings, and redacted linked pages', async () => {
    const rootRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}`,
    });
    expect(rootRes.statusCode).toBe(200);
    const rootJson = rootRes.json() as {
      page: { html: string };
      children: Array<{ id: string; title: string }>;
      breadcrumbs: Array<{ id: string; title: string }>;
    };

    // Normal child IS listed; restricted child is NEVER listed
    expect(rootJson.children.map((c) => c.id)).toEqual([publicChildPageId]);
    expect(rootJson.page.html).toContain('Published Getting Started');
    expect(rootJson.page.html).not.toContain('Unpublished M&A Draft');
    expect(rootJson.page.html).not.toContain('TOP SECRET Salary Ledger');
    expect(rootJson.page.html).toContain('Private page');

    // Direct navigation to normal child works with subtree-only breadcrumbs
    const childRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}?page_id=${publicChildPageId}`,
    });
    expect(childRes.statusCode).toBe(200);
    const childJson = childRes.json() as { breadcrumbs: Array<{ id: string; title: string }> };
    expect(childJson.breadcrumbs.map((b) => b.id)).toEqual([rootPageId, publicChildPageId]);

    // Direct navigation to restricted child or unpublished sibling returns 404
    const restrictedRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}?page_id=${restrictedChildPageId}`,
    });
    expect(restrictedRes.statusCode).toBe(404);

    const siblingRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}?page_id=${unpublishedSiblingPageId}`,
    });
    expect(siblingRes.statusCode).toBe(404);

    // Subtree search finds published child and NEVER returns restricted or unpublished pages
    const hitAlpha = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}/search?q=UniqueKeywordAlpha`,
    });
    expect(hitAlpha.statusCode).toBe(200);
    expect(
      (hitAlpha.json() as { hits: Array<{ block_id: string }> }).hits.map((h) => h.block_id),
    ).toEqual([publicChildPageId]);

    const hitSecret = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}/search?q=UniqueKeywordSecret`,
    });
    expect(hitSecret.statusCode).toBe(200);
    expect((hitSecret.json() as { total: number }).total).toBe(0);

    const hitSibling = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}/search?q=UniqueKeywordSibling`,
    });
    expect(hitSibling.statusCode).toBe(200);
    expect((hitSibling.json() as { total: number }).total).toBe(0);

    // Disable include_subpages -> normal child immediately returns 404
    await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, include_subpages: false },
    });
    const childAfterDisable = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}?page_id=${publicChildPageId}`,
    });
    expect(childAfterDisable.statusCode).toBe(404);

    // Restore include_subpages for subsequent tests
    await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, include_subpages: true },
    });
  });

  it('3. Enforces link expiration and workspace Disable public page sharing hard-floor toggle', async () => {
    // Set expiration in the past -> returns 410 with zero page title leak
    await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    const expiredRes = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}`,
    });
    expect(expiredRes.statusCode).toBe(410);
    expect(expiredRes.body).not.toContain('Public Handbook Root');

    // Clear expiration -> live again
    await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, expires_at: null },
    });
    expect((await app.inject({ method: 'GET', url: `/api/public/${uniqueSlug}` })).statusCode).toBe(
      200,
    );

    // Enable workspace `disable_public_page_sharing` -> immediately cuts off live slug (404) & blocks PUT publish (403)
    const toggleOn = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_public_page_sharing: true },
    });
    expect(toggleOn.statusCode).toBe(200);

    const blockedPublic = await app.inject({
      method: 'GET',
      url: `/api/public/${uniqueSlug}`,
    });
    expect(blockedPublic.statusCode).toBe(404);
    expect(blockedPublic.body).not.toContain('Public Handbook Root');

    const blockedPublish = await app.inject({
      method: 'PUT',
      url: `/api/pages/${rootPageId}/publish`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, is_published: true },
    });
    expect(blockedPublish.statusCode).toBe(403);

    // Disable toggle so remaining tests proceed
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_public_page_sharing: false },
    });
  });

  it('4. Enforces anonymous vs logged-in duplicate-as-template and cross-workspace duplicate policy', async () => {
    // Anonymous duplicate returns 401
    const anonDup = await app.inject({
      method: 'POST',
      url: `/api/public/${uniqueSlug}/duplicate`,
      payload: { target_workspace_id: targetWorkspaceId },
    });
    expect(anonDup.statusCode).toBe(401);

    // Enable disable_duplicate_to_other_workspaces -> cross-workspace duplicate returns 403
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_duplicate_to_other_workspaces: true },
    });
    const blockedDup = await app.inject({
      method: 'POST',
      url: `/api/public/${uniqueSlug}/duplicate`,
      headers: { 'x-actor-id': externalUserId },
      payload: { target_workspace_id: targetWorkspaceId },
    });
    expect(blockedDup.statusCode).toBe(403);

    // Re-enable cross-workspace duplicate -> clones root + published child ONLY (never restricted child!)
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_duplicate_to_other_workspaces: false },
    });
    const okDup = await app.inject({
      method: 'POST',
      url: `/api/public/${uniqueSlug}/duplicate`,
      headers: { 'x-actor-id': externalUserId },
      payload: { target_workspace_id: targetWorkspaceId },
    });
    expect(okDup.statusCode).toBe(201);
    const dupBody = okDup.json() as {
      root_block_id: string;
      cloned_block_count: number;
      cloned_block_ids: string[];
    };
    expect(dupBody.cloned_block_count).toBe(2); // root + publicChildPageId only

    const clonedRows = await db
      .selectFrom('block')
      .select(['id', 'title'])
      .where('workspace_id', '=', targetWorkspaceId)
      .execute();
    expect(clonedRows.some((r) => r.title.includes('TOP SECRET'))).toBe(false);
    expect(clonedRows.some((r) => r.title.includes('Public Handbook Root (Copy)'))).toBe(true);
    expect(clonedRows.some((r) => r.title === 'Published Getting Started')).toBe(true);
  });

  it('5. Renders print-fidelity Single-Page PDF via headless Chromium and respects disable_export', async () => {
    const pdfRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${rootPageId}/export/pdf`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, pdf_page_format: 'A4' },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toBe('application/pdf');
    expect(pdfRes.headers['x-content-type-options']).toBe('nosniff');
    expect(pdfRes.rawPayload.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(pdfRes.rawPayload.byteLength).toBeGreaterThan(1000);

    // Enable disable_export -> PDF export returns 403
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_export: true },
    });
    const blockedPdf = await app.inject({
      method: 'POST',
      url: `/api/pages/${rootPageId}/export/pdf`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, pdf_page_format: 'A4' },
    });
    expect(blockedPdf.statusCode).toBe(403);

    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_export: false },
    });
  }, 45_000);

  it('6. Packages Bulk Workspace ZIP archives (Markdown/CSV, HTML & Playwright PDF) in BlobStore with ACL filtering & ZIP path sanitization', async () => {
    // Export as `memberId` (who CANNOT read restrictedChildPageId!) across all 3 formats
    for (const format of ['markdown_csv', 'html', 'pdf'] as const) {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/export/jobs',
        headers: { 'x-actor-id': memberId },
        payload: {
          workspace_id: workspaceId,
          scope: 'workspace',
          format,
          include_subpages: true,
          pdf_page_format: 'A4',
          wait: true,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const job = createRes.json() as {
        id: string;
        status: string;
        archive_blob_id: string | null;
        download_url: string | null;
        pages_exported: number;
        databases_exported: number;
      };
      expect(job.status).toBe('completed');
      expect(job.archive_blob_id).toBeTruthy();
      expect(job.download_url).toContain(`/api/export/jobs/${job.id}/download`);
      expect(job.databases_exported).toBe(1);

      // Download ZIP archive from BlobStore
      const dlRes = await app.inject({
        method: 'GET',
        url: job.download_url!,
        headers: { 'x-actor-id': memberId },
      });
      expect(dlRes.statusCode).toBe(200);
      expect(dlRes.headers['content-type']).toBe('application/zip');
      expect(dlRes.headers['x-content-type-options']).toBe('nosniff');

      const entries = readZipEntries(dlRes.rawPayload);
      const names = entries.map((e) => e.name);

      // Security: ZERO traversal paths, ZERO Windows reserved CON filenames, ZERO restricted pages!
      expect(names.every((n) => !n.includes('..') && !n.startsWith('/'))).toBe(true);
      expect(names.some((n) => n.toLowerCase().includes('top secret'))).toBe(false);
      expect(names).toContain('export-manifest.json');

      if (format === 'markdown_csv') {
        expect(names.some((n) => n.endsWith('Public Handbook Root.md'))).toBe(true);
        expect(names.some((n) => n.endsWith('Release Tracker.csv'))).toBe(true);
        expect(names.some((n) => n.startsWith('assets/') && n.endsWith('.png'))).toBe(true);
      } else if (format === 'html') {
        expect(names).toContain('index.html');
        expect(names.some((n) => n.endsWith('Public Handbook Root.html'))).toBe(true);
        expect(names.some((n) => n.startsWith('assets/') && n.endsWith('.png'))).toBe(true);
      } else {
        const pdfEntries = entries.filter((e) => e.name.endsWith('.pdf'));
        expect(pdfEntries.length).toBeGreaterThanOrEqual(3);
        for (const pdfEntry of pdfEntries) {
          expect(pdfEntry.data.subarray(0, 5).toString('ascii')).toBe('%PDF-');
        }
      }
    }

    // Verify `disable_export = true` blocks creating bulk export jobs
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_export: true },
    });
    const blockedJob = await app.inject({
      method: 'POST',
      url: '/api/export/jobs',
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        scope: 'workspace',
        format: 'markdown_csv',
        wait: true,
      },
    });
    expect(blockedJob.statusCode).toBe(403);
    await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${workspaceId}/security/policy`,
      headers: { 'x-actor-id': ownerId },
      payload: { disable_export: false },
    });
  }, 60_000);

  it('7. Records Publish to Web and Bulk/PDF Export events in the immutable Audit Log', async () => {
    const worker = new AuditLogWorker(db);
    await worker.processPendingEvents(workspaceId);

    const events = await db
      .selectFrom('audit_event')
      .select(['event_type', 'category', 'summary'])
      .where('workspace_id', '=', workspaceId)
      .execute();

    const types = new Set(events.map((e) => e.event_type));
    expect(types.has('public_page.published')).toBe(true);
    expect(types.has('public_page.unpublished')).toBe(true);
    expect(types.has('public_page.duplicated')).toBe(true);
    expect(types.has('export.pdf_completed')).toBe(true);
    expect(types.has('export.bulk_started')).toBe(true);
    expect(types.has('export.bulk_completed')).toBe(true);
  });
});
