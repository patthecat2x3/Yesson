import type { PeekMode, ThemePreference } from '@yesson/ui';

export type StartOfWeek = 'monday' | 'sunday';
export type ShellPrimaryView = 'page' | 'home' | 'inbox' | 'graph';

export interface WorkspaceRecord {
  id: string;
  name: string;
  icon: string;
}

export interface TeamspaceRecord {
  id: string;
  workspaceId: string;
  name: string;
  icon: string;
}

export interface UserPreferences {
  theme: ThemePreference;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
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
  openHistory: () => void;
  exportMarkdown: () => void;
  exportHtml: () => void;
  copyLink: () => void;
  captureViewState: () => EditorViewSnapshot;
  restoreViewState: (state: EditorViewSnapshot) => void;
}
