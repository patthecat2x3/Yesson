import {
  AutomationRuleListResponseSchema,
  AutomationRuleSchema,
  AutomationRunLogListResponseSchema,
  ButtonExecutionResponseSchema,
  CollectionDetailSchema,
  DatabaseRowSchema,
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
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  parseCookieHeader,
} from './modules/security/http-hardening.js';
import { REDACT_CENSOR } from './modules/security/log-redaction.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';
const ALLOWED_ORIGIN = 'https://app.yesson.test';
const AUTH_SECRET = `yesson-bug028-security-test-secret-${createUuidV7()}`;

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

interface SessionCreds {
  userId: string;
  cookieHeader: string;
  csrfToken: string;
}

function parseSessionCookies(setCookie: string | string[] | undefined): {
  cookieHeader: string;
  csrfToken: string;
} {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const pairs = list.map((c) => c.split(';')[0] ?? '').filter(Boolean);
  const cookieHeader = pairs.join('; ');
  const map = parseCookieHeader(cookieHeader);
  return {
    cookieHeader,
    csrfToken: map.get(CSRF_COOKIE_NAME) ?? '',
  };
}

function authHeaders(creds: SessionCreds): Record<string, string> {
  return {
    cookie: creds.cookieHeader,
    origin: ALLOWED_ORIGIN,
    'sec-fetch-site': 'same-origin',
    [CSRF_HEADER_NAME]: creds.csrfToken,
  };
}

