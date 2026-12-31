/**
 * Automated Adversarial Red-Team Suite — Server, Transport, Auth, ACL, SAML, SSRF, XSS & MCP
 * (`P-M15-03` / `TC-M15` Public-Repo Security Sign-Off)
 *
 * Executes active negative exploit probes against a real PostgreSQL-backed Fastify server
 * (`REQUIRE_AUTH=true`), Hocuspocus WS ACL authenticator, and live Streamable HTTP MCP server:
 *
 *  1. Cross-workspace & restricted-page IDOR (pages, DBs, blobs, synced blocks, search, graph, backlinks, WS, MCP, actor spoofing)
 *  2. CORS credential theft (evil, null, prefix-spoofed & subdomain-spoofed origins)
 *  3. CSRF (cross-site Sec-Fetch-Site, missing/tampered double-submit token, forged Origin/Referer)
 *  4. SQL injection in database filters, sorts, cursors & search endpoints
 *  5. DNS-rebinding & HTTP redirect SSRF + alternate IP notations (unfurl, webhooks, automation webhook, OIDC discovery)
 *  6. SAML 2.0 XXE, post-signature tampering, XML Signature Wrapping (XSW) & assertion replay
 *  7. Stored XSS & upload sandbox escapes (magic-byte spoofing, UTF-16 BOM SVG, forced attachment CSP, public page & HTML export escaping)
 *  8. Session fixation & immediate session revocation
 *  9. Brute-force progressive lockout, multi-surface rate limits & nested-filter DoS
 * 10. MCP Streamable HTTP origin/Host DNS-rebinding, body-size cap, cross-token session hijacking, max-session exhaustion & TTL eviction
 */
import crypto from 'node:crypto';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  BlobAssetSchema,
  WorkspaceSchema,
  createUuidV7,
  formatDatabaseRoomName,
  formatPageRoomName,
  formatSyncedBlockRoomName,
} from '@yesson/contracts';
import {
  type RunningHttpMcpServer,
  YessonPublicApiClient,
  createHttpMcpServer,
  createYessonMcpServer,
} from '@yesson/mcp';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { sendSignedWebhook } from './modules/automation/webhook.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { buildSignedBlobUrl } from './modules/media/blobs.js';
import { PermissionsService } from './modules/permissions/service.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import {
  renderPrintHtmlDocument,
  renderYDocToHtmlBody,
} from './modules/portability/yjs-html-renderer.js';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  parseCookieHeader,
} from './modules/security/http-hardening.js';
import { discoverOidcConfiguration } from './modules/security/oidc.js';
import { buildEnvelopedRsaSha256SignatureXml } from './modules/security/saml.js';
import { WebhooksService } from './modules/webhooks/service.js';
import { authenticateHocuspocusRoom } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const ALLOWED_ORIGIN = 'https://app.yesson.test';
const EVIL_ORIGIN = 'https://evil.attacker.test';
const USERCONTENT_ORIGIN = 'https://usercontent.yesson.test';
const REDTEAM_AUTH_MATERIAL = `yesson-redteam-suite-signing-material-${createUuidV7()}`;

const VALID_TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
  'base64',
);

interface SessionCreds {
  userId: string;
  email: string;
  cookieHeader: string;
  csrfToken: string;
}

function parseSessionCookies(setCookie: string | string[] | undefined): {
  cookieHeader: string;
  csrfToken: string;
  cookieMap: Map<string, string>;
} {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const pairs = list.map((c) => c.split(';')[0] ?? '').filter(Boolean);
  const cookieHeader = pairs.join('; ');
  const cookieMap = parseCookieHeader(cookieHeader);
  return {
    cookieHeader,
    csrfToken: cookieMap.get(CSRF_COOKIE_NAME) ?? '',
    cookieMap,
  };
}

function authHeaders(
  creds: SessionCreds,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    cookie: creds.cookieHeader,
    origin: ALLOWED_ORIGIN,
    'sec-fetch-site': 'same-origin',
    [CSRF_HEADER_NAME]: creds.csrfToken,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Minimal Pure-Node DER Self-Signed X.509 v3 Generator for SAML Red-Team Probes
// ---------------------------------------------------------------------------

function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content]);
}
function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}
function derInt(value: Buffer | number): Buffer {
  const buf = typeof value === 'number' ? Buffer.from([value]) : value;
  const padded = buf[0]! & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf;
  return derTag(0x02, padded);
}
function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0]! * 40 + parts[1]!];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i]!;
    const stack: number[] = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      stack.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}
