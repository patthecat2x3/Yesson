export interface WorkspacePerson {
  id: string;
  name: string;
  handle: string;
  /** Initials or an emoji. A picture belongs in `avatarUrl`. */
  avatar: string;
  avatarUrl?: string | null;
  /** Known for people on a connected server. */
  email?: string | null;
  isGuest?: boolean;
}

export interface LocalReminder {
  id: string;
  workspaceId: string;
  userId: string;
  pageId: string;
  pageTitle: string;
  blockUuid: string | null;
  title: string;
  remindAt: string;
  status: 'scheduled' | 'delivered' | 'dismissed' | 'cancelled';
  deliveredAt: string | null;
  createdAt: string;
}

export type LocalNotificationKind =
  | 'reminder'
  | 'mention'
  | 'comment_reply'
  | 'suggestion'
  | 'page_update'
  | 'verification_expired'
  | 'automation';
export type LocalInboxFilter = 'unread' | 'all' | 'mentions' | 'comments' | 'archived';

export interface LocalInboxNotification {
  id: string;
  workspaceId: string;
  userId: string;
  kind: LocalNotificationKind;
  title: string;
  body: string;
  pageId: string | null;
  pageTitle?: string;
  blockUuid: string | null;
  /** Set on notifications from a server; the name and picture are looked up when shown. */
  actorId?: string | null;
  actorName?: string | null;
  reminderId: string | null;
  isRead: boolean;
  isArchived: boolean;
  createdAt: string;
}

export interface RecentVisitEntry {
  pageId: string;
  visitedAt: string;
}

export const DEFAULT_WORKSPACE_PEOPLE: readonly WorkspacePerson[] = [
  { id: 'person-alex', name: 'Alex Rivera', handle: 'alex', avatar: '🧑🏻‍💻' },
  { id: 'person-linh', name: 'Linh Nguyễn', handle: 'linh', avatar: '👩🏻‍🎨' },
  { id: 'person-sam', name: 'Sam Chen', handle: 'sam', avatar: '🧑🏽‍🔬' },
];
