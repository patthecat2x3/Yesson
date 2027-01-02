import {
  clampPeekWidth,
  clampSidebarWidth,
  PEEK_WIDTH_DEFAULT,
  type ResolvedTheme,
  resolveTheme,
  SIDEBAR_WIDTH_DEFAULT,
  type ThemePreference,
} from '@yesson/ui';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { SidebarSectionsPreferences, UserPreferences } from '../types/workspace';

const STORAGE_KEY = 'yesson:prefs:v1';

export const RIGHT_PANEL_WIDTH_DEFAULT = 360;
export const RIGHT_PANEL_WIDTH_MIN = 300;
export const RIGHT_PANEL_WIDTH_MAX = 640;

export function clampRightPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return RIGHT_PANEL_WIDTH_DEFAULT;
  return Math.max(RIGHT_PANEL_WIDTH_MIN, Math.min(RIGHT_PANEL_WIDTH_MAX, Math.round(width)));
}

export const DEFAULT_SIDEBAR_SECTIONS: SidebarSectionsPreferences = {
  favorites: true,
  teamspaces: true,
  shared: true,
  private: true,
};

function detectDefaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function getDefaultPreferences(): UserPreferences {
  return {
    theme: 'light',
    highContrast: false,
    enterAddsNewline: false,
    homeWidgets: {
      recent: true,
      reminders: true,
      myTasks: true,
    },
    notifications: {
      mentions: true,
      replies: true,
      reminders: true,
      pageUpdates: true,
    },
    sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
    sidebarCollapsed: false,
    sidebarSections: { ...DEFAULT_SIDEBAR_SECTIONS },
    defaultStartPage: 'last_visited',
    rightPanelWidth: RIGHT_PANEL_WIDTH_DEFAULT,
    peekWidth: PEEK_WIDTH_DEFAULT,
    language: 'en-US',
    timezone: detectDefaultTimezone(),
    startOfWeek: 'monday',
  };
}

export function loadStoredPreferences(): UserPreferences {
  const defaults = getDefaultPreferences();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const theme: ThemePreference =
      parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
        ? parsed.theme
        : defaults.theme;
    return {
      theme,
      highContrast:
        typeof parsed.highContrast === 'boolean' ? parsed.highContrast : defaults.highContrast,
      enterAddsNewline:
        typeof parsed.enterAddsNewline === 'boolean'
          ? parsed.enterAddsNewline
          : defaults.enterAddsNewline,
      homeWidgets: {
        recent:
          typeof parsed.homeWidgets?.recent === 'boolean'
            ? parsed.homeWidgets.recent
            : defaults.homeWidgets.recent,
        reminders:
          typeof parsed.homeWidgets?.reminders === 'boolean'
            ? parsed.homeWidgets.reminders
            : defaults.homeWidgets.reminders,
        myTasks:
          typeof parsed.homeWidgets?.myTasks === 'boolean'
            ? parsed.homeWidgets.myTasks
            : defaults.homeWidgets.myTasks,
      },
      notifications: {
        mentions:
          typeof parsed.notifications?.mentions === 'boolean'
            ? parsed.notifications.mentions
            : (defaults.notifications?.mentions ?? true),
        replies:
          typeof parsed.notifications?.replies === 'boolean'
            ? parsed.notifications.replies
            : (defaults.notifications?.replies ?? true),
        reminders:
          typeof parsed.notifications?.reminders === 'boolean'
            ? parsed.notifications.reminders
            : (defaults.notifications?.reminders ?? true),
        pageUpdates:
          typeof parsed.notifications?.pageUpdates === 'boolean'
            ? parsed.notifications.pageUpdates
            : (defaults.notifications?.pageUpdates ?? true),
      },
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number'
          ? clampSidebarWidth(parsed.sidebarWidth)
          : defaults.sidebarWidth,
      sidebarCollapsed:
        typeof parsed.sidebarCollapsed === 'boolean'
          ? parsed.sidebarCollapsed
          : defaults.sidebarCollapsed,
      sidebarSections: {
        favorites:
          typeof parsed.sidebarSections?.favorites === 'boolean'
            ? parsed.sidebarSections.favorites
            : defaults.sidebarSections.favorites,
        teamspaces:
          typeof parsed.sidebarSections?.teamspaces === 'boolean'
            ? parsed.sidebarSections.teamspaces
            : defaults.sidebarSections.teamspaces,
        shared:
          typeof parsed.sidebarSections?.shared === 'boolean'
            ? parsed.sidebarSections.shared
            : defaults.sidebarSections.shared,
        private:
          typeof parsed.sidebarSections?.private === 'boolean'
            ? parsed.sidebarSections.private
            : defaults.sidebarSections.private,
      },
      defaultStartPage:
        parsed.defaultStartPage === 'last_visited' ||
        parsed.defaultStartPage === 'home' ||
        parsed.defaultStartPage === 'inbox'
          ? parsed.defaultStartPage
          : defaults.defaultStartPage,
      rightPanelWidth:
        typeof parsed.rightPanelWidth === 'number'
          ? clampRightPanelWidth(parsed.rightPanelWidth)
          : defaults.rightPanelWidth,
      peekWidth:
        typeof parsed.peekWidth === 'number'
          ? clampPeekWidth(parsed.peekWidth)
          : defaults.peekWidth,
      language:
        typeof parsed.language === 'string' && parsed.language
          ? parsed.language
          : defaults.language,
      timezone:
        typeof parsed.timezone === 'string' && parsed.timezone
          ? parsed.timezone
          : defaults.timezone,
      startOfWeek:
        parsed.startOfWeek === 'sunday' || parsed.startOfWeek === 'monday'
          ? parsed.startOfWeek
          : defaults.startOfWeek,
    };
  } catch {
    return defaults;
  }
}

