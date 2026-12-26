import {
  CollectionDetailSchema,
  CsvImportPreviewResponseSchema,
  CsvImportResponseSchema,
  CsvMergeResponseSchema,
  DatabaseQueryResponseSchema,
  createDefaultStatusConfig,
  createUuidV7,
  parseCsv,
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
  'P-M03-06 CSV Workflows & TC-M03 Real-Workspace Fixture Parity (Postgres)',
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
          slug: `m0306-ws-${workspaceId.slice(-8)}`,
          name: 'MS-03 Part 6 CSV & TC-M03 Parity Workspace',
        })
        .execute();

      app = await buildServer({
        config: {
          port: 0,
          host: '127.0.0.1',
          databaseUrl: DATABASE_URL,
          requireAuth: false,
          valkeyUrl: 'redis://localhost:6379',
          storageDriver: 'local-fs',
          blobStoreLocalDir: './data/blobs',
          blobStoreS3Bucket: 'yesson',
          blobStoreS3Region: 'us-east-1',
          blobStoreS3ForcePathStyle: true,
        },
      });
    });

    afterAll(async () => {
      if (db) {
        await db.deleteFrom('workspace').where('id', '=', workspaceId).execute();
      }
      if (app) {
        await app.close();
      }
    });

    // -----------------------------------------------------------------------
    // 1. CSV Import Preview, Import as New DB, Merge & RFC-4180 Export
    // -----------------------------------------------------------------------
    it('imports CSV with automatic type inference, merges safely without corrupting relations/formulas, and exports RFC-4180 CSV with resolved values', async () => {
      const sampleCsv = [
        'Name,Budget,Due,Done,Priority,Website,Contact,Notes',
        '"Alpha, Launch",$1500.50,2026-12-20,true,High,https://yesson.dev/alpha,alice@yesson.dev,"Contains ""quotes"" and\nnewline"',
        'Beta Release,$500,2026-12-22 -> 2026-12-25,false,Low,https://yesson.dev/beta,bob@yesson.dev,Standard rollout',
        'Gamma Ops,$2000,2026-12-28,yes,High,https://yesson.dev/gamma,carol@yesson.dev,Final check',
      ].join('\r\n');

      // 1a. Preview type inference
      const previewRes = await app.inject({
        method: 'POST',
        url: '/api/databases/import/csv/preview',
        payload: { csv: sampleCsv },
      });
      expect(previewRes.statusCode).toBe(200);
      const preview = CsvImportPreviewResponseSchema.parse(previewRes.json());
      expect(preview.row_count).toBe(3);
      expect(preview.columns.map((c) => c.inferred_type)).toEqual([
        'title',
        'number',
        'date',
        'checkbox',
        'select',
        'url',
        'email',
        'text',
      ]);

      // 1b. Import CSV as new database
      const importRes = await app.inject({
        method: 'POST',
        url: '/api/databases/import/csv',
        payload: {
          workspace_id: workspaceId,
          title: 'CSV Projects',
          csv: sampleCsv,
          actor_id: actorAlice,
        },
      });
      expect(importRes.statusCode).toBe(201);
      const imported = CsvImportResponseSchema.parse(importRes.json());
      expect(imported.imported_rows).toBe(3);
      expect(imported.created_properties).toBe(7);

      const colId = imported.collection.id;
      const budgetProp = imported.collection.properties.find((p) => p.name === 'Budget')!;
      const priorityProp = imported.collection.properties.find((p) => p.name === 'Priority')!;

      // Create a related Milestones DB + Relation + Rollup + Formula on `CSV Projects`
      const targetColRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'CSV Milestones',
          properties: [{ name: 'Weight', type: 'number' }],
        },
      });
      const targetCol = CollectionDetailSchema.parse(targetColRes.json());
      const weightProp = targetCol.properties.find((p) => p.name === 'Weight')!;
      const msRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${targetCol.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'M1 Gate',
          properties: { [weightProp.id]: 40 },
        },
      });
      const msRow = msRowRes.json() as { id: string };

      const relPropRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Milestone',
          type: 'relation',
          config: { target_collection_id: targetCol.id, relation_type: 'single_property' },
        },
      });
      const relProp = relPropRes.json() as { id: string };

      const rollupPropRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Total Weight',
          type: 'rollup',
          config: {
            relation_property_id: relProp.id,
            rollup_property_id: weightProp.id,
            function: 'sum',
          },
        },
      });
      const rollupProp = rollupPropRes.json() as { id: string };

      const formulaPropRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Taxed Budget',
          type: 'formula',
          config: { expression: 'round(prop("Budget") * 1.1)' },
        },
      });
      const formulaProp = formulaPropRes.json() as { id: string };

      // Attach relation on the first imported row ("Alpha, Launch")
      const rowsListRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${colId}/rows?workspace_id=${workspaceId}`,
      });
      const existingRows = (rowsListRes.json() as { results: Array<{ id: string; title: string }> })
        .results;
      const alphaRow = existingRows.find((r) => r.title === 'Alpha, Launch')!;
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${colId}/rows/${alphaRow.id}`,
        payload: {
          workspace_id: workspaceId,
          properties: { [relProp.id]: [msRow.id] },
        },
      });

      // 1c. Merge with CSV (includes matching columns, a NEW select option "Urgent",
      // a NEW column "Region", AND attempts to touch protected Relation/Formula/Rollup columns!)
      const mergeCsv = [
        'Name,Budget,Priority,Milestone,Taxed Budget,Total Weight,Region',
        'Delta Merge,$800,Urgent,CORRUPT_REL,999999,999999,APAC',
      ].join('\n');

      const mergeRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/merge/csv`,
        payload: {
          workspace_id: workspaceId,
          csv: mergeCsv,
          actor_id: actorBob,
        },
      });
      expect(mergeRes.statusCode).toBe(200);
      const merged = CsvMergeResponseSchema.parse(mergeRes.json());
      expect(merged.merged_rows).toBe(1);
      expect(merged.matched_columns).toBe(3); // Name, Budget, Priority
      expect(merged.created_properties).toBe(1); // Region
      expect(merged.skipped_columns).toBe(3); // Milestone (relation), Taxed Budget (formula), Total Weight (rollup)

      // Confirm relation, rollup, and formula definitions & Alpha's relation are completely intact!
      expect(merged.collection.properties.find((p) => p.id === relProp.id)?.type).toBe('relation');
      expect(merged.collection.properties.find((p) => p.id === rollupProp.id)?.type).toBe('rollup');
      expect(merged.collection.properties.find((p) => p.id === formulaProp.id)?.type).toBe(
        'formula',
      );
      expect(merged.collection.properties.find((p) => p.name === 'Region')?.type).toBe('text');

      // 1d. Export FULL database to RFC-4180 CSV and verify resolved formula, rollup, relation & quoting
      const fullExportRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/export/csv`,
        payload: { workspace_id: workspaceId, scope: 'full' },
      });
      expect(fullExportRes.statusCode).toBe(200);
      expect(fullExportRes.headers['content-type']).toContain('text/csv');
      const fullCsvText = fullExportRes.body;
      expect(fullCsvText).toContain('\r\n'); // RFC-4180 CRLF

      const reparsedFull = parseCsv(fullCsvText);
      expect(reparsedFull.rows).toHaveLength(4);
      const colIdx = (name: string) => reparsedFull.headers.indexOf(name);
      const alphaExport = reparsedFull.rows.find((r) => r[colIdx('Name')] === 'Alpha, Launch')!;
      expect(alphaExport[colIdx('Notes')]).toBe('Contains "quotes" and\nnewline');
      expect(alphaExport[colIdx('Milestone')]).toBe('M1 Gate');
      expect(alphaExport[colIdx('Total Weight')]).toBe('40');
      expect(alphaExport[colIdx('Taxed Budget')]).toBe(String(Math.round(1500.5 * 1.1)));

      const deltaExport = reparsedFull.rows.find((r) => r[colIdx('Name')] === 'Delta Merge')!;
      expect(deltaExport[colIdx('Priority')]).toBe('Urgent');
      expect(deltaExport[colIdx('Region')]).toBe('APAC');
      expect(deltaExport[colIdx('Taxed Budget')]).toBe(String(Math.round(800 * 1.1)));

      // 1e. Create a filtered+sorted view and export ACTIVE VIEW only
      const highOptId = (
        merged.collection.properties.find((p) => p.id === priorityProp.id)!.config as {
          options: Array<{ id: string; name: string }>;
        }
      ).options.find((o) => o.name === 'High')!.id;

      const viewRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${colId}/views`,
        payload: {
          workspace_id: workspaceId,
          name: 'High Priority Only',
          type: 'table',
          filter: { property_id: priorityProp.id, operator: 'equals', value: highOptId },
          sorts: [{ property_id: budgetProp.id, direction: 'descending' }],
        },
      });
      const highView = viewRes.json() as { id: string };

      const viewExportRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${colId}/export/csv?workspace_id=${workspaceId}&view_id=${highView.id}&scope=view`,
      });
      expect(viewExportRes.statusCode).toBe(200);
      const reparsedView = parseCsv(viewExportRes.body);
      expect(reparsedView.rows).toHaveLength(2);
      expect(reparsedView.rows.map((r) => r[0])).toEqual(['Gamma Ops', 'Alpha, Launch']);
    });

    // -----------------------------------------------------------------------
    // 2. TC-M03 Complex Real-Workspace Fixtures (FIX-DB-01 .. FIX-DB-05 + FIX-DB-06)
    // -----------------------------------------------------------------------
    it('FIX-DB-01 (Defect & Issue Tracker): status groups, default template, filter + status grouping', async () => {
      const statusCfg = createDefaultStatusConfig();
      const [optOpen, optInProg] = statusCfg.options;
      const colRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-01 Defect & Issue Tracker',
          properties: [
            { name: 'Summary', type: 'text' },
            { name: 'Window', type: 'date' },
            { name: 'Environment', type: 'place' },
            { name: 'Logged At', type: 'created_time' },
            {
              name: 'Severity',
              type: 'select',
              config: {
                options: [
                  { id: 'sev_p0', name: 'P0', color: 'red' },
                  { id: 'sev_p1', name: 'P1', color: 'orange' },
                  { id: 'sev_p2', name: 'P2', color: 'yellow' },
                  { id: 'sev_p3', name: 'P3', color: 'gray' },
                ],
              },
            },
            { name: 'Status', type: 'status', config: statusCfg },
          ],
        },
      });
      expect(colRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(colRes.json());
      const p = (n: string) => col.properties.find((x) => x.name === n)!.id;

      // Default template "New bug"
      const tmplRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/templates`,
        payload: {
          workspace_id: workspaceId,
          name: 'New bug',
          default_properties: { [p('Severity')]: 'sev_p1', [p('Status')]: optOpen!.id },
          is_default: true,
        },
      });
      expect(tmplRes.statusCode).toBe(201);

      // Row 1 uses default template automatically
      const r1 = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Crash on paste',
          properties: {
            [p('Summary')]: 'Repro steps',
            [p('Window')]: { start: '2026-12-10', end: '2026-12-12' },
            [p('Environment')]: { name: 'Windows 11' },
          },
        },
      });
      expect(r1.statusCode).toBe(201);
      expect((r1.json() as { properties: Record<string, unknown> }).properties[p('Severity')]).toBe(
        'sev_p1',
      );

      // Row 2 overrides to P0 / In Progress
      await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Auth timeout',
          properties: { [p('Severity')]: 'sev_p0', [p('Status')]: optInProg!.id },
          skip_default_template: true,
        },
      });

      // View 1: simple select filter (P0) + desc created_time
      const q1Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          filter: { property_id: p('Severity'), operator: 'equals', value: 'sev_p0' },
          sorts: [{ property_id: p('Logged At'), direction: 'descending' }],
        },
      });
      const q1 = DatabaseQueryResponseSchema.parse(q1Res.json());
      expect(q1.results.map((r) => r.title)).toEqual(['Auth timeout']);

      // View 2: grouped by status with hide_empty: false (all 3 status options present!)
      const q2Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          group_by: { property_id: p('Status'), hide_empty: false, direction: 'ascending' },
          sorts: [{ property_id: p('Severity'), direction: 'ascending' }],
        },
      });
      const q2 = DatabaseQueryResponseSchema.parse(q2Res.json());
      expect(q2.groups?.map((g) => g.key).sort()).toEqual([optOpen!.id, optInProg!.id].sort());
      expect(q2.groups?.find((g) => g.key === optOpen!.id)?.count).toBe(1);
      expect(q2.groups?.find((g) => g.key === optInProg!.id)?.count).toBe(1);
    });

    it('FIX-DB-02 (Design Specification Registry): 3 self-referencing relations (2x limit:1 + unlimited) & Board grouping', async () => {
      const colRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-02 Design Spec Registry',
          properties: [
            { name: 'Summary', type: 'text' },
            { name: 'Owner Notes', type: 'text' },
            {
              name: 'Category',
              type: 'select',
              config: {
                options: [
                  { id: 'c_arch', name: 'Architecture', color: 'blue' },
                  { id: 'c_ux', name: 'UX', color: 'purple' },
                  { id: 'c_sys', name: 'Systems', color: 'green' },
                  { id: 'c_econ', name: 'Economy', color: 'yellow' },
                  { id: 'c_art', name: 'Art', color: 'pink' },
                  { id: 'c_qa', name: 'QA', color: 'red' },
                ],
              },
            },
            { name: 'Updated', type: 'last_edited_time' },
          ],
        },
      });
      const col = CollectionDetailSchema.parse(colRes.json());
      const catId = col.properties.find((x) => x.name === 'Category')!.id;

      // Add 3 self-referencing relation properties
      const addSelfRel = async (name: string, limit: number | null) => {
        const r = await app.inject({
          method: 'POST',
          url: `/api/databases/${col.id}/properties`,
          payload: {
            workspace_id: workspaceId,
            name,
            type: 'relation',
            config: { target_collection_id: col.id, relation_type: 'single_property', limit },
          },
        });
        expect(r.statusCode).toBe(201);
        return (r.json() as { id: string }).id;
      };
      const parentRelId = await addSelfRel('Parent', 1);
      const prevRelId = await addSelfRel('Previous version', 1);
      const relatedRelId = await addSelfRel('Related', null);

      const mkRow = async (title: string, cat: string, extra: Record<string, unknown> = {}) => {
        const r = await app.inject({
          method: 'POST',
          url: `/api/databases/${col.id}/rows`,
          payload: { workspace_id: workspaceId, title, properties: { [catId]: cat, ...extra } },
        });
        expect(r.statusCode).toBe(201);
        return r.json() as { id: string; properties: Record<string, unknown> };
      };

      const rootSpec = await mkRow('Spec A', 'c_arch');
      const v1Spec = await mkRow('Spec B v1', 'c_ux', { [parentRelId]: [rootSpec.id] });
      const v2Spec = await mkRow('Spec C v2', 'c_ux', {
        [parentRelId]: [rootSpec.id],
        [prevRelId]: [v1Spec.id],
        [relatedRelId]: [rootSpec.id, v1Spec.id],
      });

      expect(v2Spec.properties[parentRelId]).toEqual([rootSpec.id]);
      expect(v2Spec.properties[prevRelId]).toEqual([v1Spec.id]);
      expect(v2Spec.properties[relatedRelId]).toHaveLength(2);

      // View 1: Table desc title sort
      const titlePropId = col.properties.find((x) => x.is_primary)!.id;
      const qTableRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          sorts: [{ property_id: titlePropId, direction: 'descending' }],
        },
      });
      const qTable = DatabaseQueryResponseSchema.parse(qTableRes.json());
      expect(qTable.results.map((r) => r.title)).toEqual(['Spec C v2', 'Spec B v1', 'Spec A']);

      // View 2: Board grouped by Category
      const qBoardRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${col.id}/query`,
        payload: {
          workspace_id: workspaceId,
          group_by: { property_id: catId, hide_empty: true, direction: 'ascending' },
        },
      });
      const qBoard = DatabaseQueryResponseSchema.parse(qBoardRes.json());
      expect(qBoard.groups?.find((g) => g.key === 'c_ux')?.count).toBe(2);
      expect(qBoard.groups?.find((g) => g.key === 'c_arch')?.count).toBe(1);
    });

    it('FIX-DB-03 (17-column Quantitative Log), FIX-DB-04 (Knowledge Catalog), & FIX-DB-05 (Categorized Notes)', async () => {
      // FIX-DB-03: 17 properties (title + 6 select + 6 number [4 dollar, 1 percent, 1 plain] + date + status + 2 text)
      const statusCfg = createDefaultStatusConfig();
      const col3Res = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-03 Quantitative Log',
          properties: [
            {
              name: 'Market',
              type: 'select',
              config: { options: [{ id: 'm1', name: '🚀 US', color: 'blue' }] },
            },
            {
              name: 'Strategy',
              type: 'select',
              config: { options: [{ id: 's1', name: '📈 Trend', color: 'green' }] },
            },
            {
              name: 'Session',
              type: 'select',
              config: { options: [{ id: 'se1', name: 'AM', color: 'yellow' }] },
            },
            {
              name: 'Setup',
              type: 'select',
              config: { options: [{ id: 'su1', name: 'Breakout', color: 'purple' }] },
            },
            {
              name: 'Outcome',
              type: 'select',
              config: { options: [{ id: 'o1', name: 'Win', color: 'green' }] },
            },
            {
              name: 'Grade',
              type: 'select',
              config: { options: [{ id: 'g1', name: 'A+', color: 'blue' }] },
            },
            { name: 'Entry', type: 'number', config: { format: 'dollar', display: 'plain' } },
            { name: 'Exit', type: 'number', config: { format: 'dollar', display: 'plain' } },
            { name: 'Fees', type: 'number', config: { format: 'dollar', display: 'plain' } },
            { name: 'Net PnL', type: 'number', config: { format: 'dollar', display: 'plain' } },
            { name: 'Return %', type: 'number', config: { format: 'percent', display: 'plain' } },
            { name: 'Qty', type: 'number', config: { format: 'number', display: 'plain' } },
            { name: 'Log Date', type: 'date' },
            { name: 'Status', type: 'status', config: statusCfg },
            { name: 'Thesis', type: 'text' },
            { name: 'Review', type: 'text' },
          ],
        },
      });
      const col3 = CollectionDetailSchema.parse(col3Res.json());
      expect(col3.properties).toHaveLength(17);
      const p3 = (n: string) => col3.properties.find((x) => x.name === n)!.id;

      await app.inject({
        method: 'POST',
        url: `/api/databases/${col3.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Entry #1',
          properties: {
            [p3('Net PnL')]: 250,
            [p3('Return %')]: 0.12,
            [p3('Log Date')]: { start: '2026-12-01' },
          },
        },
      });
      await app.inject({
        method: 'POST',
        url: `/api/databases/${col3.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Entry #2',
          properties: {
            [p3('Net PnL')]: 750,
            [p3('Return %')]: 0.28,
            [p3('Log Date')]: { start: '2026-12-05' },
          },
        },
      });

      const q3Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col3.id}/query`,
        payload: {
          workspace_id: workspaceId,
          sorts: [{ property_id: p3('Log Date'), direction: 'descending' }],
          aggregations: {
            [p3('Net PnL')]: 'sum',
            [p3('Return %')]: 'average',
          },
        },
      });
      const q3 = DatabaseQueryResponseSchema.parse(q3Res.json());
      expect(q3.results.map((r) => r.title)).toEqual(['Entry #2', 'Entry #1']);
      expect(q3.aggregations?.[p3('Net PnL')]).toBe(1000);
      expect(Number(q3.aggregations?.[p3('Return %')])).toBeCloseTo(0.2, 5);

      // FIX-DB-04: Knowledge & Attachment Catalog
      const col4Res = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-04 Knowledge Catalog',
          properties: [
            { name: 'Notes', type: 'text' },
            { name: 'Attachments', type: 'files' },
            {
              name: 'Tags',
              type: 'multi_select',
              config: {
                options: [
                  { id: 't_guide', name: 'Guide', color: 'blue' },
                  { id: 't_ref', name: 'Reference', color: 'green' },
                ],
              },
            },
            { name: 'Creator', type: 'created_by' },
          ],
        },
      });
      const col4 = CollectionDetailSchema.parse(col4Res.json());
      const p4 = (n: string) => col4.properties.find((x) => x.name === n)!.id;

      await app.inject({
        method: 'POST',
        url: `/api/databases/${col4.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'API Handbook',
          actor_id: actorAlice,
          properties: {
            [p4('Tags')]: ['t_guide', 't_ref'],
            [p4('Attachments')]: [
              { kind: 'external', name: 'spec.pdf', url: 'https://example.com/spec.pdf' },
            ],
          },
        },
      });
      const q4Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col4.id}/query`,
        payload: {
          workspace_id: workspaceId,
          filter: { property_id: p4('Tags'), operator: 'contains', value: 't_guide' },
        },
      });
      const q4 = DatabaseQueryResponseSchema.parse(q4Res.json());
      expect(q4.results).toHaveLength(1);
      expect(q4.results[0]!.created_by).toBe(actorAlice);

      // FIX-DB-05: Categorized Notes & Context Registry (List grouped by select, hide_empty: true)
      const col5Res = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-05 Context Registry',
          properties: [
            {
              name: 'Topic',
              type: 'select',
              config: {
                options: [
                  { id: 'top_eng', name: 'Engineering', color: 'blue' },
                  { id: 'top_ops', name: 'Ops', color: 'orange' },
                  { id: 'top_empty', name: 'Unused', color: 'gray' },
                ],
              },
            },
            { name: 'Created By', type: 'created_by' },
            { name: 'Edited By', type: 'last_edited_by' },
            { name: 'Last Edited', type: 'last_edited_time' },
          ],
        },
      });
      const col5 = CollectionDetailSchema.parse(col5Res.json());
      const p5 = (n: string) => col5.properties.find((x) => x.name === n)!.id;

      await app.inject({
        method: 'POST',
        url: `/api/databases/${col5.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Runbook Note',
          actor_id: actorBob,
          properties: { [p5('Topic')]: 'top_eng' },
        },
      });

      const q5Res = await app.inject({
        method: 'POST',
        url: `/api/databases/${col5.id}/query`,
        payload: {
          workspace_id: workspaceId,
          group_by: { property_id: p5('Topic'), hide_empty: true, direction: 'ascending' },
          sorts: [{ property_id: p5('Last Edited'), direction: 'descending' }],
        },
      });
      const q5 = DatabaseQueryResponseSchema.parse(q5Res.json());
      expect(q5.groups?.map((g) => g.key)).toEqual(['top_eng']);
      expect(q5.results[0]!.updated_by).toBe(actorBob);
    });

    it('FIX-DB-06 (Parity Stress): 2-way cross-DB relation, rollup (percent_checked & sum), unique_id, and Formula 2.0 (let, dateBetween, style)', async () => {
      const statusCfg = createDefaultStatusConfig();
      const projRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-06 Projects',
          properties: [
            { name: 'ID', type: 'unique_id', config: { prefix: 'YES' } },
            { name: 'Status', type: 'status', config: statusCfg },
            { name: 'Timeline', type: 'date' },
            { name: 'Site', type: 'url' },
            { name: 'Lead Email', type: 'email' },
            { name: 'Hotline', type: 'phone' },
          ],
        },
      });
      const projCol = CollectionDetailSchema.parse(projRes.json());

      const tasksRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'FIX-DB-06 Tasks',
          properties: [
            { name: 'Done', type: 'checkbox' },
            { name: 'Points', type: 'number' },
          ],
        },
      });
      const tasksCol = CollectionDetailSchema.parse(tasksRes.json());
      const taskDoneId = tasksCol.properties.find((p) => p.name === 'Done')!.id;
      const taskPointsId = tasksCol.properties.find((p) => p.name === 'Points')!.id;

      // 2-way synced relation: Projects <-> Tasks
      const relRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Tasks',
          type: 'relation',
          config: {
            target_collection_id: tasksCol.id,
            relation_type: 'dual_property',
            synced_property_name: 'Project',
          },
        },
      });
      const projTasksRelId = (relRes.json() as { id: string }).id;

      // Rollups on Projects: percent_checked & sum(Points)
      const rPctRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Completion %',
          type: 'rollup',
          config: {
            relation_property_id: projTasksRelId,
            rollup_property_id: taskDoneId,
            function: 'percent_checked',
          },
        },
      });
      const rPctId = (rPctRes.json() as { id: string }).id;

      const rSumRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Total Points',
          type: 'rollup',
          config: {
            relation_property_id: projTasksRelId,
            rollup_property_id: taskPointsId,
            function: 'sum',
          },
        },
      });
      const rSumId = (rSumRes.json() as { id: string }).id;

      // Formula 2.0: let + dateBetween + style()
      const fBadgeRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/properties`,
        payload: {
          workspace_id: workspaceId,
          name: 'Duration Badge',
          type: 'formula',
          config: {
            expression:
              'let(days, dateBetween(dateEnd(prop("Timeline")), dateStart(prop("Timeline")), "days"), style(format(days) + "d", "bold", "blue"))',
          },
        },
      });
      expect(fBadgeRes.statusCode).toBe(201);
      const fBadgeId = (fBadgeRes.json() as { id: string }).id;

      // Seed 2 tasks (1 done, 1 open; points 3 + 5 = 8)
      const t1 = (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${tasksCol.id}/rows`,
          payload: {
            workspace_id: workspaceId,
            title: 'Task 1',
            properties: { [taskDoneId]: true, [taskPointsId]: 3 },
          },
        })
      ).json() as { id: string };
      const t2 = (
        await app.inject({
          method: 'POST',
          url: `/api/databases/${tasksCol.id}/rows`,
          payload: {
            workspace_id: workspaceId,
            title: 'Task 2',
            properties: { [taskDoneId]: false, [taskPointsId]: 5 },
          },
        })
      ).json() as { id: string };

      const timelinePropId = projCol.properties.find((p) => p.name === 'Timeline')!.id;
      const uidPropId = projCol.properties.find((p) => p.name === 'ID')!.id;

      await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/rows`,
        payload: {
          workspace_id: workspaceId,
          title: 'Yesson Launch',
          properties: {
            [timelinePropId]: { start: '2026-12-01', end: '2026-12-11' },
            [projTasksRelId]: [t1.id, t2.id],
          },
        },
      });

      const qRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/query`,
        payload: { workspace_id: workspaceId },
      });
      const q = DatabaseQueryResponseSchema.parse(qRes.json());
      expect(q.results).toHaveLength(1);
      const row = q.results[0]!;
      expect(row.properties[uidPropId]).toEqual({ prefix: 'YES', number: 1 });
      expect(row.properties[rPctId]).toBe(0.5);
      expect(row.properties[rSumId]).toBe(8);
      expect(row.properties[fBadgeId]).toMatchObject({
        kind: 'rich_text',
        segments: [{ text: '10d' }],
      });

      // Verify CSV export resolves unique_id, rollups, relation titles, and styled Formula 2.0 text!
      const expRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${projCol.id}/export/csv`,
        payload: { workspace_id: workspaceId, scope: 'full' },
      });
      expect(expRes.statusCode).toBe(200);
      const expParsed = parseCsv(expRes.body);
      const idx = (n: string) => expParsed.headers.indexOf(n);
      expect(expParsed.rows[0]![idx('ID')]).toBe('YES-1');
      expect(expParsed.rows[0]![idx('Completion %')]).toBe('0.5');
      expect(expParsed.rows[0]![idx('Total Points')]).toBe('8');
      expect(expParsed.rows[0]![idx('Duration Badge')]).toBe('10d');
      expect(expParsed.rows[0]![idx('Tasks')]).toContain('Task 1');
      expect(expParsed.rows[0]![idx('Tasks')]).toContain('Task 2');
    });
  },
);
