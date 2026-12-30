import {
  type AutomationAction,
  type AutomationRule,
  AutomationRuleListResponseSchema,
  AutomationRuleSchema,
  type AutomationRunLog,
  AutomationRunLogListResponseSchema,
  type AutomationRunStatus,
  type AutomationTrigger,
  type ButtonAction,
  type ButtonExecutionResponse,
  ButtonExecutionResponseSchema,
  type ProcessAutomationsResponse,
  ProcessAutomationsResponseSchema,
  isUuidV7,
} from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import { CSRF_HEADER_NAME, getCsrfTokenFromCookie } from './csrf';
import { getApiBaseUrl } from './server-config';

export class AutomationsApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AutomationsApiError';
    this.status = status;
    this.code = code;
  }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function buildHeaders(
  method: string,
  hasJsonBody: boolean,
  actorId?: string | null,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  if (MUTATING_METHODS.has(method.toUpperCase())) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) {
      headers[CSRF_HEADER_NAME] = csrfToken;
    }
  }
  if (actorId && isUuidV7(actorId)) {
    headers['x-actor-id'] = actorId;
  }
  return headers;
}

async function requestAutomationJson<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    actorId?: string | null | undefined;
  } = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const hasBody = options.body !== undefined;
  const response = await apiFetch(url, {
    method,
    credentials: 'include',
    headers: buildHeaders(method, hasBody, options.actorId),
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const payload = (await response.json()) as { message?: string; code?: string };
      if (typeof payload.message === 'string' && payload.message.trim().length > 0) {
        message = payload.message;
      }
      if (typeof payload.code === 'string') {
        code = payload.code;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new AutomationsApiError(message, response.status, code);
  }

  return (await response.json()) as T;
}

export async function listAutomationRules(
  workspaceId: string,
  collectionId: string,
  actorId?: string | null,
): Promise<AutomationRule[]> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  const raw = await requestAutomationJson<unknown>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/automations?${params.toString()}`,
    { method: 'GET', actorId },
  );
  return AutomationRuleListResponseSchema.parse(raw).results;
}

export async function createAutomationRule(
  workspaceId: string,
  collectionId: string,
  input: {
    name: string;
    description?: string;
    enabled?: boolean;
    trigger: AutomationTrigger;
    actions: AutomationAction[];
  },
  actorId?: string | null,
): Promise<AutomationRule> {
  const raw = await requestAutomationJson<unknown>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/automations`,
    {
      method: 'POST',
      actorId,
      body: {
        workspace_id: workspaceId,
        name: input.name,
        description: input.description ?? '',
        enabled: input.enabled ?? true,
        trigger: input.trigger,
        actions: input.actions,
        ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
      },
    },
  );
  return AutomationRuleSchema.parse(raw);
}

export async function updateAutomationRule(
  workspaceId: string,
  collectionId: string,
  ruleId: string,
  patch: Partial<Pick<AutomationRule, 'name' | 'description' | 'enabled' | 'trigger' | 'actions'>>,
  actorId?: string | null,
): Promise<AutomationRule> {
  const raw = await requestAutomationJson<unknown>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/automations/${encodeURIComponent(ruleId)}`,
    {
      method: 'PATCH',
      actorId,
      body: {
        workspace_id: workspaceId,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.trigger !== undefined ? { trigger: patch.trigger } : {}),
        ...(patch.actions !== undefined ? { actions: patch.actions } : {}),
        ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
      },
    },
  );
  return AutomationRuleSchema.parse(raw);
}

export async function deleteAutomationRule(
  workspaceId: string,
  collectionId: string,
  ruleId: string,
  actorId?: string | null,
): Promise<{ deleted: true; id: string }> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  return requestAutomationJson<{ deleted: true; id: string }>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/automations/${encodeURIComponent(ruleId)}?${params.toString()}`,
    { method: 'DELETE', actorId },
  );
}

export async function listAutomationRunLogs(
  workspaceId: string,
  collectionId: string,
  options: {
    ruleId?: string;
    status?: AutomationRunStatus;
    limit?: number;
  } = {},
  actorId?: string | null,
): Promise<AutomationRunLog[]> {
  const params = new URLSearchParams({ workspace_id: workspaceId });
  if (options.ruleId) params.set('rule_id', options.ruleId);
  if (options.status) params.set('status', options.status);
  if (options.limit !== undefined) params.set('limit', String(options.limit));
  const raw = await requestAutomationJson<unknown>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/automations/runs?${params.toString()}`,
    { method: 'GET', actorId },
  );
  return AutomationRunLogListResponseSchema.parse(raw).results;
}

export async function processWorkspaceAutomations(
  workspaceId: string,
  maxPasses = 15,
  actorId?: string | null,
): Promise<ProcessAutomationsResponse> {
  const raw = await requestAutomationJson<unknown>(`${getApiBaseUrl()}/automations/process`, {
    method: 'POST',
    actorId,
    body: {
      workspace_id: workspaceId,
      max_passes: maxPasses,
    },
  });
  return ProcessAutomationsResponseSchema.parse(raw);
}

export async function runDatabaseButtonProperty(
  workspaceId: string,
  collectionId: string,
  rowId: string,
  propertyId: string,
  actorId?: string | null,
): Promise<ButtonExecutionResponse> {
  const raw = await requestAutomationJson<unknown>(
    `${getApiBaseUrl()}/databases/${encodeURIComponent(collectionId)}/rows/${encodeURIComponent(rowId)}/buttons/${encodeURIComponent(propertyId)}/run`,
    {
      method: 'POST',
      actorId,
      body: {
        workspace_id: workspaceId,
        ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
      },
    },
  );
  return ButtonExecutionResponseSchema.parse(raw);
}

export async function executeButtonBlock(
  workspaceId: string,
  pageId: string,
  actions: readonly ButtonAction[],
  actorId?: string | null,
): Promise<ButtonExecutionResponse> {
  const raw = await requestAutomationJson<unknown>(`${getApiBaseUrl()}/buttons/execute`, {
    method: 'POST',
    actorId,
    body: {
      workspace_id: workspaceId,
      page_id: pageId,
      actions,
      ...(actorId && isUuidV7(actorId) ? { actor_id: actorId } : {}),
    },
  });
  return ButtonExecutionResponseSchema.parse(raw);
}
