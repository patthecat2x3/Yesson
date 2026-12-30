import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createUuidV7,
  escapeCsvCell,
  formatPageRoomName,
  sanitizeCsvFormulaCell,
} from '@yesson/contracts';
import { evaluateFormula } from '@yesson/formula';
import {
  McpHttpRateLimiter,
  YessonPublicApiClient,
  createHttpMcpServer,
  createYessonMcpServer,
} from '@yesson/mcp';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { AnalyticsService } from './modules/analytics/service.js';
import { PublicFormRateLimiter } from './modules/databases/forms.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { PermissionsService } from './modules/permissions/service.js';
import { toNotionErrorEnvelope } from './modules/public_api/errors.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import {
  authenticateHocuspocusRoom,
  createPostgresPersistenceExtension,
  createRealtimeServer,
  createWsUpgradeRateLimitExtension,
  resolveWsClientIp,
  revokeHocuspocusConnections,
  validateWsOrigin,
} from './realtime/hocuspocus.js';
import { YjsPersistenceService } from './realtime/yjs-persistence.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-ms20a-03-security-bugs-test-secret-32bytes-min';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

describe('MS-20A P-M20A-03: Security Regression Suite (BUG-035, BUG-039, BUG-040)', () => {
  let db: Kysely<Database>;
  let tmpBlobDir: string;
  let authAdapter: BetterAuthAdapter;
  let securityPolicyService: SecurityPolicyService;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;
  let app: FastifyInstance;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let owner: { id: string; email: string; cookie: string };
  let member: { id: string; email: string; cookie: string };
  let guest: { id: string; email: string; cookie: string };
  let adminB: { id: string; email: string; cookie: string };
  let wsId: string;

  async function signUp(tag: string, name: string) {
    const email = `m20a03-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@yesson.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongPassword123!', name },
    });
    expect(res.statusCode, res.body).toBe(201);
    const body = res.json() as { user: { id: string; email: string } };
    createdUserIds.push(body.user.id);
    return {
      id: body.user.id,
      email: body.user.email,
      cookie: extractCookieHeader(res.headers['set-cookie']),
    };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-m20a03-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://127.0.0.1:3001',
    });
    securityPolicyService = new SecurityPolicyService(db);
    identityService = new IdentityService(db, securityPolicyService);
    permissionsService = new PermissionsService(db, identityService, securityPolicyService);

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        requireAuth: true,
        trustProxy: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      publicFormRateLimit: { maxRequests: 2, windowMs: 60_000 },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await app.ready();

    owner = await signUp('owner', 'Owner A');
    member = await signUp('member', 'Member A');
    guest = await signUp('guest', 'Guest A');
    adminB = await signUp('admin-b', 'Admin B');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { cookie: owner.cookie },
      payload: { name: 'MS20A-03 Security WS', slug: `m20a03-ws-${createUuidV7().slice(-8)}` },
    });
    expect(wsRes.statusCode, wsRes.body).toBe(201);
    wsId = (wsRes.json() as { id: string }).id;
    createdWorkspaceIds.push(wsId);

    for (const [uid, role] of [
      [member.id, 'member'],
      [guest.id, 'guest'],
      [adminB.id, 'workspace_owner'],
    ] as const) {
      const mRes = await app.inject({
        method: 'POST',
        url: `/api/workspaces/${wsId}/members`,
        headers: { cookie: owner.cookie },
        payload: { user_id: uid, role },
      });
      expect(mRes.statusCode, mRes.body).toBe(201);
    }
  });

  afterAll(async () => {
    await app?.close();
    for (const id of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', id)
        .execute()
        .catch(() => {});
    }
    for (const uid of createdUserIds) {
      await db
        .deleteFrom('user')
        .where('id', '=', uid)
        .execute()
        .catch(() => {});
    }
    await db?.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true }).catch(() => {});
  });

  // =========================================================================
  // BUG-035: Databases, Publish Row ACLs, Formula ReDoS, Forms & CSV Injection
  // =========================================================================

  it('BUG-035a: Enforces row & relation target ACLs across CSV export, aggregations, formulas, updateRow, 2-way relations, and dependency auto-shift', async () => {
    // 1. Create a private target database (restricted to owner only)
    const privDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Private Target DB' },
    });
    expect(privDbRes.statusCode, privDbRes.body).toBe(201);
    const privDb = privDbRes.json() as { id: string; block_id: string };

    await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${privDb.block_id}/restrict-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, restrict_access: true },
    });

    const privTargetRowRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${privDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'SECRET_TARGET_ROW_TITLE_99' },
    });
    expect(privTargetRowRes.statusCode).toBe(201);
    const privTargetRowId = (privTargetRowRes.json() as { id: string }).id;

    // 2. Create a shared database accessible to member
    const amtPropId = createUuidV7();
    const relPropId = createUuidV7();
    const datePropId = createUuidV7();
    const sharedDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        title: 'Shared Operations DB',
        properties: [
          { id: amtPropId, name: 'Amount', type: 'number', config: {} },
          { id: datePropId, name: 'Schedule', type: 'date', config: {} },
          {
            id: relPropId,
            name: 'Links',
            type: 'relation',
            config: { target_collection_id: privDb.id, is_two_way: false },
          },
        ],
      },
    });
    expect(sharedDbRes.statusCode, sharedDbRes.body).toBe(201);
    const sharedDb = sharedDbRes.json() as { id: string; block_id: string };

    // Add formula referencing the relation target titles
    const formulaRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/properties`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        name: 'LinkedNames',
        type: 'formula',
        config: { expression: 'prop("Links").map(current.prop("Name")).join(", ")' },
      },
    });
    expect(formulaRes.statusCode, formulaRes.body).toBe(201);
    const formulaPropId = (formulaRes.json() as { id: string }).id;

    // Create Row 1 (public to member, linked to SECRET_TARGET_ROW_TITLE_99, with formula-injection title)
    const row1Res = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        title: '=CMD|"/C calc"!A0',
        properties: {
          [amtPropId]: 100,
          [datePropId]: { start: '2026-06-01', end: '2026-06-03' },
          [relPropId]: [privTargetRowId],
        },
      },
    });
    expect(row1Res.statusCode, row1Res.body).toBe(201);
    const row1Id = (row1Res.json() as { id: string }).id;

    // Create Row 2 (RESTRICTED to owner only)
    const row2Res = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        title: 'RESTRICTED_ROW_SECRET_42',
        properties: {
          [amtPropId]: 9000,
          [datePropId]: { start: '2026-06-04', end: '2026-06-05' },
        },
      },
    });
    expect(row2Res.statusCode).toBe(201);
    const row2Id = (row2Res.json() as { id: string }).id;
    await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${row2Id}/restrict-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, restrict_access: true },
    });

    // Create Row 3 (LOCKED downstream row) and Row 4 (unlocked editable downstream row)
    const row3Res = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        title: 'Locked Downstream Row',
        properties: {
          [amtPropId]: 50,
          [datePropId]: { start: '2026-06-04', end: '2026-06-05' },
        },
      },
    });
    const row3Id = (row3Res.json() as { id: string }).id;
    await app.inject({
      method: 'PATCH',
      url: `/api/databases/${sharedDb.id}/rows/${row3Id}`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, is_locked: true },
    });

    const row4Res = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        title: 'Unlocked Downstream Row',
        properties: {
          [amtPropId]: 25,
          [datePropId]: { start: '2026-06-04', end: '2026-06-05' },
        },
      },
    });
    const row4Id = (row4Res.json() as { id: string }).id;

    // 3. CSV export as member MUST omit restricted Row 2, omit SECRET_TARGET_ROW_TITLE_99, and neutralize '=CMD...'
    const csvRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/export/csv`,
      headers: { cookie: member.cookie },
      payload: { workspace_id: wsId, scope: 'full' },
    });
    expect(csvRes.statusCode, csvRes.body).toBe(200);
    expect(csvRes.body).not.toContain('RESTRICTED_ROW_SECRET_42');
    expect(csvRes.body).not.toContain('SECRET_TARGET_ROW_TITLE_99');
    expect(csvRes.body).toContain("'=CMD|");

    // Direct CSV sanitizer unit check for =, +, -, @
    expect(sanitizeCsvFormulaCell('=1+1')).toBe("'=1+1");
    expect(sanitizeCsvFormulaCell('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(sanitizeCsvFormulaCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvFormulaCell('@SUM(1,2)')).toBe("'@SUM(1,2)");
    expect(sanitizeCsvFormulaCell('-42.5')).toBe('-42.5');
    expect(escapeCsvCell('=1+1,2')).toBe(`"'=1+1,2"`);

    // 4. Aggregations & Formulas on query MUST exclude restricted Row 2 (9000) & private relation target
    const queryRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/query`,
      headers: { cookie: member.cookie },
      payload: {
        workspace_id: wsId,
        aggregations: {
          [amtPropId]: 'sum',
          Name: 'count_all',
        },
      },
    });
    expect(queryRes.statusCode, queryRes.body).toBe(200);
    const queryBody = queryRes.json() as {
      results: Array<{ id: string; properties: Record<string, unknown> }>;
      aggregations: Record<string, unknown>;
    };
    expect(queryBody.aggregations[amtPropId]).toBe(175); // 100 + 50 + 25 (excludes 9000!)
    expect(queryBody.aggregations['Name']).toBe(3); // excludes restricted Row 2!
    const qRow1 = queryBody.results.find((r) => r.id === row1Id)!;
    expect(String(qRow1.properties[formulaPropId] ?? '')).not.toContain(
      'SECRET_TARGET_ROW_TITLE_99',
    );
    expect(qRow1.properties[relPropId]).toEqual([]);

    // 5. Cross-collection 2-way relation creation MUST reject when caller lacks `edit` on target collection
    const twoWayAttempt = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/properties`,
      headers: { cookie: member.cookie },
      payload: {
        workspace_id: wsId,
        name: 'IllegalTwoWay',
        type: 'relation',
        config: {
          target_collection_id: privDb.id,
          is_two_way: true,
          reverse_property_name: 'InjectedReverseCol',
        },
      },
    });
    expect([403, 404]).toContain(twoWayAttempt.statusCode);
    const privPropsAfter = await db
      .selectFrom('property_def')
      .select(['name'])
      .where('collection_id', '=', privDb.id)
      .execute();
    expect(privPropsAfter.map((p) => p.name)).not.toContain('InjectedReverseCol');

    // 6. Enable dependencies & verify auto-shift NEVER mutates locked Row 3 or restricted Row 2, while shifting Row 4
    const depEnable = await app.inject({
      method: 'POST',
      url: `/api/databases/${sharedDb.id}/dependencies`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        date_property_id: datePropId,
        shift_mode: 'shift_only_when_overlapping',
      },
    });
    expect(depEnable.statusCode, depEnable.body).toBe(200);
    const depCfg = (depEnable.json() as { dependencies_config: { blocking_property_id: string } })
      .dependencies_config;

    // Link Row 1 -> Blocking [Row 2 (restricted), Row 3 (locked), Row 4 (unlocked)]
    const linkBlockingRes = await app.inject({
      method: 'PATCH',
      url: `/api/databases/${sharedDb.id}/rows/${row1Id}`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        properties: { [depCfg.blocking_property_id]: [row2Id, row3Id, row4Id] },
      },
    });
    expect(linkBlockingRes.statusCode, linkBlockingRes.body).toBe(200);

    // Member pushes Row 1's date forward to overlap 2026-06-04..05 -> also check updateRow does NOT leak private formula target
    const shiftRes = await app.inject({
      method: 'PATCH',
      url: `/api/databases/${sharedDb.id}/rows/${row1Id}`,
      headers: { cookie: member.cookie },
      payload: {
        workspace_id: wsId,
        properties: { [datePropId]: { start: '2026-06-06', end: '2026-06-08' } },
      },
    });
    expect(shiftRes.statusCode, shiftRes.body).toBe(200);
    const shiftedRow1 = shiftRes.json() as { properties: Record<string, unknown> };
    expect(String(shiftedRow1.properties[formulaPropId] ?? '')).not.toContain(
      'SECRET_TARGET_ROW_TITLE_99',
    );

    const afterBlocks = await db
      .selectFrom('block')
      .select(['id', 'properties'])
      .where('id', 'in', [row2Id, row3Id, row4Id])
      .execute();
    const byBlockId = new Map(
      afterBlocks.map((b) => [b.id, (b.properties ?? {}) as Record<string, { start?: string }>]),
    );
    expect(byBlockId.get(row2Id)?.[datePropId]?.start).toBe('2026-06-04'); // Restricted Row 2 UNCHANGED
    expect(byBlockId.get(row3Id)?.[datePropId]?.start).toBe('2026-06-04'); // Locked Row 3 UNCHANGED
    expect(byBlockId.get(row4Id)?.[datePropId]?.start).not.toBe('2026-06-04'); // Editable Row 4 SHIFTED
  });

  it('BUG-035b: Enforces Publish embedded DB/row ACLs, guest root duplication block, transactional rich-block-preserving editPublicPageContent, Formula ReDoS AST guard, and form rate-limit bounds', async () => {
    // 1. Private DB in a private teamspace
    const privTsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, name: 'Secret Board TS', visibility: 'private' },
    });
    const privTsId = (privTsRes.json() as { id: string }).id;

    const privColRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, teamspace_id: privTsId, title: 'Private Embedded DB' },
    });
    const privCol = privColRes.json() as { id: string; block_id: string };
    await app.inject({
      method: 'POST',
      url: `/api/databases/${privCol.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'PRIVATE_EMBEDDED_DB_LEAK_77' },
    });

    // 2. Published page with an embedded inlineDatabase pointing to privCol AND an inline DB with 1 restricted row
    const pubPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Public Portal Page' },
    });
    expect(pubPageRes.statusCode, pubPageRes.body).toBe(201);
    const pubPageId = (pubPageRes.json() as { id: string }).id;

    const childDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, parent_id: pubPageId, title: 'Published Child DB' },
    });
    const childDb = childDbRes.json() as {
      id: string;
      block_id: string;
      properties: Array<{ id: string }>;
    };
    const childDbTitlePropId = childDb.properties[0]!.id;

    await app.inject({
      method: 'POST',
      url: `/api/databases/${childDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'PUBLIC_VISIBLE_ROW' },
    });
    const restrictedPubRowRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${childDb.id}/rows`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'RESTRICTED_PUBLISHED_DB_ROW_88' },
    });
    const restrictedPubRowId = (restrictedPubRowRes.json() as { id: string }).id;
    await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${restrictedPubRowId}/restrict-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, restrict_access: true },
    });

    // Seed Yjs doc of pubPageId embedding BOTH privCol (unauthorized) and childDb (authorized) + an imageBlock
    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    const embPriv = new Y.XmlElement('linkedDatabase');
    embPriv.setAttribute('collectionId', privCol.id);
    const embChild = new Y.XmlElement('inlineDatabase');
    embChild.setAttribute('collectionId', childDb.id);
    const imgBlock = new Y.XmlElement('imageBlock');
    imgBlock.setAttribute('src', 'https://example.com/diagram.png');
    frag.insert(0, [embPriv, embChild, imgBlock]);
    const yjsSnapshot = Buffer.from(Y.encodeStateAsUpdate(ydoc));
    ydoc.destroy();
    await db
      .insertInto('yjs_doc')
      .values({
        block_id: pubPageId,
        workspace_id: wsId,
        snapshot: yjsSnapshot,
        state_vector_version: 1,
        updated_at: new Date(),
      })
      .onConflict((oc) => oc.column('block_id').doUpdateSet({ snapshot: yjsSnapshot }))
      .execute();

    const slug = `m20a03-pub-${createUuidV7().slice(-8)}`;
    const publishRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${pubPageId}/publish`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        slug,
        is_published: true,
        include_subpages: true,
        allow_editing: true,
        allow_duplicate_as_template: true,
      },
    });
    expect(publishRes.statusCode, publishRes.body).toBe(200);

    // Fetch unauthenticated public page: MUST include PUBLIC_VISIBLE_ROW, NEVER private DB or restricted row!
    const publicGet = await app.inject({ method: 'GET', url: `/api/public/${slug}` });
    expect(publicGet.statusCode, publicGet.body).toBe(200);
    const publicHtml = (publicGet.json() as { page: { html: string } }).page.html;
    expect(publicHtml).toContain('PUBLIC_VISIBLE_ROW');
    expect(publicHtml).not.toContain('PRIVATE_EMBEDDED_DB_LEAK_77');
    expect(publicHtml).not.toContain('RESTRICTED_PUBLISHED_DB_ROW_88');

    // Guest MUST NOT duplicate public template into workspace root
    const guestDupRes = await app.inject({
      method: 'POST',
      url: `/api/public/${slug}/duplicate`,
      headers: { cookie: guest.cookie },
      payload: { target_workspace_id: wsId },
    });
    expect(guestDupRes.statusCode, guestDupRes.body).toBe(403);

    // editPublicPageContent MUST run transactionally, preserve rich embedded blocks, and record actor_id snapshot
    const editPubRes = await app.inject({
      method: 'PUT',
      url: `/api/public/${slug}/content`,
      headers: { cookie: member.cookie },
      payload: { markdown: '# Updated Heading\nUpdated body line' },
    });
    expect(editPubRes.statusCode, editPubRes.body).toBe(200);
    const editedHtml = (editPubRes.json() as { page: { html: string } }).page.html;
    expect(editedHtml).toContain('Updated Heading');
    expect(editedHtml).toContain('PUBLIC_VISIBLE_ROW'); // inlineDatabase preserved!
    const pubSnaps = await db
      .selectFrom('page_snapshot')
      .select(['actor_id', 'state_vector_version'])
      .where('block_id', '=', pubPageId)
      .orderBy('created_at', 'desc')
      .execute();
    expect(pubSnaps[0]?.actor_id).toBe(member.id);

    // 3. Formula 2.0 ReDoS AST validator rejects nested groups, {m,n}, overlapping alternations, adjacent quantifiers & backrefs
    const redosPayloads = [
      '((a+)+)$',
      '(a{1,5}){1,5}',
      '(a|aa)+',
      '(\\w|\\d)+',
      'a+a+b',
      '(a)\\1+',
      '([a-z]{1,4})+',
    ];
    for (const pat of redosPayloads) {
      const escaped = pat.replace(/\\/g, '\\\\');
      const res = evaluateFormula(`test("aaaaaaaaaaaaaaaaaaaaaaaa!", "${escaped}")`);
      expect(res.error?.code, `Expected EVAL_UNSAFE_REGEX for ${pat}`).toBe('EVAL_UNSAFE_REGEX');
    }
    expect(evaluateFormula('test("order-2026", "^order-\\\\d{4}$")').value).toBe(true);

    // 4. PublicFormRateLimiter maxBuckets eviction & TRUST_PROXY=false X-Forwarded-For spoofing defense
    const boundedLimiter = new PublicFormRateLimiter({
      maxRequests: 5,
      windowMs: 60_000,
      maxBuckets: 15,
    });
    for (let i = 0; i < 40; i += 1) {
      boundedLimiter.check('form-1', `198.51.100.${i}`, 1000 + i);
    }
    expect(boundedLimiter.bucketCount).toBeLessThanOrEqual(15);

    // Create a public form view and verify spoofing X-Forwarded-For with TRUST_PROXY=false still triggers 429 on 3rd submit
    const formSlug = `m20a03-form-${createUuidV7().slice(-6)}`;
    const formViewRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${childDb.id}/views`,
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        name: 'Intake Form',
        type: 'form',
        view_settings: {
          form: {
            share_slug: formSlug,
            is_public: true,
            accept_responses: true,
            title: 'Public Intake',
            questions: [],
          },
        },
      },
    });
    expect(formViewRes.statusCode, formViewRes.body).toBe(201);
    for (let i = 1; i <= 3; i += 1) {
      const subRes = await app.inject({
        method: 'POST',
        url: `/api/forms/${formSlug}/submit`,
        headers: { 'x-forwarded-for': `203.0.113.${i}` },
        payload: { answers: { [childDbTitlePropId]: `Submission ${i}` } },
      });
      if (i <= 2) expect(subRes.statusCode, subRes.body).toBe(201);
      else expect(subRes.statusCode, subRes.body).toBe(429);
    }
  });

  // =========================================================================
  // BUG-039: Hocuspocus Locked-Page Bypass, WS DoS, Revocation & Snapshot Audit
  // =========================================================================

  it('BUG-039: Enforces locked-page readOnly, persistence-before-Redis order, single ACL query, live revocation, actor_id snapshots, deadlock retry, workspace_id check & WS DoS guards', async () => {
    const pageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Locked Realtime Page' },
    });
    expect(pageRes.statusCode, pageRes.body).toBe(201);
    const pageId = (pageRes.json() as { id: string }).id;
    const roomName = formatPageRoomName(wsId, pageId);

    // Lock the page
    const lockRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${pageId}`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, is_locked: true },
    });
    expect(lockRes.statusCode, lockRes.body).toBe(200);

    // 1. authenticateHocuspocusRoom checks block.is_locked -> readOnly=true AND uses 1 evaluate() call (0 can() calls)
    const evalSpy = vi.spyOn(permissionsService, 'evaluate');
    const canSpy = vi.spyOn(permissionsService, 'can');
    const conn = { readOnly: false };
    const ctx = await authenticateHocuspocusRoom(
      permissionsService,
      authAdapter,
      {
        documentName: roomName,
        token: '',
        requestHeaders: { cookie: owner.cookie },
        connection: conn as never,
      },
      { db, requireAuth: true },
    );
    expect(ctx.isLocked).toBe(true);
    expect(ctx.readOnly).toBe(true);
    expect(conn.readOnly).toBe(true);
    expect(evalSpy).toHaveBeenCalledTimes(1);
    expect(canSpy).toHaveBeenCalledTimes(0);
    evalSpy.mockRestore();
    canSpy.mockRestore();

    // 2. createRealtimeServer registers postgresPersistence BEFORE valkeyRedis
    const hpServer = createRealtimeServer({
      db,
      permissionsService,
      authAdapter,
      allowedOrigins: ['https://app.yesson.test'],
      trustProxy: false,
      maxPayloadBytes: 256,
    });
    const extNames = hpServer.configuration.extensions.map((e) => e.extensionName ?? 'redis');
    const aclIdx = extNames.indexOf('yesson-acl-auth');
    const pgIdx = extNames.indexOf('yesson-postgres-persistence');
    expect(aclIdx).toBeGreaterThanOrEqual(0);
    expect(pgIdx).toBeGreaterThan(aclIdx);

    // 3. Live revocation hook disconnects matching user connections immediately
    const closedReasons: Array<{ code?: number; reason?: string }> = [];
    const keptClosed: unknown[] = [];
    const fakeDoc = {
      getConnections: () => [
        {
          context: { workspaceId: wsId, blockId: pageId, actorId: member.id, readOnly: false },
          readOnly: false,
          close: (ev: { code?: number; reason?: string }) => closedReasons.push(ev),
        },
        {
          context: { workspaceId: wsId, blockId: pageId, actorId: owner.id, readOnly: false },
          readOnly: false,
          close: (ev: unknown) => keptClosed.push(ev),
        },
      ],
    };
    hpServer.documents.set(roomName, fakeDoc as never);
    const revokedCount = revokeHocuspocusConnections(hpServer, {
      workspaceId: wsId,
      userId: member.id,
      reason: 'Member removed',
    });
    expect(revokedCount).toBe(1);
    expect(closedReasons).toEqual([{ code: 4403, reason: 'Member removed' }]);
    expect(keptClosed).toHaveLength(0);
    hpServer.documents.delete(roomName);
    await hpServer.destroy();

    // 4. Unlock page & verify onStoreDocument records real actor_id on page_snapshot and event_outbox
    const unlockRes = await app.inject({
      method: 'PATCH',
      url: `/internal/pages/${pageId}`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, is_locked: false },
    });
    expect(unlockRes.statusCode, unlockRes.body).toBe(200);

    const persistence = new YjsPersistenceService(db, { snapshotEveryNVersions: 1 });
    const pgExt = createPostgresPersistenceExtension(persistence);
    const ydoc = new Y.Doc();
    ydoc.getText('content').insert(0, 'Attributed realtime edit');
    const update = Y.encodeStateAsUpdate(ydoc);
    await pgExt.onChange!({
      documentName: roomName,
      update,
      transactionOrigin: 'client-socket',
      context: { actorId: member.id },
    } as never);
    await pgExt.onStoreDocument!({
      documentName: roomName,
      document: ydoc,
      context: {},
    } as never);
    ydoc.destroy();

    const snap = await db
      .selectFrom('page_snapshot')
      .select(['actor_id'])
      .where('block_id', '=', pageId)
      .orderBy('created_at', 'desc')
      .executeTakeFirst();
    expect(snap?.actor_id).toBe(member.id);

    const outbox = await db
      .selectFrom('event_outbox')
      .select(['actor_id'])
      .where('workspace_id', '=', wsId)
      .where('event_type', '=', 'yjs.stored')
      .orderBy('seq', 'desc')
      .executeTakeFirst();
    expect(outbox?.actor_id).toBe(member.id);

    // 5. storeDocument verifies workspace_id (rejects wrong workspaceId with 404)
    await expect(
      persistence.storeDocument(createUuidV7(), pageId, new Uint8Array([0, 0]), {
        actorId: member.id,
      }),
    ).rejects.toThrow(/not found in workspace/i);

    // 6. Deadlock 40P01 retry loop surfaces failure when all retries exhaust (never silently drops)
    let deadlockAttempts = 0;
    const failingPersistence = {
      loadDocument: async () => null,
      appendUpdate: async () => {},
      storeDocument: async () => {
        deadlockAttempts += 1;
        const e = new Error('deadlock detected') as Error & { code: string };
        e.code = '40P01';
        throw e;
      },
    } as unknown as YjsPersistenceService;
    const deadlockExt = createPostgresPersistenceExtension(failingPersistence);
    const emptyDoc = new Y.Doc();
    await expect(
      deadlockExt.onStoreDocument!({
        documentName: roomName,
        document: emptyDoc,
        context: { actorId: member.id },
      } as never),
    ).rejects.toThrow(/deadlock/i);
    expect(deadlockAttempts).toBe(4);
    emptyDoc.destroy();

    // 7. WS Origin validation, TRUST_PROXY IP resolution, maxPayload & per-message rate limit
    expect(validateWsOrigin('https://evil.example', ['https://app.yesson.test']).allowed).toBe(
      false,
    );
    expect(validateWsOrigin('null', ['https://app.yesson.test']).allowed).toBe(false);
    expect(validateWsOrigin('https://app.yesson.test', ['https://app.yesson.test']).allowed).toBe(
      true,
    );

    const fakeReq = {
      headers: { 'x-forwarded-for': '203.0.113.99' },
      socket: { remoteAddress: '10.0.0.5' },
    } as never;
    expect(resolveWsClientIp(fakeReq, false)).toBe('10.0.0.5');
    expect(resolveWsClientIp(fakeReq, true)).toBe('203.0.113.99');

    const wsGuard = createWsUpgradeRateLimitExtension({
      allowedOrigins: ['https://app.yesson.test'],
      maxPayloadBytes: 64,
      messageRateLimit: { maxMessages: 2, windowMs: 10_000 },
    });
    await expect(
      wsGuard.beforeHandleMessage!({
        socketId: 'sock-1',
        update: new Uint8Array(128),
      } as never),
    ).rejects.toThrow(/maxPayloadBytes/i);
    await wsGuard.beforeHandleMessage!({ socketId: 'sock-2', update: new Uint8Array(8) } as never);
    await wsGuard.beforeHandleMessage!({ socketId: 'sock-2', update: new Uint8Array(8) } as never);
    await expect(
      wsGuard.beforeHandleMessage!({ socketId: 'sock-2', update: new Uint8Array(8) } as never),
    ).rejects.toThrow(/Rate limit exceeded/i);
  });

  // =========================================================================
  // BUG-040: Prod 500 Redaction, Duplicate Slug 409, MCP, Public API, RAG, Search & Analytics
  // =========================================================================

  it('BUG-040a: Redacts production 500 messages/paths, maps duplicate workspace slug to 409, hardens MCP pre-auth RL/Valkey pool/getBlockTree/update_blocks', async () => {
    // 1. Duplicate workspace slug -> 409 Conflict (not 500)
    const dupSlug = `m20a03-dup-${createUuidV7().slice(-8)}`;
    const firstWs = await app.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { cookie: owner.cookie },
      payload: { name: 'Dup WS 1', slug: dupSlug },
    });
    expect(firstWs.statusCode).toBe(201);
    createdWorkspaceIds.push((firstWs.json() as { id: string }).id);

    const secondWs = await app.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { cookie: owner.cookie },
      payload: { name: 'Dup WS 2', slug: dupSlug },
    });
    expect(secondWs.statusCode).toBe(409);

    // 2. Production 500 redaction in app.ts AND public_api/errors.ts
    const prevNodeEnv = process.env['NODE_ENV'];
    try {
      process.env['NODE_ENV'] = 'production';
      const notionEnv = toNotionErrorEnvelope(
        new Error(`EPERM: operation not permitted, rename 'D:\\secret\\path\\file.bin'`),
        'req-prod-1',
      );
      expect(notionEnv.status).toBe(500);
      expect(notionEnv.envelope.message).toBe('Internal server error');
      expect(notionEnv.envelope.message).not.toContain('D:\\secret');
    } finally {
      process.env['NODE_ENV'] = prevNodeEnv;
    }

    const prodApp = await buildServer({
      config: {
        nodeEnv: 'production',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    prodApp.get('/__test_boom_500', async () => {
      throw new Error(`EPERM: rename 'C:\\internal\\secret.key'`);
    });
    await prodApp.ready();
    const boomRes = await prodApp.inject({
      method: 'GET',
      url: '/__test_boom_500',
      headers: { cookie: owner.cookie },
    });
    expect(boomRes.statusCode).toBe(500);
    expect(boomRes.json()).toMatchObject({ message: 'Internal server error' });
    expect(boomRes.body).not.toContain('C:\\internal');
    await prodApp.close();

    // 3. MCP Pre-Auth Rate-Limit Bypass Defense: rotating random invalid Bearer tokens still hits 429 by IP
    const mcpServer = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3999',
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: ['http://127.0.0.1'],
      rateLimit: { maxRequests: 2, windowMs: 60_000, valkeyUrl: '' },
    });
    try {
      const r1 = await fetch(mcpServer.mcpUrl, {
        method: 'POST',
        headers: {
          authorization: 'Bearer random-token-1',
          'content-type': 'application/json',
        },
        body: '{}',
      });
      const r2 = await fetch(mcpServer.mcpUrl, {
        method: 'POST',
        headers: {
          authorization: 'Bearer random-token-2',
          'content-type': 'application/json',
        },
        body: '{}',
      });
      const r3 = await fetch(mcpServer.mcpUrl, {
        method: 'POST',
        headers: {
          authorization: 'Bearer random-token-3',
          'content-type': 'application/json',
        },
        body: '{}',
      });
      expect(r1.status).not.toBe(429);
      expect(r2.status).not.toBe(429);
      expect(r3.status).toBe(429);
    } finally {
      await mcpServer.close();
    }

    // 4. MCP Persistent Pooled Valkey Client reuses 1 TCP socket across multiple consume() calls (0 FD exhaustion)
    let acceptedSockets = 0;
    const mockValkey = net.createServer((socket) => {
      acceptedSockets += 1;
      let count = 0;
      socket.on('data', () => {
        count += 1;
        socket.write(`*4\r\n:1\r\n:${count}\r\n:0\r\n:${Date.now() + 60_000}\r\n`);
      });
    });
    await new Promise<void>((resolve) => mockValkey.listen(0, '127.0.0.1', resolve));
    const vkPort = (mockValkey.address() as net.AddressInfo).port;
    const pooledLimiter = new McpHttpRateLimiter({
      maxRequests: 50,
      windowMs: 60_000,
      valkeyUrl: `redis://127.0.0.1:${vkPort}`,
    });
    try {
      for (let i = 0; i < 5; i += 1) {
        const d = await pooledLimiter.consume('client-key-1');
        expect(d.allowed).toBe(true);
        expect(d.backend).toBe('valkey');
      }
      expect(pooledLimiter.valkeyConnectionCount).toBe(1);
      expect(acceptedSockets).toBe(1);
    } finally {
      pooledLimiter.close();
      await new Promise<void>((resolve) => mockValkey.close(() => resolve()));
    }

    // 5. MCP bounded getBlockTree & atomic update_blocks pre-flight + rollback
    const mockClient = new YessonPublicApiClient({
      apiBaseUrl: 'http://127.0.0.1:9',
      token: 'test',
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('/children')) {
          return new Response(
            JSON.stringify({
              object: 'list',
              results: Array.from({ length: 10 }, (_, idx) => ({
                object: 'block',
                id: `child-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                type: 'paragraph',
                has_children: true,
              })),
              has_more: true,
              next_cursor: 'next',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ object: 'error', status: 404 }), { status: 404 });
      },
    });
    const boundedTree = await mockClient.getBlockTree('root-block', 10, { maxNodes: 5 });
    expect(boundedTree.length).toBeLessThanOrEqual(5);

    // Atomic update_blocks: if block #2 fails pre-flight getBlock, block #1 is NEVER updated!
    const writeCalls: string[] = [];
    const atomicClient = new YessonPublicApiClient({
      apiBaseUrl: 'http://127.0.0.1:9',
      token: 'test',
      fetchImpl: async (url, init) => {
        const u = String(url);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && u.endsWith('/blk-1')) {
          return new Response(
            JSON.stringify({
              object: 'block',
              id: 'blk-1',
              type: 'paragraph',
              paragraph: { rich_text: [{ type: 'text', text: { content: 'Original' } }] },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (method === 'GET' && u.endsWith('/blk-missing')) {
          return new Response(
            JSON.stringify({
              object: 'error',
              status: 404,
              code: 'object_not_found',
              message: 'Not found',
            }),
            { status: 404, headers: { 'content-type': 'application/json' } },
          );
        }
        writeCalls.push(`${method} ${u}`);
        return new Response(JSON.stringify({ object: 'block', id: 'blk-1', type: 'paragraph' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    const mcpInst = createYessonMcpServer(atomicClient);
    const [clientT, serverT] = InMemoryTransport.createLinkedPair();
    await mcpInst.connect(serverT);
    const mcpClient = new Client({ name: 'test-client', version: '1.0.0' });
    await mcpClient.connect(clientT);
    const toolRes = await mcpClient.callTool({
      name: 'update_blocks',
      arguments: {
        edits: [
          { block_id: 'blk-1', text: 'Should not commit' },
          { block_id: 'blk-missing', text: 'Will fail pre-flight' },
        ],
      },
    });
    expect(toolRes.isError).toBe(true);
    expect(writeCalls).toHaveLength(0);
    await mcpClient.close();
    await mcpInst.close();
  });

  it('BUG-040b: Fixes Public API existence oracle, OAuth root self-grant, URIError 400, Yjs concurrent race, RAG read_retrieval + audit, Search FTS private-match oracle & Analytics private-teamspace ACL', async () => {
    const connPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Connected API Page' },
    });
    expect(connPageRes.statusCode, connPageRes.body).toBe(201);
    const connPageId = (connPageRes.json() as { id: string }).id;

    const unconnPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'Unconnected API Page' },
    });
    expect(unconnPageRes.statusCode, unconnPageRes.body).toBe(201);
    const unconnPageId = (unconnPageRes.json() as { id: string }).id;

    // 1. Bot with read_content: false gets uniform 403 on BOTH connected & unconnected IDs (zero 404/403 oracle)
    const noReadBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        name: 'No-Read Bot',
        kind: 'internal',
        capabilities: {
          read_content: false,
          insert_content: true,
          update_content: false,
          read_comments: false,
          insert_comments: false,
          read_retrieval: false,
          read_user_info: 'none',
        },
      },
    });
    const noReadBot = noReadBotRes.json() as { secret: string; integration: { id: string } };
    await app.inject({
      method: 'POST',
      url: `/api/pages/${connPageId}/connections`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, integration_app_id: noReadBot.integration.id },
    });

    const getConn = await app.inject({
      method: 'GET',
      url: `/v1/pages/${connPageId}`,
      headers: { authorization: `Bearer ${noReadBot.secret}`, 'notion-version': '2026-12-01' },
    });
    const getUnconn = await app.inject({
      method: 'GET',
      url: `/v1/pages/${unconnPageId}`,
      headers: { authorization: `Bearer ${noReadBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(getConn.statusCode).toBe(403);
    expect(getUnconn.statusCode).toBe(403);

    // 2. RAG /rag/retrieve strictly requires read_retrieval (rejects bot with read_content=true, read_retrieval=false & audits denial)
    const noRetrievalBotRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        name: 'No-Retrieval Bot',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: false,
          insert_comments: false,
          read_retrieval: false,
          read_user_info: 'none',
        },
      },
    });
    const noRetBot = noRetrievalBotRes.json() as { secret: string; integration: { id: string } };
    const ragDeniedRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/rag/retrieve`,
      headers: { authorization: `Bearer ${noRetBot.secret}` },
      payload: { query: 'test' },
    });
    expect(ragDeniedRes.statusCode).toBe(403);
    const deniedAudit = await db
      .selectFrom('event_outbox')
      .select(['event_type'])
      .where('workspace_id', '=', wsId)
      .where('event_type', '=', 'retrieval.access_denied')
      .executeTakeFirst();
    expect(deniedAudit?.event_type).toBe('retrieval.access_denied');

    // Authorized session RAG retrieve records `rag.retrieve` audit event
    const ragOkRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${wsId}/rag/retrieve`,
      headers: { cookie: owner.cookie },
      payload: { query: 'Connected API Page' },
    });
    expect(ragOkRes.statusCode).toBe(200);
    const ragAudit = await db
      .selectFrom('event_outbox')
      .select(['event_type'])
      .where('workspace_id', '=', wsId)
      .where('event_type', '=', 'rag.retrieve')
      .executeTakeFirst();
    expect(ragAudit?.event_type).toBe('rag.retrieve');

    // 3. Malformed percent-encoding on /v1/pages/:id/properties/:property_id returns 400 (not 500)
    await app.inject({
      method: 'POST',
      url: `/api/pages/${connPageId}/connections`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, integration_app_id: noRetBot.integration.id },
    });
    const badUriRes = await app.inject({
      method: 'GET',
      url: `/v1/pages/${connPageId}/properties/%E0%A4%A`,
      headers: { authorization: `Bearer ${noRetBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(badUriRes.statusCode).toBe(400);

    // 4. External OAuth token MUST NOT create or move pages to workspace root (403 restricted_resource)
    const oauthAppRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        name: 'Scoped OAuth App',
        kind: 'public_oauth',
        redirect_uris: ['https://oauth.example.com/cb'],
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: false,
          insert_comments: false,
          read_retrieval: true,
          read_user_info: 'none',
        },
      },
    });
    const oauthAppJson = oauthAppRes.json() as {
      integration: { oauth_client: { client_id: string } };
      client_secret: string;
    };
    const oauthClientId = oauthAppJson.integration.oauth_client.client_id;
    const oauthClientSecret = oauthAppJson.client_secret;

    const codeVerifier = 'a'.repeat(43);
    const cryptoMod = await import('node:crypto');
    const codeChallenge = cryptoMod.createHash('sha256').update(codeVerifier).digest('base64url');
    const authzRes = await app.inject({
      method: 'POST',
      url: '/oauth/authorize',
      headers: { cookie: owner.cookie },
      payload: {
        workspace_id: wsId,
        client_id: oauthClientId,
        redirect_uri: 'https://oauth.example.com/cb',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        response_type: 'code',
        scope: 'read_content insert_content update_content',
        selected_page_ids: [connPageId],
      },
    });
    expect(authzRes.statusCode, authzRes.body).toBe(200);
    const authCode = (authzRes.json() as { code: string }).code;

    const tokRes = await app.inject({
      method: 'POST',
      url: '/oauth/token',
      payload: {
        grant_type: 'authorization_code',
        code: authCode,
        redirect_uri: 'https://oauth.example.com/cb',
        client_id: oauthClientId,
        client_secret: oauthClientSecret,
        code_verifier: codeVerifier,
      },
    });
    expect(tokRes.statusCode, tokRes.body).toBe(200);
    const oauthAccessToken = (tokRes.json() as { access_token: string }).access_token;

    const rootCreateRes = await app.inject({
      method: 'POST',
      url: '/v1/pages',
      headers: { authorization: `Bearer ${oauthAccessToken}`, 'notion-version': '2026-12-01' },
      payload: {
        parent: { workspace: true },
        properties: { title: { title: [{ type: 'text', text: { content: 'Illegal Root' } }] } },
      },
    });
    expect(rootCreateRes.statusCode).toBe(403);

    const rootMoveRes = await app.inject({
      method: 'POST',
      url: `/v1/pages/${connPageId}/move`,
      headers: { authorization: `Bearer ${oauthAccessToken}`, 'notion-version': '2026-12-01' },
      payload: { parent: { workspace: true } },
    });
    expect(rootMoveRes.statusCode).toBe(403);

    // 5. Concurrent /v1/blocks/:id/children appends MUST NOT lose updates (advisory-locked Yjs writes)
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        app.inject({
          method: 'PATCH',
          url: `/v1/blocks/${connPageId}/children`,
          headers: { authorization: `Bearer ${noRetBot.secret}`, 'notion-version': '2026-12-01' },
          payload: {
            children: [
              {
                type: 'paragraph',
                paragraph: {
                  rich_text: [{ type: 'text', text: { content: `CONCURRENT_LINE_${i}` } }],
                },
              },
            ],
          },
        }),
      ),
    );
    const childrenAfter = await app.inject({
      method: 'GET',
      url: `/v1/blocks/${connPageId}/children`,
      headers: { authorization: `Bearer ${noRetBot.secret}`, 'notion-version': '2026-12-01' },
    });
    expect(childrenAfter.statusCode).toBe(200);
    for (let i = 0; i < 5; i += 1) {
      expect(childrenAfter.body).toContain(`CONCURRENT_LINE_${i}`);
    }

    // 6. Search FTS private-match oracle elimination:
    // A private page matching "ZirconiumExact" MUST NOT suppress fuzzy fallback matching readable "ZirconiumExacx"
    const privSearchPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'ZirconiumExact Secret Doc' },
    });
    expect(privSearchPageRes.statusCode, privSearchPageRes.body).toBe(201);
    const privSearchPageId = (privSearchPageRes.json() as { id: string }).id;
    await app.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${privSearchPageId}/restrict-access`,
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, restrict_access: true },
    });
    const pubSearchPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, title: 'ZirconiumExacx Public Doc' },
    });
    expect(pubSearchPageRes.statusCode, pubSearchPageRes.body).toBe(201);

    const searchRes = await app.inject({
      method: 'POST',
      url: '/internal/search',
      headers: { cookie: member.cookie },
      payload: { workspace_id: wsId, query: 'ZirconiumExact', fuzzy: true },
    });
    expect(searchRes.statusCode, searchRes.body).toBe(200);
    const searchJson = searchRes.json() as {
      used_fuzzy_fallback: boolean;
      items: Array<{ title: string }>;
    };
    expect(searchJson.used_fuzzy_fallback).toBe(true);
    expect(searchJson.items.some((i) => i.title.includes('ZirconiumExacx'))).toBe(true);
    expect(searchJson.items.some((i) => i.title.includes('ZirconiumExact Secret'))).toBe(false);

    // 7. Analytics private-teamspace ACL scoping: adminB (not in owner's private teamspace) sees 0 edits/contributors from it
    const execTsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, name: 'Boardroom Private TS', visibility: 'private' },
    });
    const execTsId = (execTsRes.json() as { id: string }).id;
    const execPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: owner.cookie },
      payload: { workspace_id: wsId, teamspace_id: execTsId, title: 'M&A Confidential' },
    });
    expect(execPageRes.statusCode, execPageRes.body).toBe(201);
    const execPageId = (execPageRes.json() as { id: string }).id;

    // Seed edit activity exclusively on the private teamspace page by a distinct user (guest.id)
    const now = new Date();
    await db
      .insertInto('page_activity')
      .values({
        id: createUuidV7(),
        workspace_id: wsId,
        page_id: execPageId,
        actor_id: guest.id,
        category: 'edit',
        event_type: 'page.updated',
        summary: 'Confidential edit',
        metadata: JSON.stringify({}),
        created_at: now,
      })
      .execute();

    const analyticsService = new AnalyticsService(
      db,
      permissionsService,
      securityPolicyService,
      TEST_AUTH_SECRET,
    );
    const ownerAnalytics = await analyticsService.getWorkspaceAnalytics(wsId, owner.id, 7, now);
    const adminBAnalytics = await analyticsService.getWorkspaceAnalytics(wsId, adminB.id, 7, now);
    const ownerEdits = ownerAnalytics.daily_trend.reduce((acc, d) => acc + d.edits, 0);
    const adminBEdits = adminBAnalytics.daily_trend.reduce((acc, d) => acc + d.edits, 0);
    expect(ownerEdits).toBeGreaterThan(adminBEdits);
    expect(ownerAnalytics.active_contributors).toBeGreaterThan(adminBAnalytics.active_contributors);
  });
});
