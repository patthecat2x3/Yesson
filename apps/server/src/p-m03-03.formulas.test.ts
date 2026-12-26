import {
  CollectionDetailSchema,
  DatabaseQueryResponseSchema,
  DatabaseRowSchema,
  PropertyDefSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import { type Kysely } from 'kysely';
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
  'P-M03-03 Formula 2.0 Server Integration (Chaining, Relations, Cycle Rejection, Filter/Sort)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `m0303-ws-${workspaceId.slice(-8)}`,
          name: 'MS-03 Part 3 Formula Test Workspace',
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
      });
    });

    afterAll(async () => {
      if (app) await app.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('evaluates chained formulas, style() rich text, and relation traversals on real database rows', async () => {
      // 1. Create Tasks collection
      const tasksRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Tasks',
          properties: [
            { name: 'Hours', type: 'number' },
            { name: 'Done', type: 'checkbox' },
          ],
        },
      });
      expect(tasksRes.statusCode).toBe(201);
      const tasksCol = CollectionDetailSchema.parse(tasksRes.json());
      const hoursPropId = tasksCol.properties.find((p) => p.name === 'Hours')!.id;
      const donePropId = tasksCol.properties.find((p) => p.name === 'Done')!.id;

      const t1 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasksCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Spec',
              properties: { [hoursPropId]: 4, [donePropId]: true },
            },
          })
        ).json(),
      );
      const t2 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasksCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Build',
              properties: { [hoursPropId]: 6, [donePropId]: true },
            },
          })
        ).json(),
      );
      const t3 = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasksCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'QA',
              properties: { [hoursPropId]: 5, [donePropId]: false },
            },
          })
        ).json(),
      );

      // 2. Create Projects collection with relation + chained formulas
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Projects',
          properties: [
            { name: 'Rate', type: 'number' },
            {
              name: 'Tasks',
              type: 'relation',
              config: { target_collection_id: tasksCol.id, relation_type: 'single_property' },
            },
          ],
        },
      });
      expect(projRes.statusCode).toBe(201);
      const projCol = CollectionDetailSchema.parse(projRes.json());
      const ratePropId = projCol.properties.find((p) => p.name === 'Rate')!.id;
      const tasksRelPropId = projCol.properties.find((p) => p.name === 'Tasks')!.id;

      // Add Formula 1: CompletedHours (relation traversal)
      const f1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'CompletedHours',
          type: 'formula',
          config: {
            expression:
              'prop("Tasks").filter(current.prop("Done") == true).map(current.prop("Hours")).sum()',
          },
        },
      });
      expect(f1Res.statusCode).toBe(201);
      const completedHoursProp = PropertyDefSchema.parse(f1Res.json());
      expect(completedHoursProp.config['return_type']).toBe('number');

      // Add Formula 2: Billable (depends on Formula 1)
      const f2Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Billable',
          type: 'formula',
          config: {
            expression: 'prop("CompletedHours") * prop("Rate")',
          },
        },
      });
      expect(f2Res.statusCode).toBe(201);
      const billableProp = PropertyDefSchema.parse(f2Res.json());
      expect(billableProp.config['return_type']).toBe('number');

      // Add Formula 3: Badge (style() rich_text)
      const f3Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Badge',
          type: 'formula',
          config: {
            expression: 'if(prop("Billable") >= 1000, "VIP".style("b", "green"), "Standard")',
          },
        },
      });
      expect(f3Res.statusCode).toBe(201);
      const badgeProp = PropertyDefSchema.parse(f3Res.json());

      // Create 3 project rows
      const pAlpha = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${projCol.id}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Alpha',
              properties: { [ratePropId]: 150, [tasksRelPropId]: [t1.id, t2.id, t3.id] },
            },
          })
        ).json(),
      );
      expect(pAlpha.properties[completedHoursProp.id]).toBe(10); // 4 + 6 (skips QA)
      expect(pAlpha.properties[billableProp.id]).toBe(1500);
      expect(pAlpha.properties[badgeProp.id]).toEqual({
        kind: 'rich_text',
        segments: [{ text: 'VIP', style: { bold: true, color: 'green' } }],
      });

      await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Beta',
          properties: { [ratePropId]: 100, [tasksRelPropId]: [t1.id] },
        },
      });

      await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Gamma',
          properties: { [ratePropId]: 200, [tasksRelPropId]: [t2.id] },
        },
      });

      // 3. Query with filter & sort on Formula output (`Billable >= 500`, sort DESC)
      const qRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/query`,
        payload: {
          workspace_id: workspaceId,
          filter: {
            property_id: billableProp.id,
            operator: 'greater_than_or_equal_to',
            value: 500,
          },
          sorts: [{ property_id: billableProp.id, direction: 'descending' }],
          include_total: true,
        },
      });
      expect(qRes.statusCode).toBe(200);
      const queried = DatabaseQueryResponseSchema.parse(qRes.json());
      expect(queried.total).toBe(2);
      expect(queried.results.map((r) => r.title)).toEqual(['Alpha', 'Gamma']);
      expect(queried.results.map((r) => r.properties[billableProp.id])).toEqual([1500, 1200]);
    });

    it('rejects direct and mutual circular formula references cleanly with HTTP 400', async () => {
      const colRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Cycle Test DB',
        },
      });
      const col = CollectionDetailSchema.parse(colRes.json());

      // Direct self-cycle: Loop -> Loop
      const selfRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Loop',
          type: 'formula',
          config: { expression: 'prop("Loop") + 1' },
        },
      });
      expect(selfRes.statusCode).toBe(400);
      expect(selfRes.json().code).toBe('validation_error');

      // Mutual 2-node cycle: A -> B, then update B -> A
      const aRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'A',
          type: 'formula',
          config: { expression: '10' },
        },
      });
      expect(aRes.statusCode).toBe(201);
      const propA = PropertyDefSchema.parse(aRes.json());

      const bRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'B',
          type: 'formula',
          config: { expression: 'prop("A") * 2' },
        },
      });
      expect(bRes.statusCode).toBe(201);

      const cycleUpdateRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${col.id}/properties/${propA.id}`,
        payload: {
          workspace_id: workspaceId,
          config: { expression: 'prop("B") + 1' },
        },
      });
      expect(cycleUpdateRes.statusCode).toBe(400);
      expect(cycleUpdateRes.json().code).toBe('validation_error');
      expect(String(cycleUpdateRes.json().message)).toContain('Circular formula reference');
    });
  },
);
