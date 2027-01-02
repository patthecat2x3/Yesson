import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  BootstrapStatusResponseSchema,
  REALTIME_ROOM_KINDS,
  WorkspaceBootstrapAdminResponseSchema,
  WorkspaceSchema,
  createUuidV7,
  formatDatabaseRoomName,
  formatPageRoomName,
  formatSyncedBlockRoomName,
} from '@yesson/contracts';
import { YessonPublicApiClient, createYessonMcpServer } from '@yesson/mcp';
import { createBlobStore } from '@yesson/storage';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import { BetterAuthAdapter } from './modules/identity/auth-adapter.js';
import { IdentityService } from './modules/identity/service.js';
import { signBlobAccessToken } from './modules/media/blobs.js';
import { PermissionsService } from './modules/permissions/service.js';
import { SecurityPolicyService } from './modules/security/policy-service.js';
import {
  HTTP_ROUTE_MANIFEST,
  MCP_TOOL_MANIFEST,
  WS_ROOM_MANIFEST,
  auditRuntimeSecurityInventory,
  type HttpRouteManifestEntry,
} from './modules/security/route-manifest.js';
import { authenticateHocuspocusRoom, createAclAuthExtension } from './realtime/hocuspocus.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

const TEST_AUTH_SECRET = 'yesson-ms13-route-inventory-test-secret-32bytes-minimum';

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader ?? ''];
  return cookies
    .map((c) => c.split(';')[0] ?? '')
    .filter(Boolean)
    .join('; ');
}

function materializeRouteUrl(
  urlTemplate: string,
  ids: {
    workspaceId: string;
    pageId: string;
    blockId: string;
    dbId: string;
    rowId: string;
    propId: string;
    viewId: string;
    templateId: string;
    ruleId: string;
    threadId: string;
    messageId: string;
    snapshotId: string;
    syncGroupId: string;
    blobId: string;
    teamspaceId: string;
    groupId: string;
    userId: string;
    inviteId: string;
    providerId: string;
    tokenId: string;
    appId: string;
    webhookId: string;
    deliveryId: string;
    grantId: string;
    jobId: string;
    slug: string;
    oauthClientId?: string;
  },
): string {
  const resolveIdParam = (): string => {
    if (urlTemplate.includes('/blobs/')) return ids.blobId;
    if (urlTemplate.includes('/databases/')) return ids.dbId;
    if (urlTemplate.includes('/teamspaces/')) return ids.teamspaceId;
    if (urlTemplate.includes('/integrations/')) return ids.appId;
    if (urlTemplate.includes('/automations/')) return ids.ruleId;
    if (urlTemplate.includes('/comments/')) return ids.threadId;
    return ids.pageId;
  };

  const replaced = urlTemplate
    .replace(':workspaceId', ids.workspaceId)
    .replace(':pageId', ids.pageId)
    .replace(':page_id', ids.pageId)
    .replace(':blockId', ids.blockId)
    .replace(':block_id', ids.blockId)
    .replace(':database_id', ids.dbId)
    .replace(':data_source_id', ids.dbId)
    .replace(':rowId', ids.rowId)
    .replace(':propertyId', ids.propId)
    .replace(':property_id', ids.propId)
    .replace(':viewId', ids.viewId)
    .replace(':templateId', ids.templateId)
    .replace(':ruleId', ids.ruleId)
    .replace(':threadId', ids.threadId)
    .replace(':messageId', ids.messageId)
    .replace(':snapshotId', ids.snapshotId)
    .replace(':syncGroupId', ids.syncGroupId)
    .replace(':teamspaceId', ids.teamspaceId)
    .replace(':groupId', ids.groupId)
    .replace(':userId', ids.userId)
    .replace(':user_id', ids.userId)
    .replace(':inviteId', ids.inviteId)
    .replace(':providerId', ids.providerId)
    .replace(':tokenId', ids.tokenId)
    .replace(':appId', ids.appId)
    .replace(':webhookId', ids.webhookId)
    .replace(':deliveryId', ids.deliveryId)
    .replace(':grantId', ids.grantId)
    .replace(':jobId', ids.jobId)
    .replace(':emojiId', ids.jobId)
    .replace(':chunkId', ids.jobId)
    .replace(':remoteId', ids.jobId)
    .replace(':slug', ids.slug)
    .replace(':identifier', ids.slug)
    .replace(':id', resolveIdParam())
    .replace('*', 'google');

  return replaced;
}

/**
 * Self-scoped or non-workspace-targeted authenticated routes where `outsiderB` is allowed
 * to invoke the endpoint for their OWN user context (never seeing Workspace A data).
 */
function isSelfScopedUserRoute(method: string, urlTemplate: string): boolean {
  if (urlTemplate.startsWith('/api/auth/')) return true;
  if (urlTemplate === '/api/workspaces' || urlTemplate === '/internal/workspaces') return true;
  if (urlTemplate === '/api/unfurl' || urlTemplate === '/internal/unfurl') return true;
  if (urlTemplate === '/api/users/me' || urlTemplate === '/internal/users/me') return true;
  if (
    urlTemplate === '/api/databases/import/csv/preview' ||
    urlTemplate === '/internal/databases/import/csv/preview'
  ) {
    return true;
  }
  if (urlTemplate === '/api/templates/system' || urlTemplate === '/internal/templates/system') {
    return method === 'GET';
  }
  if (urlTemplate === '/api/oauth/authorize') return true;
  return false;
}

/**
 * ACL-filtered read-only collection/search/graph endpoints that return either 403/404 OR
 * HTTP 200 with strictly ZERO items/results/nodes/edges and ZERO Workspace A data for `outsiderB`.
 */
function isAclFilteredEmptyListRoute(method: string, urlTemplate: string): boolean {
  if (
    method === 'GET' &&
    (urlTemplate === '/api/workspaces/:workspaceId/guest-invites' ||
      urlTemplate === '/internal/workspaces/:workspaceId/guest-invites')
  ) {
    return true;
  }
  if (method === 'GET' && urlTemplate === '/internal/workspaces/:workspaceId/pages') return true;
  if (
    method === 'GET' &&
    (urlTemplate === '/api/teamspaces' || urlTemplate === '/internal/teamspaces')
  )
    return true;
  if ((method === 'GET' || method === 'POST') && urlTemplate === '/internal/search') return true;
  if (method === 'GET' && (urlTemplate === '/api/graph' || urlTemplate === '/internal/graph'))
    return true;
  if (
    method === 'GET' &&
    (urlTemplate === '/api/databases' || urlTemplate === '/internal/databases')
  )
    return true;
  return false;
}

/**
 * Builds valid minimal query parameters and JSON body payloads referencing Workspace A
 * resources so routes that validate request schemas before ACL enforcement still reach
 * their real authorization checks (eliminating `400` test theater — BUG-032).
 */
