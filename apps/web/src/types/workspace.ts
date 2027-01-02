import type { TeamspaceSecurityPolicy } from '@yesson/contracts';
import type { TurnIntoTarget } from '@yesson/editor';
import type { PeekMode, ThemePreference } from '@yesson/ui';

export type StartOfWeek = 'monday' | 'sunday';
export type ShellPrimaryView = 'page' | 'home' | 'inbox' | 'graph' | 'new_tab';
export type TeamspaceVisibility = 'open' | 'closed' | 'private';

export interface WorkspaceRecord {
  id: string;
  name: string;
  icon: string;
}

export interface TeamspaceMemberSummary {
  userId: string;
  name: string;
  role: 'owner' | 'member';
}

export interface TeamspaceRecord {
  id: string;
  workspaceId: string;
  name: string;
  icon: string;
  description: string;
  visibility: TeamspaceVisibility;
  isDefault?: boolean | undefined;
  memberCount?: number | undefined;
  currentUserRole?: 'owner' | 'member' | null | undefined;
  isMember?: boolean | undefined;
  members?: readonly TeamspaceMemberSummary[] | undefined;
  securityPolicy?: TeamspaceSecurityPolicy | undefined;
  archivedAt: string | null;
}

export interface HomeWidgetsPreferences {
  recent: boolean;
  reminders: boolean;
  myTasks: boolean;
}

export interface NotificationPreferences {
  mentions: boolean;
  replies: boolean;
  reminders: boolean;
  /** Edits and permission changes on followed pages. */
  pageUpdates?: boolean;
}

/** Which page sections the sidebar shows. */
export interface SidebarSectionsPreferences {
  favorites: boolean;
  teamspaces: boolean;
  shared: boolean;
  private: boolean;
}

/** What opens when the app starts without a link to a specific page or view. */
export type DefaultStartPage = 'last_visited' | 'home' | 'inbox';

export interface UserPreferences {
  theme: ThemePreference;
  highContrast: boolean;
  enterAddsNewline: boolean;
  homeWidgets: HomeWidgetsPreferences;
  notifications?: NotificationPreferences;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  sidebarSections: SidebarSectionsPreferences;
  defaultStartPage: DefaultStartPage;
  rightPanelWidth: number;
  peekWidth: number;
  language: string;
  timezone: string;
  startOfWeek: StartOfWeek;
}

export interface NavLocation {
  view: ShellPrimaryView;
  pageId: string;
  peekPageId: string | null;
  peekMode: PeekMode;
}

export interface EditorViewSnapshot {
  scrollTop: number;
  selectionFrom: number;
  selectionTo: number;
  hadFocus: boolean;
}

export interface PageEditorHandle {
  getStats: () => { words: number; chars: number; blocks: number };
  getCurrentMarkdown: () => string;
  stopUndoCapturing: () => void;
  openHistory: () => void;
  exportMarkdown: () => void;
  exportHtml: () => void;
  copyLink: () => void;
  copyPageContents: () => void;
  translatePage: () => void;
  captureViewState: () => EditorViewSnapshot;
  restoreViewState: (state: EditorViewSnapshot) => void;
  turnActiveBlockInto: (target: TurnIntoTarget | 'turn_into_page') => boolean;
  duplicateActiveBlock: () => boolean;
  applyLastColor: () => boolean;
  toggleAllToggles: () => boolean;
  dismissTopOverlay: () => boolean;
  hasOpenMenu: () => boolean;
  openFindReplace: () => void;
  openInlineLinkPrompt: () => boolean;
}
