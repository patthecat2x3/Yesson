import type {
  CreateReminderRequest,
  InboxFilter,
  InboxNotification,
  InboxNotificationListResponse,
  NotificationPreferences,
  NotificationPreferencesPatch,
  PageFollowStatus,
  PageUpdatesResponse,
  PermissionLevel,
  PermissionRule,
  RecordSuggestionEventRequest,
  Reminder,
  ReminderListResponse,
  ReminderStatus,
  ShareInviteResult,
  ShareSnapshot,
} from '@yesson/contracts';
import { getServerRootUrl } from './server-config';
import { requestJson } from './identity-api';

const id = encodeURIComponent;
const internal = (path: string) => `${getServerRootUrl()}/internal${path}`;

// --- Page sharing ------------------------------------------------------------

export function getShareSnapshot(workspaceId: string, pageId: string): Promise<ShareSnapshot> {
  return requestJson('GET', `/pages/${id(pageId)}/share?workspace_id=${id(workspaceId)}`);
}

/** Adds a member or group, or changes their level, without closing the page to everyone else. */
export function setShareRule(
  workspaceId: string,
  pageId: string,
  subject: { type: 'user' | 'guest' | 'group' | 'teamspace'; id: string },
  level: PermissionLevel,
): Promise<PermissionRule> {
  return requestJson('POST', '/permissions/rules', {
    workspace_id: workspaceId,
    block_id: pageId,
    subject_type: subject.type,
    subject_id: subject.id,
    level,
    keep_general_access: true,
  });
}

export function deleteShareRule(workspaceId: string, ruleId: string): Promise<unknown> {
  return requestJson('DELETE', `/permissions/rules/${id(ruleId)}?workspace_id=${id(workspaceId)}`);
}

/** The server adds existing members directly and sends anyone else a guest invite. */
export function inviteToPageByEmail(
  workspaceId: string,
  pageId: string,
  email: string,
  level: PermissionLevel,
): Promise<ShareInviteResult> {
  return requestJson('POST', `/pages/${id(pageId)}/share/invite`, {
    workspace_id: workspaceId,
    email,
    level,
  });
}

export function setGeneralAccess(
  workspaceId: string,
  pageId: string,
  mode: 'private' | 'workspace' | 'public_link',
  level: PermissionLevel | null,
): Promise<ShareSnapshot> {
  return requestJson('PUT', `/pages/${id(pageId)}/share/general-access`, {
    workspace_id: workspaceId,
    mode,
    ...(level ? { level } : {}),
  });
}

export function setRestrictAccess(
  workspaceId: string,
  pageId: string,
  restrict: boolean,
): Promise<unknown> {
  return requestJson('PATCH', `/permissions/blocks/${id(pageId)}/restrict-access`, {
    workspace_id: workspaceId,
    restrict_access: restrict,
  });
}

// --- Inbox and reminders -----------------------------------------------------

export async function listInbox(
  workspaceId: string,
  filter: InboxFilter,
): Promise<InboxNotification[]> {
  const res = await requestJson<InboxNotificationListResponse>(
    'GET',
    internal(`/inbox?workspace_id=${id(workspaceId)}&filter=${filter}`),
  );
  return res.items;
}

export function updateInboxItem(
  workspaceId: string,
  notificationId: string,
  patch: { is_read?: boolean; is_archived?: boolean },
): Promise<InboxNotification> {
  return requestJson('PATCH', internal(`/inbox/${id(notificationId)}`), {
    workspace_id: workspaceId,
    ...patch,
  });
}

export function markInboxRead(workspaceId: string): Promise<unknown> {
  return requestJson('POST', internal('/inbox/mark-all-read'), { workspace_id: workspaceId });
}

export async function listReminders(workspaceId: string): Promise<Reminder[]> {
  const res = await requestJson<ReminderListResponse>(
    'GET',
    internal(`/reminders?workspace_id=${id(workspaceId)}`),
  );
  return res.items;
}

export function createReminder(input: CreateReminderRequest): Promise<Reminder> {
  return requestJson('POST', internal('/reminders'), input);
}

export function setReminderStatus(
  workspaceId: string,
  reminderId: string,
  status: ReminderStatus,
): Promise<Reminder> {
  return requestJson('PATCH', internal(`/reminders/${id(reminderId)}`), {
    workspace_id: workspaceId,
    status,
  });
}

// --- Page updates ------------------------------------------------------------

export function getPageUpdates(workspaceId: string, pageId: string): Promise<PageUpdatesResponse> {
  return requestJson('GET', `/pages/${id(pageId)}/updates?workspace_id=${id(workspaceId)}`);
}

export function setPageFollow(
  workspaceId: string,
  pageId: string,
  following: boolean,
): Promise<PageFollowStatus> {
  return requestJson('PUT', `/pages/${id(pageId)}/follow`, {
    workspace_id: workspaceId,
    following,
  });
}

export function recordSuggestionEvent(
  pageId: string,
  input: Partial<RecordSuggestionEventRequest> &
    Pick<RecordSuggestionEventRequest, 'workspace_id' | 'suggestion_id' | 'action'>,
): Promise<unknown> {
  return requestJson('POST', `/pages/${id(pageId)}/suggestions/events`, input);
}

// --- Notification preferences ------------------------------------------------

export function getNotificationPreferences(workspaceId: string): Promise<NotificationPreferences> {
  return requestJson('GET', `/notifications/preferences?workspace_id=${id(workspaceId)}`);
}

export function updateNotificationPreferences(
  workspaceId: string,
  patch: NotificationPreferencesPatch,
): Promise<NotificationPreferences> {
  return requestJson('PATCH', '/notifications/preferences', {
    workspace_id: workspaceId,
    ...patch,
  });
}
