import type {
  CreateScimTokenResponse,
  CreateSsoProviderRequest,
  EffectiveSecurityPolicy,
  ParseSamlMetadataResponse,
  ScimTokenListResponse,
  ScimTokenSummary,
  SecurityPolicySource,
  SecurityToggleKey,
  SsoDiscoverRequest,
  SsoDiscoverResponse,
  SsoInitiateResponse,
  SsoProvider,
  SsoProviderListResponse,
  TeamspaceSecurityPolicy,
  UpdateSsoProviderRequest,
  UpdateWorkspaceSecurityPolicyRequest,
  WorkspaceSecurityPolicy,
} from '@yesson/contracts';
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

export function createDefaultWorkspaceSecurityPolicy(workspaceId: string): WorkspaceSecurityPolicy {
  const now = new Date().toISOString();
  return {
    id: workspaceId,
    workspace_id: workspaceId,
    enforce_sso: false,
    owner_break_glass_enabled: true,
    allowed_email_domains: [],
    disable_public_page_sharing: false,
    disable_guest_invites: false,
    disable_export: false,
    disable_duplicate_to_other_workspaces: false,
    updated_by: null,
    created_at: now,
    updated_at: now,
  };
}

export function resolveClientEffectiveSecurityPolicy(
  workspacePolicy: WorkspaceSecurityPolicy,
  teamspaceId: string | null = null,
  teamspacePolicy?: TeamspaceSecurityPolicy | null,
): EffectiveSecurityPolicy {
  const resolveFlag = (
    key: SecurityToggleKey,
  ): { enabled: boolean; source: SecurityPolicySource } => {
    if (workspacePolicy[key]) {
      return { enabled: true, source: 'workspace' };
    }
    if (teamspacePolicy?.[key] === true) {
      return { enabled: true, source: 'teamspace' };
    }
    return { enabled: false, source: 'default' };
  };

  const pub = resolveFlag('disable_public_page_sharing');
  const guest = resolveFlag('disable_guest_invites');
  const exp = resolveFlag('disable_export');
  const dup = resolveFlag('disable_duplicate_to_other_workspaces');

  return {
    workspace_id: workspacePolicy.workspace_id,
    teamspace_id: teamspaceId,
    enforce_sso: workspacePolicy.enforce_sso,
    owner_break_glass_enabled: workspacePolicy.owner_break_glass_enabled,
    disable_public_page_sharing: pub.enabled,
    disable_guest_invites: guest.enabled,
    disable_export: exp.enabled,
    disable_duplicate_to_other_workspaces: dup.enabled,
    sources: {
      disable_public_page_sharing: pub.source,
      disable_guest_invites: guest.source,
      disable_export: exp.source,
      disable_duplicate_to_other_workspaces: dup.source,
    },
  };
}

export async function getWorkspaceSecurityPolicy(
  workspaceId: string,
  actorId?: string,
): Promise<WorkspaceSecurityPolicy> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/security/policy`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<WorkspaceSecurityPolicy>(res);
}

export async function updateWorkspaceSecurityPolicy(
  workspaceId: string,
  patch: UpdateWorkspaceSecurityPolicyRequest,
  actorId?: string,
): Promise<WorkspaceSecurityPolicy> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/security/policy`, {
    method: 'PUT',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<WorkspaceSecurityPolicy>(res);
}

export async function getEffectiveSecurityPolicy(
  workspaceId: string,
  teamspaceId?: string | null,
  actorId?: string,
): Promise<EffectiveSecurityPolicy> {
  const qs = teamspaceId ? `?teamspace_id=${encodeURIComponent(teamspaceId)}` : '';
  const res = await fetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/security/effective-policy${qs}`,
    {
      credentials: 'include',
      headers: actorHeaders(actorId),
    },
  );
  return parseJsonOrThrow<EffectiveSecurityPolicy>(res);
}

export async function listSsoProviders(
  workspaceId: string,
  actorId?: string,
): Promise<SsoProvider[]> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<SsoProviderListResponse>(res);
  return data.results;
}

export async function createSsoProvider(
  workspaceId: string,
  input: CreateSsoProviderRequest,
  actorId?: string,
): Promise<SsoProvider> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<SsoProvider>(res);
}

export async function updateSsoProvider(
  workspaceId: string,
  providerId: string,
  patch: UpdateSsoProviderRequest,
  actorId?: string,
): Promise<SsoProvider> {
  const res = await fetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers/${providerId}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: actorHeaders(actorId),
      body: JSON.stringify(patch),
    },
  );
  return parseJsonOrThrow<SsoProvider>(res);
}

export async function deleteSsoProvider(
  workspaceId: string,
  providerId: string,
  actorId?: string,
): Promise<void> {
  const res = await fetch(
    `${getApiBaseUrl()}/workspaces/${workspaceId}/sso/providers/${providerId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: actorHeaders(actorId),
    },
  );
  await parseJsonOrThrow<{ deleted: true }>(res);
}

export async function parseSamlMetadata(
  workspaceId: string,
  metadataXml: string,
  actorId?: string,
): Promise<ParseSamlMetadataResponse> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/sso/saml/parse-metadata`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({ metadata_xml: metadataXml }),
  });
  return parseJsonOrThrow<ParseSamlMetadataResponse>(res);
}

export async function listScimTokens(
  workspaceId: string,
  actorId?: string,
): Promise<ScimTokenSummary[]> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens`, {
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  const data = await parseJsonOrThrow<ScimTokenListResponse>(res);
  return data.results;
}

export async function createScimToken(
  workspaceId: string,
  name: string,
  actorId?: string,
): Promise<CreateScimTokenResponse> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens`, {
    method: 'POST',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({ name }),
  });
  return parseJsonOrThrow<CreateScimTokenResponse>(res);
}

export async function revokeScimToken(
  workspaceId: string,
  tokenId: string,
  actorId?: string,
): Promise<ScimTokenSummary> {
  const res = await fetch(`${getApiBaseUrl()}/workspaces/${workspaceId}/scim/tokens/${tokenId}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: actorHeaders(actorId),
  });
  return parseJsonOrThrow<ScimTokenSummary>(res);
}

export async function updateTeamspaceSecurityPolicy(
  workspaceId: string,
  teamspaceId: string,
  securityPolicy: TeamspaceSecurityPolicy,
  actorId?: string,
): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}/teamspaces/${teamspaceId}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: actorHeaders(actorId),
    body: JSON.stringify({
      workspace_id: workspaceId,
      security_policy: securityPolicy,
    }),
  });
  await parseJsonOrThrow<unknown>(res);
}

export async function discoverSso(input: SsoDiscoverRequest): Promise<SsoDiscoverResponse> {
  const res = await fetch(`${getApiBaseUrl()}/auth/sso/discover`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<SsoDiscoverResponse>(res);
}

export async function initiateSso(
  providerId: string,
  redirectTo?: string,
): Promise<SsoInitiateResponse> {
  const res = await fetch(`${getApiBaseUrl()}/auth/sso/${providerId}/initiate`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(redirectTo ? { redirect_to: redirectTo } : {}),
  });
  return parseJsonOrThrow<SsoInitiateResponse>(res);
}
