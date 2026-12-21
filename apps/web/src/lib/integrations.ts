import type {
  CreateIntegrationRequest,
  CreateIntegrationResponse,
  IntegrationApp,
  IntegrationListResponse,
  PageConnection,
  PageConnectionsListResponse,
  PermissionLevel,
  RotateIntegrationSecretResponse,
  UpdateIntegrationRequest,
} from '@yesson/contracts';

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (typeof data.message === 'string' && data.message.trim().length > 0) {
        message = data.message;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function actorHeaders(actorId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (actorId) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

export async function listIntegrations(
  workspaceId: string,
  actorId?: string,
): Promise<IntegrationApp[]> {
  const res = await fetch(
    `${API_BASE}/integrations?workspace_id=${encodeURIComponent(workspaceId)}`,
    actorId ? { headers: { 'x-actor-id': actorId } } : undefined,
  );
  const data = await parseJsonOrThrow<IntegrationListResponse>(res);
  return data.results;
}

export async function createIntegration(
  payload: Omit<CreateIntegrationRequest, 'actor_id'>,
  actorId?: string,
): Promise<CreateIntegrationResponse> {
  const res = await fetch(`${API_BASE}/integrations`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<CreateIntegrationResponse>(res);
}

export async function updateIntegration(
  appId: string,
  payload: Omit<UpdateIntegrationRequest, 'actor_id'>,
  actorId?: string,
): Promise<IntegrationApp> {
  const res = await fetch(`${API_BASE}/integrations/${encodeURIComponent(appId)}`, {
    method: 'PATCH',
    headers: actorHeaders(actorId),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<IntegrationApp>(res);
}

export async function deleteIntegration(
  workspaceId: string,
  appId: string,
  actorId?: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/integrations/${encodeURIComponent(appId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
    {
      method: 'DELETE',
      ...(actorId ? { headers: { 'x-actor-id': actorId } } : {}),
    },
  );
  await parseJsonOrThrow<{ deleted: boolean }>(res);
}

export async function rotateIntegrationSecret(
  workspaceId: string,
  appId: string,
  actorId?: string,
): Promise<RotateIntegrationSecretResponse> {
  const res = await fetch(
    `${API_BASE}/integrations/${encodeURIComponent(appId)}/rotate-secret`,
    {
      method: 'POST',
      headers: actorHeaders(actorId),
      body: JSON.stringify({ workspace_id: workspaceId }),
    },
  );
  return parseJsonOrThrow<RotateIntegrationSecretResponse>(res);
}

export async function revokeOAuthGrant(
  workspaceId: string,
  grantId: string,
  actorId?: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/integrations/grants/${encodeURIComponent(grantId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
    {
      method: 'DELETE',
      ...(actorId ? { headers: { 'x-actor-id': actorId } } : {}),
    },
  );
  await parseJsonOrThrow<{ revoked: boolean }>(res);
}

export async function listPageConnections(
  workspaceId: string,
  pageId: string,
  actorId?: string,
): Promise<PageConnection[]> {
  const res = await fetch(
    `${API_BASE}/pages/${encodeURIComponent(pageId)}/connections?workspace_id=${encodeURIComponent(workspaceId)}`,
    actorId ? { headers: { 'x-actor-id': actorId } } : undefined,
  );
  const data = await parseJsonOrThrow<PageConnectionsListResponse>(res);
  return data.results;
}

export async function connectIntegrationToPage(
  workspaceId: string,
  pageId: string,
  integrationAppId: string,
  level?: PermissionLevel,
  actorId?: string,
): Promise<PageConnection[]> {
  const res = await fetch(`${API_BASE}/pages/${encodeURIComponent(pageId)}/connections`, {
    method: 'POST',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      integration_app_id: integrationAppId,
      ...(level ? { level } : {}),
    }),
  });
  const data = await parseJsonOrThrow<PageConnectionsListResponse>(res);
  return data.results;
}

export async function disconnectIntegrationFromPage(
  workspaceId: string,
  pageId: string,
  integrationAppId: string,
  actorId?: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/pages/${encodeURIComponent(pageId)}/connections/${encodeURIComponent(integrationAppId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
    {
      method: 'DELETE',
      ...(actorId ? { headers: { 'x-actor-id': actorId } } : {}),
    },
  );
  await parseJsonOrThrow<{ disconnected: boolean }>(res);
}
