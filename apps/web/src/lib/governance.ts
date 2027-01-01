import type {
  AuditLogListResponse,
  AuditLogQuery,
  PageAnalyticsResponse,
  PageVerification,
  RecordPageViewResponse,
  RunTrashRetentionPurgeResponse,
  TeamspaceMemberDetail,
  TeamspaceMemberRole,
  UpdateViewerHistoryPrefResponse,
  UpdateWorkspaceRetentionPolicyRequest,
  VerificationPreset,
  WorkspaceAnalyticsResponse,
  WorkspaceRetentionPolicy,
} from '@yesson/contracts';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { getApiBaseUrl } from './server-config';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  return parseJsonResponse<T>(res);
}

function actorHeaders(actorId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (actorId) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

// ---------------------------------------------------------------------------
// Teamspace Governance & Membership
// ---------------------------------------------------------------------------

export async function listTeamspaceMembers(
  workspaceId: string,
  teamspaceId: string,
  actorId?: string,
): Promise<TeamspaceMemberDetail[]> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(
    `${getApiBaseUrl()}/teamspaces/${teamspaceId}/members?${params.toString()}`,
    {
      headers: actorHeaders(actorId),
    },
  );
  const data = await parseJsonOrThrow<{ results: TeamspaceMemberDetail[] }>(res);
  return data.results;
}

export async function addTeamspaceMember(
  workspaceId: string,
  teamspaceId: string,
  userId: string,
  role: TeamspaceMemberRole = 'member',
  actorId?: string,
): Promise<TeamspaceMemberDetail> {
  const res = await apiFetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}/members`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      user_id: userId,
      role,
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<TeamspaceMemberDetail>(res);
}

export async function updateTeamspaceMemberRole(
  workspaceId: string,
  teamspaceId: string,
  userId: string,
  role: TeamspaceMemberRole,
  actorId?: string,
): Promise<TeamspaceMemberDetail> {
  const res = await apiFetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}/members/${userId}`, {
    method: 'PATCH',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      role,
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<TeamspaceMemberDetail>(res);
}

export async function removeTeamspaceMember(
  workspaceId: string,
  teamspaceId: string,
  userId: string,
  actorId?: string,
): Promise<{ deleted: true; user_id: string }> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(
    `${getApiBaseUrl()}/teamspaces/${teamspaceId}/members/${userId}?${params.toString()}`,
    {
      method: 'DELETE',
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<{ deleted: true; user_id: string }>(res);
}

export async function joinTeamspace(
  workspaceId: string,
  teamspaceId: string,
  actorId?: string,
): Promise<TeamspaceMemberDetail> {
  const res = await apiFetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}/join`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<TeamspaceMemberDetail>(res);
}

export async function leaveTeamspace(
  workspaceId: string,
  teamspaceId: string,
  actorId?: string,
): Promise<{ left: true; teamspace_id: string; user_id: string }> {
  const res = await apiFetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}/leave`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<{ left: true; teamspace_id: string; user_id: string }>(res);
}

// ---------------------------------------------------------------------------
// Wiki Verification
// ---------------------------------------------------------------------------

export async function getPageVerification(
  workspaceId: string,
  pageId: string,
  actorId?: string,
): Promise<PageVerification | null> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(
    `${getApiBaseUrl()}/pages/${pageId}/verification?${params.toString()}`,
    {
      headers: actorHeaders(actorId),
    },
  );
  const data = await parseJsonOrThrow<{ verification: PageVerification | null }>(res);
  return data.verification;
}

