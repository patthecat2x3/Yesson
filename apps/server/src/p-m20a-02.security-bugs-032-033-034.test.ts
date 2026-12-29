import http from 'node:http';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BlobAssetSchema, createUuidV7 } from '@yesson/contracts';
import { createBlobStore, hashBytesSha256 } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { sendSignedWebhook } from './modules/automation/webhook.js';
import { IdentityService } from './modules/identity/service.js';
import { isPrivateOrReservedIp, pinnedHttpFetch } from './modules/media/ssrf.js';
import { unfurlUrl } from './modules/media/unfurl.js';
import { ExportMirrorService } from './modules/portability/export-mirror.js';
import { ExportMirrorScheduler } from './modules/portability/export-mirror-scheduler.js';
import { buildYDocFromHtml, decodeHtmlEntities } from './modules/portability/html-importer.js';
import { buildRichYDocFromMarkdown } from './modules/portability/markdown-vault-importer.js';
import { NotionApiClient } from './modules/portability/notion-client.js';
import { PortabilityImportService } from './modules/portability/notion-importer.js';
import { runNotionZipImport } from './modules/portability/notion-zip-importer.js';
import { parseYamlFrontmatter } from './modules/portability/yaml-frontmatter.js';
import { appendNotionBlocksToYjs } from './modules/portability/yjs-builder.js';
import { renderPrintHtmlDocument, safeHref } from './modules/portability/yjs-html-renderer.js';
import {
  buildZipBuffer,
  readZipEntries,
  readZipEntriesStream,
} from './modules/portability/zip-reader.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import { TeamspacesService } from './modules/teamspaces/service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-pm20a-02-security-regressions-secret-32bytes-min';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

const MINIMAL_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
  'ascii',
);

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

interface TestActor {
  id: string;
  email: string;
  cookie: string;
}

