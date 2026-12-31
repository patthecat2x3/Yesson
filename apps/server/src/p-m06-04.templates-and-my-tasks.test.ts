import {
  CollectionDetailSchema,
  CollectionSchema,
  InstallSystemTemplateResponseSchema,
  MyTasksResponseSchema,
  SystemTemplateCatalogResponseSchema,
  createDefaultStatusConfig,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';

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
  'P-M06-04 Built-In Starter System Templates & Home My Tasks (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();
    const actorId = createUuidV7();
    const otherUserId = createUuidV7();

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);
      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `ws-m06-04-${workspaceId.slice(-6)}`,
          name: 'MS-06 Part 4 Templates & My Tasks',
        })
        .execute();

      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          enableHocuspocus: false,
          enablePgBoss: false,
          nodeEnv: 'test',
          requireAuth: false,
        },
        enableReminderScheduler: false,
        enableNotificationWorker: false,
        enableAutomationWorker: false,
      });
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('lists all 5 built-in free starter templates with zero paid marketplace and zero AI templates (R1)', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/templates/system',
      });
      expect(res.statusCode).toBe(200);
      const catalog = SystemTemplateCatalogResponseSchema.parse(res.json());
      expect(catalog.results.map((t) => t.id)).toEqual([
        'projects_and_tasks',
        'wiki_docs',
        'meeting_notes',
        'issue_tracker',
        'sprints',
      ]);

      for (const tpl of catalog.results) {
        expect(tpl.is_free).toBe(true);
        const text = `${tpl.name} ${tpl.description} ${tpl.highlights.join(' ')}`.toLowerCase();
        expect(text).not.toMatch(/\bai\b|marketplace|paid|pro plan|upgrade|billing/);
      }
    });

    it('installs Projects & Tasks (2-way relations, completion rollup, sub-items & My Tasks binding), Wiki/Docs (verification hooks), Meeting Notes, Issue Tracker & Sprints', async () => {
      // 1. Projects & Tasks
      const ptRes = await app.inject({
        method: 'POST',
        url: '/api/templates/system/install',
        payload: {
          workspace_id: workspaceId,
          template_id: 'projects_and_tasks',
          actor_id: actorId,
        },
      });
      expect(ptRes.statusCode).toBe(201);
      const ptInstalled = InstallSystemTemplateResponseSchema.parse(ptRes.json());
      expect(ptInstalled.created_collection_ids).toHaveLength(2);
      expect(ptInstalled.tasks_collection_ids).toHaveLength(1);

      const [projectsColId, tasksColId] = ptInstalled.created_collection_ids;
      const projectsDetail = CollectionDetailSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${projectsColId}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(projectsDetail.properties.some((p) => p.type === 'relation')).toBe(true);
      expect(
        projectsDetail.properties.some((p) => p.type === 'rollup' && p.name === 'Completion'),
      ).toBe(true);

      const tasksDetail = CollectionDetailSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasksColId}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(tasksDetail.sub_items_config?.enabled).toBe(true);
      expect(tasksDetail.tasks_config?.enabled).toBe(true);
      expect(tasksDetail.views.some((v) => v.type === 'board')).toBe(true);

      // 2. Wiki & Docs with Verification hooks
      const wikiRes = await app.inject({
        method: 'POST',
        url: '/api/templates/system/install',
        payload: {
          workspace_id: workspaceId,
          template_id: 'wiki_docs',
          actor_id: actorId,
        },
      });
      expect(wikiRes.statusCode).toBe(201);
      const wikiInstalled = InstallSystemTemplateResponseSchema.parse(wikiRes.json());
      expect(wikiInstalled.tasks_collection_ids).toHaveLength(0);
      const wikiDetail = CollectionDetailSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${wikiInstalled.created_collection_ids[0]}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(wikiDetail.wiki_config?.enabled).toBe(true);
      expect(wikiDetail.wiki_config?.verification_property_id).toBeTruthy();

      // 3. Meeting Notes
      const meetingRes = await app.inject({
        method: 'POST',
        url: '/api/templates/system/install',
        payload: {
          workspace_id: workspaceId,
          template_id: 'meeting_notes',
          actor_id: actorId,
        },
      });
      expect(meetingRes.statusCode).toBe(201);
      const meetingInstalled = InstallSystemTemplateResponseSchema.parse(meetingRes.json());
      const meetingDetail = CollectionDetailSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${meetingInstalled.created_collection_ids[0]}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(meetingDetail.templates.length).toBeGreaterThanOrEqual(1);
      expect(meetingDetail.views.some((v) => v.type === 'calendar')).toBe(true);

      // 4. Issue Tracker
      const issueRes = await app.inject({
        method: 'POST',
        url: '/api/templates/system/install',
        payload: {
          workspace_id: workspaceId,
          template_id: 'issue_tracker',
          actor_id: actorId,
        },
      });
      expect(issueRes.statusCode).toBe(201);
      const issueInstalled = InstallSystemTemplateResponseSchema.parse(issueRes.json());
      expect(issueInstalled.tasks_collection_ids).toHaveLength(1);
      const issueDetail = CollectionDetailSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${issueInstalled.created_collection_ids[0]}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(issueDetail.properties.some((p) => p.type === 'unique_id')).toBe(true);
      expect(issueDetail.views.some((v) => v.type === 'form')).toBe(true);
      expect(issueDetail.tasks_config?.enabled).toBe(true);

      // 5. Sprints (Notion built-in task-cycle template)
      const sprintsRes = await app.inject({
        method: 'POST',
        url: '/api/templates/system/install',
        payload: {
          workspace_id: workspaceId,
          template_id: 'sprints',
          actor_id: actorId,
        },
      });
      expect(sprintsRes.statusCode).toBe(201);
      const sprintsInstalled = InstallSystemTemplateResponseSchema.parse(sprintsRes.json());
      expect(sprintsInstalled.created_collection_ids).toHaveLength(2);
      expect(sprintsInstalled.tasks_collection_ids).toHaveLength(1);
    }, 30_000);

    it('rolls up assigned tasks across all marked Task databases in GET /api/home/my-tasks and supports custom Tasks DB toggle & DB lock', async () => {
      // Create a custom database and mark it as a Tasks database
      const statusCfg = createDefaultStatusConfig();
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Custom Ops Tasks',
          properties: [
            { name: 'Assignee', type: 'person', config: {} },
            { name: 'Status', type: 'status', config: statusCfg },
            { name: 'Due', type: 'date', config: {} },
          ],
          actor_id: actorId,
        },
      });
      expect(createRes.statusCode).toBe(201);
      const customDb = CollectionDetailSchema.parse(createRes.json());
      const assigneeProp = customDb.properties.find((p) => p.type === 'person')!;
      const statusProp = customDb.properties.find((p) => p.type === 'status')!;
      const dueProp = customDb.properties.find((p) => p.type === 'date')!;

      // Create one overdue task for actorId, one completed task for actorId, and one task for otherUserId
      await app.inject({
        method: 'POST',
        url: `/api/databases/${customDb.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Overdue server audit',
          properties: {
            [assigneeProp.id]: [actorId],
            [statusProp.id]: statusCfg.options[0]!.id,
            [dueProp.id]: { start: '2025-01-05' },
          },
          actor_id: actorId,
        },
      });
      await app.inject({
        method: 'POST',
        url: `/api/databases/${customDb.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Completed deploy',
          properties: {
            [assigneeProp.id]: [actorId],
            [statusProp.id]: statusCfg.options[2]!.id,
            [dueProp.id]: { start: '2025-01-02' },
          },
          actor_id: actorId,
        },
      });
      await app.inject({
        method: 'POST',
        url: `/api/databases/${customDb.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Other teammate task',
          properties: {
            [assigneeProp.id]: [otherUserId],
            [statusProp.id]: statusCfg.options[1]!.id,
            [dueProp.id]: { start: '2025-01-06' },
          },
          actor_id: actorId,
        },
      });

      // Reject invalid property types
      const invalidRes = await app.inject({
        method: 'PUT',
        url: `/api/databases/${customDb.id}/tasks-config`,
        payload: {
          workspace_id: workspaceId,
          assignee_property_id: statusProp.id,
          status_property_id: statusProp.id,
        },
      });
      expect(invalidRes.statusCode).toBe(400);

      // Enable Tasks config
      const enableRes = await app.inject({
        method: 'PUT',
        url: `/api/databases/${customDb.id}/tasks-config`,
        payload: {
          workspace_id: workspaceId,
          assignee_property_id: assigneeProp.id,
          status_property_id: statusProp.id,
          due_date_property_id: dueProp.id,
          actor_id: actorId,
        },
      });
      expect(enableRes.statusCode).toBe(200);
      const enabledCol = CollectionSchema.parse(enableRes.json());
      expect(enabledCol.tasks_config?.enabled).toBe(true);

      // Query My Tasks for actorId (active only) — should include Projects & Tasks (2), Issue Tracker (1), Sprints (1), Custom Ops (1 overdue) = 5 active tasks, with overdue first!
      const myTasksActiveRes = await app.inject({
        method: 'GET',
        url: `/api/home/my-tasks?workspace_id=${workspaceId}&assignee_id=${actorId}&status_group=active`,
      });
      expect(myTasksActiveRes.statusCode).toBe(200);
      const myTasksActive = MyTasksResponseSchema.parse(myTasksActiveRes.json());
      expect(myTasksActive.connected_databases).toHaveLength(4);
      expect(myTasksActive.total).toBe(5);
      expect(myTasksActive.results[0]!.title).toBe('Overdue server audit');
      expect(myTasksActive.results[0]!.is_overdue).toBe(true);
      expect(myTasksActive.results.some((t) => t.title === 'Other teammate task')).toBe(false);
      expect(myTasksActive.results.some((t) => t.title === 'Completed deploy')).toBe(false);

      // Query completed tasks for actorId
      const myTasksDoneRes = await app.inject({
        method: 'GET',
        url: `/api/home/my-tasks?workspace_id=${workspaceId}&assignee_id=${actorId}&status_group=complete`,
      });
      expect(myTasksDoneRes.statusCode).toBe(200);
      const myTasksDone = MyTasksResponseSchema.parse(myTasksDoneRes.json());
      expect(myTasksDone.results.map((t) => t.title)).toEqual(['Completed deploy']);

      // Lock DB -> disabling tasks-config returns 423 Locked
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${customDb.id}`,
        payload: { workspace_id: workspaceId, is_locked: true },
      });
      const lockedDisableRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${customDb.id}/tasks-config?workspace_id=${workspaceId}`,
      });
      expect(lockedDisableRes.statusCode).toBe(423);

      // Unlock DB -> disabling tasks-config removes it from Home My Tasks
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${customDb.id}`,
        payload: { workspace_id: workspaceId, is_locked: false },
      });
      const disableRes = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${customDb.id}/tasks-config?workspace_id=${workspaceId}`,
      });
      expect(disableRes.statusCode).toBe(200);
      const afterDisable = MyTasksResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/home/my-tasks?workspace_id=${workspaceId}&assignee_id=${actorId}&status_group=active`,
          })
        ).json(),
      );
      expect(afterDisable.connected_databases).toHaveLength(3);
      expect(afterDisable.results.some((t) => t.title === 'Overdue server audit')).toBe(false);
    });
  },
);
