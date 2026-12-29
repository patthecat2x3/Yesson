import {
  AutomationRuleListResponseSchema,
  AutomationRuleSchema,
  AutomationRunLogListResponseSchema,
  ButtonExecutionResponseSchema,
  CollectionDetailSchema,
  DatabaseRowSchema,
  MAX_AUTOMATION_CHAIN_DEPTH,
  ProcessAutomationsResponseSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { checkPostgresHealth, createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { computeWebhookSignature } from './modules/automation/webhook.js';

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
  'P-M06-03 Database Automations Engine & Button Blocks/Properties (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();
    const actorId = createUuidV7();
    const recipientId = createUuidV7();

    const capturedWebhooks: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];

    let tasksColId = '';
    let tasksBlockId = '';
    let archiveColId = '';
    let statusPropId = '';
    let pointsPropId = '';
    let scorePropId = '';
    let completedDatePropId = '';
    let notesPropId = '';
    let ownerPropId = '';
    let buttonPropId = '';
    let archiveNotePropId = '';
    let archiveTemplateId = '';

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `ws-p-m06-03-${workspaceId.slice(0, 8)}`,
          name: 'P-M06-03 Automations Test Workspace',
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
        webhookOptions: {
          resolveDns: async (hostname) => {
            if (hostname === 'hooks.public.example' || hostname === 'redirect.public.example') {
              return [{ address: '93.184.216.34', family: 4 }];
            }
            if (hostname === 'private-rebind.example') {
              return [{ address: '10.0.0.42', family: 4 }];
            }
            return [{ address: '93.184.216.34', family: 4 }];
          },
          fetchImpl: async (url, init) => {
            if (url.startsWith('https://redirect.public.example/')) {
              return new Response(null, {
                status: 302,
                headers: { location: 'http://169.254.169.254/latest/meta-data/' },
              });
            }
            const headersObj: Record<string, string> = {};
            const rawHeaders = init?.headers;
            if (rawHeaders && typeof rawHeaders === 'object' && !Array.isArray(rawHeaders)) {
              for (const [k, v] of Object.entries(rawHeaders)) {
                headersObj[k.toLowerCase()] = String(v);
              }
            }
            capturedWebhooks.push({
              url,
              headers: headersObj,
              body: typeof init?.body === 'string' ? init.body : '',
            });
            return new Response(JSON.stringify({ ok: true }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          },
        },
      });

      // Create Tasks database
      const tasksRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Tasks DB',
          properties: [
            { name: 'Status', type: 'status' },
            { name: 'Points', type: 'number' },
            { name: 'Score', type: 'number' },
            { name: 'Completed On', type: 'date' },
            { name: 'Notes', type: 'text' },
            { name: 'Owner', type: 'person' },
            {
              name: 'Quick Complete',
              type: 'button',
              config: {
                label: 'Complete & Score',
                icon: '✅',
                actions: [
                  {
                    type: 'edit_property',
                    assignments: [
                      { property: 'Status', value: { mode: 'static', value: 'Done' } },
                      {
                        property: 'Score',
                        value: { mode: 'formula', expression: 'prop("Points") * 10' },
                      },
                      { property: 'Completed On', value: { mode: 'dynamic', token: 'today' } },
                    ],
                  },
                ],
              },
            },
          ],
        },
      });
      expect(tasksRes.statusCode).toBe(201);
      const tasksDetail = CollectionDetailSchema.parse(tasksRes.json());
      tasksColId = tasksDetail.id;
      tasksBlockId = tasksDetail.block_id;
      statusPropId = tasksDetail.properties.find((p) => p.name === 'Status')!.id;
      pointsPropId = tasksDetail.properties.find((p) => p.name === 'Points')!.id;
      scorePropId = tasksDetail.properties.find((p) => p.name === 'Score')!.id;
      completedDatePropId = tasksDetail.properties.find((p) => p.name === 'Completed On')!.id;
      notesPropId = tasksDetail.properties.find((p) => p.name === 'Notes')!.id;
      ownerPropId = tasksDetail.properties.find((p) => p.name === 'Owner')!.id;
      buttonPropId = tasksDetail.properties.find((p) => p.name === 'Quick Complete')!.id;

      // Create Archive database + template
      const archiveRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Archive DB',
          properties: [{ name: 'Summary', type: 'text' }],
        },
      });
      expect(archiveRes.statusCode).toBe(201);
      const archiveDetail = CollectionDetailSchema.parse(archiveRes.json());
      archiveColId = archiveDetail.id;
      archiveNotePropId = archiveDetail.properties.find((p) => p.name === 'Summary')!.id;

      const tplRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${archiveColId}/templates`,
        payload: {
          workspace_id: workspaceId,
          name: 'Archived Item Template',
          default_properties: {
            [archiveNotePropId]: 'Created from template',
          },
        },
      });
      expect(tplRes.statusCode).toBe(201);
      archiveTemplateId = (tplRes.json() as { id: string }).id;
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
        await db.destroy();
      }
    });

    it('runs Formula 2.0 property updates, dynamic dates/actors, chained automations, templates, notifications, and signed webhooks', async () => {
      const webhookSecret = 'whsec_test_secret_123';

      // Rule 1: On page_added -> compute Score via Formula 2.0 (`prop("Points") * 3`), stamp @today and @trigger_actor
      const r1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Compute Score on Add',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'edit_property',
              assignments: [
                {
                  property: scorePropId,
                  value: { mode: 'formula', expression: 'prop("Points") * 3' },
                },
                {
                  property: completedDatePropId,
                  value: { mode: 'dynamic', token: 'today' },
                },
                {
                  property: ownerPropId,
                  value: { mode: 'dynamic', token: 'trigger_actor' },
                },
              ],
            },
          ],
        },
      });
      expect(r1Res.statusCode).toBe(201);
      const rule1 = AutomationRuleSchema.parse(r1Res.json());

      // Rule 2 (Chained): When Score is edited and > 20 -> add page to Archive DB (with template), notify recipient, send signed webhook
      const r2Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Archive & Notify High Score',
          trigger: {
            type: 'property_edited',
            property_id: scorePropId,
            condition: { operator: 'gt', value: 20 },
          },
          actions: [
            {
              type: 'add_page',
              target_collection_id: archiveColId,
              template_id: archiveTemplateId,
              title: 'Archived: {{prop:Name}}',
            },
            {
              type: 'send_notification',
              recipient_ids: [recipientId],
              title: 'High-score task',
              message: 'Task {{prop:Name}} reached score {{prop:Score}}',
            },
            {
              type: 'send_webhook',
              url: 'https://hooks.public.example/automation',
              secret: webhookSecret,
              custom_payload: { env: 'test' },
            },
          ],
        },
      });
      expect(r2Res.statusCode).toBe(201);
      const rule2 = AutomationRuleSchema.parse(r2Res.json());

      // List rules -> verify both exist (unlimited per R1)
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${tasksColId}/automations?workspace_id=${workspaceId}`,
      });
      expect(listRes.statusCode).toBe(200);
      const listBody = AutomationRuleListResponseSchema.parse(listRes.json());
      expect(listBody.results.length).toBeGreaterThanOrEqual(2);

      // Insert a row with Points = 10 -> Rule 1 sets Score = 30 -> chains into Rule 2!
      const rowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Ship Automations',
          properties: { [pointsPropId]: 10 },
          actor_id: actorId,
        },
      });
      expect(rowRes.statusCode).toBe(201);
      const row = DatabaseRowSchema.parse(rowRes.json());

      // Process outbox events deterministically
      const procRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        payload: { workspace_id: workspaceId },
      });
      expect(procRes.statusCode).toBe(200);
      const proc = ProcessAutomationsResponseSchema.parse(procRes.json());
      expect(proc.runs_succeeded).toBeGreaterThanOrEqual(2);
      expect(proc.runs_failed).toBe(0);

      // Verify Rule 1 computed Formula 2.0 Score = 30, stamped @today, and set Owner = actorId
      const updatedRowRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${tasksColId}/rows/${row.id}?workspace_id=${workspaceId}`,
      });
      const updatedRow = DatabaseRowSchema.parse(updatedRowRes.json());
      expect(updatedRow.properties[scorePropId]).toBe(30);
      expect(updatedRow.properties[completedDatePropId]).toMatchObject({
        start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      expect(updatedRow.properties[ownerPropId]).toEqual([
        expect.objectContaining({ id: actorId }),
      ]);

      // Verify Rule 2 created Archive DB page with template property
      const archiveRowsRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${archiveColId}/rows?workspace_id=${workspaceId}`,
      });
      const archiveRows = (
        archiveRowsRes.json() as {
          results: Array<{ title: string; properties: Record<string, unknown> }>;
        }
      ).results;
      expect(archiveRows.some((r) => r.title === 'Archived: Ship Automations')).toBe(true);
      const archived = archiveRows.find((r) => r.title === 'Archived: Ship Automations')!;
      expect(archived.properties[archiveNotePropId]).toBe('Created from template');

      // Verify Rule 2 created inbox_notification
      const notifRow = await db
        .selectFrom('inbox_notification')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', recipientId)
        .executeTakeFirst();
      expect(notifRow).toBeDefined();
      expect(notifRow?.kind).toBe('automation');
      expect(notifRow?.body).toContain('Ship Automations');

      // Verify Rule 2 delivered HMAC-SHA256 signed webhook
      expect(capturedWebhooks.length).toBeGreaterThanOrEqual(1);
      const wh = capturedWebhooks[capturedWebhooks.length - 1]!;
      expect(wh.url).toBe('https://hooks.public.example/automation');
      const sigHeader = wh.headers['x-yesson-signature-256'];
      const tsHeader = wh.headers['x-yesson-timestamp']!;
      expect(sigHeader).toBe(computeWebhookSignature(webhookSecret, tsHeader, wh.body));

      // Verify run logs recorded chain_depth 0 (Rule 1) and chain_depth 1 (Rule 2)
      const logsRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${tasksColId}/automations/runs?workspace_id=${workspaceId}`,
      });
      const logs = AutomationRunLogListResponseSchema.parse(logsRes.json()).results;
      const log1 = logs.find((l) => l.rule_id === rule1.id);
      const log2 = logs.find((l) => l.rule_id === rule2.id);
      expect(log1?.status).toBe('succeeded');
      expect(log1?.chain_depth).toBe(0);
      expect(log2?.status).toBe('succeeded');
      expect(log2?.chain_depth).toBe(1);
      expect(log2?.steps).toHaveLength(3);

      // Disable rules so subsequent tests stay isolated
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/automations/${rule1.id}`,
        payload: { workspace_id: workspaceId, enabled: false },
      });
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/automations/${rule2.id}`,
        payload: { workspace_id: workspaceId, enabled: false },
      });
    });

    it('blocks SSRF webhook targets (localhost, metadata IP, private DNS, and redirect-to-metadata)', async () => {
      const ssrfUrls = [
        'http://127.0.0.1:8080/internal',
        'http://169.254.169.254/latest/meta-data/',
        'http://private-rebind.example/hook',
        'https://redirect.public.example/hop-to-metadata',
      ];

      for (const badUrl of ssrfUrls) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/buttons/execute',
          payload: {
            workspace_id: workspaceId,
            page_id: tasksBlockId,
            actions: [{ type: 'send_webhook', url: badUrl }],
          },
        });
        expect(res.statusCode).toBe(200);
        const body = ButtonExecutionResponseSchema.parse(res.json());
        expect(body.status).toBe('failed');
        expect(body.error_message).toMatch(/SSRF|blocked|private|reserved/i);
      }
    });

    it('hard-stops deliberate infinite loops via visited (rule_id, block_id) and chain_depth >= 10 guards', async () => {
      // Case A: Same-row self-loop (Notes edited -> edits Notes again with dynamic @now)
      const selfLoopRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Self-Loop Rule',
          trigger: { type: 'property_edited', property_id: notesPropId },
          actions: [
            {
              type: 'edit_property',
              assignments: [{ property: notesPropId, value: { mode: 'dynamic', token: 'now' } }],
            },
          ],
        },
      });
      const selfLoopRule = AutomationRuleSchema.parse(selfLoopRes.json());

      const rowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/rows`,
        payload: { workspace_id: workspaceId, title: 'Loop Target' },
      });
      const loopRow = DatabaseRowSchema.parse(rowRes.json());

      // Trigger edit on Notes
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/rows/${loopRow.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [notesPropId]: 'kickoff' },
        },
      });

      const procA = ProcessAutomationsResponseSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/automations/process',
            payload: { workspace_id: workspaceId },
          })
        ).json(),
      );
      expect(procA.runs_cycle_stopped).toBeGreaterThanOrEqual(1);

      const logsA = AutomationRunLogListResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasksColId}/automations/runs?workspace_id=${workspaceId}&rule_id=${selfLoopRule.id}&status=cycle_stopped`,
          })
        ).json(),
      ).results;
      expect(logsA.length).toBeGreaterThanOrEqual(1);
      expect(logsA[0]!.error_message).toContain('Cycle guard triggered');

      // Disable self-loop rule
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/automations/${selfLoopRule.id}`,
        payload: { workspace_id: workspaceId, enabled: false },
      });

      // Case B: Cross-DB infinite spawn (DB A -> creates row in DB B -> creates row in DB A ...)
      // Every row has a brand-new block_id, so depth >= 10 guard MUST terminate it!
      const pingDbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: { workspace_id: workspaceId, title: 'Ping DB' },
      });
      const pongDbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: { workspace_id: workspaceId, title: 'Pong DB' },
      });
      const pingColId = CollectionDetailSchema.parse(pingDbRes.json()).id;
      const pongColId = CollectionDetailSchema.parse(pongDbRes.json()).id;

      await app.inject({
        method: 'POST',
        url: `/api/databases/${pingColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Ping -> Pong',
          trigger: { type: 'page_added' },
          actions: [{ type: 'add_page', target_collection_id: pongColId, title: 'From Ping' }],
        },
      });
      await app.inject({
        method: 'POST',
        url: `/api/databases/${pongColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Pong -> Ping',
          trigger: { type: 'page_added' },
          actions: [{ type: 'add_page', target_collection_id: pingColId, title: 'From Pong' }],
        },
      });

      // Kick off 1 row in Ping DB
      await app.inject({
        method: 'POST',
        url: `/api/databases/${pingColId}/rows`,
        payload: { workspace_id: workspaceId, title: 'Genesis Ping' },
      });

      const procB = ProcessAutomationsResponseSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: '/api/automations/process',
            payload: { workspace_id: workspaceId, max_passes: 20 },
          })
        ).json(),
      );
      expect(procB.runs_cycle_stopped).toBeGreaterThanOrEqual(1);

      const pingCycleLogs = AutomationRunLogListResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${pingColId}/automations/runs?workspace_id=${workspaceId}&status=cycle_stopped`,
          })
        ).json(),
      ).results;
      const pongCycleLogs = AutomationRunLogListResponseSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${pongColId}/automations/runs?workspace_id=${workspaceId}&status=cycle_stopped`,
          })
        ).json(),
      ).results;
      const combinedCycleLogs = [...pingCycleLogs, ...pongCycleLogs];
      expect(combinedCycleLogs.length).toBeGreaterThanOrEqual(1);
      expect(combinedCycleLogs[0]!.chain_depth).toBeGreaterThanOrEqual(MAX_AUTOMATION_CHAIN_DEPTH);
      expect(combinedCycleLogs[0]!.error_message).toContain('automation_chain_depth');
    });

    it('executes Database Button property on a row and Editor /button block server actions', async () => {
      // Create a row with Points = 7
      const rowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Button Row',
          properties: { [pointsPropId]: 7 },
        },
      });
      const row = DatabaseRowSchema.parse(rowRes.json());

      // Click Database Button property ("Quick Complete")
      const btnRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/rows/${row.id}/buttons/${buttonPropId}/run`,
        payload: { workspace_id: workspaceId, actor_id: actorId },
      });
      expect(btnRes.statusCode).toBe(200);
      const btnResult = ButtonExecutionResponseSchema.parse(btnRes.json());
      expect(btnResult.status).toBe('succeeded');
      expect(btnResult.run_log_id).toBeTruthy();
      expect(btnResult.edited_row_ids).toContain(row.id);

      // Confirm row Score = 70 (Formula 2.0: prop("Points") * 10) and Status = Done
      const afterRow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasksColId}/rows/${row.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      expect(afterRow.properties[scorePropId]).toBe(70);
      expect(afterRow.properties[statusPropId]).toBeTruthy();

      // Execute Editor /button block server actions: add_page + open_page (new_page)
      const blockBtnRes = await app.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        payload: {
          workspace_id: workspaceId,
          page_id: tasksBlockId,
          actor_id: actorId,
          actions: [
            {
              type: 'add_page',
              target_collection_id: archiveColId,
              title: 'Created by /button block',
            },
            {
              type: 'open_page',
              target: 'new_page',
              peek: 'side',
            },
          ],
        },
      });
      expect(blockBtnRes.statusCode).toBe(200);
      const blockBtnResult = ButtonExecutionResponseSchema.parse(blockBtnRes.json());
      expect(blockBtnResult.status).toBe('succeeded');
      expect(blockBtnResult.created_page_ids).toHaveLength(1);
      expect(blockBtnResult.open_page_id).toBe(blockBtnResult.created_page_ids[0]);
      expect(blockBtnResult.open_page_peek).toBe('side');
    });

    it('matches status_changed (to_group: complete) and executes filtered edit_pages across matching rows only', async () => {
      // Create two rows in Tasks DB: one with Points=50, one with Points=5
      const rHigh = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasksColId}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'High Priority Item',
              properties: { [pointsPropId]: 50, [notesPropId]: 'initial' },
            },
          })
        ).json(),
      );
      const rLow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${tasksColId}/rows`,
            payload: {
              workspace_id: workspaceId,
              title: 'Low Priority Item',
              properties: { [pointsPropId]: 5, [notesPropId]: 'initial' },
            },
          })
        ).json(),
      );

      // Drain prior creation events
      await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        payload: { workspace_id: workspaceId },
      });

      // Rule: When Status changes to group "complete", edit pages where Points >= 20 -> Notes = "Bulk Updated"
      const ruleRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Bulk Update High Points on Complete',
          trigger: {
            type: 'status_changed',
            property_id: statusPropId,
            to_group: 'complete',
          },
          actions: [
            {
              type: 'edit_pages',
              target_collection_id: tasksColId,
              filter: {
                property_id: pointsPropId,
                operator: 'greater_than_or_equal_to',
                value: 20,
              },
              assignments: [
                { property: notesPropId, value: { mode: 'static', value: 'Bulk Updated' } },
              ],
            },
          ],
        },
      });
      expect(ruleRes.statusCode).toBe(201);
      const rule = AutomationRuleSchema.parse(ruleRes.json());

      // Move rLow's Status to "Done" (complete group)
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/rows/${rLow.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [statusPropId]: 'Done' },
        },
      });

      await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        payload: { workspace_id: workspaceId },
      });

      const afterHigh = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasksColId}/rows/${rHigh.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );
      const afterLow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${tasksColId}/rows/${rLow.id}?workspace_id=${workspaceId}`,
          })
        ).json(),
      );

      expect(afterHigh.properties[notesPropId]).toBe('Bulk Updated');
      expect(afterLow.properties[notesPropId]).toBe('initial');

      // Disable rule
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}/automations/${rule.id}`,
        payload: { workspace_id: workspaceId, enabled: false },
      });
    });

    it('enforces Database Lock (423) on automation rule mutations', async () => {
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}`,
        payload: { workspace_id: workspaceId, is_locked: true },
      });

      const lockedCreate = await app.inject({
        method: 'POST',
        url: `/api/databases/${tasksColId}/automations`,
        payload: {
          workspace_id: workspaceId,
          name: 'Blocked While Locked',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'edit_property',
              assignments: [{ property: notesPropId, value: { mode: 'static', value: 'x' } }],
            },
          ],
        },
      });
      expect(lockedCreate.statusCode).toBe(423);

      // Unlock again
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${tasksColId}`,
        payload: { workspace_id: workspaceId, is_locked: false },
      });
    });
  },
);
