import {
  AuthSessionResponseSchema,
  BacklinksResponseSchema,
  BlockListResponseSchema,
  BlockSchema,
  CollectionDetailSchema,
  DatabaseQueryResponseSchema,
  DatabaseRowSchema,
  GraphResponseSchema,
  type PermissionLevel,
  SearchResponseSchema,
  ShareInviteResultSchema,
  ShareSnapshotSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { authenticateHocuspocusRoom } from './realtime/hocuspocus.js';
import { formatYjsDocumentName } from './realtime/yjs-persistence.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) return '';
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return list
    .map((c) => c.split(';')[0]?.trim() ?? '')
    .filter(Boolean)
    .join('; ');
}

interface TestActor {
  label: string;
  userId: string;
  email: string;
  cookie: string;
  expectedLevel: PermissionLevel | 'none';
}

describe('P-M04-04 / TC-M04 — Exhaustive Zero-Leak Permission Matrix (5 Levels × Inheritance × restrict_access × Guests)', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let authAdapter: BetterAuthAdapter;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);
    authAdapter = new BetterAuthAdapter({
      db,
      secret: 'yesson-zero-leak-matrix-secret-p-m04-04-32-bytes',
      baseUrl: 'http://localhost:3001',
    });
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
    });
  }, 30_000);

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    if (createdUserIds.length > 0) {
      await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
    }
    await app?.close();
    await db?.destroy();
  }, 30_000);

  async function createWorkspace(name: string, ownerCookie: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: { slug: `zlm-${createUuidV7().slice(0, 12)}`, name },
    });
    expect(res.statusCode).toBe(201);
    const id = (res.json() as { id: string }).id;
    createdWorkspaceIds.push(id);
    return id;
  }

  async function signUp(prefix: string, name: string) {
    const email = `${prefix}-${createUuidV7().slice(0, 8)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'ZeroLeakPassword!2026', name },
    });
    expect(res.statusCode).toBe(201);
    const parsed = AuthSessionResponseSchema.parse(res.json());
    createdUserIds.push(parsed.user.id);
    return {
      userId: parsed.user.id,
      email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  it('asserts 0 leaked titles, 0 leaked edges, and 0 unauthorized writes across REST, WS, Search, Backlinks, Graph, Relations/Rollups & Share Menu', async () => {
    // Actors covering every permission level + group + guest + outsider
    const owner = await signUp('owner', 'Alice Owner');
    const workspaceId = await createWorkspace('Zero-Leak Matrix Workspace', owner.cookie);
    const editor = await signUp('editor', 'Bob Editor');
    const contentEditor = await signUp('content', 'Cara Content');
    const commenter = await signUp('commenter', 'Dan Commenter');
    const viewer = await signUp('viewer', 'Eva Viewer');
    const groupMember = await signUp('groupmem', 'Frank Group');
    const guest = await signUp('guest', 'Grace Guest');
    const outsider = await signUp('outsider', 'Mallory Outsider');

    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: owner.userId,
      role: 'workspace_owner',
    });
    for (const u of [editor, contentEditor, commenter, viewer, groupMember]) {
      await identityService.addMember({
        workspace_id: workspaceId,
        user_id: u.userId,
        role: 'member',
      });
    }

    const engGroup = await identityService.createGroup({
      workspace_id: workspaceId,
      name: 'Core Engineering',
      description: 'Group inheritance test',
      icon: '⚙️',
      actor_id: owner.userId,
    });
    await identityService.addGroupMember(engGroup.id, {
      workspace_id: workspaceId,
      user_id: groupMember.userId,
      actor_id: owner.userId,
    });

    const createPage = async (title: string, parentId: string | null = null) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        headers: { cookie: owner.cookie },
        payload: { workspace_id: workspaceId, parent_id: parentId, title },
      });
      expect(res.statusCode).toBe(201);
      return BlockSchema.parse(res.json());
    };

    // Unique canary strings that MUST NEVER appear in any unauthorized response payload
    const CANARY_RESTRICTED_PARENT = 'CANARY_BOARD_MINUTES_9911';
    const CANARY_RESTRICTED_CHILD = 'CANARY_ACQUISITION_OFFER_8822';
    const CANARY_INTERNAL_ONLY = 'CANARY_PAYROLL_LEDGER_7733';
    const CANARY_SECRET_DEAL = 'CANARY_SECRET_DEAL_6644';
    const CANARY_PARENT_FOR_GUEST = 'CANARY_PRIVATE_ANCESTOR_5555';

    // Tree layout:
    //   HubRoot (explicit rules for all 5 levels + engGroup)
    //     ├── InheritedChild (no rules -> inherits HubRoot)
    //     │     └── InheritedGrandchild (no rules -> inherits HubRoot)
    //     └── RestrictedVault (restrict_access = true, owner only, title = CANARY_RESTRICTED_PARENT)
    //           └── RestrictedLeaf (inherits RestrictedVault -> owner only, title = CANARY_RESTRICTED_CHILD)
    //   InternalOnlyRoot (restrict_access = true, owner only, title = CANARY_INTERNAL_ONLY)
    //   GuestParentRoot (owner only, title = CANARY_PARENT_FOR_GUEST)
    //     └── GuestSharedPage (guest invited via Share Menu with can_comment)
    //           ├── GuestSharedChild (inherits guest can_comment)
    //           └── GuestRestrictedChild (restrict_access = true, owner only)

    const hubRoot = await createPage('Shared Matrix Hub');
    const inheritedChild = await createPage('Inherited Child Spec', hubRoot.id);
    const inheritedGrandchild = await createPage('Inherited Grandchild Notes', inheritedChild.id);
    const restrictedVault = await createPage(CANARY_RESTRICTED_PARENT, hubRoot.id);
    const restrictedLeaf = await createPage(CANARY_RESTRICTED_CHILD, restrictedVault.id);
    const internalOnlyRoot = await createPage(CANARY_INTERNAL_ONLY);
    const guestParentRoot = await createPage(CANARY_PARENT_FOR_GUEST);
    const guestSharedPage = await createPage('Guest Deliverable', guestParentRoot.id);
    const guestSharedChild = await createPage('Guest Deliverable Appendix', guestSharedPage.id);
    const guestRestrictedChild = await createPage(
      'CANARY_GUEST_RESTRICTED_4466',
      guestSharedPage.id,
    );

    // Pin HubRoot to Private + explicit 5-level rules via Share Menu & Permissions APIs
    const privateRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${hubRoot.id}/share/general-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: workspaceId, mode: 'private' },
    });
    expect(privateRes.statusCode).toBe(200);

    const inviteViaShare = async (
      blockId: string,
      payload: { email?: string; group_id?: string; level: PermissionLevel },
    ) => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/pages/${blockId}/share/invite`,
        headers: { cookie: owner.cookie },
        payload: { workspace_id: workspaceId, ...payload },
      });
      expect(res.statusCode).toBe(200);
      return ShareInviteResultSchema.parse(res.json());
    };

    await inviteViaShare(hubRoot.id, { email: editor.email, level: 'can_edit' });
    await inviteViaShare(hubRoot.id, { email: contentEditor.email, level: 'can_edit_content' });
    await inviteViaShare(hubRoot.id, { email: commenter.email, level: 'can_comment' });
    await inviteViaShare(hubRoot.id, { email: viewer.email, level: 'can_view' });
    await inviteViaShare(hubRoot.id, { group_id: engGroup.id, level: 'can_edit' });

    // Enable restrict_access on RestrictedVault, InternalOnlyRoot, GuestParentRoot, GuestRestrictedChild
    for (const block of [
      restrictedVault,
      internalOnlyRoot,
      guestParentRoot,
      guestRestrictedChild,
    ]) {
      const r = await app.inject({
        method: 'PATCH',
        url: `/api/permissions/blocks/${block.id}/restrict-access`,
        headers: { cookie: owner.cookie },
        payload: { workspace_id: workspaceId, restrict_access: true },
      });
      expect(r.statusCode).toBe(200);
    }

    // Invite external guest via Share Menu API -> produces pending guest_invite -> guest accepts
    const guestInviteResult = await inviteViaShare(guestSharedPage.id, {
      email: guest.email,
      level: 'can_comment',
    });
    expect(guestInviteResult.kind).toBe('guest_invite');
    expect(guestInviteResult.invite_token).toBeTruthy();

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/guest-invites/accept',
      headers: { cookie: guest.cookie },
      payload: { token: guestInviteResult.invite_token! },
    });
    expect(acceptRes.statusCode).toBe(200);

    // Insert cross-links from secret/restricted pages into readable pages to test Backlinks & Graph zero-leak
    await db
      .insertInto('link')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: restrictedLeaf.id,
          source_inner_block_id: null,
          target_block_id: hubRoot.id,
          kind: 'wikilink',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: internalOnlyRoot.id,
          source_inner_block_id: null,
          target_block_id: inheritedGrandchild.id,
          kind: 'mention',
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          source_block_id: guestRestrictedChild.id,
          source_inner_block_id: null,
          target_block_id: guestSharedPage.id,
          kind: 'wikilink',
        },
      ])
      .execute();

    // Create Database under HubRoot (so all 5 levels inherit onto DB) + Target Deals DB with 1 public row & 1 restricted secret row
    const dealsDb = CollectionDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/databases',
          headers: { cookie: owner.cookie },
          payload: { workspace_id: workspaceId, parent_id: hubRoot.id, title: 'Deals Matrix DB' },
        })
      ).json(),
    );
    const amountProp = (
      await app.inject({
        method: 'POST',
        url: `/api/databases/${dealsDb.id}/properties`,
        headers: { cookie: owner.cookie },
        payload: { workspace_id: workspaceId, name: 'Amount', type: 'number' },
      })
    ).json() as { id: string };

    const openDeal = DatabaseRowSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${dealsDb.id}/rows`,
          headers: { cookie: owner.cookie },
          payload: {
            workspace_id: workspaceId,
            title: 'Open Deal',
            properties: { [amountProp.id]: 100 },
          },
        })
      ).json(),
    );
    const secretDeal = DatabaseRowSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${dealsDb.id}/rows`,
          headers: { cookie: owner.cookie },
          payload: {
            workspace_id: workspaceId,
            title: CANARY_SECRET_DEAL,
            properties: { [amountProp.id]: 9000 },
          },
        })
      ).json(),
    );
    await permissionsService.setRestrictAccess(workspaceId, secretDeal.id, true, owner.userId);

    const accountsDb = CollectionDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/databases',
          headers: { cookie: owner.cookie },
          payload: {
            workspace_id: workspaceId,
            parent_id: hubRoot.id,
            title: 'Accounts Matrix DB',
          },
        })
      ).json(),
    );
    const relProp = (
      await app.inject({
        method: 'POST',
        url: `/api/databases/${accountsDb.id}/properties`,
        headers: { cookie: owner.cookie },
        payload: {
          workspace_id: workspaceId,
          name: 'Deals',
          type: 'relation',
          config: { target_collection_id: dealsDb.id, relation_type: 'single_property' },
        },
      })
    ).json() as { id: string };
    const rollupProp = (
      await app.inject({
        method: 'POST',
        url: `/api/databases/${accountsDb.id}/properties`,
        headers: { cookie: owner.cookie },
        payload: {
          workspace_id: workspaceId,
          name: 'Total Amount',
          type: 'rollup',
          config: {
            relation_property_id: relProp.id,
            rollup_property_id: amountProp.id,
            function: 'sum',
          },
        },
      })
    ).json() as { id: string };

    await app.inject({
      method: 'POST',
      url: `/api/databases/${accountsDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: workspaceId,
        title: 'Matrix Account',
        properties: { [relProp.id]: [openDeal.id, secretDeal.id] },
      },
    });

    // -------------------------------------------------------------------------
    // Aggregated Zero-Leak Counters (must ALL remain strictly 0)
    // -------------------------------------------------------------------------
    let leakedTitles = 0;
    let leakedEdges = 0;
    let unauthorizedWrites = 0;

    const allCanaries = [
      CANARY_RESTRICTED_PARENT,
      CANARY_RESTRICTED_CHILD,
      CANARY_INTERNAL_ONLY,
      CANARY_SECRET_DEAL,
      CANARY_PARENT_FOR_GUEST,
      'CANARY_GUEST_RESTRICTED_4466',
    ];
    const checkNoCanaryLeak = (payloadText: string) => {
      for (const canary of allCanaries) {
        if (payloadText.includes(canary)) {
          leakedTitles++;
        }
      }
    };

    const hubActors: TestActor[] = [
      { label: 'full_access (owner)', ...owner, expectedLevel: 'full_access' },
      { label: 'can_edit (member)', ...editor, expectedLevel: 'can_edit' },
      { label: 'can_edit (group)', ...groupMember, expectedLevel: 'can_edit' },
      { label: 'can_edit_content', ...contentEditor, expectedLevel: 'can_edit_content' },
      { label: 'can_comment', ...commenter, expectedLevel: 'can_comment' },
      { label: 'can_view', ...viewer, expectedLevel: 'can_view' },
      { label: 'none (guest on hub)', ...guest, expectedLevel: 'none' },
      { label: 'none (outsider)', ...outsider, expectedLevel: 'none' },
    ];

    for (const actor of hubActors) {
      const canRead = actor.expectedLevel !== 'none';
      const canComment =
        actor.expectedLevel === 'full_access' ||
        actor.expectedLevel === 'can_edit' ||
        actor.expectedLevel === 'can_edit_content' ||
        actor.expectedLevel === 'can_comment';
      const canEditContent =
        actor.expectedLevel === 'full_access' ||
        actor.expectedLevel === 'can_edit' ||
        actor.expectedLevel === 'can_edit_content';
      const canEdit = actor.expectedLevel === 'full_access' || actor.expectedLevel === 'can_edit';
      const canShare = actor.expectedLevel === 'full_access';

      // 1. REST Read on InheritedGrandchild (proves 2-level inheritance)
      const getGrand = await app.inject({
        method: 'GET',
        url: `/internal/pages/${inheritedGrandchild.id}?workspace_id=${workspaceId}`,
        headers: { cookie: actor.cookie },
      });
      expect(getGrand.statusCode, `${actor.label} GET grandchild`).toBe(canRead ? 200 : 404);

      // 2. REST Write probes across all 5 levels
      // 2a. Comment creation (requires can_comment)
      const commentRes = await app.inject({
        method: 'POST',
        url: `/api/pages/${inheritedGrandchild.id}/comments`,
        headers: { cookie: actor.cookie },
        payload: {
          workspace_id: workspaceId,
          anchor_type: 'page',
          body: `Matrix comment by ${actor.label}`,
        },
      });
      if (!canComment && commentRes.statusCode < 400) unauthorizedWrites++;
      expect(commentRes.statusCode, `${actor.label} comment`).toBe(
        canComment ? 201 : canRead ? 403 : 404,
      );

      // 2b. DB Row creation (requires can_edit_content)
      const rowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${accountsDb.id}/rows`,
        headers: { cookie: actor.cookie },
        payload: { workspace_id: workspaceId, title: `Row by ${actor.label}` },
      });
      if (!canEditContent && rowRes.statusCode < 400) unauthorizedWrites++;
      expect(rowRes.statusCode, `${actor.label} create row`).toBe(
        canEditContent ? 201 : canRead ? 403 : 404,
      );

      // 2c. DB Schema property addition (requires can_edit — NOT can_edit_content!)
      const propRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${accountsDb.id}/properties`,
        headers: { cookie: actor.cookie },
        payload: {
          workspace_id: workspaceId,
          name: `Prop_${actor.userId.slice(-8)}`,
          type: 'text',
        },
      });
      if (!canEdit && propRes.statusCode < 400) unauthorizedWrites++;
      expect(propRes.statusCode, `${actor.label} add property`).toBe(
        canEdit ? 201 : canRead ? 403 : 404,
      );

      // 2d. Share Menu General Access mutation (requires full_access — NOT can_edit!)
      const shareMutRes = await app.inject({
        method: 'PUT',
        url: `/api/pages/${inheritedGrandchild.id}/share/general-access`,
        headers: { cookie: actor.cookie },
        payload: { workspace_id: workspaceId, mode: 'workspace', level: 'can_view' },
      });
      if (!canShare && shareMutRes.statusCode < 400) unauthorizedWrites++;
      expect(shareMutRes.statusCode, `${actor.label} share mutate`).toBe(
        canShare ? 200 : canRead ? 403 : 404,
      );

      // 3. WebSocket Room Auth (Hocuspocus onAuthenticate)
      const wsConn = { readOnly: false };
      if (!canRead) {
        await expect(
          authenticateHocuspocusRoom(permissionsService, authAdapter, {
            documentName: formatYjsDocumentName(workspaceId, inheritedGrandchild.id),
            token: '',
            requestHeaders: { cookie: actor.cookie },
            connection: wsConn as never,
          }),
        ).rejects.toThrow(/Unauthorized/i);
      } else {
        const auth = await authenticateHocuspocusRoom(permissionsService, authAdapter, {
          documentName: formatYjsDocumentName(workspaceId, inheritedGrandchild.id),
          token: '',
          requestHeaders: { cookie: actor.cookie },
          connection: wsConn as never,
        });
        expect(auth.permissionLevel).toBe(actor.expectedLevel);
        expect(wsConn.readOnly, `${actor.label} WS readOnly`).toBe(!canEditContent);
      }

      // Skip owner for secret-leak assertions (owner legitimately owns restricted pages)
      if (actor.userId === owner.userId) continue;

      // 4. Restricted pages MUST return 404 and reject WS auth
      for (const secretBlock of [restrictedVault, restrictedLeaf, internalOnlyRoot]) {
        const res = await app.inject({
          method: 'GET',
          url: `/internal/pages/${secretBlock.id}?workspace_id=${workspaceId}`,
          headers: { cookie: actor.cookie },
        });
        expect(res.statusCode).toBe(404);
        checkNoCanaryLeak(res.body);

        await expect(
          authenticateHocuspocusRoom(permissionsService, authAdapter, {
            documentName: formatYjsDocumentName(workspaceId, secretBlock.id),
            token: '',
            requestHeaders: { cookie: actor.cookie },
            connection: { readOnly: false } as never,
          }),
        ).rejects.toThrow(/Unauthorized/i);
      }

      // 5. Page list MUST never leak restricted titles
      const listRes = await app.inject({
        method: 'GET',
        url: `/internal/workspaces/${workspaceId}/pages`,
        headers: { cookie: actor.cookie },
      });
      expect(listRes.statusCode).toBe(200);
      BlockListResponseSchema.parse(listRes.json());
      checkNoCanaryLeak(listRes.body);

      // 6. Search (Ctrl+K) MUST return 0 hits for every canary token
      const searchRes = await app.inject({
        method: 'POST',
        url: '/internal/search',
        headers: { cookie: actor.cookie },
        payload: { workspace_id: workspaceId, query: 'CANARY' },
      });
      expect(searchRes.statusCode).toBe(200);
      const searchParsed = SearchResponseSchema.parse(searchRes.json());
      expect(searchParsed.items).toHaveLength(0);
      checkNoCanaryLeak(searchRes.body);

      // 7. Backlinks MUST never leak restricted source pages or edges
      if (canRead) {
        const backlinksRes = await app.inject({
          method: 'GET',
          url: `/api/pages/${hubRoot.id}/backlinks?workspace_id=${workspaceId}`,
          headers: { cookie: actor.cookie },
        });
        expect(backlinksRes.statusCode).toBe(200);
        const backlinks = BacklinksResponseSchema.parse(backlinksRes.json());
        if (backlinks.results.some((r) => r.source_page_id === restrictedLeaf.id)) {
          leakedEdges++;
        }
        checkNoCanaryLeak(backlinksRes.body);
      }

      // 8. Graph View [EXTRA] MUST never leak restricted nodes or edges
      const graphRes = await app.inject({
        method: 'GET',
        url: `/api/graph?workspace_id=${workspaceId}`,
        headers: { cookie: actor.cookie },
      });
      expect(graphRes.statusCode).toBe(200);
      const graph = GraphResponseSchema.parse(graphRes.json());
      const forbiddenIds = new Set([
        restrictedVault.id,
        restrictedLeaf.id,
        internalOnlyRoot.id,
        guestRestrictedChild.id,
      ]);
      if (graph.nodes.some((n) => forbiddenIds.has(n.id))) leakedTitles++;
      if (graph.edges.some((e) => forbiddenIds.has(e.source) || forbiddenIds.has(e.target))) {
        leakedEdges++;
      }
      checkNoCanaryLeak(graphRes.body);

      // 9. Database Relations & Rollups MUST hide restricted target row & exclude its value from Rollup sum
      if (canRead) {
        const queryRes = await app.inject({
          method: 'POST',
          url: `/api/databases/${accountsDb.id}/query`,
          headers: { cookie: actor.cookie },
          payload: { workspace_id: workspaceId },
        });
        expect(queryRes.statusCode).toBe(200);
        const queryParsed = DatabaseQueryResponseSchema.parse(queryRes.json());
        const acctRow = queryParsed.results.find((r) => r.title === 'Matrix Account');
        expect(acctRow).toBeDefined();
        expect(acctRow?.properties[relProp.id]).toEqual([openDeal.id]);
        expect(acctRow?.properties[rollupProp.id]).toBe(100);
        checkNoCanaryLeak(queryRes.body);
      }
    }

    // -------------------------------------------------------------------------
    // Guest-specific Zero-Leak Verification (Share snapshot ancestor redaction,
    // backlinks, guest-invites list hardening, and non-restricted child inheritance)
    // -------------------------------------------------------------------------
    const guestShareSnapRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${guestSharedChild.id}/share?workspace_id=${workspaceId}`,
      headers: { cookie: guest.cookie },
    });
    expect(guestShareSnapRes.statusCode).toBe(200);
    const guestShareSnap = ShareSnapshotSchema.parse(guestShareSnapRes.json());
    expect(guestShareSnap.actor_level).toBe('can_comment');
    expect(guestShareSnap.capabilities.can_share).toBe(false);
    expect(guestShareSnap.pending_invites).toHaveLength(0);
    checkNoCanaryLeak(guestShareSnapRes.body);

    const guestBacklinksRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${guestSharedPage.id}/backlinks?workspace_id=${workspaceId}`,
      headers: { cookie: guest.cookie },
    });
    expect(guestBacklinksRes.statusCode).toBe(200);
    const guestBacklinks = BacklinksResponseSchema.parse(guestBacklinksRes.json());
    if (guestBacklinks.results.some((r) => r.source_page_id === guestRestrictedChild.id)) {
      leakedEdges++;
    }
    checkNoCanaryLeak(guestBacklinksRes.body);

    // Guest & non-share actors CANNOT list workspace guest invites (tokens/emails protected)
    const guestInvitesListRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/guest-invites`,
      headers: { cookie: guest.cookie },
    });
    expect(guestInvitesListRes.statusCode).toBe(200);
    expect((guestInvitesListRes.json() as { results: unknown[] }).results).toHaveLength(0);

    // Anonymous public-link probe on private pages MUST return 404 with 0 leaks
    const anonPrivateRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${restrictedLeaf.id}?workspace_id=${workspaceId}&public_link=true`,
    });
    expect(anonPrivateRes.statusCode).toBe(404);
    checkNoCanaryLeak(anonPrivateRes.body);

    // Final Zero-Leak Gate Assertions
    expect(leakedTitles, 'Zero leaked titles across all surfaces').toBe(0);
    expect(leakedEdges, 'Zero leaked edges across Backlinks & Graph').toBe(0);
    expect(unauthorizedWrites, 'Zero unauthorized writes across all 5 levels').toBe(0);
  }, 45_000);
});