export async function verifyPage(
  workspaceId: string,
  pageId: string,
  input: { ownerId: string; preset: VerificationPreset; expiresAt?: string | null },
  actorId?: string,
): Promise<PageVerification> {
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/verification`, {
    method: 'PUT',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      owner_id: input.ownerId,
      preset: input.preset,
      ...(input.expiresAt !== undefined ? { expires_at: input.expiresAt } : {}),
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<PageVerification>(res);
}

export async function unverifyPage(
  workspaceId: string,
  pageId: string,
  actorId?: string,
): Promise<{ deleted: true; block_id: string }> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(
    `${getApiBaseUrl()}/pages/${pageId}/verification?${params.toString()}`,
    {
      method: 'DELETE',
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<{ deleted: true; block_id: string }>(res);
}

// ---------------------------------------------------------------------------
// Immutable Audit Log
// ---------------------------------------------------------------------------

export async function queryAuditLog(
  workspaceId: string,
  query: Partial<AuditLogQuery> = {},
  actorId?: string,
): Promise<AuditLogListResponse> {
  const params = new URLSearchParams();
  if (query.actor_id) params.set('actor_id', query.actor_id);
  if (query.event_type) params.set('event_type', query.event_type);
  if (query.category) params.set('category', query.category);
  if (query.target_id) params.set('target_id', query.target_id);
  if (query.date_from) params.set('date_from', query.date_from);
  if (query.date_to) params.set('date_to', query.date_to);
  if (query.search) params.set('search', query.search);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));

  const qs = params.toString();
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/audit-log${qs ? `?${qs}` : ''}`,
    {
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<AuditLogListResponse>(res);
}

export function buildAuditLogExportUrl(
  workspaceId: string,
  format: 'csv' | 'json',
  query: Partial<AuditLogQuery> = {},
): string {
  const params = new URLSearchParams({ format });
  if (query.actor_id) params.set('actor_id', query.actor_id);
  if (query.event_type) params.set('event_type', query.event_type);
  if (query.category) params.set('category', query.category);
  if (query.target_id) params.set('target_id', query.target_id);
  if (query.date_from) params.set('date_from', query.date_from);
  if (query.date_to) params.set('date_to', query.date_to);
  if (query.search) params.set('search', query.search);
  return `${getApiBaseUrl()}/workspaces/${workspaceId}/audit-log/export?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Page & Workspace Analytics
// ---------------------------------------------------------------------------

export async function recordPageView(
  workspaceId: string,
  pageId: string,
  actorId?: string,
  viewerToken?: string,
): Promise<RecordPageViewResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/views`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      ...(viewerToken ? { viewer_token: viewerToken } : {}),
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<RecordPageViewResponse>(res);
}

export async function getPageAnalytics(
  workspaceId: string,
  pageId: string,
  days = 30,
  actorId?: string,
): Promise<PageAnalyticsResponse> {
  const params = new URLSearchParams({ workspace_id: workspaceId, days: String(days) });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${pageId}/analytics?${params.toString()}`, {
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<PageAnalyticsResponse>(res);
}

export async function setPageViewerHistoryPreference(
  workspaceId: string,
  pageId: string,
  allow: boolean,
  actorId?: string,
): Promise<UpdateViewerHistoryPrefResponse> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/analytics/viewer-preference`,
    {
      method: 'PUT',
      headers: actorHeaders(actorId),
      body: JSON.stringify({
        workspace_id: workspaceId,
        allow,
        ...(actorId ? { actor_id: actorId } : {}),
      }),
    },
  );
  return parseJsonOrThrow<UpdateViewerHistoryPrefResponse>(res);
}

export async function getWorkspaceAnalytics(
  workspaceId: string,
  days = 30,
  actorId?: string,
): Promise<WorkspaceAnalyticsResponse> {
  const params = new URLSearchParams({ days: String(days) });
  if (actorId) params.set('actor_id', actorId);
  const res = await apiFetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/analytics?${params.toString()}`,
    {
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<WorkspaceAnalyticsResponse>(res);
}

// ---------------------------------------------------------------------------
// Data Retention Policy
// ---------------------------------------------------------------------------

export function createDefaultRetentionPolicy(workspaceId: string): WorkspaceRetentionPolicy {
  return {
    id: null,
    workspace_id: workspaceId,
    trash_retention_days: null,
    auto_purge_enabled: false,
    last_purge_at: null,
    last_purge_count: 0,
    updated_by: null,
    created_at: null,
    updated_at: null,
  };
}

export async function getRetentionPolicy(
  workspaceId: string,
  actorId?: string,
): Promise<WorkspaceRetentionPolicy> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/retention`, {
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<WorkspaceRetentionPolicy>(res);
}

export async function updateRetentionPolicy(
  workspaceId: string,
  patch: UpdateWorkspaceRetentionPolicyRequest,
  actorId?: string,
): Promise<WorkspaceRetentionPolicy> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/retention`, {
    method: 'PUT',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      ...patch,
      ...(actorId ? { actor_id: actorId } : {}),
    }),
  });
  return parseJsonOrThrow<WorkspaceRetentionPolicy>(res);
}

export async function runRetentionPurgeNow(
  workspaceId: string,
  actorId?: string,
): Promise<RunTrashRetentionPurgeResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/retention/purge-now`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow<RunTrashRetentionPurgeResponse>(res);
}
