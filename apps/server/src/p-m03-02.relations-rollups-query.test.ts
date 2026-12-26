import {
  CollectionDetailSchema,
  DatabaseQueryResponseSchema,
  DatabaseRowSchema,
  PropertyDefSchema,
  ROLLUP_FUNCTIONS,
  type RollupFunction,
  createDefaultStatusConfig,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { evaluateRollupsForRows } from './modules/databases/rollups.js';
import { GraphService } from './modules/graph/service.js';
import { ProjectionsWorker } from './modules/projections/worker.js';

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
  'P-M03-02 Relations (1-Way/2-Way), Rollups (21 fns, Zero N+1) & Kysely Dynamic Query Engine',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();
    const actorAlice = createUuidV7();
    const actorBob = createUuidV7();

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `m0302-ws-${workspaceId.slice(-8)}`,
          name: 'MS-03 Part 2 Test Workspace',
        })
        .execute();

      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          nodeEnv: 'test',
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: false,
        },
        enableReminderScheduler: false,
      });
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('supports 1-way & synced 2-way relations, limit: 1 eviction, self-relations, and emits link edges for Backlinks & Graph View', async () => {
      // Create Projects and Tasks collections
      const projectsRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: { workspace_id: workspaceId, title: 'Projects', actor_id: actorAlice },
      });
      expect(projectsRes.statusCode).toBe(201);
      const projects = CollectionDetailSchema.parse(projectsRes.json());

      const tasksRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: { workspace_id: workspaceId, title: 'Tasks', actor_id: actorAlice },
      });
      expect(tasksRes.statusCode).toBe(201);
      const tasks = CollectionDetailSchema.parse(tasksRes.json());

      // Add a synced 2-way relation on Projects -> Tasks (auto-creates paired reverse property on Tasks)
      const relPropRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projects.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Tasks',
          type: 'relation',
          config: {
            target_collection_id: tasks.id,
            relation_type: 'dual_property',
            synced_property_name: 'Project',
          },
        },
      });
      expect(relPropRes.statusCode).toBe(201);
      const projectTasksProp = PropertyDefSchema.parse(relPropRes.json());
      const reversePropId = projectTasksProp.config['synced_property_id'] as string;
      expect(reversePropId).toBeTruthy();

      // Verify Tasks collection now has the paired reverse property "Project" pointing back
      const tasksDetailRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${tasks.id}?workspace_id=${workspaceId}`,
      });
      const tasksDetail = CollectionDetailSchema.parse(tasksDetailRes.json());
      const taskProjectProp = tasksDetail.properties.find((p) => p.id === reversePropId);
      expect(taskProjectProp).toBeDefined();
      expect(taskProjectProp?.name).toBe('Project');
      expect(taskProjectProp?.config['synced_property_id']).toBe(projectTasksProp.id);

      // Set limit: 1 on the reverse property ("Project") so each Task belongs to at most 1 Project
      const setLimitRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasks.id}/properties/${reversePropId}`,
        payload: {
          workspace_id: workspaceId,
          config: {
            target_collection_id: projects.id,
            relation_type: 'dual_property',
            limit: 1,
          },
        },
      });
      expect(setLimitRes.statusCode).toBe(200);

      // Create 2 Projects and 2 Tasks
      const projA = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${projects.id}/rows`,
            payload: { workspace_id: workspaceId, title: 'Project Alpha' },
          })
        ).json(),
      );
      const projB = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${projects.id}/rows`,
            payload: { workspace_id: workspaceId, title: 'Project Beta' },
          })
        ).json(),
      );
      const task1 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasks.id}/rows`,
            payload: { workspace_id: workspaceId, title: 'Task 1' },
          })
        ).json(),
      );
      const task2 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasks.id}/rows`,
            payload: { workspace_id: workspaceId, title: 'Task 2' },
          })
        ).json(),
      );

      // Link Project Alpha -> [Task 1, Task 2]
      const linkAlphaRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${projects.id}/rows/${projA.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [projectTasksProp.id]: [task1.id, task2.id] },
        },
      });
      expect(linkAlphaRes.statusCode).toBe(200);

      // Verify Task 1 & Task 2 automatically have Project = [projA.id]
      const task1After = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasks.id}/rows/${task1.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(task1After.properties[reversePropId]).toEqual([projA.id]);

      // Verify Backlinks & Graph View [EXTRA] see `kind: 'relation'` edges
      const graphService = new GraphService(db);
      const backlinks = await graphService.getBacklinks(workspaceId, task1.id, actorAlice);
      expect(
        backlinks.results.some((b) => b.source_page_id === projA.id && b.kind === 'relation'),
      ).toBe(true);

      const graph = await graphService.getGraph({
        workspace_id: workspaceId,
        actor_id: actorAlice,
        edge_kinds: ['relation'],
        depth: 1,
        direction: 'both',
        include_orphans: false,
      });
      expect(
        graph.edges.some(
          (e) => e.source === projA.id && e.target === task1.id && e.kind === 'relation',
        ),
      ).toBe(true);
      expect(
        graph.edges.some(
          (e) => e.source === task1.id && e.target === projA.id && e.kind === 'relation',
        ),
      ).toBe(true);

      // Verify ProjectionsWorker preserves relation links on page re-projection & rebuild
      const worker = new ProjectionsWorker(db);
      await worker.projectPage(workspaceId, projA.id);
      const backlinksAfterProject = await graphService.getBacklinks(
        workspaceId,
        task1.id,
        actorAlice,
      );
      expect(
        backlinksAfterProject.results.some(
          (b) => b.source_page_id === projA.id && b.kind === 'relation',
        ),
      ).toBe(true);

      // Verify limit: 1 on reverse side: linking Project Beta -> [Task 1] moves Task 1 off Project Alpha!
      const linkBetaRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${projects.id}/rows/${projB.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [projectTasksProp.id]: [task1.id] },
        },
      });
      expect(linkBetaRes.statusCode).toBe(200);

      const task1Moved = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasks.id}/rows/${task1.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(task1Moved.properties[reversePropId]).toEqual([projB.id]);

      const projAAfterEvict = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${projects.id}/rows/${projA.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(projAAfterEvict.properties[projectTasksProp.id]).toEqual([task2.id]);

      // Verify limit: 1 rejects direct multi-value write on reverse side
      const badMultiWrite = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasks.id}/rows/${task1.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [reversePropId]: [projA.id, projB.id] },
        },
      });
      expect(badMultiWrite.statusCode).toBe(400);

      // Verify deleting Task 2 cleans up Project Alpha's relation array and link edges
      const delTask2Res = await app.inject({
        method: 'DELETE',
        url: `/api/databases/${tasks.id}/rows/${task2.id}`,
        payload: { workspace_id: workspaceId },
      });
      expect(delTask2Res.statusCode).toBe(200);

      const projAAfterDel = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${projects.id}/rows/${projA.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(projAAfterDel.properties[projectTasksProp.id]).toEqual([]);

      // Self-referencing 1-way relation
      const selfRelRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasks.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Parent Task',
          type: 'relation',
          config: {
            target_collection_id: tasks.id,
            relation_type: 'single_property',
            limit: 1,
          },
        },
      });
      expect(selfRelRes.statusCode).toBe(201);
    });

    it('evaluates all 21 Notion rollup functions with batched SQL (zero N+1) and recomputes immediately on related row edits', async () => {
      // Create Items collection with Number, Checkbox, Date, Multi-select, Text
      const itemsRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Rollup Items',
          properties: [
            { name: 'Points', type: 'number' },
            { name: 'Done', type: 'checkbox' },
            { name: 'Due', type: 'date' },
            {
              name: 'Tags',
              type: 'multi_select',
              config: {
                options: [
                  { id: 'tag_a', name: 'Alpha', color: 'blue' },
                  { id: 'tag_b', name: 'Beta', color: 'green' },
                ],
              },
            },
            { name: 'Note', type: 'text' },
          ],
        },
      });
      const itemsCol = CollectionDetailSchema.parse(itemsRes.json());
      const propIdByName = (col: typeof itemsCol, name: string) =>
        col.properties.find((p) => p.name === name)!.id;

      const pointsId = propIdByName(itemsCol, 'Points');
      const doneId = propIdByName(itemsCol, 'Done');
      const dueId = propIdByName(itemsCol, 'Due');
      const tagsId = propIdByName(itemsCol, 'Tags');
      const noteId = propIdByName(itemsCol, 'Note');

      // Create 4 target rows
      const item1 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${itemsCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Item 1',
              properties: {
                [pointsId]: 10,
                [doneId]: true,
                [dueId]: { start: '2026-01-10', end: '2026-01-12' },
                [tagsId]: ['tag_a', 'tag_b'],
                [noteId]: 'hello',
              },
            },
          })
        ).json(),
      );
      const item2 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${itemsCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Item 2',
              properties: {
                [pointsId]: 20,
                [doneId]: true,
                [dueId]: { start: '2026-03-05' },
                [tagsId]: ['tag_a'],
                [noteId]: 'hello',
              },
            },
          })
        ).json(),
      );
      const item3 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${itemsCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Item 3',
              properties: {
                [pointsId]: 60,
                [doneId]: false,
                [dueId]: { start: '2026-02-01' },
                [tagsId]: [],
                [noteId]: null,
              },
            },
          })
        ).json(),
      );
      const item4 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${itemsCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Item 4',
              properties: {
                [pointsId]: null,
                [doneId]: false,
                [dueId]: null,
                [tagsId]: [],
                [noteId]: '',
              },
            },
          })
        ).json(),
      );

      // Create Parent collection with relation to Items + all 21 rollup functions
      const parentRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Rollup Parent',
          properties: [
            {
              name: 'Items',
              type: 'relation',
              config: { target_collection_id: itemsCol.id, relation_type: 'single_property' },
            },
          ],
        },
      });
      const parentCol = CollectionDetailSchema.parse(parentRes.json());
      const relPropId = propIdByName(parentCol, 'Items');

      const rollupTargetMap: Record<RollupFunction, string> = {
        show_original: tagsId,
        show_unique: tagsId,
        count_all: noteId,
        count_values: tagsId,
        count_unique: tagsId,
        count_empty: noteId,
        count_not_empty: noteId,
        percent_empty: noteId,
        percent_not_empty: noteId,
        sum: pointsId,
        average: pointsId,
        median: pointsId,
        min: pointsId,
        max: pointsId,
        range: pointsId,
        earliest_date: dueId,
        latest_date: dueId,
        date_range: dueId,
        checked: doneId,
        unchecked: doneId,
        percent_checked: doneId,
      };

      const rollupIds = new Map<RollupFunction, string>();
      for (const fn of ROLLUP_FUNCTIONS) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/databases/${parentCol.id}/properties`,
          payload: {
            workspace_id: workspaceId,
            name: `r_${fn}`,
            type: 'rollup',
            config: {
              relation_property_id: relPropId,
              rollup_property_id: rollupTargetMap[fn],
              function: fn,
            },
          },
        });
        expect(res.statusCode).toBe(201);
        rollupIds.set(fn, PropertyDefSchema.parse(res.json()).id);
      }

      const parentRow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${parentCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Summary Row',
              properties: { [relPropId]: [item1.id, item2.id, item3.id, item4.id] },
            },
          })
        ).json(),
      );

      // Verify all 21 rollup functions
      expect(parentRow.properties[rollupIds.get('show_original')!]).toEqual([
        'tag_a',
        'tag_b',
        'tag_a',
      ]);
      expect(parentRow.properties[rollupIds.get('show_unique')!]).toEqual(['tag_a', 'tag_b']);
      expect(parentRow.properties[rollupIds.get('count_all')!]).toBe(4);
      expect(parentRow.properties[rollupIds.get('count_values')!]).toBe(3);
      expect(parentRow.properties[rollupIds.get('count_unique')!]).toBe(2);
      expect(parentRow.properties[rollupIds.get('count_empty')!]).toBe(2);
      expect(parentRow.properties[rollupIds.get('count_not_empty')!]).toBe(2);
      expect(parentRow.properties[rollupIds.get('percent_empty')!]).toBe(0.5);
      expect(parentRow.properties[rollupIds.get('percent_not_empty')!]).toBe(0.5);
      expect(parentRow.properties[rollupIds.get('sum')!]).toBe(90);
      expect(parentRow.properties[rollupIds.get('average')!]).toBe(30);
      expect(parentRow.properties[rollupIds.get('median')!]).toBe(20);
      expect(parentRow.properties[rollupIds.get('min')!]).toBe(10);
      expect(parentRow.properties[rollupIds.get('max')!]).toBe(60);
      expect(parentRow.properties[rollupIds.get('range')!]).toBe(50);
      expect(parentRow.properties[rollupIds.get('earliest_date')!]).toBe('2026-01-10');
      expect(parentRow.properties[rollupIds.get('latest_date')!]).toBe('2026-03-05');
      expect(parentRow.properties[rollupIds.get('date_range')!]).toEqual({
        start: '2026-01-10',
        end: '2026-03-05',
      });
      expect(parentRow.properties[rollupIds.get('checked')!]).toBe(2);
      expect(parentRow.properties[rollupIds.get('unchecked')!]).toBe(2);
      expect(parentRow.properties[rollupIds.get('percent_checked')!]).toBe(0.5);

      // Edit a related row (item4: Points null -> 30, Done false -> true) and verify immediate recomputation
      const editItem4Res = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${itemsCol.id}/rows/${item4.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [pointsId]: 30, [doneId]: true },
        },
      });
      expect(editItem4Res.statusCode).toBe(200);

      const parentRowAfterEdit = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${parentCol.id}/rows/${parentRow.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(parentRowAfterEdit.properties[rollupIds.get('sum')!]).toBe(120);
      expect(parentRowAfterEdit.properties[rollupIds.get('median')!]).toBe(25); // [10,20,30,60] -> (20+30)/2
      expect(parentRowAfterEdit.properties[rollupIds.get('checked')!]).toBe(3);
      expect(parentRowAfterEdit.properties[rollupIds.get('percent_checked')!]).toBe(0.75);

      // Zero N+1 assertion: create 5 more parent rows and count exact SQL queries executed by evaluateRollupsForRows
      const extraParentIds: string[] = [parentRow.id];
      for (let i = 0; i < 5; i += 1) {
        const r = DatabaseRowSchema.parse(
          (
            await app.inject({
              method: 'POST',
              url: `/api/databases/${parentCol.id}/rows`,
              payload: {
                workspace_id: workspaceId,
                title: `Extra ${i}`,
                properties: { [relPropId]: [item1.id, item2.id] },
              },
            })
          ).json(),
        );
        extraParentIds.push(r.id);
      }

      const propDefs = await db
        .selectFrom('property_def')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('collection_id', '=', parentCol.id)
        .execute();

      let sqlQueryCount = 0;
      const countingDb = db.withPlugin({
        transformQuery(args) {
          sqlQueryCount += 1;
          return args.node;
        },
        transformResult(args) {
          return Promise.resolve(args.result);
        },
      });

      const batchRollups = await evaluateRollupsForRows(
        countingDb,
        workspaceId,
        extraParentIds,
        propDefs,
      );
      expect(batchRollups.size).toBe(6);
      // Exactly 2 SQL queries total for 6 rows x 21 rollup properties (ZERO N+1!)
      expect(sqlQueryCount).toBe(2);
    });

    it('compiles nested AND/OR filter trees, relative dates, me token, multi-sorts, group+sub-group, keyset cursor pagination, summary aggregations & resists SQL injection', async () => {
      const statusCfg = createDefaultStatusConfig();
      const notStartedId = statusCfg.options[0]!.id;
      const inProgressId = statusCfg.options[1]!.id;
      const doneId = statusCfg.options[2]!.id;

      const colRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Sprint Board',
          properties: [
            { name: 'Score', type: 'number' },
            { name: 'Status', type: 'status', config: statusCfg },
            {
              name: 'Priority',
              type: 'select',
              config: {
                options: [
                  { id: 'p0', name: 'P0', color: 'red' },
                  { id: 'p1', name: 'P1', color: 'orange' },
                  { id: 'p2', name: 'P2', color: 'blue' },
                ],
              },
            },
            {
              name: 'Tags',
              type: 'multi_select',
              config: {
                options: [
                  { id: 't_fe', name: 'Frontend', color: 'blue' },
                  { id: 't_be', name: 'Backend', color: 'green' },
                ],
              },
            },
            { name: 'Owner', type: 'person' },
            { name: 'Due', type: 'date' },
            { name: 'Urgent', type: 'checkbox' },
          ],
        },
      });
      const col = CollectionDetailSchema.parse(colRes.json());
      const pid = (name: string) => col.properties.find((p) => p.name === name)!.id;

      const seedRows = [
        {
          title: 'Build Auth',
          props: {
            [pid('Score')]: 90,
            [pid('Status')]: inProgressId,
            [pid('Priority')]: 'p0',
            [pid('Tags')]: ['t_be'],
            [pid('Owner')]: [{ id: actorAlice, kind: 'user', name: 'Alice' }],
            [pid('Due')]: { start: '2026-12-17' }, // today
            [pid('Urgent')]: true,
          },
        },
        {
          title: 'Build Query Engine',
          props: {
            [pid('Score')]: 100,
            [pid('Status')]: doneId,
            [pid('Priority')]: 'p0',
            [pid('Tags')]: ['t_be', 't_fe'],
            [pid('Owner')]: [{ id: actorAlice, kind: 'user', name: 'Alice' }],
            [pid('Due')]: { start: '2026-12-15' }, // past_week
            [pid('Urgent')]: true,
          },
        },
        {
          title: 'Design Table View',
          props: {
            [pid('Score')]: 60,
            [pid('Status')]: notStartedId,
            [pid('Priority')]: 'p1',
            [pid('Tags')]: ['t_fe'],
            [pid('Owner')]: [{ id: actorBob, kind: 'user', name: 'Bob' }],
            [pid('Due')]: { start: '2026-12-20' }, // next_week
            [pid('Urgent')]: false,
          },
        },
        {
          title: 'Write Docs',
          props: {
            [pid('Score')]: 40,
            [pid('Status')]: notStartedId,
            [pid('Priority')]: 'p2',
            [pid('Tags')]: ['t_fe'],
            [pid('Owner')]: [{ id: actorBob, kind: 'user', name: 'Bob' }],
            [pid('Due')]: null,
            [pid('Urgent')]: false,
          },
        },
        {
          title: 'Optimize Indexes',
          props: {
            [pid('Score')]: 90,
            [pid('Status')]: inProgressId,
            [pid('Priority')]: 'p1',
            [pid('Tags')]: ['t_be'],
            [pid('Owner')]: [{ id: actorAlice, kind: 'user', name: 'Alice' }],
            [pid('Due')]: { start: '2026-12-18' }, // tomorrow
            [pid('Urgent')]: false,
          },
        },
      ];

      for (const r of seedRows) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/databases/${col.id}/rows`,
          payload: { workspace_id: workspaceId, title: r.title, properties: r.props },
        });
        expect(res.statusCode).toBe(201);
      }

      // 1. Nested AND/OR filter + `me` token + relative date (`past_week`) + status group + multi-sort + aggregations
      const q1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          actor_id: actorAlice,
          now: '2026-12-17T12:00:00.000Z',
          filter: {
            and: [
              { property_id: pid('Owner'), operator: 'contains', value: 'me' },
              {
                or: [
                  {
                    property_id: pid('Status'),
                    operator: 'status_group_equals',
                    value: 'complete',
                  },
                  {
                    and: [
                      {
                        property_id: pid('Score'),
                        operator: 'greater_than_or_equal_to',
                        value: 90,
                      },
                      { property_id: pid('Due'), operator: 'today' },
                    ],
                  },
                ],
              },
            ],
          },
          sorts: [
            { property_id: pid('Score'), direction: 'descending' },
            { property_id: pid('Name'), direction: 'ascending' },
          ],
          aggregations: {
            [pid('Score')]: 'sum',
            [pid('Urgent')]: 'percent_checked',
            [pid('Due')]: 'date_range',
          },
        },
      });
      expect(q1Res.statusCode).toBe(200);
      const q1 = DatabaseQueryResponseSchema.parse(q1Res.json());
      expect(q1.total).toBe(2);
      expect(q1.results.map((r) => r.title)).toEqual(['Build Query Engine', 'Build Auth']);
      expect(q1.aggregations?.[pid('Score')]).toBe(190);
      expect(q1.aggregations?.[pid('Urgent')]).toBe(1);
      expect(q1.aggregations?.[pid('Due')]).toEqual({
        start: '2026-12-15',
        end: '2026-12-17',
      });

      // 2. Group + Sub-Group buckets
      const qGroupRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          group_by: { property_id: pid('Status'), status_by: 'group', direction: 'ascending' },
          sub_group_by: { property_id: pid('Priority'), direction: 'ascending' },
        },
      });
      expect(qGroupRes.statusCode).toBe(200);
      const qGroup = DatabaseQueryResponseSchema.parse(qGroupRes.json());
      expect(qGroup.groups?.length).toBe(3);
      const inProgGroup = qGroup.groups?.find((g) => g.key === 'in_progress');
      expect(inProgGroup?.count).toBe(2);
      expect(inProgGroup?.sub_groups?.map((sg) => sg.label)).toEqual(['P0', 'P1']);

      // 3. Keyset cursor pagination across all 5 rows (page_size = 2) with multi-level sort (Score DESC, Name ASC)
      const collectedTitles: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const pageRes = await app.inject({
          method: 'POST',
          url: `/api/databases/${col.id}/query`,
          payload: {
            workspace_id: workspaceId,
            sorts: [
              { property_id: pid('Score'), direction: 'descending' },
              { property_id: pid('Name'), direction: 'ascending' },
            ],
            page_size: 2,
            cursor,
          },
        });
        expect(pageRes.statusCode).toBe(200);
        const page = DatabaseQueryResponseSchema.parse(pageRes.json());
        collectedTitles.push(...page.results.map((r) => r.title));
        cursor = page.next_cursor;
        pages += 1;
      } while (cursor !== null && pages < 10);

      expect(pages).toBe(3);
      expect(collectedTitles).toEqual([
        'Build Query Engine', // 100
        'Build Auth', // 90, A
        'Optimize Indexes', // 90, O
        'Design Table View', // 60
        'Write Docs', // 40
      ]);

      // 4. SQL Injection resistance: malicious payloads in filter values, property_id, and cursor
      const sqliValueRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          filter: {
            property_id: pid('Name'),
            operator: 'contains',
            value: "'; DROP TABLE block; --",
          },
        },
      });
      expect(sqliValueRes.statusCode).toBe(200);
      expect(DatabaseQueryResponseSchema.parse(sqliValueRes.json()).total).toBe(0);

      const sqliPropRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          filter: {
            property_id: "id' OR 1=1 --",
            operator: 'equals',
            value: 'x',
          },
        },
      });
      expect(sqliPropRes.statusCode).toBe(400);

      const badCursorRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          cursor: Buffer.from(
            JSON.stringify({
              sig: 'tampered',
              values: ["'; DROP TABLE block;--"],
              id: createUuidV7(),
            }),
          ).toString('base64url'),
        },
      });
      expect(badCursorRes.statusCode).toBe(400);

      // Confirm block table is intact
      const stillAlive = await sql<{
        cnt: string;
      }>`SELECT COUNT(*)::text AS cnt FROM block WHERE workspace_id = ${workspaceId}::uuid`.execute(
        db,
      );
      expect(Number(stillAlive.rows[0]?.cnt ?? 0)).toBeGreaterThan(0);
    });
  },
);
