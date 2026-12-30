import type {
  CreateIntegrationRequest,
  CreateIntegrationResponse,
  CreateWebhookSubscriptionRequest,
  CreateWebhookSubscriptionResponse,
  IntegrationApp,
  IntegrationListResponse,
  PageConnection,
  PageConnectionsListResponse,
  PermissionLevel,
  RotateIntegrationSecretResponse,
  RotateWebhookSecretResponse,
  UpdateIntegrationRequest,
  UpdateWebhookSubscriptionRequest,
  WebhookDelivery,
  WebhookDeliveryListResponse,
  WebhookDeliveryStatus,
  WebhookSubscription,
  WebhookSubscriptionListResponse,
} from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import { getApiBaseUrl } from './server-config';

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
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations?workspace_id=${encodeURIComponent(workspaceId)}`,
    actorId ? { headers: { 'x-actor-id': actorId } } : undefined,
  );
  const data = await parseJsonOrThrow<IntegrationListResponse>(res);
  return data.results;
}

export async function createIntegration(
  payload: Omit<CreateIntegrationRequest, 'actor_id'>,
  actorId?: string,
): Promise<CreateIntegrationResponse> {
  const res = await apiFetch(`${getApiBaseUrl()}/integrations`, {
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
  const res = await apiFetch(`${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}`, {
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
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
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
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/rotate-secret`,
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
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/grants/${encodeURIComponent(grantId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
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
  const res = await apiFetch(
    `${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/connections?workspace_id=${encodeURIComponent(workspaceId)}`,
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
  const res = await apiFetch(`${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/connections`, {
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
  const res = await apiFetch(
    `${getApiBaseUrl()}/pages/${encodeURIComponent(pageId)}/connections/${encodeURIComponent(integrationAppId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
    {
      method: 'DELETE',
      ...(actorId ? { headers: { 'x-actor-id': actorId } } : {}),
    },
  );
  await parseJsonOrThrow<{ disconnected: boolean }>(res);
}

export async function listIntegrationWebhooks(
  workspaceId: string,
  appId: string,
  actorId?: string,
): Promise<WebhookSubscription[]> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks?workspace_id=${encodeURIComponent(workspaceId)}`,
    actorId ? { headers: { 'x-actor-id': actorId } } : undefined,
  );
  const data = await parseJsonOrThrow<WebhookSubscriptionListResponse>(res);
  return data.results;
}

export async function createIntegrationWebhook(
  appId: string,
  payload: Omit<CreateWebhookSubscriptionRequest, 'actor_id'>,
  actorId?: string,
): Promise<CreateWebhookSubscriptionResponse> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks`,
    {
      method: 'POST',
      headers: actorHeaders(actorId),
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow<CreateWebhookSubscriptionResponse>(res);
}

export async function updateIntegrationWebhook(
  appId: string,
  webhookId: string,
  payload: Omit<UpdateWebhookSubscriptionRequest, 'actor_id'>,
  actorId?: string,
): Promise<WebhookSubscription> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks/${encodeURIComponent(webhookId)}`,
    {
      method: 'PATCH',
      headers: actorHeaders(actorId),
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow<WebhookSubscription>(res);
}

export async function deleteIntegrationWebhook(
  workspaceId: string,
  appId: string,
  webhookId: string,
  actorId?: string,
): Promise<void> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks/${encodeURIComponent(webhookId)}?workspace_id=${encodeURIComponent(workspaceId)}`,
    {
      method: 'DELETE',
      ...(actorId ? { headers: { 'x-actor-id': actorId } } : {}),
    },
  );
  await parseJsonOrThrow<{ deleted: boolean }>(res);
}

export async function rotateWebhookSecret(
  workspaceId: string,
  appId: string,
  webhookId: string,
  actorId?: string,
): Promise<RotateWebhookSecretResponse> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks/${encodeURIComponent(webhookId)}/rotate-secret`,
    {
      method: 'POST',
      headers: actorHeaders(actorId),
      body: JSON.stringify({ workspace_id: workspaceId }),
    },
  );
  return parseJsonOrThrow<RotateWebhookSecretResponse>(res);
}

export async function listWebhookDeliveries(
  workspaceId: string,
  appId: string,
  webhookId: string,
  options: { status?: WebhookDeliveryStatus; limit?: number; actorId?: string } = {},
): Promise<WebhookDelivery[]> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (options.status) params.set('status', options.status);
  if (options.limit) params.set('limit', String(options.limit));
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks/${encodeURIComponent(webhookId)}/deliveries?${params.toString()}`,
    options.actorId ? { headers: { 'x-actor-id': options.actorId } } : undefined,
  );
  const data = await parseJsonOrThrow<WebhookDeliveryListResponse>(res);
  return data.results;
}

export async function redeliverWebhookDelivery(
  workspaceId: string,
  appId: string,
  webhookId: string,
  deliveryId: string,
  actorId?: string,
): Promise<WebhookDelivery> {
  const res = await apiFetch(
    `${getApiBaseUrl()}/integrations/${encodeURIComponent(appId)}/webhooks/${encodeURIComponent(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/redeliver`,
    {
      method: 'POST',
      headers: actorHeaders(actorId),
      body: JSON.stringify({ workspace_id: workspaceId }),
    },
  );
  return parseJsonOrThrow<WebhookDelivery>(res);
}
