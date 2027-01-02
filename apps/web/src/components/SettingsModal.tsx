import { APP_VERSION } from '../lib/app-version';
import { areTestHooksEnabled } from '../lib/test-hooks';
import type { NotificationPreferencesController } from '../hooks/useNotificationPreferencesSync';
import type {
  DigestCadence,
  HealthResponse,
  MetaResponse,
  NotificationPreferencesPatch,
  SecurityToggleKey,
  TeamspaceSecurityPolicy,
  User as AuthUser,
  WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import {
  Badge,
  Button,
  Callout,
  computeRovingIndex,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  Kbd,
  Select,
  SettingRow,
  SettingSection,
  SIDEBAR_WIDTH_DEFAULT,
  Switch,
  type ThemePreference,
  Tooltip,
} from '@yesson/ui';
import {
  BarChart3,
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  Download,
  ExternalLink,
  FileClock,
  Globe,
  Info,
  Languages,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Palette,
  PanelLeft,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Smile,
  Sun,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ClientPermissionLevel } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type {
  DefaultStartPage,
  SidebarSectionsPreferences,
  TeamspaceRecord,
  UserPreferences,
  WorkspaceRecord,
} from '../types/workspace';
import { readLocalUserProfile, writeLocalUserProfile } from '../lib/local-profile';
import { NotionImportPanel } from './NotionImportPanel';
import { ConnectionsSettingsPanel } from './ConnectionsSettingsPanel';
import { SecuritySettingsPanel } from './SecuritySettingsPanel';
import { AuditLogSettingsPanel } from './AuditLogSettingsPanel';
import { WorkspaceAnalyticsPanel } from './WorkspaceAnalyticsPanel';
import { RetentionSettingsPanel } from './RetentionSettingsPanel';
import { PublicPagesSettingsPanel } from './PublicPagesSettingsPanel';
import { SearchRagAdminPanel } from './SearchRagAdminPanel';
import { TranslationSettingsPanel } from './TranslationSettingsPanel';
import { WorkspaceEmojiSettingsPanel } from './WorkspaceEmojiSettingsPanel';
import { AccountSecuritySection } from './auth/AccountSecuritySection';
import { PersonAvatar } from './people/PersonAvatar';
import { SignedInProfileRows } from './people/SignedInProfileRows';
import { type PeoplePageOption, WorkspacePeoplePanel } from './people/WorkspacePeoplePanel';
import type { LocalPublishedPageRecord } from '../lib/publish';
import {
  type AppPlatformInfo,
  type AppReleaseUpdateInfo,
  type DesktopConfig,
  type DesktopUpdateProgress,
  isSafeReleaseDownloadUrl,
  LOCAL_ONLY_UPDATE_DISABLED_REASON,
} from '../lib/desktop-bridge';
import {
  MUTUAL_EXCLUSION_BREAKPOINT_PX,
  useResponsiveViewport,
} from '../hooks/useResponsiveViewport';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

export type SettingsTab =
  | 'profile'
  | 'preferences'
  | 'notifications'
  | 'workspace'
  | 'people'
  | 'sidebar'
  | 'import'
  | 'translation'
  | 'connections'
  | 'mcp'
  | 'public_pages'
  | 'emoji'
  | 'developer'
  | 'teamspaces'
  | 'security'
  | 'audit_log'
  | 'analytics'
  | 'retention'
  | 'search_rag'
  | 'desktop'
  | 'about'
  | 'status'; // legacy alias -> opens workspace with diagnostics expanded

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  activeWorkspace: WorkspaceRecord;
  teamspaces?: readonly TeamspaceRecord[];
  onRenameWorkspace: (workspaceId: string, name: string) => void;
  health: HealthResponse | null;
  meta: MetaResponse | null;
  statusError: string | null;
  statusLoading: boolean;
  onRefreshStatus: () => void;
  /** Saves notification choices to the server while connected to one. */
  notificationPreferences?: NotificationPreferencesController | undefined;
  /** Given when teamspace members are stored on a server and have to be loaded. */
  onLoadTeamspaceMembers?: ((teamspaceId: string) => Promise<void>) | undefined;
  currentUser?: WorkspacePerson;
  people?: readonly WorkspacePerson[];
  permissionLevel?: ClientPermissionLevel;
  onChangeActorAndPermission?: (user: WorkspacePerson, level: ClientPermissionLevel) => void;
  workspaceSecurityPolicy?: WorkspaceSecurityPolicy;
  onWorkspaceSecurityPolicyChange?: (policy: WorkspaceSecurityPolicy) => void;
  onUpdateTeamspaceSecurityPolicy?: (teamspaceId: string, patch: TeamspaceSecurityPolicy) => void;
  onUpdateTeamspaceGovernance?: (
    teamspaceId: string,
    patch: {
      visibility?: 'open' | 'closed' | 'private';
      isDefault?: boolean;
      members?: ReadonlyArray<{ userId: string; name: string; role: 'owner' | 'member' }>;
    },
  ) => void;
  localPageCount?: number;
  localVerifiedCount?: number;
  publishedPages?: readonly LocalPublishedPageRecord[];
  onOpenPublicSlug?: (slug: string) => void;
  onUnpublishPage?: (pageId: string) => void;
  onOpenWorkspaceExport?: () => void;
  desktopConfig?: DesktopConfig | undefined;
  onOpenServerPicker?: (() => void) | undefined;
  onSaveDesktopConfig?: ((next: DesktopConfig) => Promise<void> | void) | undefined;
  onUpdateDesktopShortcuts?:
    ((quickSearch: string, quickCapture: string) => Promise<void>) | undefined;
  appPlatformInfo?: AppPlatformInfo | undefined;
  appUpdateInfo?: AppReleaseUpdateInfo | null | undefined;
  appUpdateChecking?: boolean | undefined;
  appUpdateInstalling?: boolean | undefined;
  appUpdateProgress?: DesktopUpdateProgress | null | undefined;
  appUpdateError?: string | null | undefined;
  isLocalOnlyUpdatesSuppressed?: boolean | undefined;
  autoCheckUpdates?: boolean | undefined;
  onToggleAutoCheckUpdates?: ((enabled: boolean) => Promise<void> | void) | undefined;
  onCheckForUpdates?: (() => Promise<unknown> | void) | undefined;
  onInstallDesktopUpdate?: (() => Promise<void> | void) | undefined;
  onDownloadUpdateApk?: ((url: string) => void) | undefined;
  authenticatedUser?: AuthUser | null;
  onProfileUpdated?: ((user: AuthUser) => void) | undefined;
  onPeopleChanged?: (() => void) | undefined;
  /** Pages a guest can be invited to. */
  invitablePages?: readonly PeoplePageOption[];
  serverOnline?: boolean;
  isConnectedToServer?: boolean;
  isLocalOnlyMode?: boolean;
  onConnectServer?: (() => void) | undefined;
  onSessionRevoked?: (() => void) | undefined;
  onRequestSignIn?: (() => void) | undefined;
}

const LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'vi-VN', label: 'Tiếng Việt' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'es-ES', label: 'Español' },
] as const;

const TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Ho_Chi_Minh',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Australia/Sydney',
] as const;

interface NavEntry {
  id: Exclude<SettingsTab, 'status' | 'mcp'>;
  label: string;
  group: 'Account' | 'Workspace' | 'Features' | 'Admin';
  icon: ReactNode;
  keywords: string;
  testId: string;
}

const SIDEBAR_SECTION_ROWS: ReadonlyArray<{
  id: keyof SidebarSectionsPreferences;
  label: MessageKey;
  description: MessageKey;
}> = [
  {
    id: 'favorites',
    label: 'nav.favorites',
    description: 'settings.showPagesYouAddedToFavorites',
  },
  {
    id: 'teamspaces',
    label: 'common.teamspaces',
    description: 'settings.showTeamspacesAndTheirPages',
  },
  { id: 'shared', label: 'nav.shared', description: 'settings.showPagesSharedWithYou' },
  { id: 'private', label: 'common.private', description: 'settings.showYourPrivatePages' },
];

const NAV_GROUP_LABEL_KEYS: Record<NavEntry['group'], MessageKey> = {
  Account: 'settings.account',
  Workspace: 'common.workspace',
  Features: 'settings.features',
  Admin: 'settings.admin',
};

