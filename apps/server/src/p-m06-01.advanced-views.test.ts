import {
  ChartAggregateResponseSchema,
  CollectionDetailSchema,
  CollectionViewSchema,
  DatabaseRowSchema,
  FormSubmitResponseSchema,
  PublicFormMetaResponseSchema,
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
  'P-M06-01 Chart Aggregations & Public/Internal Form View API (Postgres)',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;
    const workspaceId = createUuidV7();
    let collectionId = '';
    let categoryPropId = '';
    let regionPropId = '';
    let amountPropId = '';
    let datePropId = '';
    let approvedPropId = '';
    let placePropId = '';
    let secretNotesPropId = '';
    let catEngId = '';
    let catSalesId = '';
    let regUsId = '';
    let regEuId = '';

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      await db
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug: `m0601-ws-${workspaceId.slice(-8)}`,
          name: 'MS-06 Part 1 Advanced Views Test Workspace',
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
        publicFormRateLimit: {
          maxRequests: 3,
          windowMs: 60_000,
        },
      });

      catEngId = createUuidV7();
      catSalesId = createUuidV7();
      regUsId = createUuidV7();
      regEuId = createUuidV7();

      const createColRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        payload: {
          workspace_id: workspaceId,
          title: 'Revenue & Locations DB',
          properties: [
            {
              name: 'Category',
              type: 'select',
              config: {
                options: [
                  { id: catEngId, name: 'Engineering', color: 'blue' },
                  { id: catSalesId, name: 'Sales', color: 'green' },
                ],
              },
            },
            {
              name: 'Region',
              type: 'select',
              config: {
                options: [
                  { id: regUsId, name: 'US', color: 'purple' },
                  { id: regEuId, name: 'EU', color: 'orange' },
                ],
              },
            },
            { name: 'Amount', type: 'number', config: { format: 'dollar', display: 'plain' } },
            { name: 'Closed Date', type: 'date' },
            { name: 'Approved', type: 'checkbox' },
            { name: 'Location', type: 'place' },
            { name: 'Internal Secret', type: 'text' },
          ],
        },
      });
      expect(createColRes.statusCode).toBe(201);
      const col = CollectionDetailSchema.parse(createColRes.json());
      collectionId = col.id;
      categoryPropId = col.properties.find((p) => p.name === 'Category')!.id;
      regionPropId = col.properties.find((p) => p.name === 'Region')!.id;
      amountPropId = col.properties.find((p) => p.name === 'Amount')!.id;
      datePropId = col.properties.find((p) => p.name === 'Closed Date')!.id;
      approvedPropId = col.properties.find((p) => p.name === 'Approved')!.id;
      placePropId = col.properties.find((p) => p.name === 'Location')!.id;
      secretNotesPropId = col.properties.find((p) => p.name === 'Internal Secret')!.id;

      // Seed 5 rows across categories, regions, and dates
      const seedRows = [
        {
          title: 'Deal Alpha',
          properties: {
            [categoryPropId]: catEngId,
            [regionPropId]: regUsId,
            [amountPropId]: 100,
            [datePropId]: { start: '2026-01-15' },
            [approvedPropId]: true,
            [placePropId]: { name: 'San Francisco', latitude: 37.7749, longitude: -122.4194 },
          },
        },
        {
          title: 'Deal Beta',
          properties: {
            [categoryPropId]: catEngId,
            [regionPropId]: regEuId,
            [amountPropId]: 300,
            [datePropId]: { start: '2026-01-25' },
            [approvedPropId]: true,
            [placePropId]: { name: 'Berlin', latitude: 52.52, longitude: 13.405 },
          },
        },
        {
          title: 'Deal Gamma',
          properties: {
            [categoryPropId]: catSalesId,
            [regionPropId]: regUsId,
            [amountPropId]: 500,
            [datePropId]: { start: '2026-02-10' },
            [approvedPropId]: false,
            [placePropId]: { name: 'New York', latitude: 40.7128, longitude: -74.006 },
          },
        },
        {
          title: 'Deal Delta',
          properties: {
            [categoryPropId]: catSalesId,
            [regionPropId]: regUsId,
            [amountPropId]: 200,
            [datePropId]: { start: '2026-04-05' },
            [approvedPropId]: true,
            [placePropId]: { name: 'Austin', latitude: 30.2672, longitude: -97.7431 },
          },
        },
        {
          title: 'Deal Epsilon',
          properties: {
            [categoryPropId]: catSalesId,
            [regionPropId]: regEuId,
            [amountPropId]: 50,
            [datePropId]: { start: '2026-04-18' },
            [approvedPropId]: false,
            [placePropId]: { name: 'London', latitude: 51.5072, longitude: -0.1276 },
          },
        },
      ];

      for (const r of seedRows) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/databases/${collectionId}/rows`,
          payload: { workspace_id: workspaceId, ...r },
        });
        expect(res.statusCode).toBe(201);
      }
    });

    afterAll(async () => {
      await app?.close();
      await db?.deleteFrom('workspace').where('id', '=', workspaceId).execute();
      await db?.destroy();
    });

    it('aggregates Chart data with count/sum/avg/min/max, stacked series, date bucketing, filters, and sorting', async () => {
      // 1. Stacked SUM by Category × Region sorted by Y descending
      const sumRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/chart`,
        payload: {
          workspace_id: workspaceId,
          x_property_id: categoryPropId,
          y_property_id: amountPropId,
          aggregation: 'sum',
          group_by_property_id: regionPropId,
          sort_by: 'y_desc',
        },
      });
      expect(sumRes.statusCode).toBe(200);
      const sumData = ChartAggregateResponseSchema.parse(sumRes.json());
      expect(sumData.total_rows).toBe(5);
      expect(sumData.series.map((s) => s.label).sort()).toEqual(['EU', 'US']);
      expect(sumData.buckets.map((b) => b.label)).toEqual(['Sales', 'Engineering']);
      expect(sumData.buckets[0]!.total).toBe(750); // 500 + 200 + 50
      expect(sumData.buckets[0]!.values[regUsId]).toBe(700);
      expect(sumData.buckets[0]!.values[regEuId]).toBe(50);
      expect(sumData.buckets[1]!.total).toBe(400); // 100 + 300

      // 2. AVG, MIN, MAX aggregations
      for (const [agg, expectedSales, expectedEng] of [
        ['avg', 250, 200],
        ['min', 50, 100],
        ['max', 500, 300],
        ['count', 3, 2],
      ] as const) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/databases/${collectionId}/chart`,
          payload: {
            workspace_id: workspaceId,
            x_property_id: categoryPropId,
            ...(agg !== 'count' ? { y_property_id: amountPropId } : {}),
            aggregation: agg,
            sort_by: 'y_desc',
          },
        });
        expect(res.statusCode).toBe(200);
        const parsed = ChartAggregateResponseSchema.parse(res.json());
        const salesBucket = parsed.buckets.find((b) => b.label === 'Sales')!;
        const engBucket = parsed.buckets.find((b) => b.label === 'Engineering')!;
        expect(salesBucket.total).toBe(expectedSales);
        expect(engBucket.total).toBe(expectedEng);
      }

      // 3. Date bucketing by quarter + filter (Approved === true)
      const quarterRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/chart`,
        payload: {
          workspace_id: workspaceId,
          x_property_id: datePropId,
          y_property_id: amountPropId,
          aggregation: 'sum',
          date_bucket: 'quarter',
          sort_by: 'x_asc',
          filter: {
            property_id: approvedPropId,
            operator: 'equals',
            value: true,
          },
        },
      });
      expect(quarterRes.statusCode).toBe(200);
      const qData = ChartAggregateResponseSchema.parse(quarterRes.json());
      expect(qData.total_rows).toBe(3); // Alpha (100, Q1), Beta (300, Q1), Delta (200, Q2)
      expect(qData.buckets.map((b) => [b.label, b.total])).toEqual([
        ['2026-Q1', 400],
        ['2026-Q2', 200],
      ]);

      // 4. Unlimited charts (R1): create multiple chart views without any quota gate
      for (const name of ['Chart A', 'Chart B', 'Chart C']) {
        const viewRes = await app.inject({
          method: 'POST',
          url: `/api/databases/${collectionId}/views`,
          payload: {
            workspace_id: workspaceId,
            name,
            type: 'chart',
            view_settings: { chart: { chartType: 'donut' } },
          },
        });
        expect(viewRes.statusCode).toBe(201);
        expect(CollectionViewSchema.parse(viewRes.json()).type).toBe('chart');
      }
    });

    it('supports Public & Internal Form Views with validation, zero-leak metadata, row creation, and public rate limiting', async () => {
      const publicSlug = `pub-intake-${createUuidV7().slice(-6)}`;
      const internalSlug = `int-intake-${createUuidV7().slice(-6)}`;

      const colDetailRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}?workspace_id=${workspaceId}`,
      });
      const colDetail = CollectionDetailSchema.parse(colDetailRes.json());
      const titlePropId = colDetail.properties.find((p) => p.is_primary)!.id;

      // Create Public Form View exposing Title (required), Category (required), Amount, Approved, Closed Date (NOT Internal Secret)
      const pubViewRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        payload: {
          workspace_id: workspaceId,
          name: 'Public Deal Intake',
          type: 'form',
          view_settings: {
            form: {
              title: 'Submit a Deal',
              description: 'Public intake form',
              confirmation_message: 'Deal received by Yesson!',
              is_public: true,
              accept_responses: true,
              share_slug: publicSlug,
              questions: [
                {
                  id: 'q-title',
                  property_id: titlePropId,
                  label: 'Deal Name',
                  help_text: 'Short name',
                  required: true,
                  order: 0,
                },
                {
                  id: 'q-cat',
                  property_id: categoryPropId,
                  label: 'Team',
                  help_text: '',
                  required: true,
                  order: 1,
                },
                {
                  id: 'q-amt',
                  property_id: amountPropId,
                  label: 'Deal Size',
                  help_text: 'USD',
                  required: false,
                  order: 2,
                },
                {
                  id: 'q-date',
                  property_id: datePropId,
                  label: 'Target Close',
                  help_text: '',
                  required: false,
                  order: 3,
                },
                {
                  id: 'q-ok',
                  property_id: approvedPropId,
                  label: 'Pre-approved',
                  help_text: '',
                  required: false,
                  order: 4,
                },
              ],
            },
          },
        },
      });
      expect(pubViewRes.statusCode).toBe(201);
      const pubView = CollectionViewSchema.parse(pubViewRes.json());

      // 1. Public metadata endpoint exposes ONLY configured questions (no rows, no unexposed Internal Secret prop)
      const metaRes = await app.inject({
        method: 'GET',
        url: `/api/forms/${publicSlug}`,
      });
      expect(metaRes.statusCode).toBe(200);
      const meta = PublicFormMetaResponseSchema.parse(metaRes.json());
      expect(meta.title).toBe('Submit a Deal');
      expect(meta.questions.map((q) => q.property_id)).not.toContain(secretNotesPropId);
      expect(meta.questions.find((q) => q.property_id === categoryPropId)?.options?.length).toBe(2);

      // 2. Missing required field fails with 400
      const missingReqRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${publicSlug}/submit`,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          answers: {
            [titlePropId]: 'Incomplete Deal',
          },
        },
      });
      expect(missingReqRes.statusCode).toBe(400);

      // 3. Valid submission creates a real database row and strips unexposed properties
      const validSubmitRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${publicSlug}/submit`,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          answers: {
            [titlePropId]: 'Form Submitted Deal',
            [categoryPropId]: catEngId,
            [amountPropId]: 999,
            [datePropId]: { start: '2026-06-01' },
            [approvedPropId]: true,
            // Attempt to inject unexposed property: must be ignored!
            [secretNotesPropId]: 'INJECTED_SECRET',
          },
        },
      });
      expect(validSubmitRes.statusCode).toBe(201);
      const submitted = FormSubmitResponseSchema.parse(validSubmitRes.json());
      expect(submitted.confirmation_message).toBe('Deal received by Yesson!');

      // Verify created row in DB has validated values & zero injected secret
      const rowRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${collectionId}/rows/${submitted.row_id}?workspace_id=${workspaceId}`,
      });
      expect(rowRes.statusCode).toBe(200);
      const row = DatabaseRowSchema.parse(rowRes.json());
      expect(row.title).toBe('Form Submitted Deal');
      expect(row.properties[categoryPropId]).toBe(catEngId);
      expect(row.properties[amountPropId]).toBe(999);
      expect(row.properties[approvedPropId]).toBe(true);
      expect(row.properties[secretNotesPropId]).toBeUndefined();

      // 4. Public rate limit (maxRequests = 3 per IP per window; already used 2 on 203.0.113.10)
      const thirdRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${publicSlug}/submit`,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          answers: { [titlePropId]: 'Third Hit', [categoryPropId]: catSalesId },
        },
      });
      expect(thirdRes.statusCode).toBe(201);

      const fourthRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${publicSlug}/submit`,
        headers: { 'x-forwarded-for': '203.0.113.10' },
        payload: {
          answers: { [titlePropId]: 'Rate Limited Hit', [categoryPropId]: catSalesId },
        },
      });
      expect(fourthRes.statusCode).toBe(429);
      expect(fourthRes.headers['retry-after']).toBeTruthy();

      // 5. Internal form rejects anonymous access with 403
      const intViewRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${collectionId}/views`,
        payload: {
          workspace_id: workspaceId,
          name: 'Internal Form',
          type: 'form',
          view_settings: {
            form: {
              title: 'Internal Only',
              is_public: false,
              accept_responses: true,
              share_slug: internalSlug,
              questions: [
                { id: 'q-t', property_id: titlePropId, label: 'Title', required: true, order: 0 },
              ],
            },
          },
        },
      });
      expect(intViewRes.statusCode).toBe(201);

      const anonMetaRes = await app.inject({
        method: 'GET',
        url: `/api/forms/${internalSlug}`,
      });
      expect(anonMetaRes.statusCode).toBe(403);

      // 6. Closed form rejects submission with 403
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${collectionId}/views/${pubView.id}`,
        payload: {
          workspace_id: workspaceId,
          view_settings: {
            form: {
              title: 'Submit a Deal',
              is_public: true,
              accept_responses: false,
              share_slug: publicSlug,
            },
          },
        },
      });
      const closedRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${publicSlug}/submit`,
        headers: { 'x-forwarded-for': '203.0.113.99' },
        payload: { answers: { [titlePropId]: 'After Close' } },
      });
      expect(closedRes.statusCode).toBe(403);
    });
  },
);
