import type { BacklinksDisplayMode } from '@yesson/contracts';

export type PageIcon =
  | { type: 'emoji'; value: string }
  | { type: 'lucide'; value: string; color?: string }
  | { type: 'url'; value: string };

export interface PageCover {
  type: 'color' | 'gradient' | 'gallery' | 'url';
  value: string;
  position: number;
}

export type PageFont = 'default' | 'serif' | 'mono';

export type InlineCommentsDisplayMode = 'expanded' | 'minimal' | 'off';

export interface PageSettingsState {
  font: PageFont;
  smallText: boolean;
  fullWidth: boolean;
  isFavorite: boolean;
  backlinksMode: BacklinksDisplayMode;
  showTableOfContents?: boolean;
  showPageDiscussions?: boolean;
  inlineCommentsMode?: InlineCommentsDisplayMode;
}

export interface PageSnapshotEntry {
  id: string;
  version: number;
  title: string;
  label?: string | null;
  markdown: string;
  yjsUpdate: Uint8Array;
  createdAt: string;
  /** True while server snapshot metadata is listed before fetching its binary Yjs payload. */
  pendingDetail?: boolean;
  source?: 'local' | 'server';
}

export type PageSection = 'private' | 'teamspace' | 'shared';

export interface WorkspacePageRecord {
  id: string;
  workspaceId?: string;
  section?: PageSection;
  teamspaceId?: string | null;
  title: string;
  icon: PageIcon | null;
  cover: PageCover | null;
  parentId: string | null;
  sortOrder: number;
  settings: PageSettingsState;
  isLocked: boolean;
  deletedAt: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** When set, this page renders as a full-page Database backed by the given collectionId */
  databaseCollectionId?: string | null;
  /** When set, this page is a Database Row page with editable property stack & templates */
  databaseRowMeta?: { collectionId: string; rowId: string } | null;
}

export const DEFAULT_PAGE_SETTINGS: PageSettingsState = {
  font: 'default',
  smallText: false,
  fullWidth: false,
  isFavorite: false,
  backlinksMode: 'popover',
};

export function iconToShortString(icon: PageIcon | null): string {
  if (!icon) return '📄';
  if (icon.type === 'emoji') return icon.value;
  if (icon.type === 'lucide') return '◆';
  return '🖼️';
}
