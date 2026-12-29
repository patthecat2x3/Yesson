import {
  AuthSessionResponseSchema,
  BacklinksResponseSchema,
  BlockListResponseSchema,
  BlockSchema,
  CollectionDetailSchema,
  DatabaseQueryResponseSchema,
  DatabaseRowSchema,
  EffectivePermissionResponseSchema,
  GraphResponseSchema,
  GuestInviteSchema,
  PermissionRuleSchema,
  SearchResponseSchema,
  WorkspaceGroupSchema,
  WorkspaceMemberSchema,
  createUuidV7,
  levelSatisfiesAction,
  rankToEffectivePermissionLevel,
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

describe('P-M04-01 — Permission level rank & capability unit checks', () => {
  it('maps ranks and enforces Notion 5-level action matrix', () => {
    expect(rankToEffectivePermissionLevel(0)).toBe('none');
    expect(rankToEffectivePermissionLevel(1)).toBe('can_view');
    expect(rankToEffectivePermissionLevel(2)).toBe('can_comment');
    expect(rankToEffectivePermissionLevel(3)).toBe('can_edit_content');
    expect(rankToEffectivePermissionLevel(4)).toBe('can_edit');
    expect(rankToEffectivePermissionLevel(5)).toBe('full_access');

    // can_view: read only
    expect(levelSatisfiesAction('can_view', 'read')).toBe(true);
    expect(levelSatisfiesAction('can_view', 'comment')).toBe(false);
    expect(levelSatisfiesAction('can_view', 'edit_content')).toBe(false);

    // can_comment: read + comment
    expect(levelSatisfiesAction('can_comment', 'comment')).toBe(true);
    expect(levelSatisfiesAction('can_comment', 'edit_content')).toBe(false);

    // can_edit_content: row content YES, schema/views NO
    expect(levelSatisfiesAction('can_edit_content', 'edit_content')).toBe(true);
    expect(levelSatisfiesAction('can_edit_content', 'edit')).toBe(false);

    // can_edit: schema/views YES, share/delete NO
    expect(levelSatisfiesAction('can_edit', 'edit')).toBe(true);
    expect(levelSatisfiesAction('can_edit', 'share')).toBe(false);
    expect(levelSatisfiesAction('can_edit', 'delete')).toBe(false);

    // full_access: all actions
    expect(levelSatisfiesAction('full_access', 'share')).toBe(true);
    expect(levelSatisfiesAction('full_access', 'delete')).toBe(true);
  });
});

describe('P-M04-01 — Accounts, Workspaces, Groups & Inherited Permission ACL Integration', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let authAdapter: BetterAuthAdapter;
  const capturedResetTokens = new Map<string, string>();
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    identityService = new IdentityService(db);
    permissionsService = new PermissionsService(db, identityService);
    authAdapter = new BetterAuthAdapter({
      db,
      secret: 'yesson-test-auth-secret-p-m04-01-32-bytes-minimum',
      baseUrl: 'http://localhost:3001',
      googleClientId: 'test-google-client-id.apps.googleusercontent.com',
      googleClientSecret: 'test-google-client-secret',
      onSendResetPassword: (payload) => {
        capturedResetTokens.set(payload.email.toLowerCase(), payload.token);
      },
    });
    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: false,
      },
      authAdapter,
      enableReminderScheduler: false,
    });
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    for (const userId of createdUserIds) {
      await db.deleteFrom('user').where('id', '=', userId).execute();
    }
    await app.close();
    await db.destroy();
  });

  async function createWorkspace(name: string, ownerCookie: string): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerCookie },
      payload: {
        slug: `ws-${createUuidV7().slice(0, 12)}`,
        name,
      },
    });
    expect(res.statusCode).toBe(201);
    const id = (res.json() as { id: string }).id;
    createdWorkspaceIds.push(id);
    return id;
  }

  async function signUpUser(emailPrefix: string, name: string) {
    const email = `${emailPrefix}-${createUuidV7().slice(0, 8)}@yesson.test`;
    const password = 'YessonPassword!2026';
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password, name },
    });
    expect(res.statusCode).toBe(201);
    const body = AuthSessionResponseSchema.parse(res.json());
    createdUserIds.push(body.user.id);
    const cookie = extractCookieHeader(res.headers['set-cookie']);
    return { user: body.user, email, password, cookie };
  }

  it('supports Better Auth email/password sign-up, session cookies, sign-out, password reset, and Google OIDC URL', async () => {
    const { user, email, password, cookie } = await signUpUser('auth-flow', 'Auth Tester');
    expect(cookie).toContain('better-auth.session_token=');

    // 1. Verify active session via cookie
    const sessionRes = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(sessionRes.statusCode).toBe(200);
    const sessionBody = AuthSessionResponseSchema.parse(sessionRes.json());
    expect(sessionBody.user.id).toBe(user.id);
    expect(sessionBody.user.email).toBe(email);

    // 2. Sign out clears session
    const signOutRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { cookie },
    });
    expect(signOutRes.statusCode).toBe(200);

    const postSignOutSession = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(postSignOutSession.json()).toEqual({ user: null, session: null });

    // 3. Sign in with wrong password fails 401
    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email, password: 'WrongPassword!1' },
    });
    expect(badLogin.statusCode).toBe(401);

    // 4. Sign in with valid password succeeds
    const goodLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email, password },
    });
    expect(goodLogin.statusCode).toBe(200);
    expect(extractCookieHeader(goodLogin.headers['set-cookie'])).toContain(
      'better-auth.session_token=',
    );

    // 5. Password reset flow
    const resetReq = await app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/request',
      payload: { email, redirect_to: 'http://localhost:5173/reset' },
    });
    expect(resetReq.statusCode).toBe(200);
    const resetToken = capturedResetTokens.get(email.toLowerCase());
    expect(resetToken).toBeTruthy();

    const newPassword = 'NewYessonPassword!2026';
    const resetConfirm = await app.inject({
      method: 'POST',
      url: '/api/auth/password-reset/confirm',
      payload: { token: resetToken!, new_password: newPassword },
    });
    expect(resetConfirm.statusCode).toBe(200);

    // Old password rejected, new password works
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email, password },
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      payload: { email, password: newPassword },
    });
    expect(newLogin.statusCode).toBe(200);

    // 6. Google OIDC authorization URL generation
    const oidcRes = await app.inject({
      method: 'POST',
      url: '/api/auth/oauth/google',
      payload: { callback_url: 'http://localhost:5173/' },
    });
    expect(oidcRes.statusCode).toBe(200);
    const oidcBody = oidcRes.json() as { url: string };
    expect(oidcBody.url).toContain('accounts.google.com');
    expect(oidcBody.url).toContain('test-google-client-id.apps.googleusercontent.com');
  });

  it('enforces strict requireAuth mode rejecting unauthenticated API calls with 401', async () => {
    const strictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
      },
      authAdapter,
      enableReminderScheduler: false,
    });

    try {
      const healthRes = await strictApp.inject({ method: 'GET', url: '/health' });
      expect(healthRes.statusCode).toBe(200);

      const unauthRes = await strictApp.inject({
        method: 'GET',
        url: `/internal/workspaces/${createUuidV7()}/pages`,
      });
      expect(unauthRes.statusCode).toBe(401);

      const { cookie } = await signUpUser('strict-user', 'Strict User');
      const authRes = await strictApp.inject({
        method: 'GET',
        url: '/api/auth/session',
        headers: { cookie },
      });
      expect(authRes.statusCode).toBe(200);
    } finally {
      await strictApp.close();
    }
  });

  it('supports unlimited workspace members, groups, and guests with zero seat-limit checks (R1)', async () => {
    const owner = await signUpUser('owner-r1', 'Owner R1');
    const workspaceId = await createWorkspace('Unlimited Team', owner.cookie);

    // Add owner + 12 members (zero seat limits)
    const addOwner = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/members`,
      headers: { cookie: owner.cookie },
      payload: { user_id: owner.user.id, role: 'workspace_owner' },
    });
    expect(addOwner.statusCode).toBe(201);
    expect(WorkspaceMemberSchema.parse(addOwner.json()).role).toBe('workspace_owner');

    const extraUserIds: string[] = [];
    for (let i = 0; i < 12; i++) {
      const u = await identityService.createUser({
        email: `unlimited-${i}-${createUuidV7().slice(0, 6)}@yesson.test`,
        name: `Member ${i}`,
      });
      createdUserIds.push(u.id);
      extraUserIds.push(u.id);
      const res = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${workspaceId}/members`,
        headers: { cookie: owner.cookie },
        payload: { user_id: u.id, role: i < 10 ? 'member' : 'guest' },
      });
      if (res.statusCode !== 201) {
        throw new Error(`createPage failed (${res.statusCode}): ${res.body}`);
      }
      expect(res.statusCode).toBe(201);
    }

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/members`,
      headers: { cookie: owner.cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect((listRes.json() as { results: unknown[] }).results.length).toBe(13);

    // Group CRUD
    const createGroupRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/groups`,
      headers: { cookie: owner.cookie },
      payload: { name: 'Engineering', description: 'Core eng team', icon: '⚙️' },
    });
    expect(createGroupRes.statusCode).toBe(201);
    const group = WorkspaceGroupSchema.parse(createGroupRes.json());

    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/groups/${group.id}/members`,
      headers: { cookie: owner.cookie },
      payload: { user_id: extraUserIds[0] },
    });
    expect(addMemberRes.statusCode).toBe(201);

    const groupsList = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${workspaceId}/groups`,
      headers: { cookie: owner.cookie },
    });
    expect(groupsList.statusCode).toBe(200);
    const firstGroup = (groupsList.json() as { results: Array<{ member_ids?: string[] }> })
      .results[0];
    expect(firstGroup?.member_ids).toContain(extraUserIds[0]);
  });

  it('proves recursive tree inheritance, explicit overrides, restrict_access isolation, public_link, and zero leaks across REST, Search, Backlinks, Graph, Relations/Rollups & Hocuspocus', async () => {
    const alice = await signUpUser('alice-acl', 'Alice Owner');
    const workspaceId = await createWorkspace('ACL Inheritance Workspace', alice.cookie);
    const bob = await signUpUser('bob-acl', 'Bob Member');
    const engMember = await signUpUser('eng-acl', 'Eng Member');
    const outsider = await signUpUser('outsider-acl', 'Outsider');

    // Add Alice (owner), Bob (member), EngMember (member) — Outsider is NOT a member
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: alice.user.id,
      role: 'workspace_owner',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: bob.user.id,
      role: 'member',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: engMember.user.id,
      role: 'member',
    });

    const engGroup = await identityService.createGroup({
      workspace_id: workspaceId,
      name: 'Platform Eng',
      description: '',
      icon: '🛠️',
      actor_id: alice.user.id,
    });
    await identityService.addGroupMember(engGroup.id, {
      workspace_id: workspaceId,
      user_id: engMember.user.id,
      actor_id: alice.user.id,
    });

    // Build page tree:
    //   RootPage (workspace: can_view, group(Platform Eng): can_edit, user(Alice): full_access)
    //     ├── ChildPage (user(Bob): can_edit, group(Platform Eng): can_comment)
    //     │     └── GrandchildPage (no explicit rules -> inherits from ChildPage)
    //     ├── RestrictedFolder (restrict_access = true, user(Alice): full_access)
    //     │     └── SecretChild (restrict_access = false, links to PublicPage)
    //     └── PublicLinkPage (public_link: can_view)
    //           └── PublicLinkChild (inherits public_link: can_view)

    const createPage = async (title: string, parentId: string | null = null) => {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/pages',
        headers: { cookie: alice.cookie },
        payload: { workspace_id: workspaceId, parent_id: parentId, title },
      });
      if (res.statusCode !== 201) {
        throw new Error(`createPage failed (${res.statusCode}): ${res.body}`);
      }
      expect(res.statusCode).toBe(201);
      return BlockSchema.parse(res.json());
    };

    const rootPage = await createPage('Root Hub');
    const childPage = await createPage('Child Spec', rootPage.id);
    const grandchildPage = await createPage('Grandchild Notes', childPage.id);
    const restrictedFolder = await createPage('Executive Vault Secret', rootPage.id);
    const secretChild = await createPage('Q4 M&A Secret Acquisition', restrictedFolder.id);
    const publicLinkPage = await createPage('Public Handbook', rootPage.id);
    const publicLinkChild = await createPage('Public FAQ', publicLinkPage.id);

    // Attach permission rules on RootPage
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: rootPage.id,
        subject_type: 'user',
        subject_id: alice.user.id,
        level: 'full_access',
      },
      alice.user.id,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: rootPage.id,
        subject_type: 'workspace',
        subject_id: null,
        level: 'can_view',
      },
      alice.user.id,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: rootPage.id,
        subject_type: 'group',
        subject_id: engGroup.id,
        level: 'can_edit',
      },
      alice.user.id,
    );

    // Explicit overrides on ChildPage:
    // - Upgrade Bob from workspace can_view -> can_edit
    // - Downgrade Platform Eng group from can_edit -> can_comment
    const bobRuleRes = await app.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        block_id: childPage.id,
        subject_type: 'user',
        subject_id: bob.user.id,
        level: 'can_edit',
      },
    });
    expect(bobRuleRes.statusCode).toBe(200);
    PermissionRuleSchema.parse(bobRuleRes.json());

    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: childPage.id,
        subject_type: 'group',
        subject_id: engGroup.id,
        level: 'can_comment',
      },
      alice.user.id,
    );

    // Enable restrict_access on RestrictedFolder (auto-grants Alice full_access)
    const restrictRes = await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${restrictedFolder.id}/restrict-access`,
      headers: { cookie: alice.cookie },
      payload: { workspace_id: workspaceId, restrict_access: true },
    });
    expect(restrictRes.statusCode).toBe(200);

    // Public link rule on PublicLinkPage
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: publicLinkPage.id,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
      },
      alice.user.id,
    );

    // 1. Verify recursive inheritance & overrides via /api/permissions/effective
    const bobRoot = EffectivePermissionResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/permissions/effective?workspace_id=${workspaceId}&block_id=${rootPage.id}`,
          headers: { cookie: bob.cookie },
        })
      ).json(),
    );
    expect(bobRoot.level).toBe('can_view');
    expect(bobRoot.capabilities.can_read).toBe(true);
    expect(bobRoot.capabilities.can_edit).toBe(false);

    const bobGrandchild = await permissionsService.evaluate(
      workspaceId,
      grandchildPage.id,
      bob.user.id,
    );
    expect(bobGrandchild.level).toBe('can_edit');
    expect(bobGrandchild.inherited_from_block_id).toBe(childPage.id);

    const engRoot = await permissionsService.evaluate(workspaceId, rootPage.id, engMember.user.id);
    expect(engRoot.level).toBe('can_edit');
    const engGrandchild = await permissionsService.evaluate(
      workspaceId,
      grandchildPage.id,
      engMember.user.id,
    );
    // Group downgraded from can_edit -> can_comment on ChildPage, while workspace is can_view => max(can_comment, can_view) = can_comment!
    expect(engGrandchild.level).toBe('can_comment');

    // 2. Verify restrict_access isolation for Bob & Outsider
    const bobSecret = await permissionsService.evaluate(workspaceId, secretChild.id, bob.user.id);
    expect(bobSecret.level).toBe('none');
    expect(bobSecret.restrict_access_boundary_id).toBe(restrictedFolder.id);

    const aliceSecret = await permissionsService.evaluate(
      workspaceId,
      secretChild.id,
      alice.user.id,
    );
    expect(aliceSecret.level).toBe('full_access');

    // REST zero-leak: Bob gets 404 on restricted page, 403 on read-only page edit
    const bobGetSecret = await app.inject({
      method: 'GET',
      url: `/internal/pages/${secretChild.id}?workspace_id=${workspaceId}`,
      headers: { cookie: bob.cookie },
    });
    expect(bobGetSecret.statusCode).toBe(404);

    const bobEditRoot = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${rootPage.id}`,
      headers: { cookie: bob.cookie },
      payload: { workspace_id: workspaceId, title: 'Hacked Root' },
    });
    expect(bobEditRoot.statusCode).toBe(403);

    const bobListPages = BlockListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/workspaces/${workspaceId}/pages`,
          headers: { cookie: bob.cookie },
        })
      ).json(),
    );
    const bobPageIds = new Set(bobListPages.results.map((p) => p.id));
    expect(bobPageIds.has(rootPage.id)).toBe(true);
    expect(bobPageIds.has(grandchildPage.id)).toBe(true);
    expect(bobPageIds.has(restrictedFolder.id)).toBe(false);
    expect(bobPageIds.has(secretChild.id)).toBe(false);

    // 3. Public link access for anonymous / outsider
    const anonPublicRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${publicLinkChild.id}?workspace_id=${workspaceId}&public_link=true`,
    });
    expect(anonPublicRead.statusCode).toBe(200);

    const anonRootRead = await app.inject({
      method: 'GET',
      url: `/internal/pages/${rootPage.id}?workspace_id=${workspaceId}&public_link=true`,
    });
    expect(anonRootRead.statusCode).toBe(404);

    const outsiderSecret = await permissionsService.evaluate(
      workspaceId,
      rootPage.id,
      outsider.user.id,
    );
    expect(outsiderSecret.level).toBe('none');

    // 4. Search zero-leak
    const bobSearch = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: bob.cookie },
          payload: { workspace_id: workspaceId, query: 'Secret' },
        })
      ).json(),
    );
    expect(bobSearch.items).toHaveLength(0);

    const aliceSearch = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: alice.cookie },
          payload: { workspace_id: workspaceId, query: 'Secret' },
        })
      ).json(),
    );
    expect(aliceSearch.items.some((r) => r.page_id === secretChild.id)).toBe(true);

    // 5. Backlinks & Graph View zero-leak (insert link from SecretChild -> RootPage)
    await db
      .insertInto('link')
      .values({
        id: createUuidV7(),
        workspace_id: workspaceId,
        source_block_id: secretChild.id,
        source_inner_block_id: null,
        target_block_id: rootPage.id,
        kind: 'wikilink',
      })
      .execute();

    const bobBacklinks = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${rootPage.id}/backlinks?workspace_id=${workspaceId}`,
          headers: { cookie: bob.cookie },
        })
      ).json(),
    );
    expect(bobBacklinks.results.some((r) => r.source_page_id === secretChild.id)).toBe(false);

    const aliceBacklinks = BacklinksResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/pages/${rootPage.id}/backlinks?workspace_id=${workspaceId}`,
          headers: { cookie: alice.cookie },
        })
      ).json(),
    );
    expect(aliceBacklinks.results.some((r) => r.source_page_id === secretChild.id)).toBe(true);

    const bobGraph = GraphResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/graph?workspace_id=${workspaceId}`,
          headers: { cookie: bob.cookie },
        })
      ).json(),
    );
    expect(bobGraph.nodes.some((n) => n.id === secretChild.id)).toBe(false);
    expect(bobGraph.edges.some((e) => e.source === secretChild.id)).toBe(false);

    // 6. Relations & Rollups zero-leak
    // Target DB (deals) with 1 public row (100) + 1 restricted row (900)
    const targetDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        parent_id: rootPage.id,
        title: 'Deals',
      },
    });
    expect(targetDbRes.statusCode).toBe(201);
    const targetDb = CollectionDetailSchema.parse(targetDbRes.json());
    const amountPropRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${targetDb.id}/properties`,
      headers: { cookie: alice.cookie },
      payload: { workspace_id: workspaceId, name: 'Amount', type: 'number' },
    });
    expect(amountPropRes.statusCode).toBe(201);
    const amountProp = amountPropRes.json() as { id: string };

    const publicDeal = DatabaseRowSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${targetDb.id}/rows`,
          headers: { cookie: alice.cookie },
          payload: {
            workspace_id: workspaceId,
            title: 'Public Deal',
            properties: { [amountProp.id]: 100 },
          },
        })
      ).json(),
    );
    const secretDeal = DatabaseRowSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${targetDb.id}/rows`,
          headers: { cookie: alice.cookie },
          payload: {
            workspace_id: workspaceId,
            title: 'Secret Deal',
            properties: { [amountProp.id]: 900 },
          },
        })
      ).json(),
    );
    // Restrict Secret Deal to Alice only
    await permissionsService.setRestrictAccess(workspaceId, secretDeal.id, true, alice.user.id);

    // Source DB (accounts) relating to Deals + Rollup sum(Amount)
    const sourceDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        parent_id: rootPage.id,
        title: 'Accounts',
      },
    });
    const sourceDb = CollectionDetailSchema.parse(sourceDbRes.json());

    const relPropRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${sourceDb.id}/properties`,
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        name: 'Deals',
        type: 'relation',
        config: {
          target_collection_id: targetDb.id,
          relation_type: 'single_property',
        },
      },
    });
    expect(relPropRes.statusCode).toBe(201);
    const relPropId = (relPropRes.json() as { id: string }).id;

    const rollupPropRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${sourceDb.id}/properties`,
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        name: 'Total Value',
        type: 'rollup',
        config: {
          relation_property_id: relPropId,
          rollup_property_id: amountProp.id,
          function: 'sum',
        },
      },
    });
    expect(rollupPropRes.statusCode).toBe(201);
    const rollupPropId = (rollupPropRes.json() as { id: string }).id;

    await app.inject({
      method: 'POST',
      url: `/api/databases/${sourceDb.id}/rows`,
      headers: { cookie: alice.cookie },
      payload: {
        workspace_id: workspaceId,
        title: 'Acme Corp',
        properties: { [relPropId]: [publicDeal.id, secretDeal.id] },
      },
    });

    // Alice sees both deals and sum = 1000
    const aliceQuery = DatabaseQueryResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${sourceDb.id}/query`,
          headers: { cookie: alice.cookie },
          payload: { workspace_id: workspaceId },
        })
      ).json(),
    );
    expect(aliceQuery.results[0]?.properties[relPropId]).toEqual([publicDeal.id, secretDeal.id]);
    expect(aliceQuery.results[0]?.properties[rollupPropId]).toBe(1000);

    // Bob sees ONLY Public Deal in relation array and rollup sum = 100 (zero leak of Secret Deal!)
    const bobQuery = DatabaseQueryResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${sourceDb.id}/query`,
          headers: { cookie: bob.cookie },
          payload: { workspace_id: workspaceId },
        })
      ).json(),
    );
    expect(bobQuery.results[0]?.properties[relPropId]).toEqual([publicDeal.id]);
    expect(bobQuery.results[0]?.properties[rollupPropId]).toBe(100);

    // 7. Hocuspocus room auth hook
    const bobSecretConn = { readOnly: false };
    await expect(
      authenticateHocuspocusRoom(permissionsService, authAdapter, {
        documentName: formatYjsDocumentName(workspaceId, secretChild.id),
        token: '',
        requestHeaders: { cookie: bob.cookie },
        connection: bobSecretConn as never,
      }),
    ).rejects.toThrow(/Unauthorized/i);

    const bobRootConn = { readOnly: false };
    const bobRootAuth = await authenticateHocuspocusRoom(permissionsService, authAdapter, {
      documentName: formatYjsDocumentName(workspaceId, rootPage.id),
      token: '',
      requestHeaders: { cookie: bob.cookie },
      connection: bobRootConn as never,
    });
    expect(bobRootAuth.permissionLevel).toBe('can_view');
    expect(bobRootConn.readOnly).toBe(true);

    const bobChildConn = { readOnly: true };
    const bobChildAuth = await authenticateHocuspocusRoom(permissionsService, authAdapter, {
      documentName: formatYjsDocumentName(workspaceId, grandchildPage.id),
      token: '',
      requestHeaders: { cookie: bob.cookie },
      connection: bobChildConn as never,
    });
    expect(bobChildAuth.permissionLevel).toBe('can_edit');
    expect(bobChildConn.readOnly).toBe(false);
  });

  it('enforces can_edit_content vs can_edit vs full_access on databases', async () => {
    const owner = await signUpUser('db-owner', 'DB Owner');
    const workspaceId = await createWorkspace('DB ACL Workspace', owner.cookie);
    const contentEditor = await signUpUser('db-content', 'Content Editor');
    const schemaEditor = await signUpUser('db-schema', 'Schema Editor');

    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: owner.user.id,
      role: 'workspace_owner',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: contentEditor.user.id,
      role: 'member',
    });
    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: schemaEditor.user.id,
      role: 'member',
    });

    const dbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: workspaceId,
        title: 'Product Roadmap',
        initial_properties: [{ name: 'Score', type: 'number' }],
      },
    });
    expect(dbRes.statusCode).toBe(201);
    const detail = CollectionDetailSchema.parse(dbRes.json());
    const collectionId = detail.id;
    const dbBlockId = detail.block_id;

    // Explicit rules on DB block
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: dbBlockId,
        subject_type: 'user',
        subject_id: owner.user.id,
        level: 'full_access',
      },
      owner.user.id,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: dbBlockId,
        subject_type: 'user',
        subject_id: contentEditor.user.id,
        level: 'can_edit_content',
      },
      owner.user.id,
    );
    await permissionsService.upsertRule(
      {
        workspace_id: workspaceId,
        block_id: dbBlockId,
        subject_type: 'user',
        subject_id: schemaEditor.user.id,
        level: 'can_edit',
      },
      owner.user.id,
    );

    // can_edit_content CAN create, update, and delete rows
    const createRow = await app.inject({
      method: 'POST',
      url: `/api/databases/${collectionId}/rows`,
      headers: { cookie: contentEditor.cookie },
      payload: { workspace_id: workspaceId, title: 'Feature A' },
    });
    expect(createRow.statusCode).toBe(201);
    const row = DatabaseRowSchema.parse(createRow.json());

    const patchRow = await app.inject({
      method: 'PATCH',
      url: `/api/databases/${collectionId}/rows/${row.id}`,
      headers: { cookie: contentEditor.cookie },
      payload: { workspace_id: workspaceId, title: 'Feature A Updated' },
    });
    expect(patchRow.statusCode).toBe(200);

    // can_edit_content CANNOT alter schema, views, collection settings, or delete DB
    const addPropDenied = await app.inject({
      method: 'POST',
      url: `/api/databases/${collectionId}/properties`,
      headers: { cookie: contentEditor.cookie },
      payload: { workspace_id: workspaceId, name: 'Blocked Col', type: 'text' },
    });
    expect(addPropDenied.statusCode).toBe(403);

    const addViewDenied = await app.inject({
      method: 'POST',
      url: `/api/databases/${collectionId}/views`,
      headers: { cookie: contentEditor.cookie },
      payload: { workspace_id: workspaceId, name: 'Blocked Board', type: 'board' },
    });
    expect(addViewDenied.statusCode).toBe(403);

    const patchDbDenied = await app.inject({
      method: 'PATCH',
      url: `/api/databases/${collectionId}`,
      headers: { cookie: contentEditor.cookie },
      payload: { workspace_id: workspaceId, title: 'Renamed' },
    });
    expect(patchDbDenied.statusCode).toBe(403);

    // can_edit CAN alter schema & views, but CANNOT manage permissions or delete DB
    const addPropOk = await app.inject({
      method: 'POST',
      url: `/api/databases/${collectionId}/properties`,
      headers: { cookie: schemaEditor.cookie },
      payload: { workspace_id: workspaceId, name: 'Allowed Col', type: 'text' },
    });
    expect(addPropOk.statusCode).toBe(201);

    const addViewOk = await app.inject({
      method: 'POST',
      url: `/api/databases/${collectionId}/views`,
      headers: { cookie: schemaEditor.cookie },
      payload: { workspace_id: workspaceId, name: 'Allowed List', type: 'list' },
    });
    expect(addViewOk.statusCode).toBe(201);

    const shareDenied = await app.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: schemaEditor.cookie },
      payload: {
        workspace_id: workspaceId,
        block_id: dbBlockId,
        subject_type: 'workspace',
        subject_id: null,
        level: 'can_view',
      },
    });
    expect(shareDenied.statusCode).toBe(403);

    const deleteDbDenied = await app.inject({
      method: 'DELETE',
      url: `/api/databases/${collectionId}?workspace_id=${workspaceId}`,
      headers: { cookie: schemaEditor.cookie },
    });
    expect(deleteDbDenied.statusCode).toBe(403);

    // full_access CAN delete DB
    const deleteDbOk = await app.inject({
      method: 'DELETE',
      url: `/api/databases/${collectionId}?workspace_id=${workspaceId}`,
      headers: { cookie: owner.cookie },
    });
    expect(deleteDbOk.statusCode).toBe(200);
  });

  it('strictly scopes external guests to invited pages and their non-restricted subtrees', async () => {
    const owner = await signUpUser('guest-owner', 'Workspace Owner');
    const workspaceId = await createWorkspace('Guest Scoping Workspace', owner.cookie);
    const guest = await signUpUser('external-guest', 'External Guest');

    await identityService.addMember({
      workspace_id: workspaceId,
      user_id: owner.user.id,
      role: 'workspace_owner',
    });

    const sharedPage = BlockSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/pages',
          headers: { cookie: owner.cookie },
          payload: { workspace_id: workspaceId, title: 'Client Deliverable' },
        })
      ).json(),
    );
    const sharedSubpage = BlockSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/pages',
          headers: { cookie: owner.cookie },
          payload: {
            workspace_id: workspaceId,
            parent_id: sharedPage.id,
            title: 'Deliverable Appendix',
          },
        })
      ).json(),
    );
    const restrictedSubpage = BlockSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/pages',
          headers: { cookie: owner.cookie },
          payload: {
            workspace_id: workspaceId,
            parent_id: sharedPage.id,
            title: 'Internal Margin Notes',
          },
        })
      ).json(),
    );
    const internalOnlyPage = BlockSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/pages',
          headers: { cookie: owner.cookie },
          payload: { workspace_id: workspaceId, title: 'Company Payroll' },
        })
      ).json(),
    );

    // Restrict subpage to owner only
    await permissionsService.setRestrictAccess(
      workspaceId,
      restrictedSubpage.id,
      true,
      owner.user.id,
    );

    // Invite guest to SharedPage with can_comment
    const inviteRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/guest-invites`,
      headers: { cookie: owner.cookie },
      payload: {
        email: guest.email,
        block_id: sharedPage.id,
        permission_level: 'can_comment',
      },
    });
    expect(inviteRes.statusCode).toBe(201);
    const invite = GuestInviteSchema.parse(inviteRes.json());

    // Guest accepts invite
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/guest-invites/accept',
      headers: { cookie: guest.cookie },
      payload: { token: invite.token },
    });
    expect(acceptRes.statusCode).toBe(200);
    expect((acceptRes.json() as { member: { role: string } }).member.role).toBe('guest');

    // Guest CAN read SharedPage and SharedSubpage (level = can_comment)
    const guestShared = await permissionsService.evaluate(
      workspaceId,
      sharedSubpage.id,
      guest.user.id,
    );
    expect(guestShared.level).toBe('can_comment');
    expect(guestShared.capabilities.can_comment).toBe(true);
    expect(guestShared.capabilities.can_edit_content).toBe(false);

    // Guest CANNOT edit SharedPage (403)
    const guestEditShared = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${sharedPage.id}`,
      headers: { cookie: guest.cookie },
      payload: { workspace_id: workspaceId, title: 'Guest Tamper' },
    });
    expect(guestEditShared.statusCode).toBe(403);

    // Guest CANNOT see RestrictedSubpage or InternalOnlyPage (404 zero-leak)
    const guestRestrictedRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${restrictedSubpage.id}?workspace_id=${workspaceId}`,
      headers: { cookie: guest.cookie },
    });
    expect(guestRestrictedRes.statusCode).toBe(404);

    const guestInternalRes = await app.inject({
      method: 'GET',
      url: `/internal/pages/${internalOnlyPage.id}?workspace_id=${workspaceId}`,
      headers: { cookie: guest.cookie },
    });
    expect(guestInternalRes.statusCode).toBe(404);

    // Guest list pages sees ONLY SharedPage and SharedSubpage
    const guestList = BlockListResponseSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/internal/workspaces/${workspaceId}/pages`,
          headers: { cookie: guest.cookie },
        })
      ).json(),
    );
    expect(new Set(guestList.results.map((p) => p.id))).toEqual(
      new Set([sharedPage.id, sharedSubpage.id]),
    );

    // Guest search cannot find Company Payroll or Internal Margin Notes
    const guestSearch = SearchResponseSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/internal/search',
          headers: { cookie: guest.cookie },
          payload: { workspace_id: workspaceId, query: 'Payroll' },
        })
      ).json(),
    );
    expect(guestSearch.items).toHaveLength(0);

    // Guest Hocuspocus room auth: SharedPage readOnly = true, InternalOnlyPage rejected
    const guestSharedConn = { readOnly: false };
    const guestWs = await authenticateHocuspocusRoom(permissionsService, authAdapter, {
      documentName: formatYjsDocumentName(workspaceId, sharedPage.id),
      token: '',
      requestHeaders: { cookie: guest.cookie },
      connection: guestSharedConn as never,
    });
    expect(guestWs.permissionLevel).toBe('can_comment');
    expect(guestSharedConn.readOnly).toBe(true);

    await expect(
      authenticateHocuspocusRoom(permissionsService, authAdapter, {
        documentName: formatYjsDocumentName(workspaceId, internalOnlyPage.id),
        token: '',
        requestHeaders: { cookie: guest.cookie },
        connection: { readOnly: false } as never,
      }),
    ).rejects.toThrow(/Unauthorized/i);
  });
});