describe('P-M20A-02: Security Regression Suite for BUG-032 (Route ACLs), BUG-033 (Portability) & BUG-034 (Media/Storage)', () => {
  let db: Kysely<Database>;
  let tmpDir: string;
  let tmpBlobDir: string;
  let configuredMirrorDir: string;
  let strictApp: FastifyInstance;
  let mirrorEnabledApp: FastifyInstance;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let ownerA: TestActor;
  let memberA: TestActor;
  let guestA: TestActor;
  let outsiderB: TestActor;

  let wsAId: string;
  let wsBId: string;
  let restrictedPageAId: string;
  let sharedPageBId: string;
  let integrationAId: string;
  let webhookAId: string;
  let deliveryAId: string;
  let ownerReminderId: string;
  let ownerNotifId: string;
  let privateFormSlug: string;

  async function signUp(tag: string): Promise<TestActor> {
    const email = `m20a02-${tag}-${createUuidV7().slice(-8)}@m20a02.test`;
    const res = await strictApp.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: { email, password: 'StrongPassword123!', name: `User ${tag}` },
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
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-pm20a-02-'));
    tmpBlobDir = path.join(tmpDir, 'blobs');
    configuredMirrorDir = path.join(tmpDir, 'configured-mirror');
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    strictApp = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        nodeEnv: 'test',
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        enableHocuspocus: false,
        enablePgBoss: false,
        csrfRequireDoubleSubmit: false,
      },
      blobStore,
      maxUploadBytes: 3 * 1024 * 1024, // 3 MiB cap for bounded upload test while allowing multi-MB text/plain streaming test
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
      enableRagBackfillWorker: false,
      outboundWebhookOptions: {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
      },
      webhookOptions: {
        resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
      },
    });

    mirrorEnabledApp = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        nodeEnv: 'test',
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        exportMirrorOutDir: configuredMirrorDir,
        enableHocuspocus: false,
        enablePgBoss: false,
        csrfRequireDoubleSubmit: false,
      },
      blobStore,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
      enableRagBackfillWorker: false,
    });

    ownerA = await signUp('ownerA');
    memberA = await signUp('memberA');
    guestA = await signUp('guestA');
    outsiderB = await signUp('outsiderB');

    // Create Workspace A (ownerA) and Workspace B (outsiderB)
    const wsARes = await strictApp.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { cookie: ownerA.cookie },
      payload: { name: 'Workspace A (M20A-02)', slug: `ws-a-${createUuidV7().slice(-8)}` },
    });
    expect(wsARes.statusCode, wsARes.body).toBe(201);
    wsAId = (wsARes.json() as { id: string }).id;
    createdWorkspaceIds.push(wsAId);

    const wsBRes = await strictApp.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { cookie: outsiderB.cookie },
      payload: { name: 'Workspace B (M20A-02)', slug: `ws-b-${createUuidV7().slice(-8)}` },
    });
    expect(wsBRes.statusCode, wsBRes.body).toBe(201);
    wsBId = (wsBRes.json() as { id: string }).id;
    createdWorkspaceIds.push(wsBId);

    // Enroll memberA (member) and guestA (guest) in Workspace A
    for (const [uid, role] of [
      [memberA.id, 'member'],
      [guestA.id, 'guest'],
    ] as const) {
      const mRes = await strictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/members`,
        headers: { cookie: ownerA.cookie },
        payload: { user_id: uid, role },
      });
      expect(mRes.statusCode, mRes.body).toBe(201);
    }

    // Create Restricted Page A (ownerA only) and Shared Page B (ownerA + memberA + guestA edit_content)
    const pageARes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Restricted Admin Page A' },
    });
    expect(pageARes.statusCode, pageARes.body).toBe(201);
    restrictedPageAId = (pageARes.json() as { id: string }).id;

    await db
      .updateTable('block')
      .set({ restrict_access: true })
      .where('id', '=', restrictedPageAId)
      .execute();
    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsAId,
        block_id: restrictedPageAId,
        subject_type: 'user',
        subject_id: ownerA.id,
        level: 'full_access',
        created_by: ownerA.id,
      })
      .execute();

    const pageBRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Shared Page B' },
    });
    expect(pageBRes.statusCode, pageBRes.body).toBe(201);
    sharedPageBId = (pageBRes.json() as { id: string }).id;

    await db
      .insertInto('permission_rule')
      .values([
        {
          id: createUuidV7(),
          workspace_id: wsAId,
          block_id: sharedPageBId,
          subject_type: 'workspace',
          subject_id: null,
          level: 'full_access',
          created_by: ownerA.id,
        },
        {
          id: createUuidV7(),
          workspace_id: wsAId,
          block_id: sharedPageBId,
          subject_type: 'guest',
          subject_id: guestA.id,
          level: 'can_edit_content',
          created_by: ownerA.id,
        },
      ])
      .execute();

    // Create Integration + Webhook + Delivery in Workspace A
    const intRes = await strictApp.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, name: 'M20A-02 Webhook App', kind: 'internal' },
    });
    expect(intRes.statusCode, intRes.body).toBe(201);
    integrationAId = (intRes.json() as { integration: { id: string } }).integration.id;

    const whRes = await strictApp.inject({
      method: 'POST',
      url: `/api/integrations/${integrationAId}/webhooks`,
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        url: 'https://hooks.example.com/yesson-m20a02',
        events: ['page.created'],
        description: 'Primary admin webhook',
      },
    });
    expect(whRes.statusCode, whRes.body).toBe(201);
    webhookAId = (whRes.json() as { subscription: { id: string } }).subscription.id;

    deliveryAId = createUuidV7();
    await db
      .insertInto('webhook_delivery')
      .values({
        id: deliveryAId,
        workspace_id: wsAId,
        subscription_id: webhookAId,
        integration_app_id: integrationAId,
        event_seq: '1',
        event_type: 'page.created',
        entity_id: sharedPageBId,
        payload: JSON.stringify({ test: true }),
        status: 'failed',
        attempt_count: 1,
        max_attempts: 3,
        next_attempt_at: new Date(),
      })
      .execute();

    // Create Owner A reminder & inbox notification
    const remRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/reminders',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        user_id: ownerA.id,
        page_id: restrictedPageAId,
        title: 'Owner private reminder',
        remind_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    expect(remRes.statusCode, remRes.body).toBe(201);
    ownerReminderId = (remRes.json() as { id: string }).id;

    const notifRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/inbox',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        user_id: ownerA.id,
        kind: 'mention',
        title: 'Owner secret notification',
        body: 'Confidential',
      },
    });
    expect(notifRes.statusCode, notifRes.body).toBe(201);
    ownerNotifId = (notifRes.json() as { id: string }).id;

    // Create a Database + non-public Form View, then add a public_link read rule to test BUG-032 forms ACL
    const dbRes = await strictApp.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Internal Intake DB' },
    });
    expect(dbRes.statusCode, dbRes.body).toBe(201);
    const dbDetail = dbRes.json() as { id: string; block_id: string };

    privateFormSlug = `priv-form-${createUuidV7().slice(-8)}`;
    const formViewRes = await strictApp.inject({
      method: 'POST',
      url: `/api/databases/${dbDetail.id}/views`,
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        name: 'Members Only Form',
        type: 'form',
        view_settings: {
          form: {
            share_slug: privateFormSlug,
            title: 'Internal Members Form',
            is_public: false,
            accept_responses: true,
          },
        },
      },
    });
    expect(formViewRes.statusCode, formViewRes.body).toBe(201);

    await db
      .insertInto('permission_rule')
      .values({
        id: createUuidV7(),
        workspace_id: wsAId,
        block_id: dbDetail.block_id,
        subject_type: 'public_link',
        subject_id: null,
        level: 'can_view',
        created_by: ownerA.id,
      })
      .execute();
  });

  afterAll(async () => {
    await strictApp?.close();
    await mirrorEnabledApp?.close();
    if (createdWorkspaceIds.length > 0) {
      await db.deleteFrom('workspace').where('id', 'in', createdWorkspaceIds).execute();
    }
    if (createdUserIds.length > 0) {
      await db.deleteFrom('user').where('id', 'in', createdUserIds).execute();
    }
    await db?.destroy();
    if (tmpDir) {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // BUG-032: Webhooks (8), Inbox (9), Notifications (2), Root Creation, Teamspace & Buttons
  // =========================================================================

  it('BUG-032 (1): enforces workspace admin ACLs across all 8 webhook routes against outsiderB, memberA, guestA, and x-public-link', async () => {
    const webhookCalls: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      { method: 'GET', url: `/api/integrations/${integrationAId}/webhooks?workspace_id=${wsAId}` },
      {
        method: 'POST',
        url: `/api/integrations/${integrationAId}/webhooks`,
        payload: {
          workspace_id: wsAId,
          url: 'https://hooks.example.com/evil',
          events: ['page.created'],
        },
      },
      {
        method: 'PATCH',
        url: `/api/integrations/${integrationAId}/webhooks/${webhookAId}`,
        payload: { workspace_id: wsAId, description: 'tampered' },
      },
      {
        method: 'POST',
        url: `/api/integrations/${integrationAId}/webhooks/${webhookAId}/rotate-secret`,
        payload: { workspace_id: wsAId },
      },
      {
        method: 'GET',
        url: `/api/integrations/${integrationAId}/webhooks/${webhookAId}/deliveries?workspace_id=${wsAId}`,
      },
      {
        method: 'POST',
        url: `/api/integrations/${integrationAId}/webhooks/${webhookAId}/deliveries/${deliveryAId}/redeliver`,
        payload: { workspace_id: wsAId },
      },
      {
        method: 'POST',
        url: '/api/webhooks/process',
        payload: { workspace_id: wsAId },
      },
      {
        method: 'DELETE',
        url: `/api/integrations/${integrationAId}/webhooks/${webhookAId}?workspace_id=${wsAId}`,
      },
    ];

    for (const call of webhookCalls) {
      for (const actor of [outsiderB, memberA, guestA]) {
        const res = await strictApp.inject({
          method: call.method,
          url: call.url,
          headers: { cookie: actor.cookie },
          ...(call.payload !== undefined ? { payload: call.payload } : {}),
        });
        expect(
          [401, 403],
          `${call.method} ${call.url} must reject non-admin ${actor.email}, got ${res.statusCode}`,
        ).toContain(res.statusCode);
      }

      const pubRes = await strictApp.inject({
        method: call.method,
        url: call.url,
        headers: { 'x-public-link': 'true' },
        ...(call.payload !== undefined ? { payload: call.payload } : {}),
      });
      expect(pubRes.statusCode, `${call.method} ${call.url} must reject x-public-link`).toBe(401);
    }

    // Owner A succeeds on admin webhook operations
    const ownerList = await strictApp.inject({
      method: 'GET',
      url: `/api/integrations/${integrationAId}/webhooks?workspace_id=${wsAId}`,
      headers: { cookie: ownerA.cookie },
    });
    expect(ownerList.statusCode).toBe(200);
    const ownerProc = await strictApp.inject({
      method: 'POST',
      url: '/api/webhooks/process',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId },
    });
    expect(ownerProc.statusCode).toBe(200);
  });

  it('BUG-032 (2): binds all 9 inbox/reminder routes to actorId + workspace membership and restricts notification worker routes to workspace admin', async () => {
    // Cross-tenant outsiderB rejected on all 9 inbox/reminder routes + 2 notification worker routes
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/reminders?workspace_id=${wsAId}&user_id=${ownerA.id}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/internal/reminders',
          headers: { cookie: outsiderB.cookie },
          payload: {
            workspace_id: wsAId,
            user_id: outsiderB.id,
            page_id: sharedPageBId,
            title: 'Cross tenant',
            remind_at: new Date().toISOString(),
          },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/inbox?workspace_id=${wsAId}&user_id=${ownerA.id}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/internal/inbox/mark-all-read',
          headers: { cookie: outsiderB.cookie },
          payload: { workspace_id: wsAId, user_id: ownerA.id },
        })
      ).statusCode,
    ).toBe(403);

    // Same-workspace memberA cannot read/mutate ownerA's reminders or inbox notifications
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/reminders?workspace_id=${wsAId}&user_id=${ownerA.id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/internal/reminders',
          headers: { cookie: memberA.cookie },
          payload: {
            workspace_id: wsAId,
            user_id: memberA.id,
            page_id: restrictedPageAId,
            title: 'Probe restricted page',
            remind_at: new Date().toISOString(),
          },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'PATCH',
          url: `/internal/reminders/${ownerReminderId}`,
          headers: { cookie: memberA.cookie },
          payload: { workspace_id: wsAId, title: 'Hijacked' },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'DELETE',
          url: `/internal/reminders/${ownerReminderId}?workspace_id=${wsAId}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/inbox?workspace_id=${wsAId}&user_id=${ownerA.id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/internal/inbox',
          headers: { cookie: memberA.cookie },
          payload: {
            workspace_id: wsAId,
            user_id: ownerA.id,
            kind: 'mention',
            title: 'Spam owner',
          },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'PATCH',
          url: `/internal/inbox/${ownerNotifId}`,
          headers: { cookie: memberA.cookie },
          payload: { workspace_id: wsAId, is_read: true },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/internal/inbox/mark-all-read',
          headers: { cookie: memberA.cookie },
          payload: { workspace_id: wsAId, user_id: ownerA.id },
        })
      ).statusCode,
    ).toBe(403);

    // Worker trigger routes reject memberA and outsiderB, succeed for ownerA
    for (const workerUrl of [
      '/internal/reminders/process-due',
      '/internal/notifications/process',
      '/internal/notifications/send-digests',
    ]) {
      for (const actor of [outsiderB, memberA, guestA]) {
        const res = await strictApp.inject({
          method: 'POST',
          url: workerUrl,
          headers: { cookie: actor.cookie },
          payload: { workspace_id: wsAId },
        });
        expect(res.statusCode, `${workerUrl} must reject ${actor.email}`).toBe(403);
      }
      const ownerRes = await strictApp.inject({
        method: 'POST',
        url: workerUrl,
        headers: { cookie: ownerA.cookie },
        payload: { workspace_id: wsAId },
      });
      expect(ownerRes.statusCode, `${workerUrl} must allow ownerA`).toBe(200);
    }

    // MemberA CAN manage their own inbox & reminders
    const selfRem = await strictApp.inject({
      method: 'POST',
      url: '/internal/reminders',
      headers: { cookie: memberA.cookie },
      payload: {
        workspace_id: wsAId,
        user_id: memberA.id,
        page_id: sharedPageBId,
        title: 'Member own reminder',
        remind_at: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    expect(selfRem.statusCode).toBe(201);
  });

  it('BUG-032 (3 & 4): enforces root creation/move/duplicate/synced-block/private-form ACLs, fail-closed teamspace creation, guest button spam block & webhook DNS pinning', async () => {
    // Root DB, CSV import, and system template install reject outsiderB & guestA when parent_id omitted
    for (const actor of [outsiderB, guestA]) {
      expect(
        (
          await strictApp.inject({
            method: 'POST',
            url: '/api/databases',
            headers: { cookie: actor.cookie },
            payload: { workspace_id: wsAId, title: 'Injected Root DB' },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'POST',
            url: '/api/databases/import/csv',
            headers: { cookie: actor.cookie },
            payload: { workspace_id: wsAId, title: 'Injected CSV DB', csv: 'Name\nEvil' },
          })
        ).statusCode,
      ).toBe(403);

      expect(
        (
          await strictApp.inject({
            method: 'POST',
            url: '/api/templates/system/install',
            headers: { cookie: actor.cookie },
            payload: { workspace_id: wsAId, template_id: 'meeting_notes' },
          })
        ).statusCode,
      ).toBe(403);
    }

    // Guest with edit/read on sharedPageB cannot duplicate or move to workspace root
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: `/internal/pages/${sharedPageBId}/duplicate`,
          headers: { cookie: guestA.cookie },
          payload: { workspace_id: wsAId },
        })
      ).statusCode,
    ).toBe(403);

    // Fail-closed TeamspacesService.createTeamspace when actor_id is null
    const policySvc = new SecurityPolicyService(db);
    const identitySvc = new IdentityService(db, policySvc);
    const teamspacesSvc = new TeamspacesService(db, identitySvc);
    await expect(
      teamspacesSvc.createTeamspace({
        workspace_id: wsAId,
        name: 'Unauthenticated Teamspace',
        icon: '🏛️',
        description: '',
        visibility: 'open',
        is_default: false,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });

    // Unauthenticated x-public-link POST /api/teamspaces rejected with 401
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/api/teamspaces',
          headers: { 'x-public-link': 'true' },
          payload: { workspace_id: wsAId, name: 'Public Link TS' },
        })
      ).statusCode,
    ).toBe(401);

    // Synced block referenced ONLY in restrictedPageA's Yjs doc (no backing block row) cannot be read/mutated by memberA
    const restrictedSyncGroupId = createUuidV7();
    const restrictedDoc = new Y.Doc();
    const frag = restrictedDoc.getXmlFragment('prosemirror');
    const syncEl = new Y.XmlElement('syncedBlock');
    frag.insert(0, [syncEl]);
    syncEl.setAttribute('blockId', createUuidV7());
    syncEl.setAttribute('syncGroupId', restrictedSyncGroupId);
    await db
      .insertInto('yjs_doc')
      .values({
        block_id: restrictedPageAId,
        workspace_id: wsAId,
        snapshot: Buffer.from(Y.encodeStateAsUpdate(restrictedDoc)),
        state_vector_version: 1,
      })
      .onConflict((oc) =>
        oc.column('block_id').doUpdateSet({
          snapshot: Buffer.from(Y.encodeStateAsUpdate(restrictedDoc)),
        }),
      )
      .execute();

    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/synced-blocks/${restrictedSyncGroupId}?workspace_id=${wsAId}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${restrictedSyncGroupId}`,
          headers: { cookie: memberA.cookie },
          payload: {
            workspace_id: wsAId,
            state_base64: Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())).toString('base64'),
          },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: `/internal/synced-blocks/${restrictedSyncGroupId}/unsync-all?workspace_id=${wsAId}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);

    // OwnerA can unsync-all a synced block referenced on their restricted page
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: `/internal/synced-blocks/${restrictedSyncGroupId}/unsync-all?workspace_id=${wsAId}`,
          headers: { cookie: ownerA.cookie },
        })
      ).statusCode,
    ).toBe(200);

    // Non-public Form rejects outsiderB even when collection has a public_link read rule
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/api/forms/${privateFormSlug}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: `/api/forms/${privateFormSlug}/submit`,
          headers: { cookie: outsiderB.cookie },
          payload: { answers: {} },
        })
      ).statusCode,
    ).toBe(403);

    // Guest with edit_content on sharedPageB is blocked from send_notification & send_webhook button spam
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/api/buttons/execute',
          headers: { cookie: guestA.cookie },
          payload: {
            workspace_id: wsAId,
            page_id: sharedPageBId,
            actions: [
              {
                type: 'send_notification',
                recipient_ids: [ownerA.id],
                title: 'Guest spam',
                message: 'Spam body',
              },
            ],
          },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/api/buttons/execute',
          headers: { cookie: guestA.cookie },
          payload: {
            workspace_id: wsAId,
            page_id: sharedPageBId,
            actions: [
              {
                type: 'send_webhook',
                url: 'https://hooks.example.com/guest-spam',
              },
            ],
          },
        })
      ).statusCode,
    ).toBe(403);

    // MemberA cannot send button notifications to an outsider not in Workspace A
    expect(
      (
        await strictApp.inject({
          method: 'POST',
          url: '/api/buttons/execute',
          headers: { cookie: memberA.cookie },
          payload: {
            workspace_id: wsAId,
            page_id: sharedPageBId,
            actions: [
              {
                type: 'send_notification',
                recipient_ids: [outsiderB.id],
                title: 'Cross-tenant spam',
              },
            ],
          },
        })
      ).statusCode,
    ).toBe(403);

    // DNS pinning TOCTOU test: verify pinnedHttpFetch connects strictly to pinned IP without re-resolving
    const localEchoServer = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ host: req.headers.host }));
    });
    await new Promise<void>((resolve) => localEchoServer.listen(0, '127.0.0.1', resolve));
    try {
      const port = (localEchoServer.address() as { port: number }).port;
      const pinnedRes = await pinnedHttpFetch(
        new URL(`http://rebind-test.invalid:${port}/hook`),
        [{ address: '127.0.0.1', family: 4 }],
        { method: 'POST', body: '{"ping":1}', timeoutMs: 3000 },
      );
      expect(pinnedRes.status).toBe(200);
      const echoed = (await pinnedRes.json()) as { host: string };
      expect(echoed.host).toBe(`rebind-test.invalid:${port}`);

      // sendSignedWebhook rejects DNS rebinding to private IP on validation
      await expect(
        sendSignedWebhook(
          { url: 'http://rebind.example.com/hook', payload: { x: 1 }, runId: createUuidV7() },
          { resolveDns: async () => [{ address: '127.0.0.1', family: 4 }] },
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    } finally {
      await new Promise<void>((resolve) => localEchoServer.close(() => resolve()));
    }
  });

  // =========================================================================
  // BUG-033: Portability ACLs, Host FS Exposure, ZIP Bomb, Bulk Export Blob Scoping & Importer Hardening
  // =========================================================================

  it('BUG-033 (1): enforces ACLs across all 9 import/mirror routes and blocks caller-controlled folder_path & out_dir', async () => {
    const sampleZipB64 = buildZipBuffer([{ name: 'note.md', content: '# Hi' }]).toString('base64');
    const sensitiveHostDir = path.join(tmpDir, 'host-secret-dir');
    mkdirSync(sensitiveHostDir, { recursive: true });
    writeFileSync(path.join(sensitiveHostDir, 'secret.md'), '# Host Secret', 'utf8');

    const importMirrorCalls: Array<{
      method: 'GET' | 'POST';
      url: string;
      payload?: Record<string, unknown>;
    }> = [
      {
        method: 'POST',
        url: '/api/import/notion/api',
        payload: { workspace_id: wsAId, notion_token: 'secret_fake' },
      },
      {
        method: 'POST',
        url: '/api/import/notion/zip',
        payload: { workspace_id: wsAId, zip_base64: sampleZipB64 },
      },
      { method: 'GET', url: `/api/import/jobs?workspace_id=${wsAId}` },
      { method: 'GET', url: `/api/import/jobs/${createUuidV7()}?workspace_id=${wsAId}` },
      {
        method: 'POST',
        url: `/api/import/jobs/${createUuidV7()}/resume`,
        payload: { workspace_id: wsAId, notion_token: 'secret_fake' },
      },
      { method: 'GET', url: `/api/import/jobs/${createUuidV7()}/report?workspace_id=${wsAId}` },
      {
        method: 'POST',
        url: '/api/import/markdown',
        payload: { workspace_id: wsAId, zip_base64: sampleZipB64 },
      },
      {
        method: 'POST',
        url: '/api/import/html',
        payload: { workspace_id: wsAId, html: '<p>hi</p>' },
      },
      {
        method: 'POST',
        url: '/api/export/mirror',
        payload: { workspace_id: wsAId, out_dir: sensitiveHostDir },
      },
    ];

    for (const call of importMirrorCalls) {
      for (const actor of [outsiderB, guestA]) {
        const res = await strictApp.inject({
          method: call.method,
          url: call.url,
          headers: { cookie: actor.cookie },
          ...(call.payload !== undefined ? { payload: call.payload } : {}),
        });
        expect(res.statusCode, `${call.method} ${call.url} must reject ${actor.email}`).toBe(403);
      }
      const pubRes = await strictApp.inject({
        method: call.method,
        url: call.url,
        headers: { 'x-public-link': 'true' },
        ...(call.payload !== undefined ? { payload: call.payload } : {}),
      });
      expect(pubRes.statusCode, `${call.method} ${call.url} must reject x-public-link`).toBe(401);
    }

    // Even ownerA CANNOT read arbitrary host folder_path via HTTP POST /api/import/markdown
    const folderImportRes = await strictApp.inject({
      method: 'POST',
      url: '/api/import/markdown',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, folder_path: sensitiveHostDir },
    });
    expect(folderImportRes.statusCode).toBe(403);

    // Even ownerA CANNOT wipe arbitrary host out_dir via HTTP POST /api/export/mirror
    const arbitraryOutDirRes = await strictApp.inject({
      method: 'POST',
      url: '/api/export/mirror',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, out_dir: sensitiveHostDir },
    });
    expect(arbitraryOutDirRes.statusCode).toBe(403);
    expect(existsSync(path.join(sensitiveHostDir, 'secret.md'))).toBe(true);

    // With server-side EXPORT_MIRROR_OUT_DIR configured, arbitrary out_dir is still rejected (403)
    const wrongOutDirRes = await mirrorEnabledApp.inject({
      method: 'POST',
      url: '/api/export/mirror',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, out_dir: sensitiveHostDir },
    });
    expect(wrongOutDirRes.statusCode).toBe(403);
    expect(existsSync(path.join(sensitiveHostDir, 'secret.md'))).toBe(true);

    // Non-admin memberA is rejected on /api/export/mirror
    const memberMirrorRes = await mirrorEnabledApp.inject({
      method: 'POST',
      url: '/api/export/mirror',
      headers: { cookie: memberA.cookie },
      payload: { workspace_id: wsAId },
    });
    expect(memberMirrorRes.statusCode).toBe(403);

    // OwnerA succeeds targeting ONLY server-configured mirror directory
    const validMirrorRes = await mirrorEnabledApp.inject({
      method: 'POST',
      url: '/api/export/mirror',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId },
    });
    expect(validMirrorRes.statusCode, validMirrorRes.body).toBe(200);
    const mirrorBody = validMirrorRes.json() as { out_dir: string; manifest_path: string };
    expect(path.resolve(mirrorBody.out_dir)).toBe(path.resolve(configuredMirrorDir));
    expect(existsSync(mirrorBody.manifest_path)).toBe(true);
  });

  it('BUG-033 (2): blocks high-ratio ZIP bombs, uncompressed size bombs, entry-count bombs, and overlapping local header bombs', async () => {
    // 1. High-ratio deflate bomb (2 MB of zeros compresses to ~2 KB -> ratio ~1000x > 100x)
    const zeroPayload = Buffer.alloc(2 * 1024 * 1024, 0);
    const bombZip = buildZipBuffer([{ name: 'bomb.txt', content: zeroPayload }]);
    await expect(readZipEntriesStream(bombZip)).rejects.toThrow(/ratio|cap|exceeds/i);
    expect(() => readZipEntries(bombZip)).toThrow(/ratio|cap|exceeds/i);

    // 2. Per-entry uncompressed size cap
    const mediumPayload = Buffer.alloc(32 * 1024);
    for (let i = 0; i < mediumPayload.length; i += 1) mediumPayload[i] = (i * 131 + 17) & 0xff;
    const mediumZip = buildZipBuffer([{ name: 'data.bin', content: mediumPayload }]);
    await expect(
      readZipEntriesStream(mediumZip, { maxEntryUncompressedBytes: 4096 }),
    ).rejects.toThrow(/uncompressed size/i);
    expect(() => readZipEntries(mediumZip, { maxEntryUncompressedBytes: 4096 })).toThrow(
      /uncompressed size/i,
    );

    // 3. Entry-count cap
    const multiZip = buildZipBuffer([
      { name: 'a.md', content: 'a' },
      { name: 'b.md', content: 'b' },
      { name: 'c.md', content: 'c' },
    ]);
    await expect(readZipEntriesStream(multiZip, { maxEntries: 2 })).rejects.toThrow(/entry limit/i);

    // 4. Overlap bomb: mutate second central directory entry's localHeaderOffset to 0 (overlapping entry 1)
    const twoFileZip = Buffer.from(
      buildZipBuffer([
        { name: 'one.md', content: 'hello world one' },
        { name: 'two.md', content: 'hello world two' },
      ]),
    );
    const eocdOffset = twoFileZip.length - 22;
    const cdOffset = twoFileZip.readUInt32LE(eocdOffset + 16);
    const firstNameLen = twoFileZip.readUInt16LE(cdOffset + 28);
    const firstExtraLen = twoFileZip.readUInt16LE(cdOffset + 30);
    const firstCommentLen = twoFileZip.readUInt16LE(cdOffset + 32);
    const secondCdOffset = cdOffset + 46 + firstNameLen + firstExtraLen + firstCommentLen;
    twoFileZip.writeUInt32LE(0, secondCdOffset + 42); // point entry 2 at entry 1's localHeaderOffset

    await expect(readZipEntriesStream(twoFileZip)).rejects.toThrow(/overlapping/i);
    expect(() => readZipEntries(twoFileZip)).toThrow(/overlapping/i);
  });

  it('BUG-033 (3 & 4): scopes single-page bulk exports strictly to referenced blobs and blocks guest/cross-member theft of admin export archives', async () => {
    // Upload a secret blob on restrictedPageA and a public blob on sharedPageB
    const secretBlobRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${restrictedPageAId}&filename=secret-financials.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: Buffer.concat([TINY_PNG, Buffer.from('SECRET_PRIVATE_BLOB_MARKER')]),
    });
    expect(secretBlobRes.statusCode).toBe(201);
    const secretBlob = BlobAssetSchema.parse(secretBlobRes.json());

    const sharedBlobRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${sharedPageBId}&filename=shared-diagram.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: Buffer.concat([TINY_PNG, Buffer.from('SHARED_PUBLIC_BLOB_MARKER')]),
    });
    expect(sharedBlobRes.statusCode).toBe(201);
    const sharedBlob = BlobAssetSchema.parse(sharedBlobRes.json());

    // Embed sharedBlob in sharedPageB's Yjs doc and secretBlob in restrictedPageA's Yjs doc
    const docB = new Y.Doc();
    const fragB = docB.getXmlFragment('prosemirror');
    const imgB = new Y.XmlElement('imageBlock');
    fragB.insert(0, [imgB]);
    imgB.setAttribute('blockId', createUuidV7());
    imgB.setAttribute('src', `/internal/blobs/${sharedBlob.id}`);
    imgB.setAttribute('blobId', sharedBlob.id);
    await db
      .insertInto('yjs_doc')
      .values({
        block_id: sharedPageBId,
        workspace_id: wsAId,
        snapshot: Buffer.from(Y.encodeStateAsUpdate(docB)),
        state_vector_version: 1,
      })
      .onConflict((oc) =>
        oc.column('block_id').doUpdateSet({ snapshot: Buffer.from(Y.encodeStateAsUpdate(docB)) }),
      )
      .execute();

    // MemberA runs a scope='page' export on sharedPageB -> ZIP MUST include sharedBlob and MUST NOT include secretBlob
    const pageExportRes = await strictApp.inject({
      method: 'POST',
      url: '/api/export/jobs',
      headers: { cookie: memberA.cookie },
      payload: {
        workspace_id: wsAId,
        scope: 'page',
        root_block_id: sharedPageBId,
        format: 'markdown_csv',
        wait: true,
      },
    });
    expect(pageExportRes.statusCode, pageExportRes.body).toBe(201);
    const pageExportJob = pageExportRes.json() as {
      id: string;
      download_url: string;
      assets_bundled: number;
    };
    expect(pageExportJob.assets_bundled).toBe(1);

    const dlPageZip = await strictApp.inject({
      method: 'GET',
      url: pageExportJob.download_url,
      headers: { cookie: memberA.cookie },
    });
    expect(dlPageZip.statusCode).toBe(200);
    const entries = await readZipEntriesStream(dlPageZip.rawPayload);
    const assetEntries = entries.filter((e) => e.name.startsWith('assets/'));
    expect(assetEntries).toHaveLength(1);
    expect(assetEntries[0]!.name).toContain('shared-diagram');
    expect(assetEntries.some((e) => e.name.includes('secret-financials'))).toBe(false);
    expect(assetEntries.some((e) => e.name.includes(secretBlob.sha256.slice(0, 10)))).toBe(false);
    expect(assetEntries.some((e) => e.data.toString('utf8').includes('SECRET_PRIVATE_BLOB'))).toBe(
      false,
    );

    // OwnerA creates a full-workspace export archive -> guestA & memberA CANNOT list, inspect, or download it
    const adminExportRes = await strictApp.inject({
      method: 'POST',
      url: '/api/export/jobs',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        scope: 'workspace',
        format: 'markdown_csv',
        wait: true,
      },
    });
    expect(adminExportRes.statusCode).toBe(201);
    const adminJob = adminExportRes.json() as {
      id: string;
      archive_blob_id: string;
      download_url: string;
    };

    // Guest is completely blocked from listing/getting/downloading export archives (403)
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/api/export/jobs?workspace_id=${wsAId}`,
          headers: { cookie: guestA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/api/export/jobs/${adminJob.id}?workspace_id=${wsAId}`,
          headers: { cookie: guestA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: adminJob.download_url,
          headers: { cookie: guestA.cookie },
        })
      ).statusCode,
    ).toBe(403);

    // MemberA only sees their OWN job in GET /api/export/jobs (not ownerA's adminJob)
    const memberJobsRes = await strictApp.inject({
      method: 'GET',
      url: `/api/export/jobs?workspace_id=${wsAId}`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberJobsRes.statusCode).toBe(200);
    const memberJobs = (memberJobsRes.json() as { items: Array<{ id: string }> }).items;
    expect(memberJobs.some((j) => j.id === pageExportJob.id)).toBe(true);
    expect(memberJobs.some((j) => j.id === adminJob.id)).toBe(false);

    // MemberA is rejected from fetching/downloading ownerA's export archive via both export route and raw /internal/blobs/:id
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/api/export/jobs/${adminJob.id}?workspace_id=${wsAId}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: adminJob.download_url,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${adminJob.archive_blob_id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('BUG-033 (5): blocks Notion client redirect SSRF & huge files, sanitizes importer URIs/depth/codepoints/custom blocks, rejects // in safeHref, releases advisory lock cleanly & blocks YAML __proto__', async () => {
    // 1. NotionApiClient blocks redirect to private loopback IP and strips Authorization on cross-origin redirect
    const ssrfClient = new NotionApiClient({
      token: 'secret_notion_tok',
      baseUrl: 'https://api.notion.com',
      retryBaseDelayMs: 1,
      fetchFn: async () =>
        new Response('', {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal-meta' },
        }),
    });
    await expect(ssrfClient.retrievePage('page-1')).rejects.toThrow(/private or reserved/i);

    const seenAuthHeaders: Array<string | null> = [];
    const crossOriginClient = new NotionApiClient({
      token: 'secret_notion_tok',
      baseUrl: 'https://api.notion.com',
      retryBaseDelayMs: 1,
      fetchFn: async (input, init) => {
        const hdrs = new Headers(init?.headers);
        seenAuthHeaders.push(hdrs.get('authorization'));
        if (String(input).startsWith('https://api.notion.com')) {
          return new Response('', {
            status: 302,
            headers: { location: 'https://other-origin.example.com/v1/pages/1' },
          });
        }
        return new Response(JSON.stringify({ id: '1' }), { status: 200 });
      },
    });
    await crossOriginClient.retrievePage('1');
    expect(seenAuthHeaders).toEqual(['Bearer secret_notion_tok', null]);

    // NotionApiClient downloadFile enforces maxFileBytes cap
    const cappedClient = new NotionApiClient({
      token: 'secret_notion_tok',
      maxFileBytes: 128,
      retryBaseDelayMs: 1,
      fetchFn: async () =>
        new Response(Buffer.alloc(1024, 0x41), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
    });
    await expect(cappedClient.downloadFile('https://files.example.com/huge.bin')).rejects.toThrow(
      /maximum allowed size/i,
    );

    // 2. HTML importer: bad codepoints don't throw RangeError, deep nesting doesn't blow stack, javascript:/data: URIs stripped
    expect(decodeHtmlEntities('&#99999999;&#x110000;&#65;')).toBe('A');
    const deeplyNestedHtml = `${'<div>'.repeat(400)}<a href="javascript:alert(1)">xss</a><a href="//evil.test/x">proto</a><img src="data:image/svg+xml;base64,PHN2Zy8+" /><img src="javascript:alert(2)" />${'</div>'.repeat(400)}`;
    const htmlBuilt = await buildYDocFromHtml(deeplyNestedHtml);
    const htmlXml = htmlBuilt.ydoc.getXmlFragment('prosemirror').toString();
    expect(htmlXml).not.toContain('javascript:');
    expect(htmlXml).not.toContain('data:image/svg+xml');
    expect(htmlXml).not.toContain('//evil.test');

    // 3. Markdown importer: javascript: links/images stripped & arbitrary yesson-block nodeType rejected
    const mdBuilt = buildRichYDocFromMarkdown(
      [
        '[click](javascript:alert(1)) and [proto](//evil.test/p)',
        '![img](javascript:alert(2))',
        '```yesson-block',
        JSON.stringify({ type: 'arbitraryEvilNodeType', attrs: { src: 'javascript:alert(3)' } }),
        '```',
        '```yesson-block',
        JSON.stringify({ type: 'imageBlock', attrs: { src: 'javascript:alert(4)' } }),
        '```',
      ].join('\n'),
      {
        resolveImage: () => null,
        resolveWikilink: () => null,
        resolveInternalLink: () => null,
      },
    );
    const mdFrag = mdBuilt.ydoc.getXmlFragment('prosemirror');
    const mdXml = mdFrag.toString();
    expect(mdXml).not.toContain('href="javascript:');
    expect(mdXml).not.toContain('src="javascript:');
    expect(mdXml).not.toContain('//evil.test');
    expect(mdXml).not.toContain('<arbitraryEvilNodeType');
    // Verify zero arbitraryEvilNodeType Y.XmlElements were instantiated
    for (let idx = 0; idx < mdFrag.length; idx += 1) {
      const child = mdFrag.get(idx);
      if (child instanceof Y.XmlElement) {
        expect(child.nodeName).not.toBe('arbitraryEvilNodeType');
        expect(child.getAttribute('src')).not.toBe('javascript:alert(4)');
      }
    }

    // 4. Notion ZIP importer tolerates malformed %E0%A4%A without crashing with URIError
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });
    const importSvc = new PortabilityImportService(db, blobStore);
    const badPctZip = buildZipBuffer([
      { name: 'Page.md', content: 'Bad link [x](%E0%A4%A.md) and image ![y](%E0%A4%A.png)' },
    ]);
    const zipJob = await runNotionZipImport(importSvc, {
      workspaceId: wsAId,
      zipBuffer: badPctZip,
      actorId: ownerA.id,
    });
    expect(zipJob.status).toBe('completed');

    // 5. safeHref rejects protocol-relative `//` and renderPrintHtmlDocument sanitizes coverSrc
    expect(safeHref('//evil.test/phish')).toBeNull();
    expect(safeHref('/\\evil.test/phish')).toBeNull();
    expect(safeHref('https://yesson.dev/page')).toBe('https://yesson.dev/page');
    const renderedHtml = renderPrintHtmlDocument({
      title: 'Cover XSS Test',
      coverSrc: 'javascript:alert(1)',
      bodyHtml: '<p>safe</p>',
    });
    expect(renderedHtml).not.toContain('javascript:alert(1)');
    expect(renderedHtml).not.toContain('<img');

    // 6. YAML frontmatter blocks __proto__ / constructor / prototype pollution
    const parsedYaml = parseYamlFrontmatter(
      [
        '---',
        '__proto__: {"polluted": true}',
        'constructor: {"prototype": {"polluted": true}}',
        'prototype: bad',
        'nested: {"__proto__": {"polluted": true}, "ok": 1}',
        'title: Clean Title',
        '---',
        'Body',
      ].join('\n'),
    );
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(parsedYaml.frontmatter, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsedYaml.frontmatter, 'constructor')).toBe(false);
    expect(parsedYaml.frontmatter['title']).toBe('Clean Title');

    // 7. ExportMirrorScheduler acquires & releases advisory lock on dedicated connection (no leak)
    const mirrorSvc = new ExportMirrorService(db, blobStore);
    const schedOutDir = path.join(tmpDir, 'sched-lock-test');
    const scheduler = new ExportMirrorScheduler({
      db,
      mirrorService: mirrorSvc,
      workspaceId: wsAId,
      outDir: schedOutDir,
    });
    const schedRes = await scheduler.runOnce();
    expect(schedRes).not.toBeNull();
    // Immediately test acquiring the exact same advisory lock on a fresh connection -> must succeed!
    const lockAvailable = await db.connection().execute(async (conn) => {
      const r = await sql<{ acquired: boolean }>`
        SELECT pg_try_advisory_lock(4920502) AS acquired
      `.execute(conn);
      const ok = Boolean(r.rows[0]?.acquired);
      if (ok) {
        await sql`SELECT pg_advisory_unlock(4920502)`.execute(conn);
      }
      return ok;
    });
    expect(lockAvailable).toBe(true);
  });

  // =========================================================================
  // BUG-034: Media Blob IDOR, Streaming text/plain & JSON, x-filename 400, Dedup Oracle, PDF Attachment & SSRF
  // =========================================================================

  it('BUG-034 (1): blocks blob download IDOR on both ?block_id and omitted-block_id paths while preserving authorized reads', async () => {
    // OwnerA uploads privateBlob directly attached to restrictedPageA
    const privUpload = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${restrictedPageAId}&filename=private-doc.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: TINY_PNG,
    });
    expect(privUpload.statusCode).toBe(201);
    const privBlob = BlobAssetSchema.parse(privUpload.json());

    // OwnerA also uploads sharedBlob attached to sharedPageB
    const sharedUpload = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${sharedPageBId}&filename=shared-doc.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: TINY_PNG,
    });
    expect(sharedUpload.statusCode).toBe(201);
    const sharedBlob = BlobAssetSchema.parse(sharedUpload.json());

    // GuestA (read access ONLY to sharedPageB) tries to download privBlob using ?block_id=sharedPageB -> 404!
    const guestIdor = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${privBlob.id}?block_id=${sharedPageBId}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestIdor.statusCode).toBe(404);

    // MemberA (non-guest member, NO access to restrictedPageA) omits block_id -> 404!
    const memberNoBlockIdor = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${privBlob.id}`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberNoBlockIdor.statusCode).toBe(404);

    // MemberA passing unrelated readable ?block_id=sharedPageB for privBlob -> 404!
    const memberWrongBlockIdor = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${privBlob.id}?block_id=${sharedPageBId}`,
      headers: { cookie: memberA.cookie },
    });
    expect(memberWrongBlockIdor.statusCode).toBe(404);

    // OwnerA CAN download privBlob both with and without block_id
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${privBlob.id}`,
          headers: { cookie: ownerA.cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${privBlob.id}?block_id=${restrictedPageAId}`,
          headers: { cookie: ownerA.cookie },
        })
      ).statusCode,
    ).toBe(200);

    // GuestA CAN download sharedBlob (which IS attached to sharedPageB)
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${sharedBlob.id}?block_id=${sharedPageBId}`,
          headers: { cookie: guestA.cookie },
        })
      ).statusCode,
    ).toBe(200);
  });

  it('BUG-034 (2 & 5): streams large text/plain & application/json uploads without Fastify built-in parser OOM, enforces maxUploadBytes (413), guards malformed x-filename (400), eliminates cross-tenant dedup oracle, and forces attachment on same-origin PDFs', async () => {
    // 1. >1.5 MiB text/plain upload (exceeds default Fastify 1 MiB text/plain bodyLimit -> proves parser override!)
    const bigText = Buffer.from('A'.repeat(1_500_000), 'utf8');
    const txtRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=large.txt`,
      headers: { cookie: ownerA.cookie, 'content-type': 'text/plain; charset=utf-8' },
      payload: bigText,
    });
    expect(txtRes.statusCode, txtRes.body).toBe(201);
    const txtBlob = BlobAssetSchema.parse(txtRes.json());
    expect(txtBlob.sha256).toBe(hashBytesSha256(bigText));
    expect(txtBlob.byte_size).toBe(bigText.byteLength);

    // 2. application/json upload streams raw bytes even if content is not valid JSON (proves JSON parser overridden!)
    const rawJsonish = Buffer.from('{not-valid-json-stream-bytes'.repeat(50_000), 'utf8');
    const jsonRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=raw.json`,
      headers: { cookie: ownerA.cookie, 'content-type': 'application/json' },
      payload: rawJsonish,
    });
    expect(jsonRes.statusCode, jsonRes.body).toBe(201);
    expect(BlobAssetSchema.parse(jsonRes.json()).sha256).toBe(hashBytesSha256(rawJsonish));

    // 3. Exceeding maxUploadBytes (3 MiB configured on strictApp) returns 413 cleanly
    const tooBig = Buffer.alloc(3 * 1024 * 1024 + 4096, 0x42);
    const tooBigRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=too-big.bin`,
      headers: { cookie: ownerA.cookie, 'content-type': 'application/octet-stream' },
      payload: tooBig,
    });
    expect(tooBigRes.statusCode).toBe(413);

    // 4. Malformed percent-encoding in x-filename returns 400 (never 500 URIError)
    const badFilenameRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}`,
      headers: {
        cookie: ownerA.cookie,
        'content-type': 'application/octet-stream',
        'x-filename': '%E0%A4%A',
      },
      payload: Buffer.from('hello'),
    });
    expect(badFilenameRes.statusCode).toBe(400);

    // 5. Cross-tenant SHA-256 deduplication oracle eliminated
    const uniquePayload = Buffer.from(`cross-tenant-secret-${createUuidV7()}`, 'utf8');
    const wsAUp = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=secret.bin`,
      headers: { cookie: ownerA.cookie, 'content-type': 'application/octet-stream' },
      payload: uniquePayload,
    });
    expect(wsAUp.statusCode).toBe(201);
    const wsABlob = BlobAssetSchema.parse(wsAUp.json());
    expect(wsABlob.deduplicated).toBe(false);
    expect(wsABlob.storage_key).toContain(`blobs/ws/${wsAId}/sha256/`);

    const wsBUp = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsBId}&filename=probe.bin`,
      headers: { cookie: outsiderB.cookie, 'content-type': 'application/octet-stream' },
      payload: uniquePayload,
    });
    expect(wsBUp.statusCode).toBe(201);
    const wsBBlob = BlobAssetSchema.parse(wsBUp.json());
    expect(wsBBlob.deduplicated).toBe(false); // MUST NOT leak existence in Workspace A!
    expect(wsBBlob.storage_key).toContain(`blobs/ws/${wsBId}/sha256/`);
    expect(wsBBlob.storage_key).not.toBe(wsABlob.storage_key);

    // 6. Same-origin PDF defaults to Content-Disposition: attachment and sandbox CSP when USERCONTENT_ORIGIN is unset
    const pdfUp = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=report.pdf`,
      headers: { cookie: ownerA.cookie, 'content-type': 'application/pdf' },
      payload: MINIMAL_PDF,
    });
    expect(pdfUp.statusCode).toBe(201);
    const pdfBlob = BlobAssetSchema.parse(pdfUp.json());
    const pdfGet = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${pdfBlob.id}`,
      headers: { cookie: ownerA.cookie },
    });
    expect(pdfGet.statusCode).toBe(200);
    expect(pdfGet.headers['content-disposition']).toBe('attachment; filename="report.pdf"');
    expect(pdfGet.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
  });

  it('BUG-034 (4): blocks IPv6 transition SSRF ranges and bounds/sanitizes oEmbed JSON responses in unfurlUrl', async () => {
    // IPv4-compatible (::/96), IPv4-translated (::ffff:0:0:0/96), 6to4 (2002::/16), Teredo (2001::/32)
    expect(isPrivateOrReservedIp('::127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0:10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('2002:7f00:0001::1')).toBe(true);
    expect(isPrivateOrReservedIp('2002:a9fe:a9fe::1')).toBe(true);
    expect(isPrivateOrReservedIp('2001:0000:4136:e378:8000:63bf:3fff:fdd2')).toBe(true);
    // Genuine public IPv6 remains allowed
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);

    // oEmbed scheme sanitization (javascript: / data: stripped to null)
    const sanitized = await unfurlUrl('https://video.example.com/watch', {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (url) => {
        if (url.includes('oembed')) {
          return new Response(
            JSON.stringify({
              type: 'video',
              version: '1.0',
              title: 'Demo Video',
              author_url: 'javascript:alert(1)',
              provider_url: 'data:text/html,<script>alert(2)</script>',
              thumbnail_url: 'javascript:alert(3)',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          '<html><head><title>Page</title><link rel="alternate" type="application/json+oembed" href="https://video.example.com/oembed.json" /></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      },
    });
    expect(sanitized.oembed).not.toBeNull();
    expect(sanitized.oembed?.author_url).toBeNull();
    expect(sanitized.oembed?.provider_url).toBeNull();
    expect(sanitized.oembed?.thumbnail_url).toBeNull();

    // Oversized oEmbed JSON (> 256 KiB) is rejected gracefully without buffering unbounded payload
    const hugeOembed = await unfurlUrl('https://huge.example.com/page', {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async (url) => {
        if (url.includes('oembed')) {
          return new Response(JSON.stringify({ title: 'x'.repeat(400_000) }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          '<html><head><title>Huge OEmbed Page</title><link rel="alternate" type="application/json+oembed" href="https://huge.example.com/oembed.json" /></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      },
    });
    expect(hugeOembed.title).toBe('Huge OEmbed Page');
    expect(hugeOembed.oembed).toBeNull();
  });

  it('BUG-033 & BUG-034 (Deep Hardening): blocks cross-page blob reference-injection IDOR on blob download & bulk/PDF export, blocks trashed-page fallback to unattached access', async () => {
    // 1. OwnerA uploads a secret PNG attached to restrictedPageA (`blob_asset.block_id = restrictedPageAId`)
    const secretPayload = Buffer.concat([
      TINY_PNG,
      Buffer.from('PRIVATE-ADMIN-BLOB-REF-INJECTION-SECRET', 'utf8'),
    ]);
    const privUpload = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${restrictedPageAId}&filename=admin-top-secret.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: secretPayload,
    });
    expect(privUpload.statusCode).toBe(201);
    const privBlob = BlobAssetSchema.parse(privUpload.json());

    // 2. MemberA creates a page they CAN read/edit and injects `privBlob.id` into its Yjs doc and icon_cover
    const attackerPageRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: memberA.cookie },
      payload: { workspace_id: wsAId, title: 'Member Attacker Page' },
    });
    expect(attackerPageRes.statusCode).toBe(201);
    const attackerPageId = (attackerPageRes.json() as { id: string }).id;

    // Inject privBlob UUID into attackerPage's icon_cover and Yjs doc
    await db
      .updateTable('block')
      .set({
        icon_cover: JSON.stringify({ cover_url: `/internal/blobs/${privBlob.id}` }),
      })
      .where('id', '=', attackerPageId)
      .execute();

    const attackerDoc = new Y.Doc();
    const frag = attackerDoc.getXmlFragment('prosemirror');
    const img = new Y.XmlElement('imageBlock');
    frag.insert(0, [img]);
    img.setAttribute('blockId', createUuidV7());
    img.setAttribute('blobId', privBlob.id);
    img.setAttribute('src', `/internal/blobs/${privBlob.id}`);
    const snap = Buffer.from(Y.encodeStateAsUpdate(attackerDoc));
    await db
      .insertInto('yjs_doc')
      .values({
        workspace_id: wsAId,
        block_id: attackerPageId,
        snapshot: snap,
      })
      .onConflict((oc) => oc.column('block_id').doUpdateSet({ snapshot: snap }))
      .execute();

    // 3. MemberA MUST still get 404 on both `?block_id=attackerPageId` and omitted-`block_id`
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${privBlob.id}?block_id=${attackerPageId}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${privBlob.id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);

    // 4. MemberA exports attackerPage via bulk export (`scope: 'page'`) -> privBlob MUST NOT be bundled!
    const bulkRes = await strictApp.inject({
      method: 'POST',
      url: '/api/export/jobs',
      headers: { cookie: memberA.cookie },
      payload: {
        workspace_id: wsAId,
        scope: 'page',
        root_block_id: attackerPageId,
        format: 'markdown_csv',
        include_subpages: false,
        wait: true,
      },
    });
    expect(bulkRes.statusCode, bulkRes.body).toBe(201);
    const bulkJob = bulkRes.json() as { id: string; assets_bundled: number };
    expect(bulkJob.assets_bundled).toBe(0);
    const dlRes = await strictApp.inject({
      method: 'GET',
      url: `/api/export/jobs/${bulkJob.id}/download?workspace_id=${wsAId}`,
      headers: { cookie: memberA.cookie },
    });
    expect(dlRes.statusCode).toBe(200);
    const zipEntries = readZipEntries(dlRes.rawPayload);
    expect(zipEntries.some((e) => e.name.includes('admin-top-secret'))).toBe(false);
    expect(
      zipEntries.some((e) =>
        e.data.includes(Buffer.from('PRIVATE-ADMIN-BLOB-REF-INJECTION-SECRET')),
      ),
    ).toBe(false);

    // 5. Trashed owner page MUST NOT fall back to unattached `created_by` blob download
    const memberTempPageRes = await strictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: memberA.cookie },
      payload: { workspace_id: wsAId, title: 'Temp Page To Trash' },
    });
    expect(memberTempPageRes.statusCode).toBe(201);
    const memberTempPageId = (memberTempPageRes.json() as { id: string }).id;

    const memberBlobRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${memberTempPageId}&filename=temp.png`,
      headers: { cookie: memberA.cookie, 'content-type': 'image/png' },
      payload: TINY_PNG,
    });
    expect(memberBlobRes.statusCode).toBe(201);
    const memberBlob = BlobAssetSchema.parse(memberBlobRes.json());

    // Readable before trashing
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${memberBlob.id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(200);

    // Trash the owning page
    const trashRes = await strictApp.inject({
      method: 'POST',
      url: `/internal/blocks/${memberTempPageId}/trash`,
      headers: { cookie: memberA.cookie },
      payload: { workspace_id: wsAId },
    });
    expect(trashRes.statusCode).toBe(200);

    // After trashing, even the uploader (`created_by`) gets 404 (no fallback to unattached access!)
    expect(
      (
        await strictApp.inject({
          method: 'GET',
          url: `/internal/blobs/${memberBlob.id}`,
          headers: { cookie: memberA.cookie },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('BUG-032, BUG-033 & BUG-034 (Edge Cases): real TCP oversized JSON upload leaves zero orphan tmp files, button rate limit returns 429, sync ZIP reader handles 0-byte entry at exact budget, and Notion API bookmark/embed/external-media strip unsafe URIs', async () => {
    // 1. Real TCP HTTP upload exceeding maxUploadBytes returns 413 cleanly and leaves zero orphan .tmp files in os.tmpdir()
    const tcpTempDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-tcp-upload-'));
    const tcpApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        requireAuth: true,
        authSecret: TEST_AUTH_SECRET,
        authBaseUrl: 'http://localhost:3001',
        enableHocuspocus: false,
        enablePgBoss: false,
        csrfRequireDoubleSubmit: false,
      },
      blobStore: createBlobStore({ driver: 'local-fs', rootDir: tcpTempDir }),
      maxUploadBytes: 32 * 1024, // 32 KiB limit for fast real-socket test
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
      enableRagBackfillWorker: false,
    });

    const beforeTmpFiles = new Set(
      readdirSync(os.tmpdir()).filter((f) => f.startsWith('yesson-upload-')),
    );
    try {
      const baseUrl = await tcpApp.listen({ port: 0, host: '127.0.0.1' });
      const oversizedJson = Buffer.from(`{"blob":"${'x'.repeat(128 * 1024)}"}`, 'utf8');
      const res = await fetch(
        `${baseUrl}/internal/blobs?workspace_id=${wsAId}&filename=oversized.json`,
        {
          method: 'POST',
          headers: {
            cookie: ownerA.cookie,
            'content-type': 'application/json',
          },
          body: oversizedJson,
        },
      );
      expect(res.status).toBe(413);

      // Give OS a tick and verify zero orphan temp files leaked in os.tmpdir()
      const afterTmpFiles = readdirSync(os.tmpdir()).filter(
        (f) => f.startsWith('yesson-upload-') && !beforeTmpFiles.has(f),
      );
      expect(afterTmpFiles).toEqual([]);
    } finally {
      await tcpApp.close();
      await rm(tcpTempDir, { recursive: true, force: true });
    }

    // 2. Synchronous readZipEntries handles a 0-byte deflated entry when cumulative budget is exact (entryBudget === 0)
    const exactBudgetZip = buildZipBuffer([
      { name: 'exact.txt', content: Buffer.alloc(100, 0x61) },
      { name: 'empty.txt', content: Buffer.alloc(0) },
    ]);
    const exactEntries = readZipEntries(exactBudgetZip, { maxTotalUncompressedBytes: 100 });
    expect(exactEntries.map((e) => ({ name: e.name, len: e.data.byteLength }))).toEqual([
      { name: 'exact.txt', len: 100 },
      { name: 'empty.txt', len: 0 },
    ]);

    // 3. Notion API importer strips unsafe javascript:/protocol-relative URIs from bookmark, embed, and external image blocks
    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    const warnings: string[] = [];
    await appendNotionBlocksToYjs(
      frag,
      [
        {
          object: 'block',
          id: '11111111-1111-1111-1111-111111111111',
          type: 'bookmark',
          bookmark: { url: 'javascript:alert(1)' },
        },
        {
          object: 'block',
          id: '22222222-2222-2222-2222-222222222222',
          type: 'embed',
          embed: { url: '//evil.example/embed' },
        },
        {
          object: 'block',
          id: '33333333-3333-3333-3333-333333333333',
          type: 'image',
          image: { type: 'external', external: { url: 'javascript:alert(2)' } },
        },
        {
          object: 'block',
          id: '44444444-4444-4444-4444-444444444444',
          type: 'bookmark',
          bookmark: { url: 'https://docs.example.com/safe' },
        },
      ],
      {
        externalPageId: 'page-1',
        yessonPageId: createUuidV7(),
        pageTitle: 'Notion XSS Probe',
        resolveOrAllocateBlockId: async () => createUuidV7(),
        lookupYessonId: () => null,
        rehostFile: async (fileObj) => ({
          url: fileObj.external?.url ?? '',
          blobId: null,
          filename: 'ext.png',
          rehosted: false,
        }),
        onSkipAiBlock: () => undefined,
        onWarning: (code) => warnings.push(code),
        onBlockImported: () => undefined,
      },
    );
    expect(warnings.filter((c) => c === 'unsafe_url_stripped')).toHaveLength(3);
    expect(frag.length).toBe(1);
    const onlyBlock = frag.get(0) as Y.XmlElement;
    expect(onlyBlock.nodeName).toBe('bookmarkBlock');
    expect(onlyBlock.getAttribute('url')).toBe('https://docs.example.com/safe');

    // 4. POST /api/buttons/execute sliding-window rate limit returns 429 on 21st privileged call/minute
    for (let i = 0; i < 20; i += 1) {
      const okBtn = await strictApp.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        headers: { cookie: memberA.cookie },
        payload: {
          workspace_id: wsAId,
          page_id: sharedPageBId,
          actions: [
            {
              type: 'send_notification',
              recipient_ids: [memberA.id],
              title: `Ping ${i}`,
              message: `ping-${i}`,
            },
          ],
        },
      });
      expect(okBtn.statusCode, `call ${i}: ${okBtn.body}`).toBe(200);
    }
    const rateLimitedBtn = await strictApp.inject({
      method: 'POST',
      url: '/api/buttons/execute',
      headers: { cookie: memberA.cookie },
      payload: {
        workspace_id: wsAId,
        page_id: sharedPageBId,
        actions: [
          {
            type: 'send_notification',
            recipient_ids: [memberA.id],
            title: 'Ping overflow',
            message: 'ping-overflow',
          },
        ],
      },
    });
    expect(rateLimitedBtn.statusCode).toBe(429);
  });
});
