import { CollectionDetailSchema, CollectionViewSchema, WorkspaceSchema } from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

let pgAvailable = false;
{
  const probeDb = createDatabase(DATABASE_URL);
  try {
    pgAvailable = await checkPostgresHealth(probeDb);
  } catch {
    pgAvailable = false;
  } finally {
    await probeDb.destroy();
  }
}

describe.skipIf(!pgAvailable)(
  'P-M07-05 Dashboard & Custom Database Views — Persistence, Validation, Lock 423 & Zero-Leak ACL (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    let authAdapter: BetterAuthAdapter;
    let identityService: IdentityService;
    let permissionsService: PermissionsService;
    const createdWorkspaceIds: string[] = [];
    const createdUserIds: string[] = [];

    let workspaceA = '';
    let workspaceB = '';
    let collectionId = '';
    let collectionBlockId = '';
    let restrictedCollectionId = '';
    let restrictedCollectionBlockId = '';
    let foreignCollectionId = '';

    let ownerUser: { id: string; cookie: string };
    let editorUser: { id: string; cookie: string };
    let contentEditorUser: { id: string; cookie: string };
    let viewerUser: { id: string; cookie: string };

    async function signUp(tag: string, name: string) {
      const email = `m0705-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        payload: { email, password: 'SecurePassword123!', name },
      });
      expect(res.statusCode, res.body).toBe(201);
      const body = res.json() as { user: { id: string } };
      createdUserIds.push(body.user.id);
      const setCookie = res.headers['set-cookie'];
      const cookies = Array.isArray(setCookie) ? setCookie : [setCookie ?? ''];
      const cookie = cookies
        .map((c) => c.split(';')[0] ?? '')
        .filter(Boolean)
        .join('; ');
      return { id: body.user.id, cookie };
    }

    async function createWorkspace(name: string, ownerCookie: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/internal/workspaces',
        headers: { cookie: ownerCookie },
        payload: { name, slug: `m0705-ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
      });
      expect(res.statusCode, res.body).toBe(201);
      const ws = WorkspaceSchema.parse(res.json());
      createdWorkspaceIds.push(ws.id);
      return ws.id;
    }

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);
      authAdapter = new BetterAuthAdapter({
        db,
        secret: 'test-p-m07-05-secret-minimum-32-bytes-long',
        baseUrl: 'http://localhost:3001',
      });
      identityService = new IdentityService(db);
      permissionsService = new PermissionsService(db, identityService);

      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          nodeEnv: 'test',
          requireAuth: false,
          enableHocuspocus: false,
          enablePgBoss: false,
        },
        authAdapter,
        enableReminderScheduler: false,
        enableAutomationWorker: false,
      });

      ownerUser = await signUp('owner', 'Owner');
      editorUser = await signUp('editor', 'Editor');
      contentEditorUser = await signUp('content', 'Content Editor');
      viewerUser = await signUp('viewer', 'Viewer');

      workspaceA = await createWorkspace('P-M07-05 Workspace A', ownerUser.cookie);
      workspaceB = await createWorkspace('P-M07-05 Workspace B', ownerUser.cookie);

      const addMember = async (userId: string, role: 'workspace_owner' | 'member') => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/workspaces/${workspaceA}/members`,
          headers: { cookie: ownerUser.cookie },
          payload: { user_id: userId, role },
        });
        expect(res.statusCode, res.body).toBe(201);
      };

      await addMember(ownerUser.id, 'workspace_owner');
      await addMember(editorUser.id, 'member');
      await addMember(contentEditorUser.id, 'member');
      await addMember(viewerUser.id, 'member');

      const setRule = async (
        blockId: string,
        userId: string,
        level: 'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view',
      ) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/permissions/rules',
          headers: { cookie: ownerUser.cookie },
          payload: {
            workspace_id: workspaceA,
            block_id: blockId,
            subject_type: 'user',
            subject_id: userId,
            level,
          },
        });
        expect(res.statusCode, res.body).toBe(200);
      };

      // Main database in Workspace A
      const colRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          title: 'Product Roadmap',
          properties: [
            { name: 'Points', type: 'number', config: { format: 'number' } },
            { name: 'Done', type: 'checkbox', config: {} },
          ],
        },
      });
      expect(colRes.statusCode, colRes.body).toBe(201);
      const colDetail = CollectionDetailSchema.parse(colRes.json());
      collectionId = colDetail.id;
      collectionBlockId = colDetail.block_id;

      // Grant explicit ACL levels on main collection block
      await permissionsService.setRestrictAccess(workspaceA, collectionBlockId, true, ownerUser.id);
      await setRule(collectionBlockId, ownerUser.id, 'full_access');
      await setRule(collectionBlockId, editorUser.id, 'can_edit');
      await setRule(collectionBlockId, contentEditorUser.id, 'can_edit_content');
      await setRule(collectionBlockId, viewerUser.id, 'can_view');

      // Private/restricted database in Workspace A (only owner has access)
      const privateRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          title: 'Executive Salaries',
          properties: [],
        },
      });
      expect(privateRes.statusCode, privateRes.body).toBe(201);
      const privDetail = CollectionDetailSchema.parse(privateRes.json());
      restrictedCollectionId = privDetail.id;
      restrictedCollectionBlockId = privDetail.block_id;
      await permissionsService.setRestrictAccess(
        workspaceA,
        restrictedCollectionBlockId,
        true,
        ownerUser.id,
      );
      await setRule(restrictedCollectionBlockId, ownerUser.id, 'full_access');

      // Foreign database in Workspace B
      const foreignRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceB,
          title: 'Workspace B Secret DB',
          properties: [],
        },
      });
      expect(foreignRes.statusCode, foreignRes.body).toBe(201);
      foreignCollectionId = CollectionDetailSchema.parse(foreignRes.json()).id;
    });

    afterAll(async () => {
      await app?.close();
      for (const wsId of createdWorkspaceIds) {
        await db.deleteFrom('workspace').where('id', '=', wsId).execute();
      }
      for (const userId of createdUserIds) {
        await db.deleteFrom('user').where('id', '=', userId).execute();
      }
      await db?.destroy();
    });

    it('persists and round-trips DashboardViewConfig and CustomViewConfig in collection_view.view_settings', async () => {
      const dashRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: editorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Exec Dashboard',
          type: 'dashboard',
          view_settings: {
            dashboard: {
              widgets: [
                {
                  id: 'kpi-1',
                  kind: 'kpi',
                  title: 'Total Tasks',
                  colSpan: 4,
                  rowSpan: 1,
                  kpi: { aggregation: 'count', accent_color: 'blue' },
                },
                {
                  id: 'chart-1',
                  kind: 'chart',
                  title: 'By Status',
                  colSpan: 8,
                  rowSpan: 2,
                  chart: { chart_type: 'donut', aggregation: 'count' },
                },
                {
                  id: 'lv-1',
                  kind: 'linked_view',
                  title: 'Live Slice',
                  colSpan: 12,
                  rowSpan: 2,
                  linked_view: { source_collection_id: null, view_type: 'table', limit: 15 },
                },
              ],
              shared_filter: null,
              show_filter_bar: true,
            },
          },
        },
      });
      expect(dashRes.statusCode, dashRes.body).toBe(201);
      const dashView = CollectionViewSchema.parse(dashRes.json());
      expect(dashView.type).toBe('dashboard');
      expect((dashView.view_settings['dashboard'] as { widgets: unknown[] }).widgets).toHaveLength(
        3,
      );

      const customRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: editorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Status Matrix',
          type: 'custom',
          view_settings: {
            custom: {
              html: '<div id="out">Hello</div>',
              allowWrites: false,
              height: 520,
              editorMode: 'split',
              templateId: 'status_matrix',
              templateLabel: 'Status Matrix',
            },
          },
        },
      });
      expect(customRes.statusCode, customRes.body).toBe(201);
      const customView = CollectionViewSchema.parse(customRes.json());
      expect(customView.type).toBe('custom');
      expect(customView.view_settings['custom']).toMatchObject({
        html: '<div id="out">Hello</div>',
        allowWrites: false,
        height: 520,
        editorMode: 'split',
      });

      // Reload collection and confirm both configs persisted in Postgres
      const getRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}?workspace_id=${workspaceA}`,
        headers: { cookie: viewerUser.cookie },
      });
      expect(getRes.statusCode, getRes.body).toBe(200);
      const detail = CollectionDetailSchema.parse(getRes.json());
      const persistedDash = detail.views.find((v) => v.id === dashView.id);
      const persistedCustom = detail.views.find((v) => v.id === customView.id);
      expect(persistedDash?.type).toBe('dashboard');
      expect(
        (persistedDash?.view_settings['dashboard'] as { widgets: unknown[] }).widgets,
      ).toHaveLength(3);
      expect(persistedCustom?.type).toBe('custom');
      expect((persistedCustom?.view_settings['custom'] as { height: number }).height).toBe(520);
    });

    it('rejects invalid DashboardViewConfig and CustomViewConfig payloads with 400 validation_error', async () => {
      const badDash = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: editorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Broken Dash',
          type: 'dashboard',
          view_settings: {
            dashboard: {
              widgets: [
                {
                  id: 'bad-1',
                  kind: 'kpi',
                  title: 'Too Wide',
                  colSpan: 99,
                  rowSpan: 1,
                  kpi: { aggregation: 'count' },
                },
              ],
            },
          },
        },
      });
      expect(badDash.statusCode, badDash.body).toBe(400);

      const badCustom = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: editorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Broken Custom',
          type: 'custom',
          view_settings: {
            custom: {
              html: '<div>ok</div>',
              height: 50, // below min 200
            },
          },
        },
      });
      expect(badCustom.statusCode, badCustom.body).toBe(400);
    });

    it('enforces ACL (can_view & can_edit_content rejected on view mutations) and zero-leak cross-workspace / restricted linked_view checks', async () => {
      // Viewer cannot create dashboard view
      const viewerCreate = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: viewerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Unauthorized Dash',
          type: 'dashboard',
          view_settings: { dashboard: { widgets: [] } },
        },
      });
      expect(viewerCreate.statusCode, viewerCreate.body).toBe(403);

      // Content-only editor cannot create custom view (requires can_edit)
      const contentCreate = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: contentEditorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Unauthorized Custom',
          type: 'custom',
          view_settings: { custom: { html: '<p>x</p>', allowWrites: true } },
        },
      });
      expect(contentCreate.statusCode, contentCreate.body).toBe(403);

      // Cross-workspace access returns 404 (zero-leak)
      const crossWs = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        payload: {
          workspace_id: workspaceB,
          name: 'Cross WS',
          type: 'dashboard',
          view_settings: { dashboard: { widgets: [] } },
        },
      });
      expect(crossWs.statusCode, crossWs.body).toBe(404);

      // Editor attempting to link a restricted collection they cannot read is blocked (404 zero-leak)
      const linkRestricted = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: editorUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Probe Private DB',
          type: 'dashboard',
          view_settings: {
            dashboard: {
              widgets: [
                {
                  id: 'probe-1',
                  kind: 'linked_view',
                  title: 'Leak Attempt',
                  colSpan: 12,
                  rowSpan: 2,
                  linked_view: {
                    source_collection_id: restrictedCollectionId,
                    view_type: 'table',
                  },
                },
              ],
            },
          },
        },
      });
      expect(linkRestricted.statusCode, linkRestricted.body).toBe(404);

      // Linking a collection from another workspace is rejected with 404
      const linkForeign = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Probe Foreign WS',
          type: 'dashboard',
          view_settings: {
            dashboard: {
              widgets: [
                {
                  id: 'probe-2',
                  kind: 'linked_view',
                  title: 'Foreign Attempt',
                  colSpan: 12,
                  rowSpan: 2,
                  linked_view: {
                    source_collection_id: foreignCollectionId,
                    view_type: 'table',
                  },
                },
              ],
            },
          },
        },
      });
      expect(linkForeign.statusCode, linkForeign.body).toBe(404);
    });

    it('enforces Database Lock HTTP 423 on creating and updating Dashboard & Custom views', async () => {
      // Create a custom view first while unlocked
      const created = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Lock Test Custom',
          type: 'custom',
          view_settings: { custom: { html: '<p>v1</p>', allowWrites: false } },
        },
      });
      expect(created.statusCode, created.body).toBe(201);
      const customViewId = CollectionViewSchema.parse(created.json()).id;

      // Lock the database
      const lockRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}`,
        headers: { cookie: ownerUser.cookie },
        payload: { workspace_id: workspaceA, is_locked: true },
      });
      expect(lockRes.statusCode, lockRes.body).toBe(200);

      // Creating a dashboard view while locked returns 423
      const lockedCreateDash = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          name: 'Locked Dash',
          type: 'dashboard',
          view_settings: { dashboard: { widgets: [] } },
        },
      });
      expect(lockedCreateDash.statusCode, lockedCreateDash.body).toBe(423);

      // Updating the custom view while locked returns 423
      const lockedPatchCustom = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/views/${customViewId}`,
        headers: { cookie: ownerUser.cookie },
        payload: {
          workspace_id: workspaceA,
          view_settings: { custom: { html: '<p>v2</p>', allowWrites: true } },
        },
      });
      expect(lockedPatchCustom.statusCode, lockedPatchCustom.body).toBe(423);

      // Unlock again for cleanliness
      const unlockRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}`,
        headers: { cookie: ownerUser.cookie },
        payload: { workspace_id: workspaceA, is_locked: false },
      });
      expect(unlockRes.statusCode, unlockRes.body).toBe(200);
    });
  },
);