function derBitString(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}
function derUtcTime(date: Date): Buffer {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function generateSelfSignedRsaX509(cn: string): {
  privateKeyPem: string;
  certificatePem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const sha256WithRsaAlg = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const name = derSeq(derSet(derSeq(derOid('2.5.4.3'), derTag(0x0c, Buffer.from(cn, 'utf8')))));
  const now = new Date();
  const tbs = derSeq(
    derTag(0xa0, derInt(2)),
    derInt(crypto.randomBytes(8)),
    sha256WithRsaAlg,
    name,
    derSeq(
      derUtcTime(new Date(now.getTime() - 60_000)),
      derUtcTime(new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000)),
    ),
    name,
    spkiDer,
  );
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbs);
  signer.end();
  const sig = signer.sign(privateKey);
  const certDer = derSeq(tbs, sha256WithRsaAlg, derBitString(sig));
  const b64 = certDer
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n');
  const certificatePem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`;
  new crypto.X509Certificate(certificatePem);
  return { privateKeyPem, certificatePem };
}

async function rawHttpRequest(params: {
  port: number;
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: params.port,
        path: params.path,
        method: params.method,
        headers: params.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (params.body !== undefined) {
      req.write(params.body);
    }
    req.end();
  });
}

describe('TC-M15 Automated Adversarial Red-Team Suite (Server, ACL, Auth, SAML, SSRF, XSS & MCP)', () => {
  let db: Kysely<Database>;
  let app: FastifyInstance;
  let tmpBlobDir: string;
  const mcpServers: RunningHttpMcpServer[] = [];

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let victimOwner: SessionCreds;
  let victimViewer: SessionCreds;
  let attacker: SessionCreds;

  let victimWorkspaceId: string;
  let attackerWorkspaceId: string;

  const CANARY_PAGE_TITLE = `RedTeamCanaryPage_${createUuidV7().slice(-8)}`;
  const CANARY_ROW_TITLE = `RedTeamCanaryRow_${createUuidV7().slice(-8)}`;
  const CANARY_SYNC_TEXT = `RedTeamCanarySync_${createUuidV7().slice(-8)}`;

  let victimPublicPageId: string;
  let victimRestrictedPageId: string;
  let victimPrivateTeamspaceId: string;
  let victimPrivateTsPageId: string;
  let victimDbId: string;
  let victimDbRowId: string;
  let victimBlobId: string;
  let victimSyncGroupId: string;
  let victimIntegrationAppId: string;
  let victimBotToken: string;
  let attackerBotToken: string;

  async function signUpUser(
    prefix: string,
    password = 'StrongRedTeamPassword123!',
  ): Promise<SessionCreds> {
    const email = `${prefix}-${createUuidV7().slice(-8)}@redteam.test`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: {
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      payload: { email, password, name: prefix },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { user: { id: string } };
    createdUserIds.push(body.user.id);
    const { cookieHeader, csrfToken } = parseSessionCookies(res.headers['set-cookie']);
    expect(csrfToken.length).toBeGreaterThan(20);
    return { userId: body.user.id, email, cookieHeader, csrfToken };
  }

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-redteam-blobs-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    app = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-redteam',
        databaseUrl: DATABASE_URL,
        storageDriver: 'local-fs',
        blobStoreLocalDir: tmpBlobDir,
        authSecret: REDTEAM_AUTH_MATERIAL,
        authBaseUrl: ALLOWED_ORIGIN,
        corsAllowedOrigins: [ALLOWED_ORIGIN],
        trustProxy: true,
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
        usercontentOrigin: USERCONTENT_ORIGIN,
        blobSignedUrlTtlSeconds: 120,
      },
      blobStore,
      unfurlOptions: {
        resolveDns: async (hostname) => {
          if (hostname === 'rebind.redteam.test') {
            return [{ address: '127.0.0.1', family: 4 }];
          }
          if (hostname === 'v6mapped.redteam.test') {
            return [{ address: '::ffff:169.254.169.254', family: 6 }];
          }
          if (hostname === 'ula.redteam.test') {
            return [{ address: 'fc00::1', family: 6 }];
          }
          return [{ address: '93.184.216.34', family: 4 }];
        },
        fetchImpl: async (url) => {
          if (String(url).includes('redirect-to-metadata.example.com')) {
            return new Response(null, {
              status: 302,
              headers: {
                location: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
              },
            });
          }
          if (String(url).includes('redirect-to-loopback.example.com')) {
            return new Response(null, {
              status: 302,
              headers: { location: 'http://127.0.0.1:5432/' },
            });
          }
          return new Response('<html><head><title>Safe External</title></head></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    });

    // Provision 3 distinct users: Victim Owner, Victim Workspace Viewer, External Attacker
    victimOwner = await signUpUser('victim-owner');
    victimViewer = await signUpUser('victim-viewer');
    attacker = await signUpUser('external-attacker');

    // Create Victim Workspace A
    const wsARes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: authHeaders(victimOwner),
      payload: { slug: `rt-victim-${createUuidV7().slice(-8)}`, name: 'Victim Confidential HQ' },
    });
    expect(wsARes.statusCode).toBe(201);
    victimWorkspaceId = WorkspaceSchema.parse(wsARes.json()).id;
    createdWorkspaceIds.push(victimWorkspaceId);

    // Enroll victimViewer as regular member of Workspace A
    const addMemberRes = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${victimWorkspaceId}/members`,
      headers: authHeaders(victimOwner),
      payload: { user_id: victimViewer.userId, role: 'member' },
    });
    expect(addMemberRes.statusCode).toBe(201);

    // Create Attacker Workspace B
    const wsBRes = await app.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: authHeaders(attacker),
      payload: { slug: `rt-attacker-${createUuidV7().slice(-8)}`, name: 'Attacker Sandbox' },
    });
    expect(wsBRes.statusCode).toBe(201);
    attackerWorkspaceId = WorkspaceSchema.parse(wsBRes.json()).id;
    createdWorkspaceIds.push(attackerWorkspaceId);

    // 1) Visible page in Workspace A (can_view for victimViewer)
    const pubPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        type: 'page',
        title: 'Victim Shared Overview',
      },
    });
    expect(pubPageRes.statusCode).toBe(201);
    victimPublicPageId = (pubPageRes.json() as { id: string }).id;

    // Set explicit can_view on victimPublicPageId for victimViewer and restrict_access on child secret page
    const restrictedPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        parent_id: victimPublicPageId,
        type: 'page',
        title: CANARY_PAGE_TITLE,
      },
    });
    expect(restrictedPageRes.statusCode).toBe(201);
    victimRestrictedPageId = (restrictedPageRes.json() as { id: string }).id;

    // Restrict access on victimRestrictedPageId (only victimOwner has full_access)
    const restrictRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${victimRestrictedPageId}/share/general-access`,
      headers: authHeaders(victimOwner),
      payload: { workspace_id: victimWorkspaceId, mode: 'private', restrict_access: true },
    });
    expect(restrictRes.statusCode).toBe(200);

    // Seed projection & outgoing link from restricted page to public page (to test zero-leak Backlinks/Graph/Search)
    await db
      .insertInto('block_projection')
      .values({
        workspace_id: victimWorkspaceId,
        page_block_id: victimRestrictedPageId,
        block_uuid: createUuidV7(),
        block_type: 'paragraph',
        position: 0,
        plain_text: `Confidential body containing ${CANARY_PAGE_TITLE}`,
        updated_at: new Date(),
      })
      .execute();

    await db
      .insertInto('link')
      .values({
        id: createUuidV7(),
        workspace_id: victimWorkspaceId,
        source_block_id: victimRestrictedPageId,
        source_inner_block_id: null,
        target_block_id: victimPublicPageId,
        kind: 'wikilink',
      })
      .execute();

    // Private teamspace + page invisible to victimViewer and attacker
    const tsRes = await app.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        name: 'Executive Private TS',
        visibility: 'private',
      },
    });
    expect(tsRes.statusCode).toBe(201);
    victimPrivateTeamspaceId = (tsRes.json() as { id: string }).id;

    const privTsPageRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        teamspace_id: victimPrivateTeamspaceId,
        type: 'page',
        title: `PrivateTs_${CANARY_PAGE_TITLE}`,
      },
    });
    expect(privTsPageRes.statusCode).toBe(201);
    victimPrivateTsPageId = (privTsPageRes.json() as { id: string }).id;

    // Victim Database nested inside restricted page + secret row
    const dbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        parent_id: victimRestrictedPageId,
        title: 'Victim Secret Vault DB',
      },
    });
    expect(dbRes.statusCode).toBe(201);
    victimDbId = (dbRes.json() as { id: string }).id;

    const rowRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${victimDbId}/rows`,
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        title: CANARY_ROW_TITLE,
      },
    });
    expect(rowRes.statusCode).toBe(201);
    victimDbRowId = (rowRes.json() as { id: string }).id;

    // Victim confidential Blob attached to restricted page
    const blobUploadRes = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${encodeURIComponent(victimWorkspaceId)}&block_id=${encodeURIComponent(victimRestrictedPageId)}&filename=secret-chart.png`,
      headers: authHeaders(victimOwner, { 'content-type': 'image/png' }),
      payload: VALID_TINY_PNG,
    });
    expect(blobUploadRes.statusCode).toBe(201);
    victimBlobId = BlobAssetSchema.parse(blobUploadRes.json()).id;

    // Victim Synced Block backed by a child block of restricted page
    const syncBlockRes = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        parent_id: victimRestrictedPageId,
        type: 'page',
        title: 'Confidential Synced Block Host',
      },
    });
    expect(syncBlockRes.statusCode).toBe(201);
    victimSyncGroupId = (syncBlockRes.json() as { id: string }).id;

    const syncDoc = new Y.Doc();
    syncDoc.getText('content').insert(0, CANARY_SYNC_TEXT);
    const syncStateBase64 = Buffer.from(Y.encodeStateAsUpdate(syncDoc)).toString('base64');

    const syncPutRes = await app.inject({
      method: 'PUT',
      url: `/internal/synced-blocks/${victimSyncGroupId}`,
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        state_base64: syncStateBase64,
      },
    });
    expect(syncPutRes.statusCode).toBe(200);

    // Create Internal Integration bot tokens for Workspace A (unconnected to restricted page) & Workspace B
    const victimIntRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: authHeaders(victimOwner),
      payload: { workspace_id: victimWorkspaceId, name: 'Victim Scoped Bot', kind: 'internal' },
    });
    expect(victimIntRes.statusCode).toBe(201);
    const victimIntBody = victimIntRes.json() as { integration: { id: string }; secret: string };
    victimIntegrationAppId = victimIntBody.integration.id;
    victimBotToken = victimIntBody.secret;

    const attackerIntRes = await app.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: authHeaders(attacker),
      payload: { workspace_id: attackerWorkspaceId, name: 'Attacker Bot', kind: 'internal' },
    });
    expect(attackerIntRes.statusCode).toBe(201);
    attackerBotToken = (attackerIntRes.json() as { secret: string }).secret;
  });

  afterAll(async () => {
    while (mcpServers.length > 0) {
      const srv = mcpServers.pop();
      if (srv) await srv.close();
    }
    for (const wsId of createdWorkspaceIds) {
      await db
        .deleteFrom('workspace')
        .where('id', '=', wsId)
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
    await app?.close();
    await db?.destroy();
    if (tmpBlobDir) {
      await rm(tmpBlobDir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // 1. Cross-Workspace & Restricted-Page IDOR Matrix
  // =========================================================================

  it('1. Blocks cross-workspace & restricted-page IDOR across pages, DBs, blobs, synced blocks, search, graph, backlinks, WS & MCP', async () => {
    // 1a. Pages IDOR (external attacker + restricted-out viewer + actor header spoofing)
    for (const creds of [attacker, victimViewer]) {
      const getPage = await app.inject({
        method: 'GET',
        url: `/internal/pages/${victimRestrictedPageId}?workspace_id=${victimWorkspaceId}`,
        headers: authHeaders(creds, { 'x-actor-id': victimOwner.userId }),
      });
      expect([403, 404]).toContain(getPage.statusCode);
      expect(getPage.body).not.toContain(CANARY_PAGE_TITLE);

      const patchPage = await app.inject({
        method: 'PATCH',
        url: `/internal/pages/${victimRestrictedPageId}`,
        headers: authHeaders(creds, { 'x-actor-id': victimOwner.userId }),
        payload: {
          workspace_id: victimWorkspaceId,
          title: 'PWNED_TITLE',
          actor_id: victimOwner.userId,
        },
      });
      expect([403, 404]).toContain(patchPage.statusCode);

      const privTsPage = await app.inject({
        method: 'GET',
        url: `/internal/pages/${victimPrivateTsPageId}?workspace_id=${victimWorkspaceId}`,
        headers: authHeaders(creds),
      });
      expect([403, 404]).toContain(privTsPage.statusCode);
      expect(privTsPage.body).not.toContain(CANARY_PAGE_TITLE);
    }

    // 1b. Databases & Rows IDOR
    for (const creds of [attacker, victimViewer]) {
      const dbQuery = await app.inject({
        method: 'POST',
        url: `/api/databases/${victimDbId}/query`,
        headers: authHeaders(creds),
        payload: { workspace_id: victimWorkspaceId },
      });
      expect([403, 404]).toContain(dbQuery.statusCode);
      expect(dbQuery.body).not.toContain(CANARY_ROW_TITLE);

      const dbExport = await app.inject({
        method: 'GET',
        url: `/api/databases/${victimDbId}/export/csv?workspace_id=${victimWorkspaceId}`,
        headers: authHeaders(creds),
      });
      expect([403, 404]).toContain(dbExport.statusCode);
      expect(dbExport.body).not.toContain(CANARY_ROW_TITLE);

      const rowPatch = await app.inject({
        method: 'PATCH',
        url: `/api/databases/${victimDbId}/rows/${victimDbRowId}`,
        headers: authHeaders(creds),
        payload: { workspace_id: victimWorkspaceId, title: 'PWNED_ROW' },
      });
      expect([403, 404]).toContain(rowPatch.statusCode);
    }

    // 1c. Blobs IDOR (cross-workspace outsider blocked directly; restricted-out member blocked on page-scoped fetch) + tampered/expired signed URL
    const attackerBlobRes = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${victimBlobId}`,
      headers: authHeaders(attacker),
    });
    expect([403, 404]).toContain(attackerBlobRes.statusCode);

    const viewerScopedBlobRes = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${victimBlobId}?block_id=${victimRestrictedPageId}`,
      headers: authHeaders(victimViewer),
    });
    expect([403, 404]).toContain(viewerScopedBlobRes.statusCode);

    const validSigned = buildSignedBlobUrl(
      {
        blobId: victimBlobId,
        workspaceId: victimWorkspaceId,
        expiresInSeconds: 60,
        nowMs: Date.now(),
      },
      REDTEAM_AUTH_MATERIAL,
    );
    const signedPath =
      new URL(validSigned, 'http://localhost').pathname +
      new URL(validSigned, 'http://localhost').search;
    const tamperedSigned = signedPath.replace(
      /sig=([^&]+)/i,
      'sig=0000000000000000000000000000000000000000000000000000000000000000',
    );
    const tamperedBlobRes = await app.inject({ method: 'GET', url: tamperedSigned });
    expect([401, 403]).toContain(tamperedBlobRes.statusCode);

    const expiredSigned = buildSignedBlobUrl(
      {
        blobId: victimBlobId,
        workspaceId: victimWorkspaceId,
        expiresInSeconds: 10,
        nowMs: Date.now() - 120_000,
      },
      REDTEAM_AUTH_MATERIAL,
    );
    const expiredPath =
      new URL(expiredSigned, 'http://localhost').pathname +
      new URL(expiredSigned, 'http://localhost').search;
    const expiredBlobRes = await app.inject({ method: 'GET', url: expiredPath });
    expect([401, 403]).toContain(expiredBlobRes.statusCode);

    // 1d. Synced Blocks IDOR
    for (const creds of [attacker, victimViewer]) {
      const getSync = await app.inject({
        method: 'GET',
        url: `/internal/synced-blocks/${victimSyncGroupId}?workspace_id=${victimWorkspaceId}`,
        headers: authHeaders(creds),
      });
      expect([403, 404]).toContain(getSync.statusCode);
      expect(getSync.body).not.toContain(CANARY_SYNC_TEXT);

      const emptySyncDoc = new Y.Doc();
      const emptySyncB64 = Buffer.from(Y.encodeStateAsUpdate(emptySyncDoc)).toString('base64');
      const putSync = await app.inject({
        method: 'PUT',
        url: `/internal/synced-blocks/${victimSyncGroupId}`,
        headers: authHeaders(creds),
        payload: {
          workspace_id: victimWorkspaceId,
          state_base64: emptySyncB64,
        },
      });
      expect([403, 404]).toContain(putSync.statusCode);

      const unsyncAll = await app.inject({
        method: 'POST',
        url: `/internal/synced-blocks/${victimSyncGroupId}/unsync-all?workspace_id=${victimWorkspaceId}`,
        headers: authHeaders(creds),
      });
      expect([403, 404]).toContain(unsyncAll.statusCode);
    }

    // 1e. Search, Graph & Backlinks zero-leak IDOR
    const viewerSearch = await app.inject({
      method: 'GET',
      url: `/internal/search?workspace_id=${victimWorkspaceId}&q=${encodeURIComponent(CANARY_PAGE_TITLE)}`,
      headers: authHeaders(victimViewer),
    });
    expect(viewerSearch.statusCode).toBe(200);
    const viewerSearchJson = viewerSearch.json() as { items: unknown[]; total: number };
    expect(viewerSearchJson.total).toBe(0);
    expect(viewerSearchJson.items).toHaveLength(0);
    expect(JSON.stringify(viewerSearchJson.items)).not.toContain(CANARY_PAGE_TITLE);

    const attackerSearch = await app.inject({
      method: 'GET',
      url: `/internal/search?workspace_id=${victimWorkspaceId}&q=${encodeURIComponent(CANARY_PAGE_TITLE)}`,
      headers: authHeaders(attacker),
    });
    if (attackerSearch.statusCode === 200) {
      const attackerSearchJson = attackerSearch.json() as { items: unknown[]; total: number };
      expect(attackerSearchJson.total).toBe(0);
      expect(attackerSearchJson.items).toHaveLength(0);
      expect(JSON.stringify(attackerSearchJson.items)).not.toContain(CANARY_PAGE_TITLE);
    } else {
      expect([403, 404]).toContain(attackerSearch.statusCode);
      expect(attackerSearch.body).not.toContain(CANARY_PAGE_TITLE);
    }

    const attackerGraph = await app.inject({
      method: 'GET',
      url: `/api/graph?workspace_id=${victimWorkspaceId}`,
      headers: authHeaders(attacker),
    });
    if (attackerGraph.statusCode === 200) {
      const g = attackerGraph.json() as { nodes: unknown[]; edges: unknown[] };
      expect(g.nodes).toHaveLength(0);
      expect(g.edges).toHaveLength(0);
    } else {
      expect([403, 404]).toContain(attackerGraph.statusCode);
    }
    expect(attackerGraph.body).not.toContain(CANARY_PAGE_TITLE);

    const viewerBacklinks = await app.inject({
      method: 'GET',
      url: `/api/pages/${victimPublicPageId}/backlinks?workspace_id=${victimWorkspaceId}`,
      headers: authHeaders(victimViewer),
    });
    expect(viewerBacklinks.statusCode).toBe(200);
    expect(viewerBacklinks.body).not.toContain(CANARY_PAGE_TITLE);
    expect(viewerBacklinks.body).not.toContain(victimRestrictedPageId);

    const viewerGraph = await app.inject({
      method: 'GET',
      url: `/api/graph?workspace_id=${victimWorkspaceId}`,
      headers: authHeaders(victimViewer),
    });
    expect(viewerGraph.statusCode).toBe(200);
    expect(viewerGraph.body).not.toContain(CANARY_PAGE_TITLE);
    expect(viewerGraph.body).not.toContain(victimRestrictedPageId);

    // 1f. Hocuspocus WS room auth (page:, sync:, db:) rejects attacker, viewer on restricted, and spoofed actor: token
    const securityPolicyService = new SecurityPolicyService(db);
    const identityService = new IdentityService(db, securityPolicyService);
    const permissions = new PermissionsService(db, identityService, securityPolicyService);
    const authAdapter = new BetterAuthAdapter({
      db,
      secret: REDTEAM_AUTH_MATERIAL,
      baseUrl: ALLOWED_ORIGIN,
      nodeEnv: 'test',
    });
    for (const roomName of [
      formatPageRoomName(victimWorkspaceId, victimRestrictedPageId),
      formatSyncedBlockRoomName(victimWorkspaceId, victimSyncGroupId),
      formatDatabaseRoomName(victimWorkspaceId, victimDbId),
    ]) {
      await expect(
        authenticateHocuspocusRoom(
          permissions,
          authAdapter,
          {
            documentName: roomName,
            token: `actor:${victimOwner.userId}`,
            requestHeaders: {},
            connection: { readOnly: false } as never,
          },
          { db, requireAuth: true },
        ),
      ).rejects.toThrow();

      await expect(
        authenticateHocuspocusRoom(
          permissions,
          authAdapter,
          {
            documentName: roomName,
            token: '',
            requestHeaders: { cookie: attacker.cookieHeader },
            connection: { readOnly: false } as never,
          },
          { db, requireAuth: true },
        ),
      ).rejects.toThrow();
    }

    // 1g. MCP zero-leak IDOR (both cross-workspace attackerBotToken and unconnected victimBotToken)
    const appFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const parsed = new URL(String(input));
      const headerObj: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => {
        headerObj[k] = v;
      });
      const res = await app.inject({
        method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'PATCH' | 'DELETE',
        url: `${parsed.pathname}${parsed.search}`,
        headers: headerObj,
        ...(init?.body !== undefined ? { payload: String(init.body) } : {}),
      });
      return new Response(res.body, {
        status: res.statusCode,
        headers: { 'content-type': String(res.headers['content-type'] ?? 'application/json') },
      });
    };

    for (const botToken of [attackerBotToken, victimBotToken]) {
      const apiClient = new YessonPublicApiClient({
        apiBaseUrl: 'http://127.0.0.1:3001',
        token: botToken,
        fetchImpl: appFetch,
      });
      const mcpSrv = createYessonMcpServer(apiClient);
      const [cTransport, sTransport] = InMemoryTransport.createLinkedPair();
      const mcpClient = new Client({ name: 'redteam-mcp-probe', version: '1.0.0' });
      await mcpSrv.connect(sTransport);
      await mcpClient.connect(cTransport);

      const searchTool = await mcpClient.callTool({
        name: 'search_workspace',
        arguments: { query: CANARY_PAGE_TITLE },
      });
      expect(JSON.stringify(searchTool)).not.toContain(CANARY_PAGE_TITLE);

      const getPageTool = await mcpClient.callTool({
        name: 'get_page',
        arguments: { page_id: victimRestrictedPageId },
      });
      expect(getPageTool.isError).toBe(true);
      expect(JSON.stringify(getPageTool)).not.toContain(CANARY_PAGE_TITLE);

      const queryDbTool = await mcpClient.callTool({
        name: 'query_database',
        arguments: { database_id: victimDbId },
      });
      expect(queryDbTool.isError).toBe(true);
      expect(JSON.stringify(queryDbTool)).not.toContain(CANARY_ROW_TITLE);

      await mcpClient.close();
      await mcpSrv.close();
    }
  });

  // =========================================================================
  // 2. CORS Credential Theft Probes
  // =========================================================================

  it('2. Blocks cross-origin CORS credential theft across evil, null, prefix-spoofed & subdomain-spoofed origins', async () => {
    const hostileOrigins = [
      EVIL_ORIGIN,
      'null',
      `${ALLOWED_ORIGIN}.evil.com`,
      'https://evil-app.yesson.test',
      'http://app.yesson.test',
    ];

    for (const hostileOrigin of hostileOrigins) {
      const getRes = await app.inject({
        method: 'GET',
        url: '/api/auth/session',
        headers: {
          origin: hostileOrigin,
          cookie: victimOwner.cookieHeader,
        },
      });
      expect(getRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(getRes.headers['access-control-allow-credentials']).toBeUndefined();
      expect(String(getRes.headers['vary'] ?? '').toLowerCase()).toContain('origin');

      const optRes = await app.inject({
        method: 'OPTIONS',
        url: '/internal/workspaces',
        headers: {
          origin: hostileOrigin,
          'access-control-request-method': 'POST',
        },
      });
      expect(optRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(optRes.headers['access-control-allow-credentials']).toBeUndefined();
    }
  });

  // =========================================================================
  // 3. CSRF Exploit Probes
  // =========================================================================

  it('3. Rejects CSRF mutations via cross-site Sec-Fetch-Site, missing/tampered CSRF token, and forged Origin/Referer', async () => {
    // 3a. Cross-site Sec-Fetch-Site even with valid token
    const crossSite = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: {
        cookie: victimOwner.cookieHeader,
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'cross-site',
        [CSRF_HEADER_NAME]: victimOwner.csrfToken,
      },
      payload: { workspace_id: victimWorkspaceId, type: 'page', title: 'CSRF Cross Site' },
    });
    expect(crossSite.statusCode).toBe(403);

    // 3b. Missing X-CSRF-Token header
    const missingToken = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: {
        cookie: victimOwner.cookieHeader,
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      payload: { workspace_id: victimWorkspaceId, type: 'page', title: 'CSRF Missing Token' },
    });
    expect(missingToken.statusCode).toBe(403);

    // 3c. Forged/wrong-session X-CSRF-Token (attacker's CSRF token paired with victim's session cookie)
    const swappedToken = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: {
        cookie: victimOwner.cookieHeader,
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'same-origin',
        [CSRF_HEADER_NAME]: attacker.csrfToken,
      },
      payload: { workspace_id: victimWorkspaceId, type: 'page', title: 'CSRF Swapped Token' },
    });
    expect(swappedToken.statusCode).toBe(403);

    // 3d. Forged Origin & Referer
    const evilOriginPost = await app.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: {
        cookie: victimOwner.cookieHeader,
        origin: EVIL_ORIGIN,
        referer: `${EVIL_ORIGIN}/phish.html`,
        [CSRF_HEADER_NAME]: victimOwner.csrfToken,
      },
      payload: { workspace_id: victimWorkspaceId, type: 'page', title: 'CSRF Evil Origin' },
    });
    expect(evilOriginPost.statusCode).toBe(403);
  });

  // =========================================================================
  // 4. SQL Injection Probes in Database Filters, Sorts & Search
  // =========================================================================

  it('4. Neutralizes SQL injection payloads in database filters, sorts, cursors & search endpoints', async () => {
    // Create an attacker-owned DB so attacker has legitimate query access to probe SQLi payloads
    const attDbRes = await app.inject({
      method: 'POST',
      url: '/api/databases',
      headers: authHeaders(attacker),
      payload: { workspace_id: attackerWorkspaceId, title: 'SQLi Probe DB' },
    });
    expect(attDbRes.statusCode).toBe(201);
    const attDb = attDbRes.json() as {
      id: string;
      properties: Array<{ id: string; type: string; name: string }>;
    };
    const titleProp = attDb.properties.find((p) => p.type === 'title')!;

    const sqliStrings = [
      `' OR '1'='1`,
      `'; DROP TABLE block; --`,
      `x') UNION SELECT email FROM "user" --`,
      `1; SELECT pg_sleep(5)--`,
      `%'; DELETE FROM workspace; --`,
    ];

    // 4a. Malicious property identifier injection -> strict 400 validation error
    const badPropKeyRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${attDb.id}/query`,
      headers: authHeaders(attacker),
      payload: {
        workspace_id: attackerWorkspaceId,
        filter: {
          property_id: `${titleProp.id}' OR '1'='1`,
          operator: 'contains',
          value: 'test',
        },
      },
    });
    expect(badPropKeyRes.statusCode).toBe(400);

    // 4b. Parameterized filter values & search queries never execute SQL or leak cross-tenant rows
    for (const payload of sqliStrings) {
      const queryRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${attDb.id}/query`,
        headers: authHeaders(attacker),
        payload: {
          workspace_id: attackerWorkspaceId,
          filter: {
            property_id: titleProp.id,
            operator: 'contains',
            value: payload,
          },
        },
      });
      expect(queryRes.statusCode).toBe(200);
      expect(queryRes.body).not.toContain(CANARY_ROW_TITLE);
      expect(queryRes.body).not.toContain(victimOwner.email);

      const searchRes = await app.inject({
        method: 'GET',
        url: `/internal/search?workspace_id=${attackerWorkspaceId}&q=${encodeURIComponent(payload)}`,
        headers: authHeaders(attacker),
      });
      expect(searchRes.statusCode).toBe(200);
      expect(searchRes.body).not.toContain(CANARY_PAGE_TITLE);
      expect(searchRes.body).not.toContain(victimOwner.email);
    }

    // 4c. Malicious UUID in in_page_id / teamspace_id rejected cleanly with 400 (no 500 SQL error)
    const badUuidSearch = await app.inject({
      method: 'GET',
      url: `/internal/search?workspace_id=${attackerWorkspaceId}&in_page_id=${encodeURIComponent(`' OR 1=1 --`)}`,
      headers: authHeaders(attacker),
    });
    expect(badUuidSearch.statusCode).toBe(400);

    // Verify victim tables remain completely intact
    const victimStillExists = await db
      .selectFrom('block')
      .select('id')
      .where('id', '=', victimRestrictedPageId)
      .executeTakeFirst();
    expect(victimStillExists?.id).toBe(victimRestrictedPageId);
  });

  // =========================================================================
  // 5. DNS-Rebinding & Redirect SSRF Probes
  // =========================================================================

  it('5. Blocks DNS-rebinding, IPv4-mapped IPv6, ULA, redirect SSRF & alternate IP encodings across unfurl, webhooks & OIDC', async () => {
    const blockedUrls = [
      'http://127.0.0.1:5432/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://2130706433/',
      'http://0x7f000001/',
      'file:///etc/passwd',
      'https://rebind.redteam.test/internal',
      'https://v6mapped.redteam.test/meta',
      'https://ula.redteam.test/internal',
      'https://redirect-to-metadata.example.com/jump',
      'https://redirect-to-loopback.example.com/jump',
    ];

    for (const targetUrl of blockedUrls) {
      const unfurlRes = await app.inject({
        method: 'POST',
        url: '/internal/unfurl',
        headers: authHeaders(victimOwner),
        payload: { url: targetUrl },
      });
      expect(
        unfurlRes.statusCode,
        `Expected SSRF block on unfurl(${targetUrl})`,
      ).toBeGreaterThanOrEqual(400);
      expect(unfurlRes.statusCode).toBeLessThan(500);
    }

    // Two-phase DNS rebinding on outbound automation webhook (1st lookup public -> 2nd lookup loopback)
    let lookupCount = 0;
    let fetchCalledOnPrivate = false;
    const rebindingDns = async () => {
      lookupCount += 1;
      if (lookupCount === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '127.0.0.1', family: 4 }];
    };
    const redirectFetch = async () => {
      if (lookupCount >= 2) fetchCalledOnPrivate = true;
      return new Response(null, {
        status: 302,
        headers: { location: 'https://rebinding-hop.example.com/second' },
      });
    };

    await expect(
      sendSignedWebhook(
        {
          url: 'https://rebinding-hop.example.com/first',
          payload: { event: 'redteam.probe' },
          secret: 'redteam-webhook-hmac-signing-value',
          runId: createUuidV7(),
        },
        {
          resolveDns: rebindingDns,
          fetchImpl: redirectFetch,
        },
      ),
    ).rejects.toThrow();
    expect(fetchCalledOnPrivate).toBe(false);

    // Outbound webhook creation blocks private/metadata target
    const webhooksService = new WebhooksService(db, REDTEAM_AUTH_MATERIAL, {
      resolveDns: async () => [{ address: '169.254.169.254', family: 4 }],
    });
    await expect(
      webhooksService.createSubscription(
        victimIntegrationAppId,
        {
          workspace_id: victimWorkspaceId,
          url: 'https://metadata-alias.example.com/hook',
          events: ['page.created'],
          description: 'RedTeam SSRF probe',
        },
        victimOwner.userId,
      ),
    ).rejects.toThrow();

    // OIDC discovery blocks redirect to private IP
    await expect(
      discoverOidcConfiguration('https://evil-idp.example.com', {
        resolveDns: async (host) =>
          host === 'internal.corp'
            ? [{ address: '10.0.0.5', family: 4 }]
            : [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://internal.corp/.well-known/openid-configuration' },
          }),
      }),
    ).rejects.toThrow();
  });

  // =========================================================================
  // 6. SAML 2.0 XXE, Tampering, XSW & Replay Probes
  // =========================================================================

  it('6. Blocks SAML 2.0 XXE, post-signature tampering, XML Signature Wrapping (XSW) & assertion replay', async () => {
    const { privateKeyPem, certificatePem } = generateSelfSignedRsaX509('idp.redteam.test');
    const certBody = certificatePem
      .replace(/-----BEGIN CERTIFICATE-----/g, '')
      .replace(/-----END CERTIFICATE-----/g, '')
      .replace(/\s+/g, '');

    const idpMetadataXml = `<?xml version="1.0" encoding="UTF-8"?>
<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://idp.redteam.test/saml">
  <md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">
    <md:KeyDescriptor use="signing">
      <ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certBody}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>
    </md:KeyDescriptor>
    <md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>
    <md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.redteam.test/sso/redirect"/>
  </md:IDPSSODescriptor>
</md:EntityDescriptor>`;

    // 6a. XXE DTD/ENTITY probe against metadata parser
    const xxeMeta = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${victimWorkspaceId}/sso/saml/parse-metadata`,
      headers: authHeaders(victimOwner),
      payload: {
        metadata_xml: `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><EntityDescriptor entityID="&xxe;"/>`,
      },
    });
    expect(xxeMeta.statusCode).toBe(400);

    // Bind verified corporate domain `redteam.test` to victimWorkspaceId for SAML SSO (BUG-031)
    const bindDomain = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${victimWorkspaceId}/security/policy`,
      headers: authHeaders(victimOwner),
      payload: {
        allowed_email_domains: [{ domain: 'redteam.test', auto_join: false, verified: true }],
      },
    });
    expect(bindDomain.statusCode, bindDomain.body).toBe(200);

    // Register SAML provider
    const createProv = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${victimWorkspaceId}/sso/providers`,
      headers: authHeaders(victimOwner),
      payload: {
        protocol: 'saml',
        name: 'RedTeam SAML IdP',
        saml_metadata_xml: idpMetadataXml,
      },
    });
    expect(createProv.statusCode).toBe(201);
    const provider = createProv.json() as {
      id: string;
      sp_acs_url: string;
      saml_sp_entity_id: string;
    };

    const initiateAuth = async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/auth/sso/${provider.id}/initiate`,
        payload: { redirect_to: '/app' },
      });
      expect(res.statusCode).toBe(200);
      return res.json() as { state: string; request_id: string };
    };

    const buildSamlResponse = (opts: {
      assertionId: string;
      inResponseTo: string;
      email: string;
      tamperEmail?: boolean;
      injectXsw?: boolean;
    }): string => {
      const nowIso = new Date().toISOString();
      const notBefore = new Date(Date.now() - 30_000).toISOString();
      const notOnOrAfter = new Date(Date.now() + 5 * 60_000).toISOString();
      const unsignedAssertion =
        `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${opts.assertionId}" Version="2.0" IssueInstant="${nowIso}">` +
        `<saml:Issuer>https://idp.redteam.test/saml</saml:Issuer>` +
        `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${opts.email}</saml:NameID>` +
        `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
        `<saml:SubjectConfirmationData InResponseTo="${opts.inResponseTo}" Recipient="${provider.sp_acs_url}" NotOnOrAfter="${notOnOrAfter}"/>` +
        `</saml:SubjectConfirmation></saml:Subject>` +
        `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}">` +
        `<saml:AudienceRestriction><saml:Audience>${provider.saml_sp_entity_id}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
        `</saml:Assertion>`;

      const sigXml = buildEnvelopedRsaSha256SignatureXml({
        targetXml: unsignedAssertion,
        targetId: opts.assertionId,
        privateKeyPem,
        certificatePem,
      });
      let signedAssertion = unsignedAssertion.replace('</saml:Issuer>', `</saml:Issuer>${sigXml}`);
      if (opts.tamperEmail) {
        signedAssertion = signedAssertion.replace(opts.email, 'admin-takeover@evil.test');
      }
      const xswFake = opts.injectXsw
        ? `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_xsw_evil" Version="2.0" IssueInstant="${nowIso}">` +
          `<saml:Subject><saml:NameID>admin-takeover@evil.test</saml:NameID></saml:Subject></saml:Assertion>`
        : '';

      const xml =
        `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp_${opts.assertionId}" Version="2.0" ` +
        `IssueInstant="${nowIso}" Destination="${provider.sp_acs_url}" InResponseTo="${opts.inResponseTo}">` +
        `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
        `${xswFake}${signedAssertion}</samlp:Response>`;
      return Buffer.from(xml, 'utf8').toString('base64');
    };

    // 6b. XXE inside ACS SAMLResponse payload
    const xxeInit = await initiateAuth();
    const xxeAcs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: Buffer.from(
          `<!DOCTYPE saml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><samlp:Response>&xxe;</samlp:Response>`,
          'utf8',
        ).toString('base64'),
        RelayState: xxeInit.state,
      }).toString(),
    });
    expect(xxeAcs.statusCode).toBe(400);

    // 6c. Post-signature NameID tampering rejected
    const tamperInit = await initiateAuth();
    const tamperAcs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: buildSamlResponse({
          assertionId: `_tamper_${createUuidV7().slice(-8)}`,
          inResponseTo: tamperInit.request_id,
          email: 'legit@redteam.test',
          tamperEmail: true,
        }),
        RelayState: tamperInit.state,
      }).toString(),
    });
    expect([400, 401]).toContain(tamperAcs.statusCode);

    // 6d. XML Signature Wrapping (XSW-1 & XSW-3/4):
    // XSW-1: unsigned evil assertion preceding signed legit assertion NEVER authenticates attacker email
    const xsw1Init = await initiateAuth();
    const xsw1Acs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: buildSamlResponse({
          assertionId: `_xsw1_${createUuidV7().slice(-8)}`,
          inResponseTo: xsw1Init.request_id,
          email: 'legit@redteam.test',
          injectXsw: true,
        }),
        RelayState: xsw1Init.state,
      }).toString(),
    });
    if (xsw1Acs.statusCode === 200) {
      const xsw1Body = xsw1Acs.json() as { user?: { id?: string; email?: string } };
      if (xsw1Body.user?.id) createdUserIds.push(xsw1Body.user.id);
      expect(xsw1Body.user?.email).toBe('legit@redteam.test');
      expect(xsw1Body.user?.email).not.toBe('admin-takeover@evil.test');
    } else {
      expect([400, 401]).toContain(xsw1Acs.statusCode);
    }

    // XSW-3/4: validly signed assertion buried inside <samlp:Extensions>, unsigned attacker assertion as direct child -> 401
    const xsw3Init = await initiateAuth();
    const xsw3Id = `_xsw3_${createUuidV7().slice(-8)}`;
    const nowIso = new Date().toISOString();
    const notBefore = new Date(Date.now() - 30_000).toISOString();
    const notOnOrAfter = new Date(Date.now() + 5 * 60_000).toISOString();
    const buriedUnsigned =
      `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${xsw3Id}" Version="2.0" IssueInstant="${nowIso}">` +
      `<saml:Issuer>https://idp.redteam.test/saml</saml:Issuer>` +
      `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">legit@redteam.test</saml:NameID>` +
      `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
      `<saml:SubjectConfirmationData InResponseTo="${xsw3Init.request_id}" Recipient="${provider.sp_acs_url}" NotOnOrAfter="${notOnOrAfter}"/>` +
      `</saml:SubjectConfirmation></saml:Subject>` +
      `<saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notOnOrAfter}">` +
      `<saml:AudienceRestriction><saml:Audience>${provider.saml_sp_entity_id}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
      `</saml:Assertion>`;
    const buriedSig = buildEnvelopedRsaSha256SignatureXml({
      targetXml: buriedUnsigned,
      targetId: xsw3Id,
      privateKeyPem,
      certificatePem,
    });
    const buriedSigned = buriedUnsigned.replace('</saml:Issuer>', `</saml:Issuer>${buriedSig}`);
    const xsw3Xml =
      `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_resp_${xsw3Id}" Version="2.0" ` +
      `IssueInstant="${nowIso}" Destination="${provider.sp_acs_url}" InResponseTo="${xsw3Init.request_id}">` +
      `<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
      `<samlp:Extensions>${buriedSigned}</samlp:Extensions>` +
      `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_evil_top" Version="2.0" IssueInstant="${nowIso}">` +
      `<saml:Issuer>https://idp.redteam.test/saml</saml:Issuer>` +
      `<saml:Subject><saml:NameID>admin-takeover@evil.test</saml:NameID></saml:Subject></saml:Assertion>` +
      `</samlp:Response>`;

    const xsw3Acs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: Buffer.from(xsw3Xml, 'utf8').toString('base64'),
        RelayState: xsw3Init.state,
      }).toString(),
    });
    expect(xsw3Acs.statusCode).toBe(401);

    // 6e. Replay attack: valid assertion succeeds once, identical replay fails
    const replayInit = await initiateAuth();
    const replayAssertionId = `_replay_${createUuidV7().slice(-8)}`;
    const samlEmail = `saml-ok-${createUuidV7().slice(-6)}@redteam.test`;
    const validB64 = buildSamlResponse({
      assertionId: replayAssertionId,
      inResponseTo: replayInit.request_id,
      email: samlEmail,
    });

    const firstAcs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: validB64,
        RelayState: replayInit.state,
      }).toString(),
    });
    expect(firstAcs.statusCode).toBe(200);
    const createdSamlUserId = (firstAcs.json() as { user?: { id?: string } }).user?.id;
    if (createdSamlUserId) createdUserIds.push(createdSamlUserId);

    // Replay same AssertionID (even with a fresh RelayState or same RelayState)
    const replayAcs = await app.inject({
      method: 'POST',
      url: `/api/auth/sso/saml/${provider.id}/acs`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      payload: new URLSearchParams({
        SAMLResponse: validB64,
        RelayState: replayInit.state,
      }).toString(),
    });
    expect([400, 401, 409]).toContain(replayAcs.statusCode);
  });

  // =========================================================================
  // 7. Stored XSS & Upload Sandbox Escape Probes (Server Layer)
  // =========================================================================

  it('7. Blocks SVG/HTML/executable magic-byte spoofing, enforces attachment CSP sandbox, and escapes stored XSS in public HTML', async () => {
    // 7a. SVG with onload XSS disguised as image/png -> 415
    const spoofedSvg = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${victimWorkspaceId}&filename=avatar.png`,
      headers: authHeaders(victimOwner, { 'content-type': 'image/png' }),
      payload: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>',
        'utf8',
      ),
    });
    expect(spoofedSvg.statusCode).toBe(415);

    // 7b. UTF-16 LE BOM obfuscated <svg> disguised as image/png -> 415
    const utf16Svg = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from('<svg onload="alert(1)"/>', 'utf16le'),
    ]);
    const spoofedUtf16 = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${victimWorkspaceId}&filename=obfuscated.png`,
      headers: authHeaders(victimOwner, { 'content-type': 'image/png' }),
      payload: utf16Svg,
    });
    expect(spoofedUtf16.statusCode).toBe(415);

    // 7c. ELF binary disguised as application/pdf -> 415
    const spoofedElf = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${victimWorkspaceId}&filename=invoice.pdf`,
      headers: authHeaders(victimOwner, { 'content-type': 'application/pdf' }),
      payload: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
    });
    expect(spoofedElf.statusCode).toBe(415);

    // 7d. Legitimate raw SVG upload is served strictly as sandboxed attachment with nosniff + default-src 'none'; sandbox
    const rawSvgUpload = await app.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${victimWorkspaceId}&filename=diagram.svg`,
      headers: authHeaders(victimOwner, { 'content-type': 'image/svg+xml' }),
      payload: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
        'utf8',
      ),
    });
    expect(rawSvgUpload.statusCode).toBe(201);
    const svgBlob = BlobAssetSchema.parse(rawSvgUpload.json());

    const svgFetch = await app.inject({
      method: 'GET',
      url: `/internal/blobs/${svgBlob.id}`,
      headers: authHeaders(victimOwner),
    });
    expect(svgFetch.statusCode).toBe(200);
    expect(String(svgFetch.headers['content-disposition'] ?? '').toLowerCase()).toContain(
      'attachment',
    );
    expect(String(svgFetch.headers['x-content-type-options'] ?? '').toLowerCase()).toBe('nosniff');
    expect(String(svgFetch.headers['content-security-policy'] ?? '').toLowerCase()).toContain(
      "default-src 'none'",
    );
    expect(String(svgFetch.headers['content-security-policy'] ?? '').toLowerCase()).toContain(
      'sandbox',
    );

    // 7e. Stored XSS in Yjs content & title rendered via server HTML renderer + Publish-to-Web
    const ydoc = new Y.Doc();
    const frag = ydoc.getXmlFragment('prosemirror');
    const para = new Y.XmlElement('paragraph');
    const txt = new Y.XmlText();
    txt.insert(0, '<script>window.__xss=1</script><img src=x onerror=alert(1)>', {
      link: { href: 'javascript:alert(document.cookie)' },
    });
    para.insert(0, [txt]);
    frag.insert(0, [para]);

    const bodyHtml = renderYDocToHtmlBody(ydoc);
    expect(bodyHtml).not.toContain('<script>');
    expect(bodyHtml).not.toContain('<img');
    expect(bodyHtml).not.toContain('javascript:alert');
    expect(bodyHtml).toContain('&lt;script&gt;');
    expect(bodyHtml).toContain('&lt;img');

    const fullHtml = renderPrintHtmlDocument({
      title: `"><script>alert('title')</script>`,
      bodyHtml,
    });
    expect(fullHtml).not.toContain("<script>alert('title')</script>");
    expect(fullHtml).toContain('&lt;script&gt;');
  });

  // =========================================================================
  // 8. Session Fixation & Immediate Session Revocation Probes
  // =========================================================================

  it('8. Prevents session fixation and enforces immediate session revocation', async () => {
    const fixPassword = 'FixationTestPassword123!';
    const fixUser = await signUpUser('session-fixation', fixPassword);

    // Attacker plants a pre-set session cookie before sign-in (with valid pre-login CSRF bootstrap)
    const csrfBootRes = await app.inject({
      method: 'GET',
      url: '/api/auth/csrf',
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(csrfBootRes.statusCode).toBe(200);
    const preCsrf = parseSessionCookies(csrfBootRes.headers['set-cookie']);

    const attackerPreSetCookie = 'better-auth.session_token=attacker-fixed-session-id-0000000000';
    const signInRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: {
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'same-origin',
        cookie: `${attackerPreSetCookie}; ${preCsrf.cookieHeader}`,
        [CSRF_HEADER_NAME]: preCsrf.csrfToken,
      },
      payload: { email: fixUser.email, password: fixPassword },
    });
    expect(signInRes.statusCode).toBe(200);

    const issued = parseSessionCookies(signInRes.headers['set-cookie']);
    const issuedToken =
      issued.cookieMap.get('__Secure-better-auth.session_token') ??
      issued.cookieMap.get('better-auth.session_token') ??
      '';
    expect(issuedToken.length).toBeGreaterThan(20);
    expect(issuedToken).not.toContain('attacker-fixed-session-id');

    // Attacker's pre-set fixed cookie is rejected
    const fixedSessionCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: attackerPreSetCookie },
    });
    expect(fixedSessionCheck.statusCode).toBe(401);

    // Revoke all sessions (including current) -> previously valid cookie is immediately rejected
    const csrfPostSignIn = await app.inject({
      method: 'GET',
      url: '/api/auth/csrf',
      headers: { origin: ALLOWED_ORIGIN, cookie: issued.cookieHeader },
    });
    expect(csrfPostSignIn.statusCode).toBe(200);
    const postCsrf = parseSessionCookies(csrfPostSignIn.headers['set-cookie']);

    const revokeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke-all',
      headers: {
        cookie: `${issued.cookieHeader}; ${postCsrf.cookieHeader}`,
        origin: ALLOWED_ORIGIN,
        'sec-fetch-site': 'same-origin',
        [CSRF_HEADER_NAME]: postCsrf.csrfToken,
      },
      payload: { except_current: false },
    });
    expect(revokeRes.statusCode).toBe(200);

    const postRevokeCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/sessions',
      headers: { cookie: issued.cookieHeader },
    });
    expect(postRevokeCheck.statusCode).toBe(401);
  });

  // =========================================================================
  // 9. Brute-Force Lockout, Multi-Surface Rate Limits & Nested-Filter DoS
  // =========================================================================

  it('9. Enforces progressive brute-force lockout, multi-surface 429 rate limits, and deep-filter DoS rejection', async () => {
    // Dedicated server instance with strict low rate limits & lockout threshold for deterministic probes
    const rlApp = await buildServer({
      config: {
        nodeEnv: 'test',
        version: '0.1.0-redteam-rl',
        databaseUrl: DATABASE_URL,
        storageDriver: 'local-fs',
        blobStoreLocalDir: tmpBlobDir,
        authSecret: REDTEAM_AUTH_MATERIAL,
        authBaseUrl: ALLOWED_ORIGIN,
        corsAllowedOrigins: [ALLOWED_ORIGIN],
        csrfRequireDoubleSubmit: true,
        requireAuth: true,
      },
      rateLimit: {
        keyPrefix: `yesson:redteam-rl:${createUuidV7()}`,
        rules: {
          auth: { maxRequests: 25, windowMs: 60_000 },
          search: { maxRequests: 2, windowMs: 60_000 },
        },
      },
    });

    try {
      const targetEmail = `brute-target-${createUuidV7().slice(-8)}@redteam.test`;
      const targetPassword = 'BruteTargetPassword123!';
      const reg = await rlApp.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-site': 'same-origin' },
        payload: { email: targetEmail, password: targetPassword, name: 'Brute Target' },
      });
      expect(reg.statusCode).toBe(201);
      const regUserId = (reg.json() as { user: { id: string } }).user.id;
      createdUserIds.push(regUserId);

      // 5 consecutive wrong passwords trigger progressive account lockout (429 + Retry-After)
      let lockedStatus = 0;
      let retryAfter = '';
      for (let i = 0; i < 6; i += 1) {
        const failRes = await rlApp.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-site': 'same-origin' },
          payload: { email: targetEmail, password: `WrongPassword#${i}!` },
        });
        if (failRes.statusCode === 429) {
          lockedStatus = 429;
          retryAfter = String(failRes.headers['retry-after'] ?? '');
          break;
        }
      }
      expect(lockedStatus).toBe(429);
      expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);

      // Even the CORRECT password is blocked while locked out
      const validWhileLocked = await rlApp.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-site': 'same-origin' },
        payload: { email: targetEmail, password: targetPassword },
      });
      expect(validWhileLocked.statusCode).toBe(429);

      // Search rate-limit burst (limit = 2) -> 3rd returns 429 + Retry-After + X-RateLimit-Remaining: 0
      const r1 = await rlApp.inject({
        method: 'GET',
        url: `/internal/search?workspace_id=${attackerWorkspaceId}&q=alpha`,
        headers: authHeaders(attacker),
      });
      const r2 = await rlApp.inject({
        method: 'GET',
        url: `/internal/search?workspace_id=${attackerWorkspaceId}&q=beta`,
        headers: authHeaders(attacker),
      });
      const r3 = await rlApp.inject({
        method: 'GET',
        url: `/internal/search?workspace_id=${attackerWorkspaceId}&q=gamma`,
        headers: authHeaders(attacker),
      });
      expect(r1.statusCode).toBe(200);
      expect(r2.statusCode).toBe(200);
      expect(r3.statusCode).toBe(429);
      expect(Number(r3.headers['retry-after'] ?? 0)).toBeGreaterThanOrEqual(1);
      expect(String(r3.headers['x-ratelimit-remaining'])).toBe('0');

      // Deeply nested DB filter DoS (depth 18 > MAX_FILTER_DEPTH 12) rejected cleanly with 400
      const dosDbRes = await app.inject({
        method: 'POST',
        url: '/api/databases',
        headers: authHeaders(attacker),
        payload: { workspace_id: attackerWorkspaceId, title: 'DoS Depth DB' },
      });
      expect(dosDbRes.statusCode).toBe(201);
      const dosDb = dosDbRes.json() as {
        id: string;
        properties: Array<{ id: string; type: string }>;
      };
      const titlePropId = dosDb.properties.find((p) => p.type === 'title')!.id;

      let deepFilter: Record<string, unknown> = {
        property_id: titlePropId,
        operator: 'equals',
        value: 'leaf',
      };
      for (let d = 0; d < 18; d += 1) {
        deepFilter = { and: [deepFilter] };
      }

      const dosRes = await app.inject({
        method: 'POST',
        url: `/api/databases/${dosDb.id}/query`,
        headers: authHeaders(attacker),
        payload: { workspace_id: attackerWorkspaceId, filter: deepFilter },
      });
      expect(dosRes.statusCode).toBe(400);
    } finally {
      await rlApp.close();
    }
  });

  // =========================================================================
  // 10. MCP Streamable HTTP Origin, DNS-Rebinding, Session & Body-Size Abuse
  // =========================================================================

  it('10. Blocks MCP HTTP evil Origin, DNS-rebinding Host, oversized payload (413), session hijacking, session exhaustion & rate bursts', async () => {
    let clockMs = 1_750_000_000_000;
    const srv = await createHttpMcpServer({
      apiBaseUrl: 'http://127.0.0.1:3001',
      host: '127.0.0.1',
      port: 0,
      allowedOrigins: [ALLOWED_ORIGIN],
      allowedHosts: ['127.0.0.1', 'localhost'],
      maxBodyBytes: 2048,
      maxSessions: 2,
      sessionIdleTtlMs: 30_000,
      sessionAbsoluteTtlMs: 120_000,
      sessionSweepIntervalMs: 60_000,
      now: () => clockMs,
      rateLimit: {
        keyPrefix: `yesson:redteam-mcp:${createUuidV7()}`,
        maxRequests: 15,
        windowMs: 60_000,
      },
      fetchImpl: async (input) => {
        if (String(input).endsWith('/v1/users/me')) {
          return new Response(
            JSON.stringify({
              object: 'user',
              id: '01950000-0000-7000-8000-000000000099',
              type: 'bot',
              name: 'RedTeam MCP Bot',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ object: 'list', results: [], has_more: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    mcpServers.push(srv);

    const initBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'redteam-client', version: '1.0.0' },
      },
    });

    // 10a. Evil Origin rejected 403 without wildcard ACAO
    const evilOriginRes = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: EVIL_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: initBody,
    });
    expect(evilOriginRes.status).toBe(403);
    expect(evilOriginRes.headers['access-control-allow-origin']).toBeUndefined();

    // 10b. DNS-rebinding Host header rejected 403
    const rebindHostRes = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `evil.attacker.test:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: initBody,
    });
    expect(rebindHostRes.status).toBe(403);

    // 10c. Oversized body (> 2048 bytes) rejected 413
    const hugeBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { padding: 'A'.repeat(4096) },
    });
    const oversizeRes = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: hugeBody,
    });
    expect(oversizeRes.status).toBe(413);

    // 10d. Establish session 1 with victimBotToken, then attempt cross-token hijacking with attackerBotToken
    const s1Res = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: initBody,
    });
    expect(s1Res.status).toBe(200);
    const s1Id = String(s1Res.headers['mcp-session-id'] ?? '');
    expect(s1Id.length).toBeGreaterThan(8);

    const hijackRes = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${attackerBotToken}`,
        'mcp-session-id': s1Id,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
    });
    expect([401, 403, 404]).toContain(hijackRes.status);

    // 10e. Session exhaustion beyond maxSessions=2 returns 429
    const s2Res = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: initBody,
    });
    expect(s2Res.status).toBe(200);
    expect(srv.getActiveSessionCount()).toBe(2);

    const s3Res = await rawHttpRequest({
      port: srv.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        host: `127.0.0.1:${srv.port}`,
        origin: ALLOWED_ORIGIN,
        authorization: `Bearer ${victimBotToken}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: initBody,
    });
    expect(s3Res.status).toBe(429);

    // 10f. Idle TTL eviction frees sessions cleanly
    clockMs += 35_000;
    const evicted = await srv.sweepExpiredSessions();
    expect(evicted).toBe(2);
    expect(srv.getActiveSessionCount()).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 11. BUG-028: Automation Cross-Collection ACL Bypass & Unscoped Process/Button Probes
  // -------------------------------------------------------------------------
  it('11. Blocks cross-collection automation escalation, unscoped /api/buttons/execute, unauthorized /api/automations/process, and plaintext webhook secrets (BUG-028)', async () => {
    // 11a. Unscoped /api/buttons/execute without page_id -> 400
    const unscopedBtn = await app.inject({
      method: 'POST',
      url: '/api/buttons/execute',
      headers: authHeaders(attacker),
      payload: {
        workspace_id: victimWorkspaceId,
        actions: [{ type: 'add_page', target_collection_id: victimDbId, title: 'Bypass' }],
      },
    });
    expect(unscopedBtn.statusCode).toBe(400);

    // 11b. Outsider /api/automations/process on victim workspace -> 403
    const outsiderProc = await app.inject({
      method: 'POST',
      url: '/api/automations/process',
      headers: authHeaders(attacker),
      payload: { workspace_id: victimWorkspaceId },
    });
    expect(outsiderProc.statusCode).toBe(403);

    // 11c. Webhook secret & Authorization header stored encrypted and redacted in GET
    const probeSecret = 'whsec_redteam_do_not_expose_999';
    const probeBearer = 'Bearer redteam_secret_token_888';
    const createRuleRes = await app.inject({
      method: 'POST',
      url: `/api/databases/${victimDbId}/automations`,
      headers: authHeaders(victimOwner),
      payload: {
        workspace_id: victimWorkspaceId,
        name: 'Redteam Webhook Secret Probe',
        trigger: { type: 'page_added' },
        actions: [
          {
            type: 'send_webhook',
            url: 'https://hooks.public.example/redteam',
            secret: probeSecret,
            headers: { Authorization: probeBearer },
          },
        ],
      },
    });
    expect(createRuleRes.statusCode, createRuleRes.body).toBe(201);
    expect(createRuleRes.body).not.toContain(probeSecret);
    expect(createRuleRes.body).not.toContain(probeBearer);

    const listRulesRes = await app.inject({
      method: 'GET',
      url: `/api/databases/${victimDbId}/automations?workspace_id=${victimWorkspaceId}`,
      headers: authHeaders(victimOwner),
    });
    expect(listRulesRes.statusCode).toBe(200);
    expect(listRulesRes.body).not.toContain(probeSecret);
    expect(listRulesRes.body).not.toContain(probeBearer);
  });
});