// Preferences live in one shared store so every `useUserPreferences()` caller (App, I18nProvider)
// sees the same value and updates together.
let sharedPrefs: UserPreferences | null = null;
const prefsListeners = new Set<() => void>();

function getSharedPrefs(): UserPreferences {
  sharedPrefs ??= loadStoredPreferences();
  return sharedPrefs;
}

function subscribeSharedPrefs(listener: () => void): () => void {
  prefsListeners.add(listener);
  return () => prefsListeners.delete(listener);
}

function setPrefs(updater: (prev: UserPreferences) => UserPreferences): void {
  sharedPrefs = updater(getSharedPrefs());
  for (const listener of [...prefsListeners]) listener();
}

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useUserPreferences() {
  const prefs = useSyncExternalStore(subscribeSharedPrefs, getSharedPrefs);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = useMemo(
    () => resolveTheme(prefs.theme, systemPrefersDark),
    [prefs.theme, systemPrefersDark],
  );

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolvedTheme);
    root.setAttribute('data-theme-preference', prefs.theme);
    root.setAttribute('data-high-contrast', prefs.highContrast ? 'true' : 'false');
    root.classList.toggle('dark', resolvedTheme === 'dark');
  }, [resolvedTheme, prefs.theme, prefs.highContrast]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }, [prefs]);

  const updatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => ({
      ...prev,
      ...patch,
      sidebarWidth:
        patch.sidebarWidth !== undefined
          ? clampSidebarWidth(patch.sidebarWidth)
          : prev.sidebarWidth,
      rightPanelWidth:
        patch.rightPanelWidth !== undefined
          ? clampRightPanelWidth(patch.rightPanelWidth)
          : prev.rightPanelWidth,
      peekWidth: patch.peekWidth !== undefined ? clampPeekWidth(patch.peekWidth) : prev.peekWidth,
    }));
  }, []);

  const toggleThemeQuick = useCallback(() => {
    setPrefs((prev) => {
      const currentResolved = resolveTheme(prev.theme, systemPrefersDark);
      return { ...prev, theme: currentResolved === 'dark' ? 'light' : 'dark' };
    });
  }, [systemPrefersDark]);

  const toggleSidebarCollapsed = useCallback(() => {
    setPrefs((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }));
  }, []);

  return {
    prefs,
    resolvedTheme,
    updatePreferences,
    toggleThemeQuick,
    toggleSidebarCollapsed,
  };
}