export function SettingsModal({
  open,
  onClose,
  initialTab = 'preferences',
  prefs,
  onUpdatePrefs,
  activeWorkspace,
  teamspaces = [],
  onRenameWorkspace,
  health,
  meta,
  statusError,
  statusLoading,
  onRefreshStatus,
  notificationPreferences,
  onLoadTeamspaceMembers,
  currentUser,
  people = [],
  permissionLevel = 'full_access',
  onChangeActorAndPermission,
  workspaceSecurityPolicy,
  onWorkspaceSecurityPolicyChange,
  onUpdateTeamspaceSecurityPolicy,
  onUpdateTeamspaceGovernance,
  localPageCount = 0,
  localVerifiedCount = 0,
  publishedPages = [],
  onOpenPublicSlug,
  onUnpublishPage,
  onOpenWorkspaceExport,
  desktopConfig,
  onOpenServerPicker,
  onSaveDesktopConfig,
  onUpdateDesktopShortcuts,
  appPlatformInfo,
  appUpdateInfo = null,
  appUpdateChecking = false,
  appUpdateInstalling = false,
  appUpdateProgress = null,
  appUpdateError = null,
  isLocalOnlyUpdatesSuppressed = false,
  autoCheckUpdates = true,
  onToggleAutoCheckUpdates,
  onCheckForUpdates,
  onInstallDesktopUpdate,
  onDownloadUpdateApk,
  authenticatedUser = null,
  onProfileUpdated,
  onPeopleChanged,
  invitablePages = [],
  serverOnline = false,
  isConnectedToServer,
  isLocalOnlyMode = false,
  onConnectServer,
  onSessionRevoked,
  onRequestSignIn,
}: SettingsModalProps) {
  const { t, tSource } = useI18n();
  const effectiveConnectedToServer =
    isConnectedToServer !== undefined ? isConnectedToServer : serverOnline && !isLocalOnlyMode;
  const escapeId = useId();
  const headingId = `settings-modal-heading-${escapeId}`;
  const panelId = `settings-modal-panel-${escapeId}`;
  const navBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const viewport = useResponsiveViewport();
  const isStackedNav = viewport.isMobile; // <= 768px: top horizontal pill nav
  const isCompactForm = viewport.viewportWidth <= MUTUAL_EXCLUSION_BREAKPOINT_PX; // <= 960px: fluid single-column forms
  const [tab, setTab] = useState<Exclude<SettingsTab, 'status' | 'mcp'>>(
    initialTab === 'status' ? 'workspace' : initialTab === 'mcp' ? 'connections' : initialTab,
  );
  const [isMaximized, setIsMaximized] = useState(false);
  const teamspaceIds = teamspaces.map((ts) => ts.id).join(' ');
  useEffect(() => {
    if (tab !== 'teamspaces' || !onLoadTeamspaceMembers) return;
    for (const teamspaceId of teamspaceIds.split(' ').filter(Boolean)) {
      void onLoadTeamspaceMembers(teamspaceId);
    }
  }, [onLoadTeamspaceMembers, tab, teamspaceIds]);
  const [showServerTabsInLocal, setShowServerTabsInLocal] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(initialTab === 'status');
  const [searchQuery, setSearchQuery] = useState('');
  const [wsNameDraft, setWsNameDraft] = useState(activeWorkspace.name);
  const [localNameDraft, setLocalNameDraft] = useState(() => readLocalUserProfile().name);
  const [localAvatarDraft, setLocalAvatarDraft] = useState(() => readLocalUserProfile().avatar);
  const [profileSaved, setProfileSaved] = useState(false);
  const notifyMentions = prefs.notifications?.mentions ?? true;
  const notifyReplies = prefs.notifications?.replies ?? true;
  const notifyReminders = prefs.notifications?.reminders ?? true;
  const notifyPageUpdates = prefs.notifications?.pageUpdates ?? true;
  const serverNotificationPrefs = notificationPreferences?.serverPrefs ?? null;
  const updateNotificationPref = (patch: NotificationPreferencesPatch) =>
    notificationPreferences?.updateNotificationPreferences(patch);
  const [quickSearchKeyDraft, setQuickSearchKeyDraft] = useState(
    desktopConfig?.quickSearchShortcut ?? 'CmdOrControl+Shift+Space',
  );
  const [quickCaptureKeyDraft, setQuickCaptureKeyDraft] = useState(
    desktopConfig?.quickCaptureShortcut ?? 'CmdOrControl+Shift+K',
  );
  const [shortcutFeedback, setShortcutFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savingShortcuts, setSavingShortcuts] = useState(false);

  useEffect(() => {
    if (!desktopConfig) return;
    setQuickSearchKeyDraft(desktopConfig.quickSearchShortcut);
    setQuickCaptureKeyDraft(desktopConfig.quickCaptureShortcut);
  }, [desktopConfig]);

  const onRefreshStatusRef = useRef(onRefreshStatus);
  onRefreshStatusRef.current = onRefreshStatus;
  const workspaceNameRef = useRef(activeWorkspace.name);
  workspaceNameRef.current = activeWorkspace.name;

  useEffect(() => {
    if (!open) return;
    if (initialTab === 'status') {
      setTab('workspace');
      setDiagnosticsOpen(true);
      onRefreshStatusRef.current();
    } else if (initialTab === 'mcp') {
      setTab('connections');
      if (isLocalOnlyMode) {
        setShowServerTabsInLocal(true);
      }
    } else {
      setTab(initialTab);
    }
    setWsNameDraft(workspaceNameRef.current);
  }, [open, initialTab, isLocalOnlyMode]);

  const navEntries = useMemo<NavEntry[]>(() => {
    const entries: NavEntry[] = [
      // Account
      {
        id: 'profile',
        label: t('settings.profile'),
        group: 'Account',
        icon: <User size={14} />,
        keywords:
          'account profile name email avatar mfa totp authenticator passkey webauthn sessions recovery codes two-factor security',
        testId: 'settings-tab-profile',
      },
      {
        id: 'preferences',
        label: t('settings.preferences'),
        group: 'Account',
        icon: <Palette size={14} />,
        keywords:
          'appearance theme dark light system high contrast enter newline language timezone week',
        testId: 'settings-tab-preferences',
      },
      {
        id: 'notifications',
        label: t('settings.notifications'),
        group: 'Account',
        icon: <Bell size={14} />,
        keywords: 'notifications mentions comments reminders alerts inbox',
        testId: 'settings-tab-notifications',
      },
      // Workspace
      {
        id: 'workspace',
        label: t('settings.general'),
        group: 'Workspace',
        icon: <Building2 size={14} />,
        keywords: 'workspace general name diagnostics health version storage postgres valkey',
        testId: 'settings-tab-workspace',
      },
      {
        id: 'people',
        label: t('settings.people'),
        group: 'Workspace',
        icon: <Users size={14} />,
        keywords: 'people members guests roles invite permission groups',
        testId: 'settings-tab-people',
      },
      {
        id: 'sidebar',
        label: t('settings.sidebar'),
        group: 'Workspace',
        icon: <PanelLeft size={14} />,
        keywords:
          'sidebar favorites private shared teamspaces collapse width start page home inbox reset',
        testId: 'settings-tab-sidebar',
      },
      {
        id: 'import',
        label: t('common.import'),
        group: 'Workspace',
        icon: <Download size={14} />,
        keywords: 'import notion zip obsidian markdown html export migration',
        testId: 'settings-tab-import',
      },
      {
        id: 'translation',
        label: t('settings.translation'),
        group: 'Workspace',
        icon: <Languages size={14} />,
        keywords: 'translation translate language libretranslate openai compatible mcp connector',
        testId: 'settings-tab-translation',
      },
      // Features
      {
        id: 'connections',
        label: t('common.connections'),
        group: 'Features',
        icon: <Link2 size={14} />,
        keywords:
          'connections webhooks integrations automations api mcp model context protocol claude chatgpt cursor ai assistants',
        testId: 'settings-tab-connections',
      },
      {
        id: 'public_pages',
        label: t('settings.publicPages'),
        group: 'Features',
        icon: <Globe size={14} />,
        keywords: 'public pages publish share link web',
        testId: 'settings-tab-public-pages',
      },
      {
        id: 'emoji',
        label: t('settings.emoji'),
        group: 'Features',
        icon: <Smile size={14} />,
        keywords: 'emoji icons custom reactions',
        testId: 'settings-tab-emoji',
      },
    ];

    if (desktopConfig) {
      entries.push({
        id: 'desktop',
        label: t('settings.desktopApp'),
        group: 'Account',
        icon: <Monitor size={14} />,
        keywords: 'desktop tauri server url shortcut tray notifications deep link',
        testId: 'settings-tab-desktop',
      });
    }

    entries.push({
      id: 'about',
      label: t('settings.aboutAndUpdates'),
      group: 'Account',
      icon: <Info size={14} />,
      keywords: 'about updates version release apk installer check update desktop android pwa',
      testId: 'settings-tab-about',
    });

    if (areTestHooksEnabled() && currentUser && onChangeActorAndPermission) {
      entries.push({
        id: 'developer',
        label: t('settings.developer'),
        group: 'Features',
        icon: <Code2 size={14} />,
        keywords: 'developer actor permission simulator acl role collaborator',
        testId: 'settings-tab-developer',
      });
    }

    // Admin (zero Billing / Upgrade / Plans / AI tabs per R1)
    entries.push({
      id: 'teamspaces',
      label: t('common.teamspaces'),
      group: 'Admin',
      icon: <Layers size={14} />,
      keywords: 'admin teamspaces visibility open closed private security policy',
      testId: 'settings-tab-teamspaces',
    });
    entries.push({
      id: 'security',
      label: t('settings.securityAndSso'),
      group: 'Admin',
      icon: <Shield size={14} />,
      keywords:
        'admin security sso saml oidc scim provisioning domain controls export guest sharing',
      testId: 'settings-tab-security',
    });
    entries.push({
      id: 'audit_log',
      label: t('settings.auditLog'),
      group: 'Admin',
      icon: <ShieldCheck size={14} />,
      keywords: 'admin audit log events immutable export csv json compliance security',
      testId: 'settings-tab-audit-log',
    });
    entries.push({
      id: 'analytics',
      label: t('common.analytics'),
      group: 'Admin',
      icon: <BarChart3 size={14} />,
      keywords: 'admin analytics views unique viewers top pages stale content wiki verified',
      testId: 'settings-tab-analytics',
    });
    entries.push({
      id: 'retention',
      label: t('settings.dataRetention'),
      group: 'Admin',
      icon: <FileClock size={14} />,
      keywords: 'admin retention trash auto purge days unlimited compliance',
      testId: 'settings-tab-retention',
    });
    entries.push({
      id: 'search_rag',
      label: t('settings.searchAndRag'),
      group: 'Admin',
      icon: <Database size={14} />,
      keywords:
        'admin search rag indexing retrieval chunks pgvector qdrant vector database postgres local engine mcp embeddings rerank backfill egress teamspace opt-out',
      testId: 'settings-tab-search-rag',
    });

    const SERVER_ONLY_TABS = new Set<Exclude<SettingsTab, 'status' | 'mcp'>>([
      'people',
      'translation',
      'connections',
      'public_pages',
      'security',
      'audit_log',
      'analytics',
      'retention',
    ]);
    if (isLocalOnlyMode && !showServerTabsInLocal) {
      return entries.filter((entry) => !SERVER_ONLY_TABS.has(entry.id) || entry.id === tab);
    }

    return entries;
  }, [
    currentUser,
    desktopConfig,
    isLocalOnlyMode,
    onChangeActorAndPermission,
    showServerTabsInLocal,
    tab,
    t,
  ]);

  const filteredNavEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return navEntries;
    return navEntries.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        t(NAV_GROUP_LABEL_KEYS[entry.group]).toLowerCase().includes(q) ||
        entry.keywords.includes(q),
    );
  }, [navEntries, searchQuery, t]);

  if (!open) return null;

  const timezoneOptions = TIMEZONES.includes(prefs.timezone as (typeof TIMEZONES)[number])
    ? [...TIMEZONES]
    : [prefs.timezone, ...TIMEZONES];

  const themeOptions: ReadonlyArray<{
    id: ThemePreference;
    label: string;
    icon: ReactNode;
  }> = [
    { id: 'light', label: t('common.light'), icon: <Sun size={14} /> },
    { id: 'dark', label: t('common.dark'), icon: <Moon size={14} /> },
    { id: 'system', label: t('common.system'), icon: <Monitor size={14} /> },
  ];

  const groups: ReadonlyArray<NavEntry['group']> = ['Account', 'Workspace', 'Features', 'Admin'];

  const activeNavLabel = navEntries.find((e) => e.id === tab)?.label ?? t('settings.preferences');

  const handleSettingsNavKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    entryId: Exclude<SettingsTab, 'status'>,
    orientation: 'horizontal' | 'vertical',
  ) => {
    const idx = filteredNavEntries.findIndex((item) => item.id === entryId);
    const nextIdx = computeRovingIndex(idx, filteredNavEntries.length, e.key, orientation);
    if (nextIdx === null) return;
    e.preventDefault();
    const target = filteredNavEntries[nextIdx];
    if (!target) return;
    if (target.id === 'workspace') {
      setWsNameDraft(activeWorkspace.name);
    }
    setTab(target.id);
    navBtnRefs.current[target.id]?.focus();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      ariaLabelledBy={headingId}
      data-testid="settings-modal"
      fullScreen={isStackedNav}
      resizable={!isStackedNav}
      defaultWidth={1020}
      defaultHeight={680}
      minWidth={680}
      minHeight={480}
      maximized={isMaximized}
      onMaximizedChange={setIsMaximized}
      storageKey="yesson:settings-dialog-size:v1"
      className={
        isStackedNav ? 'flex flex-col overflow-hidden p-0' : 'flex flex-row overflow-hidden p-0'
      }
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
      }}
    >
      <div
        data-settings-layout={isStackedNav ? 'stacked' : isCompactForm ? 'compact' : 'wide'}
        className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${
          isStackedNav ? 'flex-col' : 'flex-row'
        }`}
      >
        {/* Navigation: Top Horizontal Strip (<= 768px) or Left Sidebar (> 768px) */}
        {isStackedNav ? (
          <div
            data-testid="settings-mobile-nav"
            className="flex shrink-0 flex-col border-b text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
              <h2 id={headingId} className="text-sm font-semibold truncate">
                {activeNavLabel}
              </h2>
              <button
                type="button"
                data-testid="close-settings-modal"
                aria-label={t('settings.closeSettings')}
                className="rounded p-1 yesson-hover cursor-pointer shrink-0"
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>
            <div className="px-3 pb-2">
              <div
                className="yesson-input-shell flex items-center gap-1.5 rounded-md border px-2 py-1"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }}
              >
                <Search size={12} className="shrink-0 opacity-65" aria-hidden="true" />
                <input
                  type="text"
                  aria-label={t('settings.searchSettings')}
                  data-testid="settings-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('settings.searchSettings')}
                  className="w-full min-w-0 bg-transparent text-xs outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t('settings.clearSettingsSearch')}
                    onClick={() => setSearchQuery('')}
                    className="opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
            <nav
              aria-label={t('settings.settingsNavigation')}
              className="flex items-center gap-1 overflow-x-auto yesson-scrollbar-hidden px-3 pb-2"
            >
              {filteredNavEntries.length === 0 ? (
                <span
                  data-testid="settings-search-empty"
                  className="px-2 py-1 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('settings.noMatchingSettings')}
                </span>
              ) : (
                filteredNavEntries.map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        navBtnRefs.current[item.id] = el;
                      }}
                      type="button"
                      tabIndex={active ? 0 : -1}
                      aria-controls={panelId}
                      data-testid={item.testId}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-left transition-colors cursor-pointer ${
                        active ? 'font-medium' : 'border-transparent yesson-hover'
                      }`}
                      style={
                        active
                          ? {
                              borderColor: 'var(--yesson-border-strong)',
                              backgroundColor: 'var(--yesson-bg)',
                              color: 'var(--yesson-text)',
                            }
                          : { color: 'var(--yesson-text-muted)' }
                      }
                      onKeyDown={(e) => handleSettingsNavKeyDown(e, item.id, 'horizontal')}
                      onClick={() => {
                        if (item.id === 'workspace') {
                          setWsNameDraft(activeWorkspace.name);
                        }
                        setTab(item.id);
                      }}
                    >
                      <span className="opacity-75 shrink-0">{item.icon}</span>
                      <span className="whitespace-nowrap">{item.label}</span>
                    </button>
                  );
                })
              )}
            </nav>
          </div>
        ) : (
          <aside
            aria-label={t('settings.settingsCategories')}
            className={`flex shrink-0 flex-col border-r text-xs ${
              isCompactForm ? 'w-[196px]' : 'w-[228px]'
            }`}
            style={{
              borderColor: 'var(--yesson-border-subtle)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex h-12 shrink-0 items-center px-3">
              <div
                className="yesson-input-shell flex h-8 w-full items-center gap-1.5 rounded-[7px] border px-2.5"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }}
              >
                <Search size={13} className="shrink-0 opacity-60" aria-hidden="true" />
                <input
                  type="text"
                  aria-label={t('settings.searchSettings')}
                  data-testid="settings-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('settings.searchSettings')}
                  className="w-full min-w-0 bg-transparent text-[12.5px] outline-none placeholder:opacity-50"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t('settings.clearSettingsSearch')}
                    onClick={() => setSearchQuery('')}
                    className="opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>

            <nav
              className="flex-1 overflow-y-auto px-2 pt-1 pb-4 space-y-3"
              aria-label={t('settings.settingsNavigation')}
            >
              {filteredNavEntries.length === 0 ? (
                <p
                  data-testid="settings-search-empty"
                  className="px-2 py-6 text-center text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {t('settings.noMatchingSettings')}
                </p>
              ) : (
                groups.map((group) => {
                  const items = filteredNavEntries.filter((e) => e.group === group);
                  if (items.length === 0) return null;
                  return (
                    <div key={group} className="space-y-0.5">
                      <div
                        className="px-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wider"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t(NAV_GROUP_LABEL_KEYS[group])}
                      </div>
                      {items.map((item) => {
                        const active = tab === item.id;
                        return (
                          <button
                            key={item.id}
                            ref={(el) => {
                              navBtnRefs.current[item.id] = el;
                            }}
                            type="button"
                            tabIndex={active ? 0 : -1}
                            aria-controls={panelId}
                            data-testid={item.testId}
                            aria-current={active ? 'page' : undefined}
                            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors cursor-pointer ${
                              active ? 'font-medium' : 'yesson-hover'
                            }`}
                            style={
                              active
                                ? {
                                    backgroundColor: 'var(--yesson-bg-active)',
                                    color: 'var(--yesson-text)',
                                  }
                                : { color: 'var(--yesson-text)' }
                            }
                            onKeyDown={(e) => handleSettingsNavKeyDown(e, item.id, 'vertical')}
                            onClick={() => {
                              if (item.id === 'workspace') {
                                setWsNameDraft(activeWorkspace.name);
                              }
                              setTab(item.id);
                            }}
                          >
                            <span className="opacity-75 shrink-0">{item.icon}</span>
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </nav>

            {isLocalOnlyMode && (
              <div
                data-testid="settings-local-only-footer"
                className="shrink-0 border-t px-2.5 py-2 space-y-1"
                style={{ borderColor: 'var(--yesson-border-subtle)' }}
              >
                {onConnectServer && (
                  <button
                    type="button"
                    data-testid="settings-local-connect-server-btn"
                    onClick={() => {
                      onClose();
                      onConnectServer();
                    }}
                    className="flex h-7 w-full items-center rounded-[var(--yesson-radius-sm,6px)] px-2 text-left text-xs font-medium yesson-hover cursor-pointer transition-colors"
                    style={{ color: 'var(--yesson-accent)' }}
                  >
                    <span className="truncate">{t('common.connectServer')}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="settings-toggle-server-tabs-btn"
                  onClick={() => setShowServerTabsInLocal((v) => !v)}
                  className="flex h-7 w-full items-center rounded-[var(--yesson-radius-sm,6px)] px-2 text-left text-[11px] yesson-hover cursor-pointer transition-colors"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <span className="truncate">
                    {showServerTabsInLocal
                      ? t('settings.hideServerOnlyTabs')
                      : t('settings.showServerOnlyTabs')}
                  </span>
                </button>
              </div>
            )}
          </aside>
        )}

        {/* Right Settings Content Pane */}
        <div
          id={panelId}
          className="flex flex-1 flex-col min-w-0 min-h-0"
          style={{ backgroundColor: 'var(--yesson-bg)' }}
        >
          {!isStackedNav && (
            <div
              className="flex h-12 shrink-0 items-center justify-between border-b px-6"
              style={{ borderColor: 'var(--yesson-border-subtle)' }}
            >
              <h2 id={headingId} className="text-[15px] font-semibold truncate">
                {activeNavLabel}
              </h2>
              <div className="flex items-center gap-1">
                <Tooltip
                  content={isMaximized ? t('settings.restoreSize') : t('settings.maximizeSettings')}
                  asChild
                >
                  <button
                    type="button"
                    data-testid="settings-maximize-btn"
                    aria-label={
                      isMaximized
                        ? t('settings.restoreSettingsSize')
                        : t('settings.maximizeSettings')
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                    onClick={() => setIsMaximized((v) => !v)}
                  >
                    {isMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                </Tooltip>
                <Tooltip content={t('common.closeEsc')} asChild>
                  <button
                    type="button"
                    data-testid="close-settings-modal"
                    aria-label={t('settings.closeSettings')}
                    className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                    onClick={onClose}
                  >
                    <X size={15} />
                  </button>
                </Tooltip>
              </div>
            </div>
          )}

          <div
            className={`flex-1 overflow-y-auto overflow-x-hidden space-y-6 text-xs ${
              isCompactForm ? 'px-4 py-4' : 'px-6 py-5'
            }`}
          >
            {/* ACCOUNT -> PROFILE */}
            {tab === 'profile' && (
              <div className="space-y-6">
                <SettingSection
                  title={t('settings.profile')}
                  description={t('settings.yourNameAndAvatarAppearIn', {
                    name: activeWorkspace.name,
                  })}
                >
                  <div className="flex items-center gap-3.5 py-3">
                    <PersonAvatar
                      size="lg"
                      name={authenticatedUser?.name ?? currentUser?.name ?? 'L'}
                      url={authenticatedUser?.avatar_url}
                      glyph={authenticatedUser ? null : localAvatarDraft || currentUser?.avatar}
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="truncate text-sm font-semibold">
                        {authenticatedUser?.name ?? currentUser?.name ?? t('settings.localUser')}
                      </div>
                      <div
                        className="truncate text-xs"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {authenticatedUser?.email ?? `@${currentUser?.handle ?? 'local'}`} ·{' '}
                        {t(`share.level.${permissionLevel}`)}
                      </div>
                    </div>
                  </div>

                  {authenticatedUser ? (
                    <SignedInProfileRows
                      user={authenticatedUser}
                      workspaceId={activeWorkspace.id}
                      onProfileUpdated={(user) => {
                        onProfileUpdated?.(user);
                        onPeopleChanged?.();
                      }}
                    />
                  ) : (
                    <SettingRow
                      title={t('settings.displayName')}
                      description={t('settings.shownOnPagesCommentsAndTeamspaces')}
                      align="start"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          inputSize="md"
                          data-testid="profile-local-name-input"
                          value={localNameDraft}
                          onChange={(e) => {
                            setLocalNameDraft(e.target.value);
                            setProfileSaved(false);
                          }}
                          placeholder={t('settings.yourName')}
                          className="max-w-[260px]"
                        />
                        <Input
                          inputSize="md"
                          data-testid="profile-local-avatar-input"
                          value={localAvatarDraft}
                          onChange={(e) => {
                            setLocalAvatarDraft(e.target.value.slice(0, 4));
                            setProfileSaved(false);
                          }}
                          placeholder="L"
                          aria-label={t('settings.avatarLetterOrEmoji')}
                          className="w-14 text-center"
                        />
                        <Button
                          size="md"
                          variant="secondary"
                          data-testid="profile-local-save-btn"
                          onClick={() => {
                            writeLocalUserProfile({
                              name: localNameDraft,
                              avatar: localAvatarDraft,
                            });
                            setProfileSaved(true);
                          }}
                        >
                          {profileSaved ? t('settings.saved') : t('common.save')}
                        </Button>
                      </div>
                    </SettingRow>
                  )}
                </SettingSection>

                <AccountSecuritySection
                  authenticatedUser={authenticatedUser}
                  serverOnline={serverOnline}
                  onSessionRevoked={onSessionRevoked}
                  onRequestSignIn={onRequestSignIn}
                />
              </div>
            )}

            {/* ACCOUNT -> PREFERENCES */}
            {tab === 'preferences' && (
              <div className="space-y-6">
                <SettingSection
                  title={t('settings.appearance')}
                  description={
                    <>
                      {t('settings.customizeHowYessonLooksOnThis')} <Kbd>Ctrl+Shift+L</Kbd>.
                    </>
                  }
                >
                  <div className="py-3">
                    <div className="grid grid-cols-3 gap-2">
                      {themeOptions.map((opt) => {
                        const active = prefs.theme === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            data-testid={`theme-option-${opt.id}`}
                            aria-pressed={active}
                            className={`flex h-9 items-center justify-center gap-2 rounded-[var(--yesson-radius-sm,6px)] border px-3 text-[13px] font-medium transition-colors cursor-pointer ${
                              active ? '' : 'yesson-hover'
                            }`}
                            style={
                              active
                                ? {
                                    borderColor: 'var(--yesson-accent)',
                                    backgroundColor: 'var(--yesson-accent-subtle)',
                                    color: 'var(--yesson-accent)',
                                  }
                                : { borderColor: 'var(--yesson-border)' }
                            }
                            onClick={() => onUpdatePrefs({ theme: opt.id })}
                          >
                            {opt.icon}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <SettingRow
                    title={t('settings.highContrast')}
                    description={t('settings.increaseBorderAndMutedTextContrast')}
                    control={
                      <Switch
                        checked={prefs.highContrast}
                        onCheckedChange={(checked) => onUpdatePrefs({ highContrast: checked })}
                        data-testid="pref-high-contrast"
                        ariaLabel={t('settings.toggleHighContrast')}
                      />
                    }
                  />

                  <SettingRow
                    title={t('settings.enterAddsNewlineInComments')}
                    description={t('settings.whenEnabledPressEnterForA')}
                    control={
                      <Switch
                        checked={prefs.enterAddsNewline}
                        onCheckedChange={(checked) => onUpdatePrefs({ enterAddsNewline: checked })}
                        data-testid="pref-enter-adds-newline"
                        ariaLabel={t('settings.toggleEnterAddsNewline')}
                      />
                    }
                  />
                </SettingSection>

                <SettingSection title={t('settings.languageAndTime')}>
                  <div className="py-3">
                    <div className={`grid gap-4 ${isCompactForm ? 'grid-cols-1' : 'grid-cols-2'}`}>
                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium">{t('settings.language')}</span>
                        <Select
                          size="md"
                          fullWidth
                          ariaLabel={t('settings.language')}
                          data-testid="pref-language"
                          value={prefs.language}
                          onValueChange={(val) => onUpdatePrefs({ language: val })}
                          options={LANGUAGES.map((lang) => ({
                            value: lang.code,
                            label: lang.label,
                          }))}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-xs font-medium">{t('settings.timeZone')}</span>
                        <Select
                          size="md"
                          fullWidth
                          ariaLabel={t('settings.timeZone')}
                          data-testid="pref-timezone"
                          value={prefs.timezone}
                          onValueChange={(val) => onUpdatePrefs({ timezone: val })}
                          options={timezoneOptions.map((tz) => ({
                            value: tz,
                            label: tz,
                          }))}
                        />
                      </div>
                    </div>
                  </div>

                  <SettingRow
                    title={t('settings.startWeekOnMonday')}
                    description={t('settings.appliesToCalendarsDatePickersAnd')}
                    control={
                      <Switch
                        data-testid="pref-start-of-week"
                        checked={prefs.startOfWeek === 'monday'}
                        onCheckedChange={(checked) =>
                          onUpdatePrefs({ startOfWeek: checked ? 'monday' : 'sunday' })
                        }
                        ariaLabel={t('settings.startWeekOnMonday')}
                      />
                    }
                  />
                </SettingSection>
              </div>
            )}

            {/* ACCOUNT -> NOTIFICATIONS */}
            {tab === 'notifications' && (
              <section className="space-y-4">
                <p className="text-[13px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('settings.chooseWhichWorkspaceEventsAppearIn')}
                </p>
                <div className="divide-y divide-[var(--yesson-border-subtle)]">
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">{t('settings.mentions')}</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('settings.notifyWhenSomeoneMentionsYouIn')}
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-mentions-switch"
                      checked={notifyMentions}
                      onCheckedChange={(checked) => updateNotificationPref({ mentions: checked })}
                      ariaLabel={t('settings.toggleMentionNotifications')}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">
                        {t('settings.commentReplies')}
                      </div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('settings.notifyWhenSomeoneRepliesToA')}
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-replies-switch"
                      checked={notifyReplies}
                      onCheckedChange={(checked) => updateNotificationPref({ comments: checked })}
                      ariaLabel={t('settings.toggleCommentReplyNotifications')}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">{t('settings.dueReminders')}</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('settings.surfaceScheduledRemindNotificationsWhenThey')}
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-reminders-switch"
                      checked={notifyReminders}
                      onCheckedChange={(checked) => updateNotificationPref({ reminders: checked })}
                      ariaLabel={t('settings.toggleReminderNotifications')}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">{t('settings.pageUpdates')}</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('settings.notifyWhenFollowedPagesChange')}
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-page-updates-switch"
                      checked={notifyPageUpdates}
                      onCheckedChange={(checked) =>
                        updateNotificationPref({ page_updates: checked })
                      }
                      ariaLabel={t('settings.togglePageUpdateNotifications')}
                    />
                  </div>
                  {serverNotificationPrefs && (
                    <>
                      <div className="flex items-center justify-between gap-4 py-3.5">
                        <div className="space-y-0.5">
                          <div className="text-[13.5px] font-medium">
                            {t('settings.desktopNotifications')}
                          </div>
                          <div
                            className="text-[12px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {t('settings.showNewInboxItemsOutsideTheApp')}
                          </div>
                        </div>
                        <Switch
                          data-testid="settings-notify-desktop-switch"
                          checked={serverNotificationPrefs.desktop_enabled}
                          onCheckedChange={(checked) =>
                            updateNotificationPref({ desktop_enabled: checked })
                          }
                          ariaLabel={t('settings.toggleDesktopNotifications')}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-4 py-3.5">
                        <div className="space-y-0.5">
                          <div className="text-[13.5px] font-medium">
                            {t('settings.emailSummary')}
                          </div>
                          <div
                            className="text-[12px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {t('settings.emailUnreadInboxItems')}
                          </div>
                        </div>
                        <Select
                          size="sm"
                          data-testid="settings-notify-digest-select"
                          ariaLabel={t('settings.emailSummary')}
                          value={serverNotificationPrefs.digest_cadence}
                          onValueChange={(value) =>
                            updateNotificationPref({ digest_cadence: value as DigestCadence })
                          }
                          className="min-w-[148px]"
                          options={[
                            { value: 'instant', label: t('settings.digestAsSoonAsPossible') },
                            { value: 'daily', label: t('settings.digestDaily') },
                            { value: 'weekly', label: t('settings.digestWeekly') },
                            { value: 'off', label: t('settings.digestOff') },
                          ]}
                        />
                      </div>
                    </>
                  )}
                </div>
              </section>
            )}

            {/* WORKSPACE -> GENERAL (+ Collapsible System Diagnostics) */}
            {tab === 'workspace' && (
              <div className="space-y-6">
                <SettingSection title={t('settings.general')}>
                  <SettingRow title={t('settings.workspaceName')} align="start">
                    <div className="flex items-center gap-2">
                      <Input
                        id="ws-name-input"
                        inputSize="md"
                        data-testid="workspace-rename-input"
                        type="text"
                        value={wsNameDraft}
                        onChange={(e) => setWsNameDraft(e.target.value)}
                      />
                      <Button
                        size="md"
                        variant="primary"
                        onClick={() => {
                          const trimmed = wsNameDraft.trim();
                          if (trimmed) onRenameWorkspace(activeWorkspace.id, trimmed);
                        }}
                      >
                        {t('common.save')}
                      </Button>
                    </div>
                  </SettingRow>

                  <SettingRow
                    data-testid="settings-workspace-export-section"
                    title={t('settings.exportAllWorkspaceContent')}
                    description={t('settings.downloadAZipArchiveOfAll')}
                    control={
                      <Tooltip
                        content={t('settings.exportIsDisabledByWorkspaceSecurity')}
                        disabled={!workspaceSecurityPolicy?.disable_export}
                        asChild
                      >
                        <Button
                          data-testid="settings-workspace-export-btn"
                          variant="secondary"
                          size="md"
                          disabled={Boolean(workspaceSecurityPolicy?.disable_export)}
                          onClick={() => onOpenWorkspaceExport?.()}
                        >
                          <Download size={13.5} />
                          <span>{t('settings.exportWorkspace')}</span>
                        </Button>
                      </Tooltip>
                    }
                  >
                    {workspaceSecurityPolicy?.disable_export && (
                      <p
                        data-testid="settings-workspace-export-disabled-note"
                        className="text-xs"
                        style={{ color: 'var(--yesson-status-warn-fg)' }}
                      >
                        {t('settings.workspaceExportIsDisabledBySecurity')}
                      </p>
                    )}
                  </SettingRow>
                </SettingSection>

                {/* Collapsible System Diagnostics */}
                {(() => {
                  const isLocalDiagnostics =
                    isLocalOnlyMode || (!serverOnline && !health && !statusError);
                  return (
                    <div
                      data-testid="settings-system-diagnostics"
                      className="rounded-[var(--yesson-radius-md,8px)] border overflow-hidden"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <button
                        type="button"
                        data-testid="settings-diagnostics-toggle"
                        aria-expanded={diagnosticsOpen}
                        onClick={() => {
                          const next = !diagnosticsOpen;
                          setDiagnosticsOpen(next);
                          if (next && !health && !isLocalDiagnostics) onRefreshStatus();
                        }}
                        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] font-medium yesson-hover cursor-pointer"
                        style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                      >
                        <span className="flex items-center gap-1.5">
                          {diagnosticsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          {t('settings.systemDiagnostics')}
                        </span>
                        <span
                          className="text-[11px] font-normal"
                          style={{ color: 'var(--yesson-text-muted)' }}
                        >
                          {health
                            ? t('settings.statusStatus', { status: health.status })
                            : isLocalDiagnostics
                              ? t('settings.localOnly')
                              : t('settings.serverDetails')}
                        </span>
                      </button>

                      {diagnosticsOpen && (
                        <div
                          className="border-t p-3.5 space-y-3"
                          style={{ borderColor: 'var(--yesson-border)' }}
                        >
                          {isLocalDiagnostics ? (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span style={{ color: 'var(--yesson-text-muted)' }}>
                                  {t('settings.runningLocallyOnThisDeviceWith')}
                                </span>
                                {onConnectServer && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    data-testid="settings-diagnostics-connect-btn"
                                    onClick={() => {
                                      onClose();
                                      onConnectServer();
                                    }}
                                  >
                                    {t('common.connectServer')}
                                  </Button>
                                )}
                              </div>
                              <dl
                                data-testid="settings-local-diagnostics"
                                className={`grid gap-3 pt-1 ${
                                  isStackedNav ? 'grid-cols-1' : 'grid-cols-2'
                                }`}
                              >
                                <div>
                                  <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                    {t('settings.mode')}
                                  </dt>
                                  <dd className="font-medium">
                                    {t('settings.localOnlyThisDevice')}
                                  </dd>
                                </div>
                                <div>
                                  <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                    {t('common.storage')}
                                  </dt>
                                  <dd className="font-medium">{t('settings.localIndexedDB')}</dd>
                                </div>
                                <div>
                                  <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                    {t('settings.sync')}
                                  </dt>
                                  <dd className="font-medium">{t('settings.notConnected')}</dd>
                                </div>
                                <div>
                                  <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                    {t('settings.appVersion')}
                                  </dt>
                                  <dd className="font-mono">{APP_VERSION}</dd>
                                </div>
                              </dl>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center justify-between gap-2">
                                <span style={{ color: 'var(--yesson-text-muted)' }}>
                                  {t('settings.serverConnectivityAndStorageStatus')}
                                </span>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={onRefreshStatus}
                                  disabled={statusLoading}
                                >
                                  {statusLoading ? t('settings.checking') : t('common.refresh')}
                                </Button>
                              </div>

                              {statusError && <Callout variant="critical">{statusError}</Callout>}

                              {health && (
                                <dl
                                  className={`grid gap-3 pt-1 ${
                                    isStackedNav ? 'grid-cols-1' : 'grid-cols-2'
                                  }`}
                                >
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('common.status')}
                                    </dt>
                                    <dd className="font-mono font-medium">{health.status}</dd>
                                  </div>
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('settings.version')}
                                    </dt>
                                    <dd className="font-mono">{health.version}</dd>
                                  </div>
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('common.database')}
                                    </dt>
                                    <dd className="font-mono">{health.checks.postgres}</dd>
                                  </div>
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('settings.cache')}
                                    </dt>
                                    <dd className="font-mono">{health.checks.valkey}</dd>
                                  </div>
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('common.storage')}
                                    </dt>
                                    <dd className="font-mono">
                                      {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
                                    </dd>
                                  </div>
                                  <div>
                                    <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                      {t('settings.apiVersion')}
                                    </dt>
                                    <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
                                  </div>
                                  {meta && (
                                    <>
                                      <div>
                                        <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                          {t('settings.pdfExport')}
                                        </dt>
                                        <dd
                                          data-testid="settings-diag-pdf-capability"
                                          className="font-mono"
                                          title={meta.capabilities.pdf_export_reason ?? undefined}
                                        >
                                          {meta.capabilities.pdf_export
                                            ? t('settings.capabilityEnabled')
                                            : t('settings.capabilityUnavailable')}
                                        </dd>
                                      </div>
                                      <div>
                                        <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                          {t('settings.hostMemoryCache')}
                                        </dt>
                                        <dd className="font-mono">
                                          {t('settings.memoryLimitMbMiBValue', {
                                            memory_limit_mb: meta.capabilities.memory_limit_mb,
                                            value: meta.capabilities.valkey
                                              ? 'valkey'
                                              : 'single-node',
                                          })}
                                        </dd>
                                      </div>
                                    </>
                                  )}
                                </dl>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* WORKSPACE -> PEOPLE */}
            {tab === 'people' && (
              <WorkspacePeoplePanel
                workspaceId={activeWorkspace.id}
                workspaceName={activeWorkspace.name}
                currentUserId={authenticatedUser?.id ?? currentUser?.id ?? null}
                isConnectedToServer={effectiveConnectedToServer}
                localPeople={people}
                pages={invitablePages}
                guestInvitesDisabled={Boolean(workspaceSecurityPolicy?.disable_guest_invites)}
                onPeopleChanged={() => onPeopleChanged?.()}
                onConnectServer={
                  onConnectServer
                    ? () => {
                        onClose();
                        onConnectServer();
                      }
                    : undefined
                }
              />
            )}

            {/* WORKSPACE -> SIDEBAR */}
            {tab === 'sidebar' && (
              <SettingSection
                title={t('settings.navigation')}
                description={t('settings.configureSidebarVisibilityAndDefaultNavigation')}
              >
                <SettingRow
                  title={t('settings.defaultStartPage')}
                  description={t('settings.chooseWhatOpensWhenYouStart')}
                  control={
                    <Select<DefaultStartPage>
                      value={prefs.defaultStartPage}
                      onValueChange={(defaultStartPage) => onUpdatePrefs({ defaultStartPage })}
                      options={[
                        { value: 'last_visited', label: t('settings.lastVisitedPage') },
                        { value: 'home', label: t('nav.home') },
                        { value: 'inbox', label: t('common.inbox') },
                      ]}
                      ariaLabel={t('settings.defaultStartPage')}
                      data-testid="settings-default-start-page"
                    />
                  }
                />
                <SettingRow
                  title={t('settings.collapsedSidebar')}
                  description={
                    <>
                      {t('settings.hideTheLeftSidebarByDefault')} <Kbd>Ctrl+\</Kbd>.
                    </>
                  }
                  control={
                    <Switch
                      checked={prefs.sidebarCollapsed}
                      onCheckedChange={(checked) => onUpdatePrefs({ sidebarCollapsed: checked })}
                      ariaLabel={t('settings.toggleCollapsedSidebar')}
                      data-testid="settings-sidebar-collapsed"
                    />
                  }
                />
                <SettingRow
                  title={t('settings.sidebarWidth')}
                  description={t('settings.sidebarWidthIsPixels', { width: prefs.sidebarWidth })}
                  control={
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="settings-reset-sidebar-width"
                      disabled={prefs.sidebarWidth === SIDEBAR_WIDTH_DEFAULT}
                      onClick={() => onUpdatePrefs({ sidebarWidth: SIDEBAR_WIDTH_DEFAULT })}
                    >
                      {t('settings.resetSidebarWidth')}
                    </Button>
                  }
                />
              </SettingSection>
            )}
            {tab === 'sidebar' && (
              <SettingSection
                title={t('settings.sidebarSections')}
                description={t('settings.chooseWhichSectionsAppear')}
              >
                {SIDEBAR_SECTION_ROWS.map((row) => (
                  <SettingRow
                    key={row.id}
                    title={t(row.label)}
                    description={t(row.description)}
                    control={
                      <Switch
                        checked={prefs.sidebarSections[row.id]}
                        onCheckedChange={(checked) =>
                          onUpdatePrefs({
                            sidebarSections: { ...prefs.sidebarSections, [row.id]: checked },
                          })
                        }
                        ariaLabel={t(row.label)}
                        data-testid={`settings-sidebar-section-${row.id}`}
                      />
                    }
                  />
                ))}
              </SettingSection>
            )}

            {/* WORKSPACE -> IMPORT */}
            {tab === 'import' && (
              <NotionImportPanel
                workspaceId={activeWorkspace.id}
                isLocalOnlyMode={isLocalOnlyMode}
                isConnectedToServer={effectiveConnectedToServer}
                onConnectServer={
                  onConnectServer
                    ? () => {
                        onClose();
                        onConnectServer();
                      }
                    : undefined
                }
              />
            )}

            {/* FEATURES -> CONNECTIONS (Unified API, Webhooks & MCP AI Assistants) */}
            {tab === 'connections' && (
              <ConnectionsSettingsPanel
                workspaceId={activeWorkspace.id}
                actorId={currentUser?.id}
                isLocalOnlyMode={isLocalOnlyMode}
                isConnectedToServer={effectiveConnectedToServer}
                onConnectServer={
                  onConnectServer
                    ? () => {
                        onClose();
                        onConnectServer();
                      }
                    : undefined
                }
                onOpenSearchRag={() => setTab('search_rag')}
              />
            )}

            {/* FEATURES -> PUBLIC PAGES */}
            {tab === 'public_pages' && (
              <PublicPagesSettingsPanel
                workspaceId={activeWorkspace.id}
                publishedPages={publishedPages}
                {...(workspaceSecurityPolicy ? { securityPolicy: workspaceSecurityPolicy } : {})}
                onOpenPublicSlug={(slug) => {
                  onClose();
                  onOpenPublicSlug?.(slug);
                }}
                onUnpublishPage={(pageId) => onUnpublishPage?.(pageId)}
              />
            )}

            {/* FEATURES -> EMOJI */}
            {tab === 'emoji' && (
              <WorkspaceEmojiSettingsPanel
                workspaceId={activeWorkspace.id}
                currentUserName={
                  authenticatedUser?.name ?? currentUser?.name ?? t('settings.localUser')
                }
              />
            )}

            {/* FEATURES -> DEVELOPER (Actor / Permission Simulator moved cleanly out of TopBar) */}
            {tab === 'developer' && currentUser && onChangeActorAndPermission && (
              <section className="space-y-4" data-testid="settings-developer-panel">
                <div>
                  <h3 className="text-sm font-medium">
                    {t('settings.activeCollaboratorAndPermissionLevel')}
                  </h3>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('settings.simulateCollaboratorRolesAndAclPermission')}{' '}
                    <strong>
                      {currentUser.name} ({t(`share.level.${permissionLevel}`)})
                    </strong>
                    .
                  </p>
                </div>
                <div className="space-y-1.5" data-testid="permission-role-menu">
                  {(
                    [
                      {
                        id: 'preset-full',
                        user: people[0] ?? currentUser,
                        level: 'full_access' as ClientPermissionLevel,
                        label: t('settings.nameFullAccess', {
                          name: (people[0] ?? currentUser).name,
                        }),
                      },
                      {
                        id: 'preset-edit',
                        user: people[2] ?? currentUser,
                        level: 'can_edit' as ClientPermissionLevel,
                        label: t('settings.nameCanEdit', { name: (people[2] ?? currentUser).name }),
                      },
                      {
                        id: 'preset-comment',
                        user: people[1] ?? currentUser,
                        level: 'can_comment' as ClientPermissionLevel,
                        label: t('settings.nameCanComment', {
                          name: (people[1] ?? currentUser).name,
                        }),
                      },
                      {
                        id: 'preset-view',
                        user: {
                          id: 'person-guest',
                          name: t('settings.guestViewer'),
                          handle: 'guest',
                          avatar: '👀',
                        },
                        level: 'can_view' as ClientPermissionLevel,
                        label: t('settings.guestViewerCanView'),
                      },
                    ] as const
                  ).map((opt) => {
                    const selected =
                      permissionLevel === opt.level && currentUser.id === opt.user.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`role-option-${opt.level}`}
                        onClick={() => onChangeActorAndPermission(opt.user, opt.level)}
                        className="flex w-full items-center justify-between rounded-[7px] border px-3 py-2 text-left text-xs yesson-hover cursor-pointer"
                        style={{
                          borderColor: selected ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                          backgroundColor: selected ? 'var(--yesson-accent-subtle)' : undefined,
                          color: selected ? 'var(--yesson-accent)' : 'var(--yesson-text)',
                        }}
                      >
                        <span className="font-medium">
                          {opt.user.avatar} {opt.label}
                        </span>
                        {selected && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* ADMIN -> TEAMSPACES (Flat Notion Hairline Grammar — zero nested card soup) */}
            {tab === 'teamspaces' && (
              <div className="space-y-6">
                <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('settings.manageOpenClosedAndPrivateTeamspaces', {
                    name: activeWorkspace.name,
                  })}
                </p>
                {teamspaces.length === 0 ? (
                  <EmptyState
                    title={t('settings.noTeamspacesYet')}
                    description={t('settings.createATeamspaceFromTheSidebar')}
                  />
                ) : (
                  <div className="space-y-8">
                    {teamspaces.map((ts) => {
                      const tsToggleRows: ReadonlyArray<{ key: SecurityToggleKey; label: string }> =
                        [
                          {
                            key: 'disable_public_page_sharing',
                            label: t('settings.disablePublicPageSharing'),
                          },
                          {
                            key: 'disable_guest_invites',
                            label: t('settings.disableGuestInvites'),
                          },
                          { key: 'disable_export', label: t('settings.disableExport') },
                          {
                            key: 'disable_duplicate_to_other_workspaces',
                            label: t('settings.disableDuplicateToOtherWorkspaces'),
                          },
                        ];
                      const effectiveMembers =
                        ts.members ??
                        // On a server, an unknown list must not look like a list of one.
                        (currentUser && !onLoadTeamspaceMembers
                          ? [
                              {
                                userId: currentUser.id,
                                name: currentUser.name,
                                role: 'owner' as const,
                              },
                            ]
                          : []);
                      return (
                        <SettingSection
                          key={ts.id}
                          title={
                            <span className="inline-flex items-center gap-2">
                              <span>{ts.icon}</span>
                              <span>{ts.name}</span>
                            </span>
                          }
                          description={ts.description || undefined}
                          action={
                            onUpdateTeamspaceGovernance ? (
                              <Select
                                size="sm"
                                data-testid={`teamspace-${ts.id}-visibility`}
                                ariaLabel={t('settings.nameVisibility', { name: ts.name })}
                                value={ts.visibility}
                                onValueChange={(val) =>
                                  onUpdateTeamspaceGovernance(ts.id, {
                                    visibility: val as 'open' | 'closed' | 'private',
                                    ...(val === 'private' ? { isDefault: false } : {}),
                                  })
                                }
                                className="min-w-[104px]"
                                options={[
                                  { value: 'open', label: t('settings.open') },
                                  { value: 'closed', label: t('settings.closed') },
                                  { value: 'private', label: t('common.private') },
                                ]}
                              />
                            ) : (
                              <Badge variant="neutral">
                                {t(`common.visibility.${ts.visibility}`)}
                              </Badge>
                            )
                          }
                        >
                          {onUpdateTeamspaceGovernance && ts.visibility !== 'private' && (
                            <SettingRow
                              title={t('settings.defaultForNewWorkspaceMembers')}
                              description={t('settings.automaticallyAddEveryoneWhoJoinsThis')}
                              control={
                                <Switch
                                  data-testid={`teamspace-${ts.id}-default-toggle`}
                                  checked={Boolean(ts.isDefault)}
                                  ariaLabel={t('settings.nameDefaultForNewWorkspaceMembers', {
                                    name: ts.name,
                                  })}
                                  onCheckedChange={(checked) =>
                                    onUpdateTeamspaceGovernance(ts.id, { isDefault: checked })
                                  }
                                />
                              }
                            />
                          )}

                          {onUpdateTeamspaceGovernance && effectiveMembers.length > 0 && (
                            <div
                              data-testid={`teamspace-${ts.id}-members`}
                              className="py-3 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-3">
                                <span
                                  className="text-xs font-medium"
                                  style={{ color: 'var(--yesson-text-muted)' }}
                                >
                                  {t('settings.ownersAndMembersCount', {
                                    count: effectiveMembers.length,
                                  })}
                                </span>
                                {people.length > 0 && (
                                  <Select
                                    size="sm"
                                    ariaLabel={t('settings.addMemberToName', { name: ts.name })}
                                    data-testid={`teamspace-${ts.id}-add-member`}
                                    value=""
                                    placeholder={t('settings.addMember')}
                                    onValueChange={(uid) => {
                                      if (!uid) return;
                                      const person = people.find((p) => p.id === uid);
                                      if (!person) return;
                                      if (effectiveMembers.some((m) => m.userId === uid)) return;
                                      onUpdateTeamspaceGovernance(ts.id, {
                                        members: [
                                          ...effectiveMembers,
                                          {
                                            userId: person.id,
                                            name: person.name,
                                            role: 'member',
                                          },
                                        ],
                                      });
                                    }}
                                    className="min-w-[144px]"
                                    options={people
                                      .filter((p) => !p.isGuest)
                                      .map((p) => ({ value: p.id, label: p.name }))}
                                  />
                                )}
                              </div>

                              <div className="divide-y divide-[var(--yesson-border-subtle)]">
                                {effectiveMembers.map((member) => {
                                  const ownerCount = effectiveMembers.filter(
                                    (m) => m.role === 'owner',
                                  ).length;
                                  const isLastOwner = member.role === 'owner' && ownerCount <= 1;
                                  return (
                                    <div
                                      key={member.userId}
                                      className="flex items-center justify-between gap-3 py-2"
                                    >
                                      <span className="truncate text-[13px]">{member.name}</span>
                                      <div className="flex shrink-0 items-center gap-2">
                                        <Select
                                          size="sm"
                                          ariaLabel={t('settings.roleForName', {
                                            name: member.name,
                                          })}
                                          value={member.role}
                                          disabled={isLastOwner}
                                          onValueChange={(val) => {
                                            const nextRole = val as 'owner' | 'member';
                                            onUpdateTeamspaceGovernance(ts.id, {
                                              members: effectiveMembers.map((m) =>
                                                m.userId === member.userId
                                                  ? { ...m, role: nextRole }
                                                  : m,
                                              ),
                                            });
                                          }}
                                          className="min-w-[92px]"
                                          options={[
                                            { value: 'owner', label: t('common.owner') },
                                            { value: 'member', label: t('common.member') },
                                          ]}
                                        />
                                        <Tooltip
                                          content={
                                            isLastOwner
                                              ? t('settings.assignAnotherOwnerBeforeRemoving')
                                              : t('common.removeName', { name: member.name })
                                          }
                                          asChild
                                        >
                                          <IconButton
                                            size="md"
                                            variant="ghost"
                                            disabled={isLastOwner}
                                            aria-label={t('common.removeName', {
                                              name: member.name,
                                            })}
                                            onClick={() =>
                                              onUpdateTeamspaceGovernance(ts.id, {
                                                members: effectiveMembers.filter(
                                                  (m) => m.userId !== member.userId,
                                                ),
                                              })
                                            }
                                          >
                                            <Trash2 size={14} className="opacity-70" />
                                          </IconButton>
                                        </Tooltip>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {onUpdateTeamspaceSecurityPolicy &&
                            tsToggleRows.map((row) => {
                              const wsLocked = Boolean(workspaceSecurityPolicy?.[row.key]);
                              const tsEnabled = Boolean(ts.securityPolicy?.[row.key]);
                              return (
                                <SettingRow
                                  key={row.key}
                                  title={row.label}
                                  description={
                                    wsLocked ? t('settings.enforcedByWorkspacePolicy') : undefined
                                  }
                                  control={
                                    <Switch
                                      data-testid={`teamspace-${ts.id}-toggle-${row.key}`}
                                      checked={wsLocked || tsEnabled}
                                      disabled={wsLocked}
                                      ariaLabel={`${ts.name}: ${row.label}`}
                                      onCheckedChange={(checked) =>
                                        onUpdateTeamspaceSecurityPolicy(ts.id, {
                                          [row.key]: checked,
                                        })
                                      }
                                    />
                                  }
                                />
                              );
                            })}
                        </SettingSection>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ADMIN -> SECURITY & SSO */}
            {tab === 'security' && (
              <section>
                <SecuritySettingsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  initialPolicy={workspaceSecurityPolicy}
                  onPolicyUpdated={onWorkspaceSecurityPolicyChange}
                  onNavigateTab={(nextTab) => setTab(nextTab)}
                  isLocalOnlyMode={isLocalOnlyMode}
                  isConnectedToServer={effectiveConnectedToServer}
                  onConnectServer={
                    onConnectServer
                      ? () => {
                          onClose();
                          onConnectServer();
                        }
                      : undefined
                  }
                />
              </section>
            )}

            {/* ADMIN -> AUDIT LOG */}
            {tab === 'audit_log' && (
              <section>
                <AuditLogSettingsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  isConnectedToServer={effectiveConnectedToServer}
                />
              </section>
            )}

            {/* ADMIN -> ANALYTICS */}
            {tab === 'analytics' && (
              <section>
                <WorkspaceAnalyticsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  isConnectedToServer={effectiveConnectedToServer}
                  localPageCount={localPageCount}
                  localVerifiedCount={localVerifiedCount}
                />
              </section>
            )}

            {/* WORKSPACE -> TRANSLATION */}
            {tab === 'translation' && (
              <TranslationSettingsPanel
                workspaceId={activeWorkspace.id}
                currentUserId={currentUser?.id}
                isConnectedToServer={effectiveConnectedToServer}
                onConnectServer={
                  onConnectServer
                    ? () => {
                        onClose();
                        onConnectServer();
                      }
                    : undefined
                }
              />
            )}

            {/* ADMIN -> DATA RETENTION */}
            {tab === 'retention' && (
              <section>
                <RetentionSettingsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  isConnectedToServer={effectiveConnectedToServer}
                />
              </section>
            )}

            {/* ADMIN -> SEARCH & RAG INFRASTRUCTURE (Pure Infra Config — Zero AI Writer UI per R1) */}
            {tab === 'search_rag' && (
              <section>
                <SearchRagAdminPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  teamspaces={teamspaces}
                  isLocalOnlyMode={isLocalOnlyMode}
                  isConnectedToServer={effectiveConnectedToServer}
                  onConnectServer={
                    onConnectServer
                      ? () => {
                          onClose();
                          onConnectServer();
                        }
                      : undefined
                  }
                />
              </section>
            )}

            {/* ACCOUNT -> DESKTOP APP */}
            {tab === 'desktop' && desktopConfig && (
              <div data-testid="settings-panel-desktop" className="space-y-6">
                <SettingSection
                  title={t('settings.serverConnection')}
                  description={t('settings.chooseWhetherThisDesktopAppSyncs')}
                >
                  <SettingRow
                    title={t('settings.connectedServer')}
                    description={
                      desktopConfig.activeServerUrl ??
                      t('settings.localStandaloneModeNoRemoteServer')
                    }
                    control={
                      onOpenServerPicker && (
                        <Button
                          size="sm"
                          variant="secondary"
                          data-testid="settings-desktop-switch-server"
                          onClick={() => {
                            onClose();
                            onOpenServerPicker();
                          }}
                        >
                          {t('settings.switchServer')}
                        </Button>
                      )
                    }
                  />
                </SettingSection>

                <SettingSection
                  title={t('settings.globalShortcuts')}
                  description={t('settings.openYessonFromAnywhereOnYour')}
                >
                  <div className="py-3 space-y-3">
                    <div className={`grid gap-3 ${isCompactForm ? 'grid-cols-1' : 'grid-cols-2'}`}>
                      <div className="space-y-1">
                        <label
                          htmlFor="desktop-quick-search-shortcut"
                          className="block text-xs font-medium"
                        >
                          {t('common.quickSearch')}
                        </label>
                        <Input
                          id="desktop-quick-search-shortcut"
                          data-testid="desktop-quick-search-shortcut-input"
                          inputSize="md"
                          type="text"
                          value={quickSearchKeyDraft}
                          onChange={(e) => {
                            setQuickSearchKeyDraft(e.target.value);
                            setShortcutFeedback(null);
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="desktop-quick-capture-shortcut"
                          className="block text-xs font-medium"
                        >
                          {t('settings.quickCapture')}
                        </label>
                        <Input
                          id="desktop-quick-capture-shortcut"
                          data-testid="desktop-quick-capture-shortcut-input"
                          inputSize="md"
                          type="text"
                          value={quickCaptureKeyDraft}
                          onChange={(e) => {
                            setQuickCaptureKeyDraft(e.target.value);
                            setShortcutFeedback(null);
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs">
                        {shortcutFeedback && (
                          <span
                            style={{
                              color: shortcutFeedback.ok
                                ? 'var(--yesson-status-ok-fg)'
                                : 'var(--yesson-danger)',
                            }}
                          >
                            {shortcutFeedback.message}
                          </span>
                        )}
                      </div>
                      {onUpdateDesktopShortcuts && (
                        <Button
                          size="sm"
                          disabled={savingShortcuts}
                          onClick={async () => {
                            setSavingShortcuts(true);
                            setShortcutFeedback(null);
                            try {
                              await onUpdateDesktopShortcuts(
                                quickSearchKeyDraft,
                                quickCaptureKeyDraft,
                              );
                              setShortcutFeedback({
                                ok: true,
                                message: t('settings.globalShortcutsUpdated'),
                              });
                            } catch (err) {
                              setShortcutFeedback({
                                ok: false,
                                message:
                                  err instanceof Error
                                    ? err.message
                                    : t('settings.couldNotRegisterGlobalShortcuts'),
                              });
                            } finally {
                              setSavingShortcuts(false);
                            }
                          }}
                        >
                          {t('settings.applyShortcuts')}
                        </Button>
                      )}
                    </div>
                  </div>
                </SettingSection>

                <SettingSection title={t('settings.systemTrayAndNotifications')}>
                  <SettingRow
                    title={t('settings.closeWindowToSystemTray')}
                    description={t('settings.keepYessonRunningInTheTray')}
                    control={
                      <Switch
                        checked={desktopConfig.closeToTray}
                        onCheckedChange={(checked) => {
                          void onSaveDesktopConfig?.({ ...desktopConfig, closeToTray: checked });
                        }}
                        ariaLabel={t('settings.closeWindowToSystemTray')}
                      />
                    }
                  />
                  <SettingRow
                    title={t('settings.nativeOsNotificationsFromInbox')}
                    description={t('settings.forwardNewMentionsCommentsAndReminders')}
                    control={
                      <Switch
                        checked={desktopConfig.nativeNotifications}
                        onCheckedChange={(checked) => {
                          void onSaveDesktopConfig?.({
                            ...desktopConfig,
                            nativeNotifications: checked,
                          });
                        }}
                        ariaLabel={t('settings.nativeOsNotificationsFromInbox')}
                      />
                    }
                  />
                </SettingSection>
              </div>
            )}

            {/* ACCOUNT -> ABOUT & UPDATES */}
            {tab === 'about' && (
              <div data-testid="settings-panel-about" className="space-y-6">
                <SettingSection
                  title={t('settings.installedVersion')}
                  description={t('settings.checkYourInstalledYessonAppVersion')}
                >
                  <SettingRow
                    title={`Yesson v${(appPlatformInfo?.version ?? meta?.version ?? APP_VERSION).replace(/^v/i, '')}`}
                    description={t('settings.platformValue', {
                      value:
                        appPlatformInfo?.platform === 'windows'
                          ? t('settings.windowsDesktop')
                          : appPlatformInfo?.platform === 'macos'
                            ? t('settings.macOSDesktop')
                            : appPlatformInfo?.platform === 'linux'
                              ? t('settings.linuxDesktop')
                              : appPlatformInfo?.platform === 'android'
                                ? t('settings.androidAppApk')
                                : t('settings.webPwa'),
                    })}
                    control={
                      appPlatformInfo &&
                      appPlatformInfo.platform !== 'web' &&
                      onCheckForUpdates && (
                        <Tooltip
                          content={tSource(LOCAL_ONLY_UPDATE_DISABLED_REASON)}
                          disabled={!isLocalOnlyUpdatesSuppressed}
                          asChild
                        >
                          <Button
                            size="sm"
                            variant="secondary"
                            data-testid="settings-check-updates-btn"
                            disabled={
                              appUpdateChecking ||
                              appUpdateInstalling ||
                              isLocalOnlyUpdatesSuppressed
                            }
                            onClick={() => {
                              void onCheckForUpdates();
                            }}
                          >
                            <RefreshCw
                              size={12}
                              className={appUpdateChecking ? 'animate-spin' : ''}
                            />
                            <span>
                              {appUpdateChecking
                                ? t('settings.checking')
                                : t('settings.checkForUpdates')}
                            </span>
                          </Button>
                        </Tooltip>
                      )
                    }
                  />

                  {appPlatformInfo &&
                    appPlatformInfo.platform !== 'web' &&
                    onToggleAutoCheckUpdates && (
                      <SettingRow
                        title={t('settings.allowAppUpdateChecks')}
                        description={t('settings.checkGitHubReleasesAutomaticallyOnStartup')}
                        control={
                          <Switch
                            data-testid="settings-auto-check-updates-toggle"
                            checked={autoCheckUpdates}
                            disabled={appUpdateInstalling}
                            ariaLabel={t('settings.allowAppUpdateChecks')}
                            onCheckedChange={(checked) => {
                              void onToggleAutoCheckUpdates(checked);
                            }}
                          />
                        }
                      />
                    )}
                </SettingSection>

                {(!appPlatformInfo || appPlatformInfo.platform === 'web') && (
                  <Callout variant="neutral">
                    {t('settings.webAndInstalledPwaClientsAutomatically')}
                  </Callout>
                )}

                {isLocalOnlyUpdatesSuppressed && (
                  <Callout variant="neutral" data-testid="settings-updates-local-only-notice">
                    {t('settings.updatesDisabledTurnOn', {
                      reason: tSource(LOCAL_ONLY_UPDATE_DISABLED_REASON),
                    })}{' '}
                    <strong>{t('settings.allowAppUpdateChecks')}</strong>{' '}
                    {t('settings.aboveToCheckGitHubReleasesFor')}
                  </Callout>
                )}

                {appUpdateError && (
                  <Callout variant="critical" data-testid="settings-updates-error">
                    {tSource(appUpdateError)}
                  </Callout>
                )}

                {appUpdateInfo && !isLocalOnlyUpdatesSuppressed && (
                  <div
                    data-testid="settings-updates-status"
                    className="space-y-3 rounded-[var(--yesson-radius-md,8px)] border p-3.5"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    {appUpdateInfo.updateAvailable ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-semibold">
                              {t('settings.yessonVLatestVersionIsAvailable', {
                                latestVersion: (appUpdateInfo.latestVersion ?? '').replace(
                                  /^v/i,
                                  '',
                                ),
                              })}
                            </div>
                            <div className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                              {t('settings.installedVCurrentVersion', {
                                currentVersion: appUpdateInfo.currentVersion.replace(/^v/i, ''),
                              })}
                            </div>
                          </div>

                          {appPlatformInfo?.canAutoUpdate && onInstallDesktopUpdate ? (
                            <Button
                              size="sm"
                              data-testid="settings-update-install-btn"
                              disabled={appUpdateInstalling}
                              onClick={() => {
                                void onInstallDesktopUpdate();
                              }}
                            >
                              <Download size={12} />
                              <span>
                                {appUpdateInstalling
                                  ? t('settings.updating')
                                  : t('settings.updateAndRestart')}
                              </span>
                            </Button>
                          ) : (
                            appUpdateInfo.downloadUrl &&
                            isSafeReleaseDownloadUrl(appUpdateInfo.downloadUrl) &&
                            onDownloadUpdateApk && (
                              <Button
                                size="sm"
                                data-testid="settings-update-download-apk-btn"
                                onClick={() => onDownloadUpdateApk(appUpdateInfo.downloadUrl!)}
                              >
                                <ExternalLink size={12} />
                                <span>{t('settings.downloadUpdateApk')}</span>
                              </Button>
                            )
                          )}
                        </div>

                        {appUpdateInstalling && (
                          <div className="space-y-1">
                            <div
                              role="progressbar"
                              aria-label={t('settings.updateDownloadProgress')}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={appUpdateProgress?.percent ?? 0}
                              className="h-1.5 w-full overflow-hidden rounded-full"
                              style={{ backgroundColor: 'var(--yesson-bg)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${appUpdateProgress?.percent ?? 25}%`,
                                  backgroundColor: 'var(--yesson-accent-bg)',
                                }}
                              />
                            </div>
                            <div
                              className="text-[11px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {appUpdateProgress?.message ??
                                (typeof appUpdateProgress?.percent === 'number'
                                  ? t('settings.downloadingUpdatePercent', {
                                      percent: appUpdateProgress.percent,
                                    })
                                  : t('settings.downloadingVerifiedUpdate'))}
                            </div>
                          </div>
                        )}

                        {appUpdateInfo.releaseNotes && (
                          <p
                            className="whitespace-pre-line text-xs"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            {appUpdateInfo.releaseNotes}
                          </p>
                        )}

                        {appUpdateInfo.sha256 && (
                          <div
                            className="truncate font-mono text-[11px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            SHA-256: {appUpdateInfo.sha256}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-xs">
                        <Check size={14} style={{ color: 'var(--yesson-status-ok-fg)' }} />
                        <span>
                          {appUpdateInfo.disabledReason ??
                            t('settings.youAreUpToDateV', {
                              currentVersion: appUpdateInfo.currentVersion.replace(/^v/i, ''),
                            })}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