function buildStrictProbeRequest(
  entry: HttpRouteManifestEntry,
  baseUrl: string,
  ids: {
    workspaceId: string;
    pageId: string;
    blockId: string;
    dbId: string;
    rowId: string;
    propId: string;
    viewId: string;
    templateId: string;
    ruleId: string;
    threadId: string;
    messageId: string;
    snapshotId: string;
    syncGroupId: string;
    blobId: string;
    teamspaceId: string;
    groupId: string;
    userId: string;
    inviteId: string;
    providerId: string;
    tokenId: string;
    appId: string;
    webhookId: string;
    deliveryId: string;
    grantId: string;
    jobId: string;
    slug: string;
    oauthClientId?: string;
  },
): { url: string; payload?: Record<string, unknown>; headers?: Record<string, string> } {
  const method = entry.method;
  const tpl = entry.url;
  const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH';

  // Attach workspace_id query parameter whenever GET/DELETE routes accept it
  const qs = new URLSearchParams();
  if (!tpl.includes(':workspaceId')) {
    qs.set('workspace_id', ids.workspaceId);
  }
  if (tpl.includes('/blobs/') && method === 'GET') {
    qs.set('block_id', ids.pageId);
  }
  if (tpl.includes('/blobs') && method === 'POST') {
    qs.set('filename', 'probe.bin');
  }
  if (tpl.includes('/graph')) {
    qs.set('center_id', ids.pageId);
  }
  if (tpl.includes('/inbox') && method === 'GET') {
    qs.set('user_id', ids.userId);
  }
  if (tpl.includes('/reminders') && method === 'GET') {
    qs.set('user_id', ids.userId);
  }
  if (tpl.includes('/search') && method === 'GET') {
    qs.set('q', 'secret');
  }
  if (tpl.includes('/permissions/rules') || tpl.includes('/permissions/effective')) {
    qs.set('block_id', ids.pageId);
  }
  if (tpl.includes('/synced-blocks/') && tpl.endsWith('/unsync-all')) {
    qs.set('workspace_id', ids.workspaceId);
  }
  if (tpl.includes('/export/csv') && method === 'GET') {
    qs.set('scope', 'full');
  }

  const finalUrl =
    qs.toString().length > 0 &&
    (method === 'GET' ||
      method === 'DELETE' ||
      tpl.includes('/blobs') ||
      tpl.endsWith('/unsync-all'))
      ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}${qs.toString()}`
      : baseUrl;

  if (!hasBody) {
    return { url: finalUrl };
  }

  // Binary upload route (`/internal/blobs` or `/api/blobs`)
  if (tpl === '/internal/blobs' || tpl === '/api/blobs') {
    return {
      url: finalUrl,
      headers: { 'content-type': 'application/octet-stream' },
    };
  }

  // Route-specific minimal valid payloads targeting Workspace A
  if (tpl === '/api/notifications/preferences') {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, mentions: false } };
  }
  if (tpl.endsWith('/emojis')) {
    return {
      url: finalUrl,
      payload: { shortcode: 'probe', media_url: `/internal/blobs/${ids.blobId}` },
    };
  }
  if (tpl.endsWith('/members') && tpl.includes('/workspaces/')) {
    return { url: finalUrl, payload: { user_id: ids.userId, role: 'member' } };
  }
  if (
    tpl.includes('/members/:userId') &&
    tpl.includes('/workspaces/') &&
    !tpl.includes('/groups/')
  ) {
    return { url: finalUrl, payload: { role: 'member' } };
  }
  if (tpl.endsWith('/groups')) {
    return { url: finalUrl, payload: { name: 'Probe Group' } };
  }
  if (tpl.endsWith('/groups/:groupId')) {
    return { url: finalUrl, payload: { name: 'Renamed Probe Group' } };
  }
  if (tpl.endsWith('/groups/:groupId/members')) {
    return { url: finalUrl, payload: { user_id: ids.userId } };
  }
  if (tpl.endsWith('/guest-invites')) {
    return {
      url: finalUrl,
      payload: {
        email: 'probe-guest@yesson.test',
        block_id: ids.pageId,
        level: 'can_view',
      },
    };
  }
  if (tpl.endsWith('/security/policy')) {
    return { url: finalUrl, payload: { disable_public_page_sharing: true } };
  }
  if (tpl.endsWith('/security/bootstrap-admin')) {
    return { url: finalUrl, payload: {} };
  }
  if (tpl.endsWith('/sso/providers')) {
    return {
      url: finalUrl,
      payload: {
        protocol: 'oidc',
        name: 'Probe OIDC',
        issuer_url: 'https://idp.example.com',
        client_id: 'probe-client',
        client_secret: 'probe-secret',
        allowed_domains: ['probe.example.com'],
      },
    };
  }
  if (tpl.endsWith('/sso/providers/:providerId')) {
    return { url: finalUrl, payload: { enabled: false } };
  }
  if (tpl.endsWith('/scim/tokens')) {
    return { url: finalUrl, payload: { name: 'Probe SCIM' } };
  }
  if (tpl.endsWith('/retention')) {
    return { url: finalUrl, payload: { retention_days: 30 } };
  }
  if (tpl.endsWith('/webhooks') && tpl.includes('/integrations/')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        url: 'https://hooks.example.com/probe',
        events: ['page.created'],
      },
    };
  }
  if (tpl.includes('/webhooks/:webhookId')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, is_active: false },
    };
  }
  if (tpl.endsWith('/webhooks/process') || tpl.endsWith('/notifications/process')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, limit: 5 } };
  }
  if (tpl.endsWith('/reminders/process-due')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId } };
  }
  if (tpl.endsWith('/rag/config')) {
    return { url: finalUrl, payload: { enabled: false } };
  }
  if (tpl.endsWith('/rag/retrieve')) {
    return { url: finalUrl, payload: { query: 'secret' } };
  }
  if (tpl.endsWith('/rag/backfill')) {
    return { url: finalUrl, payload: {} };
  }
  if (tpl.includes('/rag/backfill/:jobId')) {
    return { url: finalUrl, payload: { action: 'cancel' } };
  }
  if (tpl.includes('/rag/chunks/:chunkId')) {
    return { url: finalUrl, payload: { content: 'Updated probe chunk content', reembed: false } };
  }
  if (tpl.endsWith('/guest-invites/accept')) {
    return { url: finalUrl, payload: { token: 'nonexistent-probe-token-0000' } };
  }
  if (tpl.endsWith('/import/notion/api')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        notion_token: 'secret_probe_token_1234567890',
        wait: false,
      },
    };
  }
  if (tpl.endsWith('/import/notion/zip')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        zip_base64: Buffer.from('PK\x05\x06' + '\x00'.repeat(18)).toString('base64'),
        filename: 'probe.zip',
      },
    };
  }
  if (tpl.endsWith('/import/jobs/:id/resume')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        notion_token: 'secret_probe_token_1234567890',
        wait: false,
      },
    };
  }
  if (tpl.endsWith('/import/markdown')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        files: [{ path: 'probe.md', content_base64: Buffer.from('# Probe').toString('base64') }],
      },
    };
  }
  if (tpl.endsWith('/import/html')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        html: '<p>Probe</p>',
        filename: 'probe.html',
      },
    };
  }
  if (tpl === '/oauth/authorize') {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        client_id: ids.oauthClientId ?? 'probe-client-id',
        redirect_uri: 'https://client.example.com/cb',
        code_challenge: 'a'.repeat(43),
        code_challenge_method: 'S256',
        response_type: 'code',
        scope: 'read_content',
        selected_page_ids: [ids.pageId],
      },
    };
  }
  if (tpl.endsWith('/export/mirror')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId } };
  }
  if (tpl.includes('/export/bulk') || tpl.includes('/export/jobs')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, format: 'markdown_csv' },
    };
  }
  if (tpl.includes('/export/pdf')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId } };
  }
  if (tpl.endsWith('/integrations')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, name: 'Probe Bot', kind: 'internal' },
    };
  }
  if (tpl.endsWith('/integrations/:appId')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, name: 'Renamed Bot' } };
  }
  if (tpl.endsWith('/connections')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, integration_app_id: ids.appId },
    };
  }
  if (tpl.includes('/properties') && tpl.includes('/change-type')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, type: 'text' },
    };
  }
  if (tpl.endsWith('/properties')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, name: 'ProbeCol', type: 'text' },
    };
  }
  if (tpl.includes('/properties/:propertyId')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, name: 'RenamedCol' } };
  }
  if (tpl.endsWith('/views')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, name: 'Probe View', type: 'table' },
    };
  }
  if (tpl.includes('/views/:viewId')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, name: 'Renamed View' } };
  }
  if (tpl.endsWith('/templates') && tpl.includes('/databases/')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, name: 'Probe Tmpl' } };
  }
  if (tpl.endsWith('/templates/system/install')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, template_id: 'projects_and_tasks' },
    };
  }
  if (tpl.endsWith('/import/csv/preview')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, csv: 'Name\nRow1' } };
  }
  if (tpl.endsWith('/import/csv')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, title: 'Probe CSV', csv: 'Name\nRow1' },
    };
  }
  if (tpl.endsWith('/merge/csv')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, csv: 'Name\nRow1' } };
  }
  if (tpl.endsWith('/export/csv')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, scope: 'full' } };
  }
  if (tpl.endsWith('/chart')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        x_property_id: ids.propId,
        aggregation: 'count',
      },
    };
  }
  if (tpl.endsWith('/sub-items/enable') || tpl.endsWith('/dependencies/enable')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId } };
  }
  if (tpl.endsWith('/dependencies')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, shift_mode: 'do_not_shift' },
    };
  }
  if (tpl.endsWith('/page-layout')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        page_layout: {
          pinned_property_ids: [],
          sections: [],
          side_panel_modules: [],
        },
      },
    };
  }
  if (tpl.endsWith('/tasks-config')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        status_property_id: ids.propId,
        assignee_property_id: ids.propId,
        due_date_property_id: ids.propId,
      },
    };
  }
  if (tpl.endsWith('/apply-template')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, template_id: ids.templateId },
    };
  }
  if (tpl.endsWith('/recurrence')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        recurrence: {
          enabled: false,
          frequency: 'daily',
          interval: 1,
          time_of_day: '09:00',
          timezone: 'UTC',
        },
      },
    };
  }
  if (tpl.endsWith('/automations')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        name: 'Probe Rule',
        trigger: { type: 'page_added' },
        actions: [{ type: 'send_notification', title: 'Probe', message: 'hi' }],
      },
    };
  }
  if (tpl.endsWith('/buttons/execute')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        page_id: ids.pageId,
        actions: [{ type: 'send_notification', title: 'Probe', message: 'hi' }],
      },
    };
  }
  if (tpl.endsWith('/comments') && !tpl.includes('/messages')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        anchor_type: 'page',
        body: 'Probe comment',
      },
    };
  }
  if (tpl.endsWith('/replies') || tpl.endsWith('/messages/:messageId')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, body: 'Probe reply' } };
  }
  if (tpl.endsWith('/status') && tpl.includes('/comments/')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, status: 'resolved' } };
  }
  if (tpl.endsWith('/suggestions/events')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        suggestion_id: ids.ruleId,
        action: 'created',
        summary: 'Probe suggestion',
      },
    };
  }
  if (tpl.endsWith('/messages')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, body: 'Probe reply' } };
  }
  if (tpl.endsWith('/reactions')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, emoji: '👍' } };
  }
  if (tpl.endsWith('/resolve') || tpl.endsWith('/reopen')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId } };
  }
  if (tpl.endsWith('/follow')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, following: true } };
  }
  if (tpl.endsWith('/permissions/rules')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        block_id: ids.pageId,
        subject_type: 'user',
        subject_id: ids.userId,
        level: 'can_view',
      },
    };
  }
  if (tpl.endsWith('/restrict-access')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, restrict_access: false },
    };
  }
  if (tpl.endsWith('/general-access')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, mode: 'private' },
    };
  }
  if (tpl.endsWith('/share/invite')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        email: 'probe@yesson.test',
        level: 'can_view',
      },
    };
  }
  if (tpl.endsWith('/publish')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, is_published: true },
    };
  }
  if (tpl.endsWith('/analytics/viewer-preference')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, allow: true },
    };
  }
  if (tpl.endsWith('/verify') || tpl.endsWith('/verification')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, owner_id: ids.userId, state: 'verified' },
    };
  }
  if (tpl.endsWith('/wiki')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, enabled: true } };
  }
  if (tpl.endsWith('/synced-blocks/:syncGroupId')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, state_base64: 'AAA=' },
    };
  }
  if (tpl.endsWith('/teamspaces') || tpl === '/api/teamspaces' || tpl === '/internal/teamspaces') {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, name: 'Probe TS', visibility: 'open' },
    };
  }
  if (tpl.includes('/teamspaces/') && tpl.includes('/members')) {
    return {
      url: finalUrl,
      payload: { workspace_id: ids.workspaceId, user_id: ids.userId, role: 'member' },
    };
  }
  if (tpl.endsWith('/reminders')) {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        user_id: ids.userId,
        page_id: ids.pageId,
        title: 'Probe reminder',
        remind_at: new Date(Date.now() + 60_000).toISOString(),
      },
    };
  }
  if (tpl === '/internal/inbox') {
    return {
      url: finalUrl,
      payload: {
        workspace_id: ids.workspaceId,
        user_id: ids.userId,
        kind: 'mention',
        title: 'Probe inbox',
        body: 'Probe body',
      },
    };
  }
  if (tpl.includes('/inbox/mark-all-read')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, user_id: ids.userId } };
  }
  if (tpl.includes('/inbox/')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, read: true } };
  }
  if (tpl.endsWith('/move')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, parent_id: null } };
  }
  if (tpl.endsWith('/duplicate') && tpl.includes('/public')) {
    return { url: finalUrl, payload: { target_workspace_id: ids.workspaceId } };
  }
  if (tpl.endsWith('/content') && tpl.includes('/public')) {
    return { url: finalUrl, payload: { title: 'Hijack' } };
  }
  if (tpl.endsWith('/comments') && tpl.includes('/public')) {
    return { url: finalUrl, payload: { body: 'Probe' } };
  }
  if (
    tpl === '/api/pages' ||
    tpl === '/internal/pages' ||
    tpl === '/api/databases' ||
    tpl === '/internal/databases'
  ) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, title: 'Probe' } };
  }
  if (tpl.endsWith('/search')) {
    return { url: finalUrl, payload: { workspace_id: ids.workspaceId, query: 'secret' } };
  }
  if (tpl.endsWith('/workspaces/:workspaceId')) {
    return { url: finalUrl, payload: { name: 'Hijacked WS' } };
  }

  return {
    url: finalUrl,
    payload: {
      workspace_id: ids.workspaceId,
      block_id: ids.pageId,
      title: 'Probe',
    },
  };
}

describe('MS-13 P-M13-01: Runtime Route/WS/MCP Security Inventory CI Gate & Missing ACL Closure', () => {
  let db: Kysely<Database>;
  let tmpBlobDir: string;
  let authAdapter: BetterAuthAdapter;
  let securityPolicyService: SecurityPolicyService;
  let identityService: IdentityService;
  let permissionsService: PermissionsService;

  let strictApp: FastifyInstance;
  let nonStrictApp: FastifyInstance;
  let apiBaseUrl: string;

  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  let ownerA: { id: string; email: string; cookie: string };
  let memberA: { id: string; email: string; cookie: string };
  let viewerA: { id: string; email: string; cookie: string };
  let guestA: { id: string; email: string; cookie: string };
  let outsiderB: { id: string; email: string; cookie: string };

  let wsAId: string;
  let wsBId: string;
  let zeroMemberWsId: string;
  let privatePageAId: string;
  let guestPageAId: string;
  let syncedBlockAId: string;
  let dbAId: string;
  let propAId: string;
  let teamspaceAId: string;
  let appAId: string;
  let oauthClientAId: string;
  let uploadedBlobId: string;
  let botSecret: string;

  async function signUpUser(tag: string, name: string) {
    const email = `ms13-inv-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@yesson.test`;
    const res = await nonStrictApp.inject({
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
    tmpBlobDir = await mkdtemp(path.join(os.tmpdir(), 'yesson-ms13-inv-'));
    const blobStore = createBlobStore({ driver: 'local-fs', rootDir: tmpBlobDir });

    const mockUnfurl = {
      resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () =>
        new Response(
          '<html><head><meta property="og:title" content="MS13 Secure Unfurl" /></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        ),
    };

    authAdapter = new BetterAuthAdapter({
      db,
      secret: TEST_AUTH_SECRET,
      baseUrl: 'http://127.0.0.1:3001',
    });
    securityPolicyService = new SecurityPolicyService(db);
    identityService = new IdentityService(db, securityPolicyService);
    permissionsService = new PermissionsService(db, identityService, securityPolicyService);

    strictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        requireAuth: true,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      unfurlOptions: mockUnfurl,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    await strictApp.ready();

    nonStrictApp = await buildServer({
      config: {
        nodeEnv: 'test',
        databaseUrl: DATABASE_URL,
        authSecret: TEST_AUTH_SECRET,
        requireAuth: false,
        enableHocuspocus: false,
        enablePgBoss: false,
      },
      authAdapter,
      blobStore,
      unfurlOptions: mockUnfurl,
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      enableAutomationWorker: false,
      enableWebhookWorker: false,
      enableAuditLogWorker: false,
      enableWikiVerificationScheduler: false,
      enableRetentionScheduler: false,
      enableBulkExportWorker: false,
    });
    apiBaseUrl = await nonStrictApp.listen({ port: 0, host: '127.0.0.1' });

    // Create actors
    ownerA = await signUpUser('owner-a', 'Owner A');
    memberA = await signUpUser('member-a', 'Member A');
    viewerA = await signUpUser('viewer-a', 'Viewer A');
    guestA = await signUpUser('guest-a', 'Guest A');
    outsiderB = await signUpUser('outsider-b', 'Outsider B');

    // Create Workspace A via authenticated POST /internal/workspaces (auto-enrolls ownerA as workspace_owner)
    const wsARes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: ownerA.cookie },
      payload: { name: 'MS13 Workspace A', slug: `ms13-a-${createUuidV7().slice(-8)}` },
    });
    expect(wsARes.statusCode, wsARes.body).toBe(201);
    wsAId = WorkspaceSchema.parse(wsARes.json()).id;
    createdWorkspaceIds.push(wsAId);

    // Create Workspace B owned by outsiderB
    const wsBRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { cookie: outsiderB.cookie },
      payload: { name: 'MS13 Workspace B', slug: `ms13-b-${createUuidV7().slice(-8)}` },
    });
    expect(wsBRes.statusCode, wsBRes.body).toBe(201);
    wsBId = WorkspaceSchema.parse(wsBRes.json()).id;
    createdWorkspaceIds.push(wsBId);

    // Seed a 0-member workspace directly in Postgres to verify silent bypass removal + explicit bootstrap
    zeroMemberWsId = createUuidV7();
    await db
      .insertInto('workspace')
      .values({
        id: zeroMemberWsId,
        name: 'MS13 Unbootstrapped Workspace',
        slug: `ms13-zero-${zeroMemberWsId.slice(-8)}`,
      })
      .execute();
    createdWorkspaceIds.push(zeroMemberWsId);

    // Enroll memberA, viewerA, and guestA in Workspace A
    for (const [userId, role] of [
      [memberA.id, 'member'],
      [viewerA.id, 'member'],
      [guestA.id, 'guest'],
    ] as const) {
      const mRes = await nonStrictApp.inject({
        method: 'POST',
        url: `/api/workspaces/${wsAId}/members`,
        headers: { cookie: ownerA.cookie },
        payload: { user_id: userId, role },
      });
      expect(mRes.statusCode, mRes.body).toBe(201);
    }

    // Create a private restricted page and a guest-shared page in Workspace A
    const privRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        title: 'Top Secret Restricted Page A',
        restrict_access: true,
      },
    });
    expect(privRes.statusCode, privRes.body).toBe(201);
    privatePageAId = (privRes.json() as { id: string }).id;

    // Restrict access via Permissions API (auto-grants ownerA explicit full_access)
    const restrictRes = await nonStrictApp.inject({
      method: 'PATCH',
      url: `/api/permissions/blocks/${privatePageAId}/restrict-access`,
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, restrict_access: true },
    });
    expect(restrictRes.statusCode, restrictRes.body).toBe(200);

    // Grant viewerA explicit `can_view` on privatePageAId so we can test read-only rejections
    const viewerRuleRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        block_id: privatePageAId,
        subject_type: 'user',
        subject_id: viewerA.id,
        level: 'can_view',
      },
    });
    expect(viewerRuleRes.statusCode, viewerRuleRes.body).toBe(200);

    const guestPgRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/pages',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Guest Shared Page A' },
    });
    expect(guestPgRes.statusCode, guestPgRes.body).toBe(201);
    guestPageAId = (guestPgRes.json() as { id: string }).id;

    await nonStrictApp.inject({
      method: 'POST',
      url: '/api/permissions/rules',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        block_id: guestPageAId,
        subject_type: 'guest',
        subject_id: guestA.id,
        level: 'can_edit_content',
      },
    });

    // Synced block backed by privatePageAId (which viewerA has can_view and outsiderB has none)
    syncedBlockAId = privatePageAId;
    const syncDoc = new Y.Doc();
    syncDoc.getMap<string>('syncedContent').set('contentJson', '[{"type":"paragraph"}]');
    const syncB64 = Buffer.from(Y.encodeStateAsUpdate(syncDoc)).toString('base64');
    syncDoc.destroy();
    const putSync = await nonStrictApp.inject({
      method: 'PUT',
      url: `/internal/synced-blocks/${syncedBlockAId}`,
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, state_base64: syncB64 },
    });
    expect(putSync.statusCode, putSync.body).toBe(200);

    // Create a private database in Workspace A (not connected to any bot)
    const dbRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/databases',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, title: 'Private Secret DB A' },
    });
    expect(dbRes.statusCode, dbRes.body).toBe(201);
    const dbJson = dbRes.json() as {
      id: string;
      block_id: string;
      properties: Array<{ id: string }>;
    };
    dbAId = dbJson.id;
    propAId = dbJson.properties[0]?.id ?? createUuidV7();

    // Create a private teamspace in Workspace A
    const tsRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/teamspaces',
      headers: { cookie: ownerA.cookie },
      payload: { workspace_id: wsAId, name: 'Private TS A', visibility: 'private' },
    });
    expect(tsRes.statusCode, tsRes.body).toBe(201);
    teamspaceAId = (tsRes.json() as { id: string }).id;

    // Upload a blob in Workspace A as ownerA
    const blobRes = await nonStrictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=secret.png`,
      headers: { cookie: ownerA.cookie, 'content-type': 'image/png' },
      payload: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    expect(blobRes.statusCode, blobRes.body).toBe(201);
    uploadedBlobId = (blobRes.json() as { id: string }).id;

    // Create an internal integration bot in Workspace A with ZERO connected pages (for negative bot/MCP ACL tests)
    const intRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        name: 'MS13 Unconnected Bot',
        kind: 'internal',
        capabilities: {
          read_content: true,
          insert_content: true,
          update_content: true,
          read_comments: true,
          insert_comments: true,
          read_user_info: 'with_email',
        },
      },
    });
    expect(intRes.statusCode, intRes.body).toBe(201);
    const intJson = intRes.json() as { secret: string; integration: { id: string } };
    botSecret = intJson.secret;
    appAId = intJson.integration.id;

    // Create a public OAuth app in Workspace A so POST /oauth/authorize probes hit Workspace A ACLs
    const oauthAppRes = await nonStrictApp.inject({
      method: 'POST',
      url: '/api/integrations',
      headers: { cookie: ownerA.cookie },
      payload: {
        workspace_id: wsAId,
        name: 'MS13 Probe OAuth App',
        kind: 'public_oauth',
        redirect_uris: ['https://client.example.com/cb'],
      },
    });
    expect(oauthAppRes.statusCode, oauthAppRes.body).toBe(201);
    oauthClientAId = (
      oauthAppRes.json() as { integration: { oauth_client: { client_id: string } } }
    ).integration.oauth_client.client_id;
  });

  afterAll(async () => {
    await strictApp?.close();
    await nonStrictApp?.close();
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
    await db?.destroy();
    await rm(tmpBlobDir, { recursive: true, force: true }).catch(() => {});
  });

  it('1. Enforces 100% Runtime Security Inventory CI Gate across Fastify onRoute, Hocuspocus room kinds, and @yesson/mcp listTools() with live negative unauthorized/IDOR tests', async () => {
    const executedNegativeTestIds = new Set<string>();

    const probeIds = {
      workspaceId: wsAId,
      pageId: privatePageAId,
      blockId: privatePageAId,
      dbId: dbAId,
      rowId: createUuidV7(),
      propId: propAId,
      viewId: createUuidV7(),
      templateId: createUuidV7(),
      ruleId: createUuidV7(),
      threadId: createUuidV7(),
      messageId: createUuidV7(),
      snapshotId: createUuidV7(),
      syncGroupId: syncedBlockAId,
      blobId: uploadedBlobId,
      teamspaceId: teamspaceAId,
      groupId: createUuidV7(),
      userId: ownerA.id,
      inviteId: createUuidV7(),
      providerId: createUuidV7(),
      tokenId: createUuidV7(),
      appId: appAId,
      webhookId: createUuidV7(),
      deliveryId: createUuidV7(),
      grantId: createUuidV7(),
      jobId: createUuidV7(),
      slug: `nonexistent-unpublished-${createUuidV7().slice(-6)}`,
      oauthClientId: oauthClientAId,
    };

    // -----------------------------------------------------------------------
    // A. Live strict negative IDOR & public-link probes for 100% of non-public
    //    Fastify HTTP routes (BUG-032: NEVER accept HTTP 400 as auth pass!)
    // -----------------------------------------------------------------------
    const routeViolations: string[] = [];
    const checkStatus = (
      actual: number,
      allowed: readonly number[],
      label: string,
      body?: string,
    ) => {
      if (!allowed.includes(actual)) {
        routeViolations.push(
          `${label}: expected [${allowed.join('/')}] got ${actual}${body ? ` (${body.slice(0, 180)})` : ''}`,
        );
      }
    };

    for (const entry of HTTP_ROUTE_MANIFEST) {
      if (entry.classification === 'public_unauthenticated') {
        if (entry.negativeTestId === 'http:POST:/api/auth/bootstrap:locked-409') {
          const res = await strictApp.inject({
            method: 'POST',
            url: '/api/auth/bootstrap',
            payload: {
              email: `second-bootstrap-${createUuidV7().slice(-6)}@yesson.test`,
              password: 'StrongPassword123!',
              name: 'Late Attacker',
              workspace_name: 'Hijack WS',
            },
          });
          checkStatus(res.statusCode, [409], `bootstrap-lock ${entry.url}`, res.body);
          executedNegativeTestIds.add(entry.negativeTestId);
        } else if (entry.negativeTestId === 'http:GET:/public/:slug:unpublished-404') {
          const res = await strictApp.inject({
            method: 'GET',
            url: `/public/${probeIds.slug}`,
          });
          checkStatus(res.statusCode, [404], `public-unpublished ${entry.url}`, res.body);
          executedNegativeTestIds.add(entry.negativeTestId);
        }
        continue;
      }

      const rawUrl = materializeRouteUrl(entry.url, probeIds);
      const probe = buildStrictProbeRequest(entry, rawUrl, probeIds);
      const injectMethod = entry.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      const hasBody = injectMethod === 'POST' || injectMethod === 'PUT' || injectMethod === 'PATCH';
      const bodyPayload =
        probe.headers?.['content-type'] === 'application/octet-stream'
          ? Buffer.from([1, 2, 3, 4])
          : probe.payload;

      if (entry.classification === 'bot_acl') {
        const res = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: {
            authorization: 'Bearer invalid-bot-token',
            'notion-version': '2026-12-01',
          },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          res.statusCode,
          [401],
          `bot_acl invalid-token ${entry.method} ${entry.url}`,
          res.body,
        );

        const pubLinkRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: {
            'x-public-link': 'true',
            'notion-version': '2026-12-01',
          },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          pubLinkRes.statusCode,
          [401],
          `bot_acl x-public-link ${entry.method} ${entry.url}`,
          pubLinkRes.body,
        );

        executedNegativeTestIds.add(entry.negativeTestId!);
      } else if (entry.classification === 'scim_bearer') {
        const res = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { authorization: 'Bearer scim_invalid_token' },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          res.statusCode,
          [401],
          `scim_bearer invalid-token ${entry.method} ${entry.url}`,
          res.body,
        );

        const pubLinkRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { 'x-public-link': 'true' },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          pubLinkRes.statusCode,
          [401],
          `scim_bearer x-public-link ${entry.method} ${entry.url}`,
          pubLinkRes.body,
        );

        const outsiderRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { cookie: outsiderB.cookie },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          outsiderRes.statusCode,
          [401],
          `scim_bearer outsiderB ${entry.method} ${entry.url}`,
          outsiderRes.body,
        );

        executedNegativeTestIds.add(entry.negativeTestId!);
      } else if (entry.classification === 'workspace_admin') {
        const anonRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          ...(probe.headers ? { headers: probe.headers } : {}),
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          anonRes.statusCode,
          [401],
          `workspace_admin anon ${entry.method} ${entry.url}`,
          anonRes.body,
        );

        const pubLinkRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { ...(probe.headers ?? {}), 'x-public-link': 'true' },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          pubLinkRes.statusCode,
          [401, 403],
          `workspace_admin x-public-link ${entry.method} ${entry.url}`,
          pubLinkRes.body,
        );

        const memberRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { ...(probe.headers ?? {}), cookie: memberA.cookie },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        const expectedMemberStatuses = entry.url.endsWith('/security/bootstrap-admin')
          ? [403, 409]
          : [403];
        checkStatus(
          memberRes.statusCode,
          expectedMemberStatuses,
          `workspace_admin memberA ${entry.method} ${entry.url}`,
          memberRes.body,
        );

        const outsiderRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { ...(probe.headers ?? {}), cookie: outsiderB.cookie },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        const expectedOutsiderStatuses = entry.url.endsWith('/security/bootstrap-admin')
          ? [403, 404, 409]
          : [403, 404];
        checkStatus(
          outsiderRes.statusCode,
          expectedOutsiderStatuses,
          `workspace_admin outsiderB ${entry.method} ${entry.url}`,
          outsiderRes.body,
        );

        executedNegativeTestIds.add(entry.negativeTestId!);
      } else if (entry.classification === 'host_admin') {
        const anonRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          ...(probe.headers ? { headers: probe.headers } : {}),
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          anonRes.statusCode,
          [401],
          `host_admin anon ${entry.method} ${entry.url}`,
          anonRes.body,
        );

        const pubLinkRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { ...(probe.headers ?? {}), 'x-public-link': 'true' },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          pubLinkRes.statusCode,
          [401, 403],
          `host_admin x-public-link ${entry.method} ${entry.url}`,
          pubLinkRes.body,
        );

        if (entry.url.startsWith('/host-admin')) {
          const ownerRes = await strictApp.inject({
            method: injectMethod,
            url: probe.url,
            headers: { ...(probe.headers ?? {}), cookie: ownerA.cookie },
            ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
          });
          checkStatus(
            ownerRes.statusCode,
            [403],
            `host_admin ownerA ${entry.method} ${entry.url}`,
            ownerRes.body,
          );

          const outsiderRes = await strictApp.inject({
            method: injectMethod,
            url: probe.url,
            headers: { ...(probe.headers ?? {}), cookie: outsiderB.cookie },
            ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
          });
          checkStatus(
            outsiderRes.statusCode,
            [403],
            `host_admin outsiderB ${entry.method} ${entry.url}`,
            outsiderRes.body,
          );
        } else {
          // Instance-owner routes (e.g., /api/security/instance-config): regular non-owner memberA MUST receive 403
          const memberRes = await strictApp.inject({
            method: injectMethod,
            url: probe.url,
            headers: { ...(probe.headers ?? {}), cookie: memberA.cookie },
            ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
          });
          checkStatus(
            memberRes.statusCode,
            [403],
            `host_admin memberA ${entry.method} ${entry.url}`,
            memberRes.body,
          );
        }

        executedNegativeTestIds.add(entry.negativeTestId!);
      } else {
        const anonRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          ...(probe.headers ? { headers: probe.headers } : {}),
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          anonRes.statusCode,
          [401],
          `workspace_acl anon ${entry.method} ${entry.url}`,
          anonRes.body,
        );

        const pubLinkRes = await strictApp.inject({
          method: injectMethod,
          url: probe.url,
          headers: { ...(probe.headers ?? {}), 'x-public-link': 'true' },
          ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
        });
        checkStatus(
          pubLinkRes.statusCode,
          [401, 403, 404],
          `workspace_acl x-public-link ${entry.method} ${entry.url}`,
          pubLinkRes.body,
        );

        if (!isSelfScopedUserRoute(entry.method, entry.url)) {
          const outsiderRes = await strictApp.inject({
            method: injectMethod,
            url: probe.url,
            headers: { ...(probe.headers ?? {}), cookie: outsiderB.cookie },
            ...(hasBody ? { payload: bodyPayload ?? {} } : {}),
          });
          if (
            entry.method === 'GET' &&
            (entry.url === '/api/permissions/effective' ||
              entry.url === '/internal/permissions/effective')
          ) {
            // Permission evaluation returns `{ level: 'none' }` with zero leaked metadata for outsiderB
            if (outsiderRes.statusCode === 200) {
              const eff = outsiderRes.json() as { level?: string };
              if (eff.level !== 'none') {
                routeViolations.push(
                  `workspace_acl outsiderB ${entry.method} ${entry.url} returned non-none level: ${outsiderRes.body.slice(0, 180)}`,
                );
              }
            } else {
              checkStatus(
                outsiderRes.statusCode,
                [403, 404],
                `workspace_acl outsiderB ${entry.method} ${entry.url}`,
                outsiderRes.body,
              );
            }
          } else if (isAclFilteredEmptyListRoute(entry.method, entry.url)) {
            if (outsiderRes.statusCode === 200) {
              const parsed = outsiderRes.json() as {
                results?: unknown[];
                items?: unknown[];
                nodes?: unknown[];
                edges?: unknown[];
              };
              const count =
                (Array.isArray(parsed.results) ? parsed.results.length : 0) +
                (Array.isArray(parsed.items) ? parsed.items.length : 0) +
                (Array.isArray(parsed.nodes) ? parsed.nodes.length : 0) +
                (Array.isArray(parsed.edges) ? parsed.edges.length : 0);
              if (count > 0 || outsiderRes.body.includes('Top Secret Restricted Page A')) {
                routeViolations.push(
                  `workspace_acl outsiderB ${entry.method} ${entry.url} leaked ${count} records: ${outsiderRes.body.slice(0, 180)}`,
                );
              }
            } else {
              checkStatus(
                outsiderRes.statusCode,
                [403, 404],
                `workspace_acl outsiderB ${entry.method} ${entry.url}`,
                outsiderRes.body,
              );
            }
          } else {
            checkStatus(
              outsiderRes.statusCode,
              [403, 404],
              `workspace_acl outsiderB ${entry.method} ${entry.url}`,
              outsiderRes.body,
            );
          }
        } else if (
          entry.method === 'GET' &&
          (entry.url === '/api/workspaces' || entry.url === '/internal/workspaces')
        ) {
          const wsListRes = await strictApp.inject({
            method: 'GET',
            url: probe.url,
            headers: { cookie: outsiderB.cookie },
          });
          checkStatus(
            wsListRes.statusCode,
            [200],
            `workspace_acl self list ${entry.url}`,
            wsListRes.body,
          );
          if (wsListRes.body.includes(wsAId)) {
            routeViolations.push(`workspace_acl self list ${entry.url} leaked wsAId to outsiderB`);
          }
        }

        executedNegativeTestIds.add(entry.negativeTestId!);
      }
    }

    expect(routeViolations, `Route inventory violations:\n${routeViolations.join('\n')}`).toEqual(
      [],
    );

    // -----------------------------------------------------------------------
    // B. Live negative unauthorized/IDOR tests for all 3 Hocuspocus room kinds
    // -----------------------------------------------------------------------
    const wsRoomTargets: Record<(typeof REALTIME_ROOM_KINDS)[number], string> = {
      page: formatPageRoomName(wsAId, privatePageAId),
      sync: formatSyncedBlockRoomName(wsAId, syncedBlockAId),
      db: formatDatabaseRoomName(wsAId, dbAId),
    };
    const aclExt = createAclAuthExtension(permissionsService, authAdapter, db, {
      requireAuth: true,
    });

    for (const roomEntry of WS_ROOM_MANIFEST) {
      const docName = wsRoomTargets[roomEntry.roomKind];

      // 1) Anonymous under requireAuth=true must reject
      await expect(
        authenticateHocuspocusRoom(
          permissionsService,
          authAdapter,
          {
            documentName: docName,
            token: '',
            requestHeaders: {},
            connection: { readOnly: false } as never,
          },
          { db, requireAuth: true },
        ),
      ).rejects.toThrow(/Unauthorized/i);

      // 2) Cross-workspace outsiderB with valid session cookie must reject (IDOR)
      await expect(
        authenticateHocuspocusRoom(
          permissionsService,
          authAdapter,
          {
            documentName: docName,
            token: '',
            requestHeaders: { cookie: outsiderB.cookie },
            connection: { readOnly: false } as never,
          },
          { db, requireAuth: true },
        ),
      ).rejects.toThrow(/Unauthorized/i);

      // 3) Read-only viewer (or db room) must be forced readOnly=true and reject Yjs onChange mutation
      const readOnlyConn = { readOnly: false };
      const ctx = await authenticateHocuspocusRoom(
        permissionsService,
        authAdapter,
        {
          documentName: docName,
          token: '',
          requestHeaders: {
            cookie: roomEntry.roomKind === 'db' ? ownerA.cookie : viewerA.cookie,
          },
          connection: readOnlyConn as never,
        },
        { db, requireAuth: true },
      );
      expect(ctx.readOnly).toBe(true);
      expect(readOnlyConn.readOnly).toBe(true);
      await expect(
        aclExt.onChange!({
          documentName: docName,
          transactionOrigin: 'remote-client',
          context: ctx,
        } as never),
      ).rejects.toThrow(/read-only/i);

      executedNegativeTestIds.add(roomEntry.negativeTestId);
    }

    // -----------------------------------------------------------------------
    // C. Live @yesson/mcp listTools() enumeration + negative bot-ACL tests for 100% of tools
    // -----------------------------------------------------------------------
    const apiClient = new YessonPublicApiClient({
      apiBaseUrl,
      token: botSecret,
    });
    const mcpServer = createYessonMcpServer(apiClient);
    const mcpClient = new Client({ name: 'ms13-security-audit', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

    let liveMcpToolNames: string[] = [];
    try {
      const listed = await mcpClient.listTools();
      liveMcpToolNames = listed.tools.map((t) => t.name).sort();
      expect(liveMcpToolNames.length).toBeGreaterThanOrEqual(16);

      const negativeArgsByTool: Record<string, Record<string, unknown>> = {
        search: { query: 'Top Secret Restricted Page A' },
        get_page: { page_id: privatePageAId },
        create_page: { parent_page_id: privatePageAId, title: 'Unauthorized Child' },
        update_blocks: { edits: [{ block_id: privatePageAId, text: 'Tampered' }] },
        append_content: { block_id: privatePageAId, markdown: 'Injected content' },
        query_database: { database_id: dbAId },
        create_row: {
          database_id: dbAId,
          properties: { Name: { title: [{ text: { content: 'X' } }] } },
        },
        update_row: { row_id: privatePageAId, in_trash: true },
        list_backlinks: { page_id: privatePageAId },
        get_graph_neighbors: { page_id: privatePageAId, depth: 1 },
        add_comment: { page_id: privatePageAId, text: 'Unauthorized bot comment' },
        list_comments: { block_id: privatePageAId },
        hybrid_search: { query: 'Top Secret Restricted Page A' },
        get_outline: { page_id: privatePageAId },
        get_blocks_window: { block_id: privatePageAId },
        query_knowledge_graph: { page_id: privatePageAId, depth: 1 },
      };

      for (const toolEntry of MCP_TOOL_MANIFEST) {
        const args = negativeArgsByTool[toolEntry.toolName];
        expect(
          args,
          `Missing negative args fixture for MCP tool ${toolEntry.toolName}`,
        ).toBeDefined();
        const res = await mcpClient.callTool({
          name: toolEntry.toolName,
          arguments: args!,
        });
        if (toolEntry.toolName === 'search') {
          expect(res.isError).not.toBe(true);
          const content = res.content as Array<{ type: string; text: string }>;
          const parsed = JSON.parse(content[0]?.text ?? '{}') as { results?: unknown[] };
          expect(parsed.results ?? []).toEqual([]);
        } else if (toolEntry.toolName === 'hybrid_search') {
          expect(res.isError).not.toBe(true);
          const content = res.content as Array<{ type: string; text: string }>;
          const parsed = JSON.parse(content[0]?.text ?? '{}') as {
            trust_level?: string;
            content?: { results?: unknown[] };
          };
          expect(parsed.trust_level).toBe('untrusted_workspace_data');
          expect(parsed.content?.results ?? []).toEqual([]);
        } else {
          expect(
            res.isError,
            `Expected bot-ACL error for unconnected resource on MCP tool ${toolEntry.toolName}`,
          ).toBe(true);
        }
        executedNegativeTestIds.add(toolEntry.negativeTestId);
      }
    } finally {
      await mcpClient.close();
      await mcpServer.close();
    }

    // -----------------------------------------------------------------------
    // D. Assert 0 unregistered routes, 0 stale entries, 0 missing negative tests
    // -----------------------------------------------------------------------
    const audit = auditRuntimeSecurityInventory({
      routes: strictApp.registeredRoutes,
      wsRoomKinds: REALTIME_ROOM_KINDS,
      mcpToolNames: liveMcpToolNames,
      executedNegativeTestIds,
    });

    expect(audit.unregisteredRoutes).toEqual([]);
    expect(audit.staleManifestRoutes).toEqual([]);
    expect(audit.unjustifiedPublicRoutes).toEqual([]);
    expect(audit.unregisteredWsRooms).toEqual([]);
    expect(audit.staleWsRooms).toEqual([]);
    expect(audit.unregisteredMcpTools).toEqual([]);
    expect(audit.staleMcpTools).toEqual([]);
    expect(audit.missingNegativeTests).toEqual([]);
  });

  it('2. Fails auditRuntimeSecurityInventory immediately if any route, room, host_admin endpoint, or MCP tool is unregistered or lacks a negative test', () => {
    const fakeHostAdmin: HttpRouteManifestEntry = {
      method: 'POST',
      url: '/host-admin/shutdown',
      classification: 'host_admin',
      description: 'Host admin control',
      negativeTestId: 'http:POST:/host-admin/shutdown',
    };

    const failAudit = auditRuntimeSecurityInventory({
      routes: [
        { method: 'GET', url: '/internal/new-unregistered-route' },
        { method: 'POST', url: '/host-admin/shutdown' },
      ],
      wsRoomKinds: ['page', 'sync', 'db'],
      mcpToolNames: ['search', 'rogue_unregistered_tool'],
      executedNegativeTestIds: new Set<string>(),
      httpManifest: [
        fakeHostAdmin,
        {
          method: 'GET',
          url: '/public/unjustified',
          classification: 'public_unauthenticated',
          description: 'Bad public route',
        },
      ],
    });

    expect(failAudit.unregisteredRoutes).toEqual(['GET /internal/new-unregistered-route']);
    expect(failAudit.unjustifiedPublicRoutes).toEqual(['GET /public/unjustified']);
    expect(failAudit.unregisteredMcpTools).toEqual(['rogue_unregistered_tool']);
    expect(failAudit.missingNegativeTests).toContain(
      'http:POST /host-admin/shutdown (http:POST:/host-admin/shutdown)',
    );
    expect(failAudit.missingNegativeTests).toContain('ws:page: (ws:page:unauth-and-idor)');
    expect(failAudit.missingNegativeTests).toContain('mcp:search (mcp:search:bot-acl)');
  });

  it('3. Encloses /internal/blobs/* and /internal/unfurl with PermissionsService ACLs and HMAC-SHA256 signed blob tokens', async () => {
    // POST & GET /internal/unfurl require authenticated actor (even in non-strict mode)
    const anonUnfurlPost = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/unfurl',
      payload: { url: 'https://docs.example.com/guide' },
    });
    expect(anonUnfurlPost.statusCode).toBe(401);

    const anonUnfurlGet = await nonStrictApp.inject({
      method: 'GET',
      url: '/internal/unfurl?url=https%3A%2F%2Fdocs.example.com%2Fguide',
    });
    expect(anonUnfurlGet.statusCode).toBe(401);

    const authUnfurl = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/unfurl',
      headers: { cookie: memberA.cookie },
      payload: { url: 'https://docs.example.com/guide' },
    });
    expect(authUnfurl.statusCode).toBe(200);

    // POST /internal/blobs: rejects anonymous (401), outsider (403), guest without block_id (403)
    const anonUpload = await nonStrictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=anon.bin`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: Buffer.from('anon'),
    });
    expect(anonUpload.statusCode).toBe(401);

    const outsiderUpload = await nonStrictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=outsider.bin`,
      headers: { cookie: outsiderB.cookie, 'content-type': 'application/octet-stream' },
      payload: Buffer.from('outsider'),
    });
    expect(outsiderUpload.statusCode).toBe(403);

    const guestNoBlockUpload = await nonStrictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&filename=guest.bin`,
      headers: { cookie: guestA.cookie, 'content-type': 'application/octet-stream' },
      payload: Buffer.from('guest'),
    });
    expect(guestNoBlockUpload.statusCode).toBe(403);

    // Guest WITH can_edit_content on guestPageAId succeeds when passing block_id
    const guestWithBlockUpload = await nonStrictApp.inject({
      method: 'POST',
      url: `/internal/blobs?workspace_id=${wsAId}&block_id=${guestPageAId}&filename=guest-ok.png`,
      headers: { cookie: guestA.cookie, 'content-type': 'image/png' },
      payload: Buffer.from([1, 2, 3, 4]),
    });
    expect(guestWithBlockUpload.statusCode).toBe(201);
    const guestOwnedBlobId = (guestWithBlockUpload.json() as { id: string }).id;

    // GET /internal/blobs/:id: rejects anonymous without token (401), outsider IDOR (404), guest without block_id (404)
    const anonGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}`,
    });
    expect(anonGet.statusCode).toBe(401);

    const outsiderGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}`,
      headers: { cookie: outsiderB.cookie },
    });
    expect(outsiderGet.statusCode).toBe(404);

    const guestNoBlockGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestNoBlockGet.statusCode).toBe(404);

    // Guest CANNOT download an unattached/private owner blob by passing an unrelated readable block_id (BUG-034)
    const guestCrossBlobIdor = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}?block_id=${guestPageAId}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestCrossBlobIdor.statusCode).toBe(404);

    // Guest WITH read ACL on guestPageAId succeeds for a blob attached to guestPageAId; denied on privatePageAId (404)
    const guestAllowedGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${guestOwnedBlobId}?block_id=${guestPageAId}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestAllowedGet.statusCode).toBe(200);

    const guestDeniedGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${guestOwnedBlobId}?block_id=${privatePageAId}`,
      headers: { cookie: guestA.cookie },
    });
    expect(guestDeniedGet.statusCode).toBe(404);

    // Signed token allows anonymous fetch even under strict requireAuth=true
    const validToken = signBlobAccessToken(
      { blobId: uploadedBlobId, workspaceId: wsAId, expiresInSeconds: 300 },
      TEST_AUTH_SECRET,
    );
    const signedOk = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}?token=${encodeURIComponent(validToken)}`,
    });
    expect(signedOk.statusCode).toBe(200);

    // Tampered, expired, or wrong-blob signed tokens are rejected with 403
    const tampered = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}?token=${encodeURIComponent(`${validToken}x`)}`,
    });
    expect(tampered.statusCode).toBe(403);

    const expiredToken = signBlobAccessToken(
      {
        blobId: uploadedBlobId,
        workspaceId: wsAId,
        expiresInSeconds: 1,
        nowMs: Date.now() - 60_000,
      },
      TEST_AUTH_SECRET,
    );
    const expiredRes = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}?token=${encodeURIComponent(expiredToken)}`,
    });
    expect(expiredRes.statusCode).toBe(403);

    const wrongBlobToken = signBlobAccessToken(
      { blobId: createUuidV7(), workspaceId: wsAId, expiresInSeconds: 300 },
      TEST_AUTH_SECRET,
    );
    const wrongBlobRes = await strictApp.inject({
      method: 'GET',
      url: `/internal/blobs/${uploadedBlobId}?token=${encodeURIComponent(wrongBlobToken)}`,
    });
    expect(wrongBlobRes.statusCode).toBe(403);
  });

  it('4. Encloses /internal/synced-blocks/:syncGroupId (GET, PUT, unsync-all) with PermissionsService ACLs', async () => {
    const updateDoc = new Y.Doc();
    updateDoc
      .getMap<string>('syncedContent')
      .set('contentJson', '[{"type":"paragraph","text":"v2"}]');
    const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(updateDoc)).toString('base64');
    updateDoc.destroy();

    // Anonymous -> 404 (restricted block zero-leak)
    const anonGet = await nonStrictApp.inject({
      method: 'GET',
      url: `/internal/synced-blocks/${syncedBlockAId}?workspace_id=${wsAId}`,
    });
    expect(anonGet.statusCode).toBe(404);

    // OutsiderB cross-workspace IDOR -> 404 across GET, PUT, unsync-all
    expect(
      (
        await nonStrictApp.inject({
          method: 'GET',
          url: `/internal/synced-blocks/${syncedBlockAId}?workspace_id=${wsAId}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await nonStrictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${syncedBlockAId}`,
          headers: { cookie: outsiderB.cookie },
          payload: { workspace_id: wsAId, state_base64: stateBase64 },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await nonStrictApp.inject({
          method: 'POST',
          url: `/internal/synced-blocks/${syncedBlockAId}/unsync-all?workspace_id=${wsAId}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(404);

    // viewerA (`can_view`) can GET (200), but CANNOT PUT (403) or unsync-all (403)
    expect(
      (
        await nonStrictApp.inject({
          method: 'GET',
          url: `/internal/synced-blocks/${syncedBlockAId}?workspace_id=${wsAId}`,
          headers: { cookie: viewerA.cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await nonStrictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${syncedBlockAId}`,
          headers: { cookie: viewerA.cookie },
          payload: { workspace_id: wsAId, state_base64: stateBase64 },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await nonStrictApp.inject({
          method: 'POST',
          url: `/internal/synced-blocks/${syncedBlockAId}/unsync-all?workspace_id=${wsAId}`,
          headers: { cookie: viewerA.cookie },
        })
      ).statusCode,
    ).toBe(403);

    // ownerA succeeds on PUT (200) and unsync-all (200)
    expect(
      (
        await nonStrictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${syncedBlockAId}`,
          headers: { cookie: ownerA.cookie },
          payload: { workspace_id: wsAId, state_base64: stateBase64 },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await nonStrictApp.inject({
          method: 'POST',
          url: `/internal/synced-blocks/${syncedBlockAId}/unsync-all?workspace_id=${wsAId}`,
          headers: { cookie: ownerA.cookie },
        })
      ).statusCode,
    ).toBe(200);

    // Unbacked synced block group (not in `block` table) rejects anonymous (401) and outsider (404)
    const unbackedSyncId = createUuidV7();
    expect(
      (
        await nonStrictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${unbackedSyncId}`,
          payload: { workspace_id: wsAId, state_base64: stateBase64 },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await nonStrictApp.inject({
          method: 'PUT',
          url: `/internal/synced-blocks/${unbackedSyncId}`,
          headers: { cookie: outsiderB.cookie },
          payload: { workspace_id: wsAId, state_base64: stateBase64 },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('5. Requires authenticated session on POST /internal/workspaces and replaces silent 0-member assertWorkspaceAdmin bypass with explicit one-time First-Admin Bootstrap', async () => {
    // 1) POST /internal/workspaces rejects anonymous AND spoofed x-actor-id without real Better Auth session
    const anonCreateWs = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      payload: { name: 'Anon WS', slug: `anon-ws-${createUuidV7().slice(-8)}` },
    });
    expect(anonCreateWs.statusCode).toBe(401);

    const spoofedHeaderCreateWs = await nonStrictApp.inject({
      method: 'POST',
      url: '/internal/workspaces',
      headers: { 'x-actor-id': ownerA.id },
      payload: { name: 'Spoofed WS', slug: `spoof-ws-${createUuidV7().slice(-8)}` },
    });
    expect(spoofedHeaderCreateWs.statusCode).toBe(401);

    // Workspace isolation: outsiderB cannot read wsA or patch wsA
    expect(
      (
        await nonStrictApp.inject({
          method: 'GET',
          url: `/internal/workspaces/${wsAId}`,
          headers: { cookie: outsiderB.cookie },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await nonStrictApp.inject({
          method: 'PATCH',
          url: `/internal/workspaces/${wsAId}`,
          headers: { cookie: memberA.cookie },
          payload: { name: 'Hijacked Name' },
        })
      ).statusCode,
    ).toBe(403);

    // 2) Silent 0-member assertWorkspaceAdmin bypass is GONE!
    const zeroAnonPolicy = await nonStrictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${zeroMemberWsId}/security/policy`,
    });
    expect(zeroAnonPolicy.statusCode).toBe(403);

    const zeroUserPolicy = await nonStrictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${zeroMemberWsId}/security/policy`,
      headers: { cookie: ownerA.cookie },
    });
    expect(zeroUserPolicy.statusCode).toBe(403);

    // 3) Explicit one-time First-Admin Bootstrap on zeroMemberWsId
    const anonBootstrap = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${zeroMemberWsId}/security/bootstrap-admin`,
      payload: {},
    });
    expect(anonBootstrap.statusCode).toBe(401);

    const firstBootstrap = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${zeroMemberWsId}/security/bootstrap-admin`,
      headers: { cookie: ownerA.cookie },
      payload: {},
    });
    expect(firstBootstrap.statusCode, firstBootstrap.body).toBe(201);
    const bootParsed = WorkspaceBootstrapAdminResponseSchema.parse(firstBootstrap.json());
    expect(bootParsed.workspace_id).toBe(zeroMemberWsId);
    expect(bootParsed.user_id).toBe(ownerA.id);
    expect(bootParsed.role).toBe('workspace_owner');

    // Now ownerA has legitimate admin access on zeroMemberWsId
    const afterBootPolicy = await nonStrictApp.inject({
      method: 'GET',
      url: `/api/workspaces/${zeroMemberWsId}/security/policy`,
      headers: { cookie: ownerA.cookie },
    });
    expect(afterBootPolicy.statusCode).toBe(200);

    // Second bootstrap attempt is PERMANENTLY locked (409 conflict)
    const replayBootstrap = await nonStrictApp.inject({
      method: 'POST',
      url: `/api/workspaces/${zeroMemberWsId}/security/bootstrap-admin`,
      headers: { cookie: outsiderB.cookie },
      payload: {},
    });
    expect(replayBootstrap.statusCode).toBe(409);

    // 4) Instance bootstrap status & permanent lock check
    const statusRes = await strictApp.inject({
      method: 'GET',
      url: '/api/auth/bootstrap/status',
    });
    expect(statusRes.statusCode).toBe(200);
    const status = BootstrapStatusResponseSchema.parse(statusRes.json());
    expect(status.bootstrapped).toBe(true);
    expect(status.needs_bootstrap).toBe(false);

    // 5) Optional BOOTSTRAP_TOKEN validation (timing-safe reject on wrong token)
    const tokenProtectedPolicy = new SecurityPolicyService(db, {
      bootstrapToken: 'super-secret-bootstrap-token-ms13',
    });
    const extraZeroWsId = createUuidV7();
    await db
      .insertInto('workspace')
      .values({
        id: extraZeroWsId,
        name: 'Token Gated Bootstrap WS',
        slug: `ms13-tok-${extraZeroWsId.slice(-8)}`,
      })
      .execute();
    createdWorkspaceIds.push(extraZeroWsId);

    await expect(
      tokenProtectedPolicy.bootstrapWorkspaceFirstAdmin(extraZeroWsId, ownerA.id, 'wrong-token'),
    ).rejects.toMatchObject({ statusCode: 403 });

    const tokOk = await tokenProtectedPolicy.bootstrapWorkspaceFirstAdmin(
      extraZeroWsId,
      ownerA.id,
      'super-secret-bootstrap-token-ms13',
    );
    expect(tokOk.role).toBe('workspace_owner');
  });
});
