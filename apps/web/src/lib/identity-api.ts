import type {
  GuestInvite,
  PermissionLevel,
  UpdateCurrentUserProfileRequest,
  User,
  WorkspaceGroup,
  WorkspaceMember,
  WorkspaceRole,
} from '@yesson/contracts';
import { isUuidV7 } from '@yesson/contracts';
import { apiFetch, parseJsonResponse } from './api-fetch';
import { uploadWorkspaceMedia } from './local-blob-store';
import { getApiBaseUrl, getServerRootUrl } from './server-config';

/** Failed identity request. `reason` is the server's stable, language-independent cause. */
export class IdentityApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason: string | null,
  ) {
    super(message);
    this.name = 'IdentityApiError';
  }
}

/**
 * Signed-in JSON request. `path` is relative to the API base, or a full URL for routes outside it.
 */
export async function requestJson<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const url = /^\/(?!internal\/)/.test(path) ? `${getApiBaseUrl()}${path}` : path;
  const res = await apiFetch(url, {
    method,
    ...(signal ? { signal } : {}),
    ...(body !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  return parseJsonResponse<T>(res, {
    errorFactory: (message, status, payload) => {
      const details = payload?.['details'] as Record<string, unknown> | undefined;
      const reason = details?.['reason'];
      return new IdentityApiError(message, status, typeof reason === 'string' ? reason : null);
    },
  });
}

async function list<T>(path: string): Promise<T[]> {
  return (await requestJson<{ results: T[] }>('GET', path)).results;
}

const workspacePath = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`;
const groupPath = (workspaceId: string, groupId: string) =>
  `${workspacePath(workspaceId)}/groups/${encodeURIComponent(groupId)}`;

// --- Signed-in profile -------------------------------------------------------

export function updateCurrentUserProfile(patch: UpdateCurrentUserProfileRequest): Promise<User> {
  return requestJson('PATCH', '/users/me', patch);
}

/**
 * Uploads `file` to the workspace's media storage and makes it the user's profile picture.
 * The media uploader falls back to on-device storage when the server refuses a file, and other
 * people could never load such a picture, so that fallback counts as a failure here.
 */
export async function uploadCurrentUserAvatar(file: File, workspaceId: string): Promise<User> {
  const asset = await uploadWorkspaceMedia(file, {
    workspaceId,
    apiBaseUrl: getServerRootUrl(),
  });
  if (!isUuidV7(asset.id)) {
    throw new IdentityApiError('Could not upload this picture', 0, 'avatar_upload_failed');
  }
  return updateCurrentUserProfile({ avatar_url: `/internal/blobs/${asset.id}` });
}

// --- Members -----------------------------------------------------------------

export function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  return list(`${workspacePath(workspaceId)}/members`);
}

export function inviteWorkspaceMember(
  workspaceId: string,
  email: string,
  role: WorkspaceRole,
): Promise<WorkspaceMember> {
  return requestJson('POST', `${workspacePath(workspaceId)}/members`, { email, role });
}

export function updateWorkspaceMemberRole(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<WorkspaceMember> {
  return requestJson(
    'PATCH',
    `${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      role,
    },
  );
}

export function removeWorkspaceMember(workspaceId: string, userId: string): Promise<unknown> {
  return requestJson(
    'DELETE',
    `${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`,
  );
}

// --- Groups ------------------------------------------------------------------

export function listWorkspaceGroups(workspaceId: string): Promise<WorkspaceGroup[]> {
  return list(`${workspacePath(workspaceId)}/groups`);
}

export function createWorkspaceGroup(workspaceId: string, name: string): Promise<WorkspaceGroup> {
  return requestJson('POST', `${workspacePath(workspaceId)}/groups`, { name });
}

export function renameWorkspaceGroup(
  workspaceId: string,
  groupId: string,
  name: string,
): Promise<WorkspaceGroup> {
  return requestJson('PATCH', groupPath(workspaceId, groupId), { name });
}

export function deleteWorkspaceGroup(workspaceId: string, groupId: string): Promise<unknown> {
  return requestJson('DELETE', groupPath(workspaceId, groupId));
}

export function addWorkspaceGroupMember(
  workspaceId: string,
  groupId: string,
  userId: string,
): Promise<unknown> {
  return requestJson('POST', `${groupPath(workspaceId, groupId)}/members`, { user_id: userId });
}

export function removeWorkspaceGroupMember(
  workspaceId: string,
  groupId: string,
  userId: string,
): Promise<unknown> {
  return requestJson(
    'DELETE',
    `${groupPath(workspaceId, groupId)}/members/${encodeURIComponent(userId)}`,
  );
}

// --- Guest invites -----------------------------------------------------------

export function listGuestInvites(workspaceId: string): Promise<GuestInvite[]> {
  return list(`${workspacePath(workspaceId)}/guest-invites`);
}

export function createGuestInvite(
  workspaceId: string,
  input: { email: string; blockId: string; level: PermissionLevel },
): Promise<GuestInvite> {
  return requestJson('POST', `${workspacePath(workspaceId)}/guest-invites`, {
    email: input.email,
    block_id: input.blockId,
    permission_level: input.level,
  });
}

export function revokeGuestInvite(workspaceId: string, inviteId: string): Promise<GuestInvite> {
  return requestJson(
    'DELETE',
    `${workspacePath(workspaceId)}/guest-invites/${encodeURIComponent(inviteId)}`,
  );
}

export function acceptGuestInvite(
  token: string,
): Promise<{ invite: GuestInvite; member: WorkspaceMember }> {
  return requestJson('POST', '/guest-invites/accept', { token });
}

const GUEST_INVITE_PARAM = 'guest_invite';
const PENDING_INVITE_KEY = 'yesson.pendingGuestInvite.v1';

export function buildGuestInviteLink(token: string): string {
  const base = getServerRootUrl() || window.location.origin;
  return `${base}/?${GUEST_INVITE_PARAM}=${encodeURIComponent(token)}`;
}

/**
 * Moves an invite token from the address bar to session storage, so it survives signing in
 * (including a redirect to an identity provider) and does not stay in the browser history.
 */
export function captureGuestInviteFromUrl(): void {
  const url = new URL(window.location.href);
  const token = url.searchParams.get(GUEST_INVITE_PARAM)?.trim();
  if (!token) return;
  url.searchParams.delete(GUEST_INVITE_PARAM);
  try {
    window.sessionStorage.setItem(PENDING_INVITE_KEY, token);
  } catch {
    return; // Keep the token in the address bar when storage is unavailable.
  }
  window.history.replaceState(window.history.state, '', url.toString());
}

export function readPendingGuestInvite(): string | null {
  try {
    return window.sessionStorage.getItem(PENDING_INVITE_KEY);
  } catch {
    return null;
  }
}

export function clearPendingGuestInvite(): void {
  try {
    window.sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // Nothing was stored.
  }
}