describe.skipIf(!pgAvailable)(
  'BUG-028 Security Regressions: Cross-Collection ACLs, Button/Process Auth & Encrypted Webhook Secrets',
  () => {
    let db: Kysely<Database>;
    let app: FastifyInstance;

    const createdWorkspaceIds: string[] = [];
    const createdUserIds: string[] = [];

    let ownerA!: SessionCreds;
    let editorB!: SessionCreds;
    let guestC!: SessionCreds;
    let outsiderD!: SessionCreds;

    let wsId = '';
    let secretColId = '';
    let secretBlockId = '';
    let secretNotesPropId = '';
    let secretRowId = '';

    let publicColId = '';
    let publicBlockId = '';
    let publicNotesPropId = '';
    let publicPageId = '';
    let privatePageId = '';

    const capturedWebhooks: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];

    async function signUp(tag: string, name: string): Promise<SessionCreds> {
      const email = `bug028-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@yesson.test`;
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-site': 'same-origin' },
        payload: { email, password: 'StrongPassword123!', name },
      });
      expect(res.statusCode, res.body).toBe(201);
      const body = res.json() as { user: { id: string } };
      createdUserIds.push(body.user.id);
      const { cookieHeader, csrfToken } = parseSessionCookies(res.headers['set-cookie']);
      return { userId: body.user.id, cookieHeader, csrfToken };
    }

    beforeAll(async () => {
      await runMigrations(DATABASE_URL);
      db = createDatabase(DATABASE_URL);

      app = await buildServer({
        config: {
          databaseUrl: DATABASE_URL,
          nodeEnv: 'test',
          enableHocuspocus: false,
          enablePgBoss: false,
          requireAuth: true,
          authSecret: AUTH_SECRET,
          authBaseUrl: ALLOWED_ORIGIN,
          corsAllowedOrigins: [ALLOWED_ORIGIN],
          authTrustedOrigins: [ALLOWED_ORIGIN],
          csrfRequireDoubleSubmit: true,
        },
        webhookOptions: {
          resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
          fetchImpl: async (url, init) => {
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

      ownerA = await signUp('owner', 'Owner A');
      editorB = await signUp('editor', 'Editor B');
      guestC = await signUp('guest', 'Guest C');
      outsiderD = await signUp('outsider', 'Outsider D');

      // Create workspace as Owner A
      const wsRes = await app.inject({
        method: 'POST',
        url: '/api/workspaces',
        headers: authHeaders(ownerA),
        payload: {
          name: 'BUG-028 Security Workspace',
          slug: `bug028-ws-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        },
      });
      expect(wsRes.statusCode, wsRes.body).toBe(201);
      wsId = (wsRes.json() as { id: string }).id;
      createdWorkspaceIds.push(wsId);

      // Enroll Editor B as member and Guest C as guest
      await db
        .insertInto('workspace_member')
        .values([
          {
            id: createUuidV7(),
            workspace_id: wsId,
            user_id: editorB.userId,
            role: 'member',
            status: 'active',
            scim_managed: false,
            external_id: null,
            invited_by: ownerA.userId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            user_id: guestC.userId,
            role: 'guest',
            status: 'active',
            scim_managed: false,
            external_id: null,
            invited_by: ownerA.userId,
          },
        ])
        .execute();

      // Create SecretDB (restricted to Owner A only)
      const secretDbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: authHeaders(ownerA),
        payload: {
          workspace_id: wsId,
          title: 'SecretDB',
          properties: [{ name: 'Notes', type: 'text' }],
        },
      });
      expect(secretDbRes.statusCode, secretDbRes.body).toBe(201);
      const secretDb = CollectionDetailSchema.parse(secretDbRes.json());
      secretColId = secretDb.id;
      secretBlockId = secretDb.block_id;
      secretNotesPropId = secretDb.properties.find((p) => p.name === 'Notes')!.id;

      // Restrict SecretDB so ONLY Owner A has access (Editor B has NO access)
      await db
        .updateTable('block')
        .set({ restrict_access: true })
        .where('id', '=', secretBlockId)
        .execute();
      await db
        .insertInto('permission_rule')
        .values({
          id: createUuidV7(),
          workspace_id: wsId,
          block_id: secretBlockId,
          subject_type: 'user',
          subject_id: ownerA.userId,
          level: 'full_access',
          created_by: ownerA.userId,
        })
        .execute();

      // Seed a confidential row in SecretDB
      const secretRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${secretColId}/rows`,
        headers: authHeaders(ownerA),
        payload: {
          workspace_id: wsId,
          title: 'Confidential Record',
          properties: { [secretNotesPropId]: 'untouched' },
        },
      });
      expect(secretRowRes.statusCode, secretRowRes.body).toBe(201);
      secretRowId = DatabaseRowSchema.parse(secretRowRes.json()).id;

      // Create PublicDB (accessible to Owner A and Editor B)
      const publicDbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: authHeaders(ownerA),
        payload: {
          workspace_id: wsId,
          title: 'PublicDB',
          properties: [{ name: 'Notes', type: 'text' }],
        },
      });
      expect(publicDbRes.statusCode, publicDbRes.body).toBe(201);
      const publicDb = CollectionDetailSchema.parse(publicDbRes.json());
      publicColId = publicDb.id;
      publicBlockId = publicDb.block_id;
      publicNotesPropId = publicDb.properties.find((p) => p.name === 'Notes')!.id;

      await db
        .insertInto('permission_rule')
        .values([
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: publicBlockId,
            subject_type: 'user',
            subject_id: ownerA.userId,
            level: 'full_access',
            created_by: ownerA.userId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: publicBlockId,
            subject_type: 'user',
            subject_id: editorB.userId,
            level: 'full_access',
            created_by: ownerA.userId,
          },
        ])
        .execute();

      // Create a shared page for Editor B and a restricted private page for Owner A
      publicPageId = createUuidV7();
      privatePageId = createUuidV7();
      await db
        .insertInto('block')
        .values([
          {
            id: publicPageId,
            workspace_id: wsId,
            type: 'page',
            title: 'Editor Shared Page',
            sort_key: 'a0',
            restrict_access: false,
            created_by: ownerA.userId,
            updated_by: ownerA.userId,
          },
          {
            id: privatePageId,
            workspace_id: wsId,
            type: 'page',
            title: 'Owner Private Page',
            sort_key: 'a1',
            restrict_access: true,
            created_by: ownerA.userId,
            updated_by: ownerA.userId,
          },
        ])
        .execute();
      await db
        .insertInto('permission_rule')
        .values([
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: publicPageId,
            subject_type: 'user',
            subject_id: editorB.userId,
            level: 'can_edit_content',
            created_by: ownerA.userId,
          },
          {
            id: createUuidV7(),
            workspace_id: wsId,
            block_id: privatePageId,
            subject_type: 'user',
            subject_id: ownerA.userId,
            level: 'full_access',
            created_by: ownerA.userId,
          },
        ])
        .execute();
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        for (const id of createdWorkspaceIds) {
          await db.deleteFrom('workspace').where('id', '=', id).execute();
        }
        for (const id of createdUserIds) {
          await db.deleteFrom('user').where('id', '=', id).execute();
        }
        await db.destroy();
      }
    });

    it('rejects cross-collection add_page and edit_pages targeting restricted SecretDB at save time (403) and runtime', async () => {
      // 1) Editor B cannot CREATE a rule with add_page targeting SecretDB
      const createAddRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/automations`,
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          name: 'Escalation Add',
          trigger: { type: 'page_added' },
          actions: [{ type: 'add_page', target_collection_id: secretColId, title: 'Injected' }],
        },
      });
      expect(createAddRes.statusCode, createAddRes.body).toBe(403);

      // 2) Editor B cannot CREATE a rule with edit_pages targeting SecretDB
      const createEditRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/automations`,
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          name: 'Escalation Edit',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'edit_pages',
              target_collection_id: secretColId,
              assignments: [
                { property: secretNotesPropId, value: { mode: 'static', value: 'pwned' } },
              ],
            },
          ],
        },
      });
      expect(createEditRes.statusCode, createEditRes.body).toBe(403);

      // 3) Editor B creates a legitimate rule on PublicDB, then attempts PATCH to retarget SecretDB -> 403
      const validRuleRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/automations`,
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          name: 'Legit Public Rule',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'edit_property',
              assignments: [
                { property: publicNotesPropId, value: { mode: 'static', value: 'ok' } },
              ],
            },
          ],
        },
      });
      expect(validRuleRes.statusCode, validRuleRes.body).toBe(201);
      const validRule = AutomationRuleSchema.parse(validRuleRes.json());

      const patchEscalationRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${publicColId}/automations/${validRule.id}`,
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          actions: [{ type: 'add_page', target_collection_id: secretColId, title: 'Patched' }],
        },
      });
      expect(patchEscalationRes.statusCode, patchEscalationRes.body).toBe(403);

      // Disable legit rule
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${publicColId}/automations/${validRule.id}`,
        headers: authHeaders(editorB),
        payload: { workspace_id: wsId, enabled: false },
      });

      // 4) Runtime enforcement: if Owner A grants temporary access, Editor B creates a rule targeting SecretDB,
      // and Owner A revokes access BEFORE execution, runtime execution MUST fail closed and touch 0 rows in SecretDB.
      const tempGrantId = createUuidV7();
      await db
        .insertInto('permission_rule')
        .values({
          id: tempGrantId,
          workspace_id: wsId,
          block_id: secretBlockId,
          subject_type: 'user',
          subject_id: editorB.userId,
          level: 'can_edit_content',
          created_by: ownerA.userId,
        })
        .execute();

      const revokedRuleRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/automations`,
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          name: 'Post-Revocation Rule',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'edit_pages',
              target_collection_id: secretColId,
              assignments: [
                { property: secretNotesPropId, value: { mode: 'static', value: 'revoked-pwn' } },
              ],
            },
          ],
        },
      });
      expect(revokedRuleRes.statusCode, revokedRuleRes.body).toBe(201);
      const revokedRule = AutomationRuleSchema.parse(revokedRuleRes.json());

      // Revoke Editor B's access to SecretDB
      await db.deleteFrom('permission_rule').where('id', '=', tempGrantId).execute();

      // Trigger the rule by adding a row to PublicDB
      const triggerRowRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/rows`,
        headers: authHeaders(editorB),
        payload: { workspace_id: wsId, title: 'Trigger After Revoke' },
      });
      expect(triggerRowRes.statusCode, triggerRowRes.body).toBe(201);

      // Process outbox as Owner A
      const procRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: authHeaders(ownerA),
        payload: { workspace_id: wsId },
      });
      expect(procRes.statusCode, procRes.body).toBe(200);

      // Confirm SecretDB row is completely untouched
      const secretAfterRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${secretColId}/rows/${secretRowId}?workspace_id=${wsId}`,
        headers: authHeaders(ownerA),
      });
      const secretAfter = DatabaseRowSchema.parse(secretAfterRes.json());
      expect(secretAfter.properties[secretNotesPropId]).toBe('untouched');

      // Confirm run log recorded failure due to insufficient permission
      const logsRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${publicColId}/automations/runs?workspace_id=${wsId}&rule_id=${revokedRule.id}`,
        headers: authHeaders(ownerA),
      });
      const logs = AutomationRunLogListResponseSchema.parse(logsRes.json()).results;
      expect(logs.length).toBeGreaterThanOrEqual(1);
      expect(logs[0]!.status).toBe('failed');
      expect(logs[0]!.error_message).toMatch(/permission|forbidden/i);

      // Disable revokedRule
      await app.inject({
        method: 'PATCH',
        url: `/api/databases/${publicColId}/automations/${revokedRule.id}`,
        headers: authHeaders(ownerA),
        payload: { workspace_id: wsId, enabled: false },
      });
    });

    it('enforces required page_id, page ACL, and target-collection ACL on POST /api/buttons/execute and enforces row-level ACL in edit_pages', async () => {
      // 1) Omitting page_id is rejected with 400
      const missingPageRes = await app.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          actions: [{ type: 'add_page', target_collection_id: secretColId, title: 'Bypass' }],
        },
      });
      expect(missingPageRes.statusCode).toBe(400);

      // 2) Targeting a private page the caller cannot access is rejected (404 zero-leak)
      const privatePageBtnRes = await app.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          page_id: privatePageId,
          actions: [{ type: 'add_page', target_collection_id: publicColId, title: 'Bypass' }],
        },
      });
      expect([403, 404]).toContain(privatePageBtnRes.statusCode);

      // 3) Valid accessible page_id, but action targets restricted SecretDB -> rejected with 403
      const crossColBtnRes = await app.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          page_id: publicPageId,
          actions: [{ type: 'add_page', target_collection_id: secretColId, title: 'Escalation' }],
        },
      });
      expect(crossColBtnRes.statusCode, crossColBtnRes.body).toBe(403);

      // 4) Valid page_id + allowed PublicDB -> succeeds, and edit_pages respects per-row restrict_access
      const normalRow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${publicColId}/rows`,
            headers: authHeaders(ownerA),
            payload: {
              workspace_id: wsId,
              title: 'Public Editable Row',
              properties: { [publicNotesPropId]: 'before' },
            },
          })
        ).json(),
      );
      const restrictedRow = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'POST',
            url: `/api/databases/${publicColId}/rows`,
            headers: authHeaders(ownerA),
            payload: {
              workspace_id: wsId,
              title: 'Restricted Row Inside PublicDB',
              properties: { [publicNotesPropId]: 'secret-row-before' },
            },
          })
        ).json(),
      );
      await db
        .updateTable('block')
        .set({ restrict_access: true })
        .where('id', '=', restrictedRow.id)
        .execute();
      await db
        .insertInto('permission_rule')
        .values({
          id: createUuidV7(),
          workspace_id: wsId,
          block_id: restrictedRow.id,
          subject_type: 'user',
          subject_id: ownerA.userId,
          level: 'full_access',
          created_by: ownerA.userId,
        })
        .execute();

      const validBtnRes = await app.inject({
        method: 'POST',
        url: '/api/buttons/execute',
        headers: authHeaders(editorB),
        payload: {
          workspace_id: wsId,
          page_id: publicPageId,
          actions: [
            {
              type: 'edit_pages',
              target_collection_id: publicColId,
              assignments: [
                { property: publicNotesPropId, value: { mode: 'static', value: 'after-btn' } },
              ],
            },
          ],
        },
      });
      expect(validBtnRes.statusCode, validBtnRes.body).toBe(200);
      const parsedBtn = ButtonExecutionResponseSchema.parse(validBtnRes.json());
      expect(parsedBtn.status).toBe('succeeded');
      expect(parsedBtn.edited_row_ids).toContain(normalRow.id);
      expect(parsedBtn.edited_row_ids).not.toContain(restrictedRow.id);

      const restrictedAfter = DatabaseRowSchema.parse(
        (
          await app.inject({
            method: 'GET',
            url: `/api/databases/${publicColId}/rows/${restrictedRow.id}?workspace_id=${wsId}`,
            headers: authHeaders(ownerA),
          })
        ).json(),
      );
      expect(restrictedAfter.properties[publicNotesPropId]).toBe('secret-row-before');
    });

    it('enforces workspace member/admin authorization on POST /api/automations/process', async () => {
      // Anonymous -> 401
      const anonRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-site': 'same-origin' },
        payload: { workspace_id: wsId },
      });
      expect(anonRes.statusCode).toBe(401);

      // Outsider from outside workspace -> 403
      const outsiderRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: authHeaders(outsiderD),
        payload: { workspace_id: wsId },
      });
      expect(outsiderRes.statusCode).toBe(403);

      // Guest -> 403
      const guestRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: authHeaders(guestC),
        payload: { workspace_id: wsId },
      });
      expect(guestRes.statusCode).toBe(403);

      // Member -> 200
      const memberRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: authHeaders(editorB),
        payload: { workspace_id: wsId },
      });
      expect(memberRes.statusCode).toBe(200);
    });

    it('encrypts send_webhook secret & sensitive headers via CryptoKeyring at rest, redacts GET responses, preserves secrets on PATCH, and decrypts for delivery', async () => {
      const secretValue = 'whsec_topsecret_999';
      const authHeaderValue = 'Bearer super_secret_bearer_token';
      const apiKeyValue = 'sk_live_abc123456';

      const createRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/automations`,
        headers: authHeaders(ownerA),
        payload: {
          workspace_id: wsId,
          name: 'Encrypted Webhook Rule',
          trigger: { type: 'page_added' },
          actions: [
            {
              type: 'send_webhook',
              url: 'https://hooks.public.example/encrypted',
              secret: secretValue,
              headers: {
                Authorization: authHeaderValue,
                'X-Api-Key': apiKeyValue,
                'X-Public-Tag': 'yesson-v1',
              },
            },
          ],
        },
      });
      expect(createRes.statusCode, createRes.body).toBe(201);
      const created = AutomationRuleSchema.parse(createRes.json());
      const createdAction = created.actions[0]!;
      expect(createdAction.type).toBe('send_webhook');
      if (createdAction.type === 'send_webhook') {
        expect(createdAction.secret).toBeNull();
        expect(createdAction.has_secret).toBe(true);
        expect(createdAction.secret_prefix).toBeTruthy();
        expect(createdAction.secret_prefix).not.toContain('999');
        expect(createdAction.headers['Authorization']).toBe(REDACT_CENSOR);
        expect(createdAction.headers['X-Api-Key']).toBe(REDACT_CENSOR);
        expect(createdAction.headers['X-Public-Tag']).toBe('yesson-v1');
        expect(createdAction.redacted_header_keys).toEqual(
          expect.arrayContaining(['Authorization', 'X-Api-Key']),
        );
      }

      // Inspect raw Postgres row: ZERO plaintext secrets or sensitive headers
      const rawRow = await db
        .selectFrom('automation_rule')
        .select(['actions'])
        .where('id', '=', created.id)
        .executeTakeFirstOrThrow();
      const rawSerialized =
        typeof rawRow.actions === 'string' ? rawRow.actions : JSON.stringify(rawRow.actions);
      expect(rawSerialized).not.toContain(secretValue);
      expect(rawSerialized).not.toContain(authHeaderValue);
      expect(rawSerialized).not.toContain(apiKeyValue);
      expect(rawSerialized).toContain('secret_encrypted');
      expect(rawSerialized).toContain('headers_encrypted');

      // Inspect GET list response: redacted
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/databases/${publicColId}/automations?workspace_id=${wsId}`,
        headers: authHeaders(ownerA),
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.body).not.toContain(secretValue);
      expect(listRes.body).not.toContain(authHeaderValue);
      expect(listRes.body).not.toContain(apiKeyValue);
      const listed = AutomationRuleListResponseSchema.parse(listRes.json()).results.find(
        (r) => r.id === created.id,
      )!;
      expect(listed.actions[0]?.type === 'send_webhook' && listed.actions[0].has_secret).toBe(true);

      // PATCH rule round-tripping redacted fields without overwriting secret -> preserves encrypted secret & headers
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${publicColId}/automations/${created.id}`,
        headers: authHeaders(ownerA),
        payload: {
          workspace_id: wsId,
          name: 'Encrypted Webhook Rule Renamed',
          actions: listed.actions.map((a) =>
            a.type === 'send_webhook' ? { ...a, secret: undefined } : a,
          ),
        },
      });
      expect(patchRes.statusCode, patchRes.body).toBe(200);
      expect(patchRes.body).not.toContain(secretValue);

      // Trigger the rule and verify outbound delivery receives real decrypted signature & headers!
      const countBefore = capturedWebhooks.length;
      await app.inject({
        method: 'POST',
        url: `/api/databases/${publicColId}/rows`,
        headers: authHeaders(ownerA),
        payload: { workspace_id: wsId, title: 'Trigger Encrypted Webhook' },
      });

      const procRes = await app.inject({
        method: 'POST',
        url: '/api/automations/process',
        headers: authHeaders(ownerA),
        payload: { workspace_id: wsId },
      });
      expect(procRes.statusCode).toBe(200);
      expect(capturedWebhooks.length).toBeGreaterThan(countBefore);

      const delivered = capturedWebhooks[capturedWebhooks.length - 1]!;
      expect(delivered.url).toBe('https://hooks.public.example/encrypted');
      expect(delivered.headers['authorization']).toBe(authHeaderValue);
      expect(delivered.headers['x-api-key']).toBe(apiKeyValue);
      expect(delivered.headers['x-public-tag']).toBe('yesson-v1');
      const ts = delivered.headers['x-yesson-timestamp']!;
      expect(delivered.headers['x-yesson-signature-256']).toBe(
        computeWebhookSignature(secretValue, ts, delivered.body),
      );
    });
  },
);
