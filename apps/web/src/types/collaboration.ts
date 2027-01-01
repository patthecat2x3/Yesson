export type ClientPermissionLevel =
  'full_access' | 'can_edit' | 'can_edit_content' | 'can_comment' | 'can_view';

export function canCommentWithLevel(level: ClientPermissionLevel): boolean {
  return level !== 'can_view';
}

export function canEditWithLevel(level: ClientPermissionLevel): boolean {
  return level === 'full_access' || level === 'can_edit' || level === 'can_edit_content';
}

export function canAcceptSuggestionsWithLevel(level: ClientPermissionLevel): boolean {
  return level === 'full_access' || level === 'can_edit';
}

export type ClientCommentAnchorType = 'page' | 'block' | 'inline' | 'property';

export interface ClientCommentAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface ClientCommentReactionGroup {
  emoji: string;
  userIds: string[];
  count: number;
}

export interface ClientCommentMessage {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  body: string;
  mentions: string[];
  attachments: ClientCommentAttachment[];
  reactions: ClientCommentReactionGroup[];
  createdAt: string;
  editedAt: string | null;
}

export interface ClientCommentThread {
  id: string;
  pageId: string;
  anchorType: ClientCommentAnchorType;
  blockId: string | null;
  inlineMarkId: string | null;
  propertyId: string | null;
  propertyName?: string | null;
  quotedText: string;
  status: 'open' | 'resolved';
  createdBy: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: ClientCommentMessage[];
}

export type ClientPageActivityCategory = 'edit' | 'comment' | 'suggestion' | 'permission';

export interface ClientPageActivityTitleDiff {
  before: string;
  after: string;
}

export interface ClientPageActivityPropertyDiff {
  propertyName: string;
  propertyIcon?: string | undefined;
  before: string;
  after: string;
  beforeColor?: string | undefined;
  afterColor?: string | undefined;
}

export interface ClientPageActivityItem {
  id: string;
  pageId: string;
  category: ClientPageActivityCategory;
  eventType: string;
  actorId: string;
  actorName: string;
  actorAvatar: string;
  summary: string;
  createdAt: string;
  pageTitle?: string | undefined;
  pageIcon?: string | undefined;
  breadcrumbPath?: string | undefined;
  titleDiff?: ClientPageActivityTitleDiff | undefined;
  propertyDiff?: ClientPageActivityPropertyDiff | undefined;
  snapshotId?: string | undefined;
}

export interface PendingCommentDraft {
  anchorType: ClientCommentAnchorType;
  blockId?: string | null;
  inlineMarkId?: string | null;
  propertyId?: string | null;
  propertyName?: string | null;
  quotedText?: string;
  selectionRange?: { from: number; to: number } | null;
  anchorTop?: number | null;
}

export const PERMISSION_LEVEL_LABELS: Record<ClientPermissionLevel, string> = {
  full_access: 'Full access',
  can_edit: 'Can edit',
  can_edit_content: 'Can edit content',
  can_comment: 'Can comment',
  can_view: 'Can view',
};

export const QUICK_REACTION_EMOJIS = ['👍', '❤️', '🎉', '👀', '🚀', '✅'] as const;
