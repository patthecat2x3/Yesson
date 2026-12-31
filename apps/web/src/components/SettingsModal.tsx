import { APP_VERSION } from '../lib/app-version';
import { areTestHooksEnabled } from '../lib/test-hooks';
import type {
  HealthResponse,
  MetaResponse,
  SecurityToggleKey,
  TeamspaceSecurityPolicy,
  User as AuthUser,
  WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import {
  Button,
  computeRovingIndex,
  Dialog,
  Kbd,
  Select,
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
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileClock,
  Globe,
  Info,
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
import { type ClientPermissionLevel, PERMISSION_LEVEL_LABELS } from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type {
  StartOfWeek,
  TeamspaceRecord,
  UserPreferences,
  WorkspaceRecord,
} from '../types/workspace';
import { NotionImportPanel } from './NotionImportPanel';
import { ConnectionsSettingsPanel } from './ConnectionsSettingsPanel';
import { SecuritySettingsPanel } from './SecuritySettingsPanel';
import { AuditLogSettingsPanel } from './AuditLogSettingsPanel';
import { WorkspaceAnalyticsPanel } from './WorkspaceAnalyticsPanel';
import { RetentionSettingsPanel } from './RetentionSettingsPanel';
import { PublicPagesSettingsPanel } from './PublicPagesSettingsPanel';
import { SearchRagAdminPanel } from './SearchRagAdminPanel';
import { AccountSecuritySection } from './auth/AccountSecuritySection';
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

export type SettingsTab =
  | 'profile'
  | 'preferences'
  | 'notifications'
  | 'workspace'
  | 'people'
  | 'sidebar'
  | 'import'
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
  serverOnline?: boolean;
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
  id: Exclude<SettingsTab, 'status'>;
  label: string;
  group: 'Account' | 'Workspace' | 'Features' | 'Admin';
  icon: ReactNode;
  keywords: string;
  testId: string;
}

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
  serverOnline = false,
  isLocalOnlyMode = false,
  onConnectServer,
  onSessionRevoked,
  onRequestSignIn,
}: SettingsModalProps) {
  const escapeId = useId();
  const headingId = `settings-modal-heading-${escapeId}`;
  const panelId = `settings-modal-panel-${escapeId}`;
  const navBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const viewport = useResponsiveViewport();
  const isStackedNav = viewport.isMobile; // <= 768px: top horizontal pill nav
  const isCompactForm = viewport.viewportWidth <= MUTUAL_EXCLUSION_BREAKPOINT_PX; // <= 960px: fluid single-column forms
  const [tab, setTab] = useState<Exclude<SettingsTab, 'status'>>(
    initialTab === 'status' ? 'workspace' : initialTab,
  );
  const [isMaximized, setIsMaximized] = useState(false);
  const [showServerTabsInLocal, setShowServerTabsInLocal] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(initialTab === 'status');
  const [searchQuery, setSearchQuery] = useState('');
  const [wsNameDraft, setWsNameDraft] = useState(activeWorkspace.name);
  const notifyMentions = prefs.notifications?.mentions ?? true;
  const notifyReplies = prefs.notifications?.replies ?? true;
  const notifyReminders = prefs.notifications?.reminders ?? true;
  const updateNotificationPref = (
    patch: Partial<{ mentions: boolean; replies: boolean; reminders: boolean }>,
  ) => {
    onUpdatePrefs({
      notifications: {
        mentions: notifyMentions,
        replies: notifyReplies,
        reminders: notifyReminders,
        ...patch,
      },
    });
  };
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
    } else {
      setTab(initialTab);
    }
    setWsNameDraft(workspaceNameRef.current);
  }, [open, initialTab]);

  const navEntries = useMemo<NavEntry[]>(() => {
    const entries: NavEntry[] = [
      // Account
      {
        id: 'profile',
        label: 'Profile',
        group: 'Account',
        icon: <User size={14} />,
        keywords:
          'account profile name email avatar mfa totp authenticator passkey webauthn sessions recovery codes two-factor security',
        testId: 'settings-tab-profile',
      },
      {
        id: 'preferences',
        label: 'Preferences',
        group: 'Account',
        icon: <Palette size={14} />,
        keywords:
          'appearance theme dark light system high contrast enter newline language timezone week',
        testId: 'settings-tab-preferences',
      },
      {
        id: 'notifications',
        label: 'Notifications',
        group: 'Account',
        icon: <Bell size={14} />,
        keywords: 'notifications mentions comments reminders alerts inbox',
        testId: 'settings-tab-notifications',
      },
      // Workspace
      {
        id: 'workspace',
        label: 'General',
        group: 'Workspace',
        icon: <Building2 size={14} />,
        keywords: 'workspace general name diagnostics health version storage postgres valkey',
        testId: 'settings-tab-workspace',
      },
      {
        id: 'people',
        label: 'People',
        group: 'Workspace',
        icon: <Users size={14} />,
        keywords: 'people members guests roles invite',
        testId: 'settings-tab-people',
      },
      {
        id: 'sidebar',
        label: 'Sidebar',
        group: 'Workspace',
        icon: <PanelLeft size={14} />,
        keywords: 'sidebar favorites private shared teamspaces collapse width',
        testId: 'settings-tab-sidebar',
      },
      {
        id: 'import',
        label: 'Import',
        group: 'Workspace',
        icon: <Download size={14} />,
        keywords: 'import notion zip obsidian markdown html export migration',
        testId: 'settings-tab-import',
      },
      // Features
      {
        id: 'connections',
        label: 'Connections',
        group: 'Features',
        icon: <Link2 size={14} />,
        keywords: 'connections webhooks integrations automations api',
        testId: 'settings-tab-connections',
      },
      {
        id: 'mcp',
        label: 'MCP',
        group: 'Features',
        icon: <Cpu size={14} />,
        keywords: 'mcp model context protocol endpoint tools server',
        testId: 'settings-tab-mcp',
      },
      {
        id: 'public_pages',
        label: 'Public pages',
        group: 'Features',
        icon: <Globe size={14} />,
        keywords: 'public pages publish share link web',
        testId: 'settings-tab-public-pages',
      },
      {
        id: 'emoji',
        label: 'Emoji',
        group: 'Features',
        icon: <Smile size={14} />,
        keywords: 'emoji icons custom reactions',
        testId: 'settings-tab-emoji',
      },
    ];

    if (desktopConfig) {
      entries.push({
        id: 'desktop',
        label: 'Desktop app',
        group: 'Account',
        icon: <Monitor size={14} />,
        keywords: 'desktop tauri server url shortcut tray notifications deep link',
        testId: 'settings-tab-desktop',
      });
    }

    entries.push({
      id: 'about',
      label: 'About & Updates',
      group: 'Account',
      icon: <Info size={14} />,
      keywords: 'about updates version release apk installer check update desktop android pwa',
      testId: 'settings-tab-about',
    });

    if (areTestHooksEnabled() && currentUser && onChangeActorAndPermission) {
      entries.push({
        id: 'developer',
        label: 'Developer',
        group: 'Features',
        icon: <Code2 size={14} />,
        keywords: 'developer actor permission simulator acl role collaborator',
        testId: 'settings-tab-developer',
      });
    }

    // Admin (zero Billing / Upgrade / Plans / AI tabs per R1)
    entries.push({
      id: 'teamspaces',
      label: 'Teamspaces',
      group: 'Admin',
      icon: <Layers size={14} />,
      keywords: 'admin teamspaces visibility open closed private security policy',
      testId: 'settings-tab-teamspaces',
    });
    entries.push({
      id: 'security',
      label: 'Security & SSO',
      group: 'Admin',
      icon: <Shield size={14} />,
      keywords:
        'admin security sso saml oidc scim provisioning domain controls export guest sharing',
      testId: 'settings-tab-security',
    });
    entries.push({
      id: 'audit_log',
      label: 'Audit log',
      group: 'Admin',
      icon: <ShieldCheck size={14} />,
      keywords: 'admin audit log events immutable export csv json compliance security',
      testId: 'settings-tab-audit-log',
    });
    entries.push({
      id: 'analytics',
      label: 'Analytics',
      group: 'Admin',
      icon: <BarChart3 size={14} />,
      keywords: 'admin analytics views unique viewers top pages stale content wiki verified',
      testId: 'settings-tab-analytics',
    });
    entries.push({
      id: 'retention',
      label: 'Data retention',
      group: 'Admin',
      icon: <FileClock size={14} />,
      keywords: 'admin retention trash auto purge days unlimited compliance',
      testId: 'settings-tab-retention',
    });
    entries.push({
      id: 'search_rag',
      label: 'Search & Indexing',
      group: 'Admin',
      icon: <Database size={14} />,
      keywords:
        'admin search indexing rag retrieval pgvector qdrant vector embeddings rerank backfill egress teamspace opt-out',
      testId: 'settings-tab-search-rag',
    });

    const SERVER_ONLY_TABS = new Set<Exclude<SettingsTab, 'status'>>([
      'people',
      'connections',
      'mcp',
      'public_pages',
      'security',
      'audit_log',
      'analytics',
      'retention',
      'search_rag',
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
  ]);

  const filteredNavEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return navEntries;
    return navEntries.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        entry.keywords.includes(q),
    );
  }, [navEntries, searchQuery]);

  if (!open) return null;

  const timezoneOptions = TIMEZONES.includes(prefs.timezone as (typeof TIMEZONES)[number])
    ? [...TIMEZONES]
    : [prefs.timezone, ...TIMEZONES];

  const themeOptions: ReadonlyArray<{
    id: ThemePreference;
    label: string;
    icon: ReactNode;
  }> = [
    { id: 'light', label: 'Light', icon: <Sun size={14} /> },
    { id: 'dark', label: 'Dark', icon: <Moon size={14} /> },
    { id: 'system', label: 'System', icon: <Monitor size={14} /> },
  ];

  const groups: ReadonlyArray<NavEntry['group']> = ['Account', 'Workspace', 'Features', 'Admin'];

  const activeNavLabel = navEntries.find((e) => e.id === tab)?.label ?? 'Preferences';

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
      resizable={!isStackedNav}
      defaultWidth={1020}
      defaultHeight={680}
      minWidth={680}
      minHeight={480}
      maximized={isMaximized}
      onMaximizedChange={setIsMaximized}
      storageKey="yesson:settings-dialog-size:v1"
      className={
        isStackedNav
          ? 'flex h-[min(640px,92vh)] w-full max-w-[calc(100vw-16px)] flex-col overflow-hidden p-0'
          : 'flex flex-row overflow-hidden p-0'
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
                aria-label="Close settings"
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
                  aria-label="Search settings"
                  data-testid="settings-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search settings"
                  className="w-full min-w-0 bg-transparent text-xs outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear settings search"
                    onClick={() => setSearchQuery('')}
                    className="opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
            <nav
              aria-label="Settings navigation"
              className="flex items-center gap-1 overflow-x-auto yesson-scrollbar-hidden px-3 pb-2"
            >
              {filteredNavEntries.length === 0 ? (
                <span
                  data-testid="settings-search-empty"
                  className="px-2 py-1 text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  No matching settings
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
            aria-label="Settings categories"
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
                  aria-label="Search settings"
                  data-testid="settings-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search settings"
                  className="w-full min-w-0 bg-transparent text-[12.5px] outline-none placeholder:opacity-50"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear settings search"
                    onClick={() => setSearchQuery('')}
                    className="opacity-65 hover:opacity-100 cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>

            <nav className="flex-1 overflow-y-auto p-2 space-y-3" aria-label="Settings navigation">
              {filteredNavEntries.length === 0 ? (
                <p
                  data-testid="settings-search-empty"
                  className="px-2 py-6 text-center text-[11px]"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  No matching settings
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
                        {group}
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
                className="shrink-0 border-t px-3 py-2.5 space-y-1.5"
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
                    className="flex w-full items-center gap-1.5 rounded-[6px] px-2 py-1.5 text-left text-[11.5px] font-medium yesson-hover cursor-pointer transition-colors"
                    style={{ color: 'var(--yesson-accent)' }}
                  >
                    <span>Connect server for team &amp; admin settings</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="settings-toggle-server-tabs-btn"
                  onClick={() => setShowServerTabsInLocal((v) => !v)}
                  className="px-2 py-0.5 text-[11px] hover:underline cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {showServerTabsInLocal ? 'Hide server-only tabs' : 'Show server-only tabs'}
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
                <Tooltip content={isMaximized ? 'Restore size' : 'Maximize settings'} asChild>
                  <button
                    type="button"
                    data-testid="settings-maximize-btn"
                    aria-label={isMaximized ? 'Restore settings size' : 'Maximize settings'}
                    className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer transition-colors"
                    onClick={() => setIsMaximized((v) => !v)}
                  >
                    {isMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                </Tooltip>
                <Tooltip content="Close (Esc)" asChild>
                  <button
                    type="button"
                    data-testid="close-settings-modal"
                    aria-label="Close settings"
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
                <section className="space-y-4">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-full border text-xl"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                      }}
                    >
                      {currentUser?.avatar ?? '👤'}
                    </div>
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold">
                        {authenticatedUser?.name ?? currentUser?.name ?? 'Workspace Member'}
                      </div>
                      <div style={{ color: 'var(--yesson-text-muted)' }}>
                        {authenticatedUser?.email ?? `@${currentUser?.handle ?? 'member'}`} ·{' '}
                        {PERMISSION_LEVEL_LABELS[permissionLevel]}
                      </div>
                    </div>
                  </div>
                  <div
                    className="rounded-lg border p-3.5 space-y-1.5"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div className="font-medium">Account identity</div>
                    <p style={{ color: 'var(--yesson-text-muted)' }}>
                      Your display name and avatar appear in comments, @mentions, page activity, and
                      collaborator presence across {activeWorkspace.name}.
                    </p>
                  </div>
                </section>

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
              <>
                <section className="space-y-3">
                  <div>
                    <h3 className="text-sm font-medium">Appearance</h3>
                    <p className="mt-0.5" style={{ color: 'var(--yesson-text-muted)' }}>
                      Customize how Yesson looks on this device. Quick toggle with{' '}
                      <Kbd>Ctrl+Shift+L</Kbd>.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {themeOptions.map((opt) => {
                      const active = prefs.theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`theme-option-${opt.id}`}
                          aria-pressed={active}
                          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 font-medium transition-colors cursor-pointer ${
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
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* High Contrast Toggle */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div>
                      <div className="font-medium">High contrast</div>
                      <div style={{ color: 'var(--yesson-text-muted)' }}>
                        Increase border and muted text contrast in Light and Dark themes.
                      </div>
                    </div>
                    <Switch
                      checked={prefs.highContrast}
                      onCheckedChange={(checked) => onUpdatePrefs({ highContrast: checked })}
                      data-testid="pref-high-contrast"
                      ariaLabel="Toggle high contrast"
                    />
                  </div>

                  {/* Enter adds newline Toggle */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div>
                      <div className="font-medium">Enter adds newline in comments</div>
                      <div style={{ color: 'var(--yesson-text-muted)' }}>
                        When enabled, press Enter for a new line and Ctrl/Cmd+Enter to post.
                      </div>
                    </div>
                    <Switch
                      checked={prefs.enterAddsNewline}
                      onCheckedChange={(checked) => onUpdatePrefs({ enterAddsNewline: checked })}
                      data-testid="pref-enter-adds-newline"
                      ariaLabel="Toggle Enter adds newline"
                    />
                  </div>
                </section>

                {/* Language & Timezone */}
                <section
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex items-center gap-2">
                    <Globe size={14} className="opacity-70" />
                    <h3 className="text-sm font-medium">Language &amp; Time</h3>
                  </div>

                  <div className={`grid gap-4 ${isCompactForm ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    <div className="space-y-1.5">
                      <span className="font-medium block">Language</span>
                      <Select
                        ariaLabel="Language"
                        data-testid="pref-language"
                        value={prefs.language}
                        onValueChange={(val) => onUpdatePrefs({ language: val })}
                        className="h-8 w-full text-xs"
                        options={LANGUAGES.map((lang) => ({
                          value: lang.code,
                          label: lang.label,
                        }))}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <span className="font-medium block">Time zone</span>
                      <Select
                        ariaLabel="Time zone"
                        data-testid="pref-timezone"
                        value={prefs.timezone}
                        onValueChange={(val) => onUpdatePrefs({ timezone: val })}
                        className="h-8 w-full text-xs"
                        options={timezoneOptions.map((tz) => ({
                          value: tz,
                          label: tz,
                        }))}
                      />
                    </div>
                  </div>

                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <div>
                      <div className="font-medium">Start week on Monday</div>
                      <div style={{ color: 'var(--yesson-text-muted)' }}>
                        Applies to calendars, date pickers, and reminders.
                      </div>
                    </div>
                    <Select
                      ariaLabel="Start of week"
                      data-testid="pref-start-of-week"
                      value={prefs.startOfWeek}
                      onValueChange={(val) => onUpdatePrefs({ startOfWeek: val as StartOfWeek })}
                      className="h-7 text-xs"
                      options={[
                        { value: 'monday', label: 'Monday' },
                        { value: 'sunday', label: 'Sunday' },
                      ]}
                    />
                  </div>
                </section>
              </>
            )}

            {/* ACCOUNT -> NOTIFICATIONS */}
            {tab === 'notifications' && (
              <section className="space-y-4">
                <p className="text-[13px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  Choose which workspace events appear in your Inbox.
                </p>
                <div className="divide-y divide-[var(--yesson-border-subtle)]">
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">@Mentions</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Notify when someone mentions you in a page or comment.
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-mentions-switch"
                      checked={notifyMentions}
                      onCheckedChange={(checked) => updateNotificationPref({ mentions: checked })}
                      ariaLabel="Toggle mention notifications"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">Comment replies</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Notify when someone replies to a thread you participate in.
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-replies-switch"
                      checked={notifyReplies}
                      onCheckedChange={(checked) => updateNotificationPref({ replies: checked })}
                      ariaLabel="Toggle comment reply notifications"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3.5">
                    <div className="space-y-0.5">
                      <div className="text-[13.5px] font-medium">Due reminders</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Surface scheduled @remind notifications when they become due.
                      </div>
                    </div>
                    <Switch
                      data-testid="settings-notify-reminders-switch"
                      checked={notifyReminders}
                      onCheckedChange={(checked) => updateNotificationPref({ reminders: checked })}
                      ariaLabel="Toggle reminder notifications"
                    />
                  </div>
                </div>
              </section>
            )}

            {/* WORKSPACE -> GENERAL (+ Collapsible System Diagnostics) */}
            {tab === 'workspace' && (
              <section className="space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor="ws-name-input" className="font-medium block">
                    Workspace name
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="ws-name-input"
                      data-testid="workspace-rename-input"
                      type="text"
                      value={wsNameDraft}
                      onChange={(e) => setWsNameDraft(e.target.value)}
                      className="flex-1 rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#2383e2]"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    />
                    <Button
                      variant="primary"
                      onClick={() => {
                        const trimmed = wsNameDraft.trim();
                        if (trimmed) onRenameWorkspace(activeWorkspace.id, trimmed);
                      }}
                    >
                      Save
                    </Button>
                  </div>
                </div>

                {/* Export All Workspace Content (Markdown & CSV, HTML, Bulk PDF ZIP) */}
                <div
                  data-testid="settings-workspace-export-section"
                  className="border-t pt-5 space-y-2.5"
                  style={{ borderColor: 'var(--yesson-border-subtle)' }}
                >
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-4">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[13.5px] font-medium">Export all workspace content</div>
                      <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Download a ZIP archive of all readable pages, databases, and assets in
                        Markdown &amp; CSV, HTML, or PDF format.
                      </p>
                    </div>
                    <Button
                      data-testid="settings-workspace-export-btn"
                      variant="secondary"
                      size="md"
                      disabled={Boolean(workspaceSecurityPolicy?.disable_export)}
                      title={
                        workspaceSecurityPolicy?.disable_export
                          ? 'Export is disabled by workspace security policy'
                          : undefined
                      }
                      onClick={() => onOpenWorkspaceExport?.()}
                    >
                      <Download size={13.5} />
                      <span>Export workspace</span>
                    </Button>
                  </div>
                  {workspaceSecurityPolicy?.disable_export && (
                    <p
                      data-testid="settings-workspace-export-disabled-note"
                      className="text-[11px] text-amber-600 dark:text-amber-400"
                    >
                      Workspace export is disabled by Security &amp; SSO policy.
                    </p>
                  )}
                </div>

                {/* Collapsible System Diagnostics (replaces raw Server Status top-level tab) */}
                <div
                  data-testid="settings-system-diagnostics"
                  className="rounded-lg border overflow-hidden"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <button
                    type="button"
                    data-testid="settings-diagnostics-toggle"
                    aria-expanded={diagnosticsOpen}
                    onClick={() => {
                      const next = !diagnosticsOpen;
                      setDiagnosticsOpen(next);
                      if (next && !health) onRefreshStatus();
                    }}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-medium yesson-hover cursor-pointer"
                    style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                  >
                    <span className="flex items-center gap-1.5">
                      {diagnosticsOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      System Diagnostics
                    </span>
                    <span
                      className="text-[11px] font-normal"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {health ? `Status: ${health.status}` : 'Instance health'}
                    </span>
                  </button>

                  {diagnosticsOpen && (
                    <div
                      className="border-t p-3.5 space-y-3"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ color: 'var(--yesson-text-muted)' }}>
                          Instance health and storage connectivity
                        </span>
                        <Button
                          variant="secondary"
                          onClick={onRefreshStatus}
                          disabled={statusLoading}
                        >
                          {statusLoading ? 'Checking…' : 'Refresh'}
                        </Button>
                      </div>

                      {statusError && (
                        <p
                          className="rounded-md bg-red-500/10 px-3 py-2 text-red-600 dark:text-red-400"
                          role="alert"
                        >
                          {statusError}
                        </p>
                      )}

                      {health && (
                        <dl
                          className={`grid gap-3 rounded-lg border p-3 ${
                            isStackedNav ? 'grid-cols-1' : 'grid-cols-2'
                          }`}
                          style={{ borderColor: 'var(--yesson-border)' }}
                        >
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>Status</dt>
                            <dd className="font-mono font-medium">{health.status}</dd>
                          </div>
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>Version</dt>
                            <dd className="font-mono">{health.version}</dd>
                          </div>
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>Database</dt>
                            <dd className="font-mono">{health.checks.postgres}</dd>
                          </div>
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>Cache</dt>
                            <dd className="font-mono">{health.checks.valkey}</dd>
                          </div>
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>Storage</dt>
                            <dd className="font-mono">
                              {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
                            </dd>
                          </div>
                          <div>
                            <dt style={{ color: 'var(--yesson-text-muted)' }}>API Version</dt>
                            <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
                          </div>
                          {meta && (
                            <>
                              <div>
                                <dt style={{ color: 'var(--yesson-text-muted)' }}>PDF Export</dt>
                                <dd
                                  data-testid="settings-diag-pdf-capability"
                                  className="font-mono"
                                  title={meta.capabilities.pdf_export_reason ?? undefined}
                                >
                                  {meta.capabilities.pdf_export ? 'enabled' : 'degraded (503)'}
                                </dd>
                              </div>
                              <div>
                                <dt style={{ color: 'var(--yesson-text-muted)' }}>
                                  Host Memory / Valkey
                                </dt>
                                <dd className="font-mono">
                                  {meta.capabilities.memory_limit_mb} MiB ·{' '}
                                  {meta.capabilities.valkey ? 'valkey' : 'single-node'}
                                </dd>
                              </div>
                            </>
                          )}
                        </dl>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* WORKSPACE -> PEOPLE */}
            {tab === 'people' && (
              <section className="space-y-3">
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  Members and guests in {activeWorkspace.name}.
                </p>
                <div
                  className="divide-y divide-[var(--yesson-border)] rounded-lg border"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  {people.map((person) => (
                    <div
                      key={person.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-base">{person.avatar}</span>
                        <div className="min-w-0">
                          <div className="font-medium truncate">{person.name}</div>
                          <div
                            className="text-[11px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            @{person.handle}
                          </div>
                        </div>
                      </div>
                      <span
                        className="rounded px-2 py-0.5 text-[11px]"
                        style={{
                          backgroundColor: 'var(--yesson-bg-subtle)',
                          color: 'var(--yesson-text-muted)',
                        }}
                      >
                        Member
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* WORKSPACE -> SIDEBAR */}
            {tab === 'sidebar' && (
              <section className="space-y-3">
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  Configure sidebar visibility and default navigation state.
                </p>
                <div
                  className="flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div>
                    <div className="font-medium">Collapsed sidebar</div>
                    <div style={{ color: 'var(--yesson-text-muted)' }}>
                      Toggle with <Kbd>Ctrl+\</Kbd> at any time.
                    </div>
                  </div>
                  <Switch
                    checked={prefs.sidebarCollapsed}
                    onCheckedChange={(checked) => onUpdatePrefs({ sidebarCollapsed: checked })}
                    ariaLabel="Toggle collapsed sidebar"
                  />
                </div>
              </section>
            )}

            {/* WORKSPACE -> IMPORT */}
            {tab === 'import' && <NotionImportPanel workspaceId={activeWorkspace.id} />}

            {/* FEATURES -> CONNECTIONS */}
            {tab === 'connections' && (
              <ConnectionsSettingsPanel
                workspaceId={activeWorkspace.id}
                actorId={currentUser?.id}
              />
            )}

            {/* FEATURES -> MCP */}
            {tab === 'mcp' && (
              <section className="space-y-3">
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  Connect external editors and tools to your workspace through the Model Context
                  Protocol (MCP).
                </p>
                <div
                  className="rounded-lg border p-3.5 space-y-2.5"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="font-medium">First-party MCP Server</div>
                  <p style={{ color: 'var(--yesson-text-muted)' }}>
                    Connect external clients over local stdio (<code>yesson mcp stdio</code>) or
                    Streamable HTTP MCP endpoints using scoped read/write tokens and OAuth 2.1 with
                    page-level access control.
                  </p>
                  <div>
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid="mcp-goto-connections-btn"
                      onClick={() => setTab('connections')}
                    >
                      Open Connections &amp; Setup
                    </Button>
                  </div>
                </div>
              </section>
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
              <section className="space-y-3">
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  Workspace emoji are available in page icons, callouts, reactions, and inline{' '}
                  <code>:emoji:</code> pickers.
                </p>
                <div
                  className="flex flex-wrap gap-2 rounded-lg border p-3.5 text-lg"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  {['📄', '🚀', '✅', '🔥', '📌', '💡', '📊', '🎯', '🗂️', '🧩'].map((e) => (
                    <span
                      key={e}
                      className="flex h-8 w-8 items-center justify-center rounded-md border"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                      }}
                    >
                      {e}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* FEATURES -> DEVELOPER (Actor / Permission Simulator moved cleanly out of TopBar) */}
            {tab === 'developer' && currentUser && onChangeActorAndPermission && (
              <section className="space-y-4" data-testid="settings-developer-panel">
                <div>
                  <h3 className="text-sm font-medium">
                    Active Collaborator &amp; Permission Level
                  </h3>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                    Simulate collaborator roles and ACL permission levels locally. Current:{' '}
                    <strong>
                      {currentUser.name} ({PERMISSION_LEVEL_LABELS[permissionLevel]})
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
                        label: `${(people[0] ?? currentUser).name} (Full access)`,
                      },
                      {
                        id: 'preset-edit',
                        user: people[2] ?? currentUser,
                        level: 'can_edit' as ClientPermissionLevel,
                        label: `${(people[2] ?? currentUser).name} (Can edit)`,
                      },
                      {
                        id: 'preset-comment',
                        user: people[1] ?? currentUser,
                        level: 'can_comment' as ClientPermissionLevel,
                        label: `${(people[1] ?? currentUser).name} (Can comment)`,
                      },
                      {
                        id: 'preset-view',
                        user: {
                          id: 'person-guest',
                          name: 'Guest Viewer',
                          handle: 'guest',
                          avatar: '👀',
                        },
                        level: 'can_view' as ClientPermissionLevel,
                        label: 'Guest Viewer (Can view)',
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

            {/* ADMIN -> TEAMSPACES */}
            {tab === 'teamspaces' && (
              <section className="space-y-3">
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  Manage open, closed, and private teamspaces across {activeWorkspace.name}.
                </p>
                {teamspaces.length === 0 ? (
                  <div
                    className="rounded-lg border border-dashed p-6 text-center"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text-muted)',
                    }}
                  >
                    No teamspaces created yet. Use the sidebar Teamspaces section to create one.
                  </div>
                ) : (
                  <div
                    className="divide-y divide-[var(--yesson-border)] rounded-lg border"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    {teamspaces.map((ts) => {
                      const tsToggleRows: ReadonlyArray<{ key: SecurityToggleKey; label: string }> =
                        [
                          {
                            key: 'disable_public_page_sharing',
                            label: 'Disable public page sharing',
                          },
                          { key: 'disable_guest_invites', label: 'Disable guest invites' },
                          { key: 'disable_export', label: 'Disable export' },
                          {
                            key: 'disable_duplicate_to_other_workspaces',
                            label: 'Disable duplicate to other workspaces',
                          },
                        ];
                      return (
                        <div key={ts.id} className="px-3.5 py-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span>{ts.icon}</span>
                              <div className="min-w-0">
                                <div className="font-medium truncate">{ts.name}</div>
                                {ts.description && (
                                  <div
                                    className="truncate text-[11px]"
                                    style={{ color: 'var(--yesson-text-muted)' }}
                                  >
                                    {ts.description}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {onUpdateTeamspaceGovernance ? (
                                <Select
                                  data-testid={`teamspace-${ts.id}-visibility`}
                                  ariaLabel={`${ts.name} visibility`}
                                  value={ts.visibility}
                                  onValueChange={(val) =>
                                    onUpdateTeamspaceGovernance(ts.id, {
                                      visibility: val as 'open' | 'closed' | 'private',
                                      ...(val === 'private' ? { isDefault: false } : {}),
                                    })
                                  }
                                  className="h-7 min-w-[96px] text-[11.5px]"
                                  options={[
                                    { value: 'open', label: 'Open' },
                                    { value: 'closed', label: 'Closed' },
                                    { value: 'private', label: 'Private' },
                                  ]}
                                />
                              ) : (
                                <span
                                  className="rounded px-2 py-0.5 text-[10px] capitalize"
                                  style={{
                                    backgroundColor: 'var(--yesson-bg-subtle)',
                                    color: 'var(--yesson-text-muted)',
                                  }}
                                >
                                  {ts.visibility}
                                </span>
                              )}
                            </div>
                          </div>

                          {onUpdateTeamspaceGovernance && (
                            <div
                              className="space-y-2 rounded-md border p-2.5 text-[11px]"
                              style={{ borderColor: 'var(--yesson-border)' }}
                            >
                              {ts.visibility !== 'private' && (
                                <div className="flex items-center justify-between gap-2">
                                  <span>Default for new workspace members</span>
                                  <Switch
                                    data-testid={`teamspace-${ts.id}-default-toggle`}
                                    checked={Boolean(ts.isDefault)}
                                    ariaLabel={`${ts.name}: Default for new workspace members`}
                                    onCheckedChange={(checked) =>
                                      onUpdateTeamspaceGovernance(ts.id, { isDefault: checked })
                                    }
                                  />
                                </div>
                              )}
                              <div
                                data-testid={`teamspace-${ts.id}-members`}
                                className="space-y-1.5 pt-1 border-t"
                                style={{ borderColor: 'var(--yesson-border)' }}
                              >
                                <div className="flex items-center justify-between">
                                  <span
                                    className="font-medium"
                                    style={{ color: 'var(--yesson-text-muted)' }}
                                  >
                                    Owners &amp; members (
                                    {
                                      (
                                        ts.members ??
                                        (currentUser
                                          ? [
                                              {
                                                userId: currentUser.id,
                                                name: currentUser.name,
                                                role: 'owner' as const,
                                              },
                                            ]
                                          : [])
                                      ).length
                                    }
                                    )
                                  </span>
                                  {people.length > 0 && (
                                    <Select
                                      ariaLabel={`Add member to ${ts.name}`}
                                      data-testid={`teamspace-${ts.id}-add-member`}
                                      value=""
                                      placeholder="+ Add member..."
                                      onValueChange={(uid) => {
                                        if (!uid) return;
                                        const person = people.find((p) => p.id === uid);
                                        if (!person) return;
                                        const currentList =
                                          ts.members ??
                                          (currentUser
                                            ? [
                                                {
                                                  userId: currentUser.id,
                                                  name: currentUser.name,
                                                  role: 'owner' as const,
                                                },
                                              ]
                                            : []);
                                        if (currentList.some((m) => m.userId === uid)) return;
                                        onUpdateTeamspaceGovernance(ts.id, {
                                          members: [
                                            ...currentList,
                                            {
                                              userId: person.id,
                                              name: person.name,
                                              role: 'member',
                                            },
                                          ],
                                        });
                                      }}
                                      className="h-7 min-w-[136px] text-[11px]"
                                      options={people.map((p) => ({
                                        value: p.id,
                                        label: p.name,
                                      }))}
                                    />
                                  )}
                                </div>
                                <div className="space-y-1">
                                  {(
                                    ts.members ??
                                    (currentUser
                                      ? [
                                          {
                                            userId: currentUser.id,
                                            name: currentUser.name,
                                            role: 'owner' as const,
                                          },
                                        ]
                                      : [])
                                  ).map((member, _idx, list) => {
                                    const ownerCount = list.filter(
                                      (m) => m.role === 'owner',
                                    ).length;
                                    const isLastOwner = member.role === 'owner' && ownerCount <= 1;
                                    return (
                                      <div
                                        key={member.userId}
                                        className="flex items-center justify-between gap-2 rounded px-1.5 py-1"
                                        style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
                                      >
                                        <span className="truncate">{member.name}</span>
                                        <div className="flex items-center gap-1.5">
                                          <Select
                                            ariaLabel={`Role for ${member.name}`}
                                            value={member.role}
                                            disabled={isLastOwner}
                                            onValueChange={(val) => {
                                              const nextRole = val as 'owner' | 'member';
                                              onUpdateTeamspaceGovernance(ts.id, {
                                                members: list.map((m) =>
                                                  m.userId === member.userId
                                                    ? { ...m, role: nextRole }
                                                    : m,
                                                ),
                                              });
                                            }}
                                            className="h-6 min-w-[84px] text-[10.5px]"
                                            options={[
                                              { value: 'owner', label: 'Owner' },
                                              { value: 'member', label: 'Member' },
                                            ]}
                                          />
                                          <button
                                            type="button"
                                            disabled={isLastOwner}
                                            title={
                                              isLastOwner
                                                ? 'Assign another owner before removing'
                                                : `Remove ${member.name}`
                                            }
                                            onClick={() =>
                                              onUpdateTeamspaceGovernance(ts.id, {
                                                members: list.filter(
                                                  (m) => m.userId !== member.userId,
                                                ),
                                              })
                                            }
                                            className="rounded p-0.5 opacity-60 hover:opacity-100 disabled:opacity-30 cursor-pointer"
                                          >
                                            <Trash2 size={11} />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                          {onUpdateTeamspaceSecurityPolicy && (
                            <div
                              className="grid grid-cols-1 gap-1.5 rounded-md border p-2.5 text-[11px]"
                              style={{
                                borderColor: 'var(--yesson-border)',
                                backgroundColor: 'var(--yesson-bg-subtle)',
                              }}
                            >
                              {tsToggleRows.map((row) => {
                                const wsLocked = Boolean(workspaceSecurityPolicy?.[row.key]);
                                const tsEnabled = Boolean(ts.securityPolicy?.[row.key]);
                                return (
                                  <div
                                    key={row.key}
                                    className="flex items-center justify-between gap-2"
                                  >
                                    <span className="truncate">
                                      {row.label}
                                      {wsLocked && (
                                        <span
                                          className="ml-1.5 text-[10px]"
                                          style={{ color: 'var(--yesson-text-muted)' }}
                                        >
                                          (Enforced by workspace)
                                        </span>
                                      )}
                                    </span>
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
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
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
                />
              </section>
            )}

            {/* ADMIN -> AUDIT LOG */}
            {tab === 'audit_log' && (
              <section>
                <AuditLogSettingsPanel workspaceId={activeWorkspace.id} actorId={currentUser?.id} />
              </section>
            )}

            {/* ADMIN -> ANALYTICS */}
            {tab === 'analytics' && (
              <section>
                <WorkspaceAnalyticsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
                  localPageCount={localPageCount}
                  localVerifiedCount={localVerifiedCount}
                />
              </section>
            )}

            {/* ADMIN -> DATA RETENTION */}
            {tab === 'retention' && (
              <section>
                <RetentionSettingsPanel
                  workspaceId={activeWorkspace.id}
                  actorId={currentUser?.id}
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
                />
              </section>
            )}

            {/* ACCOUNT -> DESKTOP APP */}
            {tab === 'desktop' && desktopConfig && (
              <section data-testid="settings-panel-desktop" className="space-y-5">
                <div>
                  <h3 className="text-[15px] font-semibold">Desktop App</h3>
                  <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    Configure your self-hosted Yesson server, global shortcuts, system tray, and
                    native OS notifications.
                  </p>
                </div>

                {/* Self-Hosted Server Card */}
                <div
                  className="rounded-[10px] border p-4"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium">Connected Yesson Server</div>
                      <div
                        className="mt-0.5 truncate text-[12px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {desktopConfig.activeServerUrl ??
                          'Local standalone mode (no remote server)'}
                      </div>
                    </div>
                    {onOpenServerPicker && (
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid="settings-desktop-switch-server"
                        onClick={() => {
                          onClose();
                          onOpenServerPicker();
                        }}
                      >
                        Switch Server…
                      </Button>
                    )}
                  </div>
                </div>

                {/* Global Shortcuts */}
                <div
                  className="space-y-3 rounded-[10px] border p-4"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div>
                    <div className="text-[13px] font-medium">Global Shortcuts</div>
                    <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      Trigger Yesson from anywhere on your desktop (e.g.{' '}
                      <code>CmdOrControl+Shift+Space</code>).
                    </p>
                  </div>
                  <div className={`grid gap-3 ${isCompactForm ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    <div>
                      <label
                        htmlFor="desktop-quick-search-shortcut"
                        className="mb-1 block text-[12px] font-medium"
                      >
                        Quick Search
                      </label>
                      <input
                        id="desktop-quick-search-shortcut"
                        data-testid="desktop-quick-search-shortcut-input"
                        type="text"
                        value={quickSearchKeyDraft}
                        onChange={(e) => {
                          setQuickSearchKeyDraft(e.target.value);
                          setShortcutFeedback(null);
                        }}
                        className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-[12.5px] outline-none focus:border-[#2383e2]"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="desktop-quick-capture-shortcut"
                        className="mb-1 block text-[12px] font-medium"
                      >
                        Quick Capture
                      </label>
                      <input
                        id="desktop-quick-capture-shortcut"
                        data-testid="desktop-quick-capture-shortcut-input"
                        type="text"
                        value={quickCaptureKeyDraft}
                        onChange={(e) => {
                          setQuickCaptureKeyDraft(e.target.value);
                          setShortcutFeedback(null);
                        }}
                        className="h-8 w-full rounded-[6px] border bg-transparent px-2.5 text-[12.5px] outline-none focus:border-[#2383e2]"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[12px]">
                      {shortcutFeedback && (
                        <span
                          className={
                            shortcutFeedback.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-500'
                          }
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
                              message: 'Global shortcuts updated.',
                            });
                          } catch (err) {
                            setShortcutFeedback({
                              ok: false,
                              message:
                                err instanceof Error
                                  ? err.message
                                  : 'Could not register global shortcuts.',
                            });
                          } finally {
                            setSavingShortcuts(false);
                          }
                        }}
                      >
                        Apply Shortcuts
                      </Button>
                    )}
                  </div>
                </div>

                {/* Tray & Notifications */}
                <div
                  className="divide-y divide-[var(--yesson-border)] rounded-[10px] border"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <div className="text-[13px] font-medium">Close window to system tray</div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Keep Yesson running in the tray for instant global shortcuts and deep links.
                      </div>
                    </div>
                    <Switch
                      checked={desktopConfig.closeToTray}
                      onCheckedChange={(checked) => {
                        void onSaveDesktopConfig?.({ ...desktopConfig, closeToTray: checked });
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-4 p-4">
                    <div>
                      <div className="text-[13px] font-medium">
                        Native OS notifications from Inbox
                      </div>
                      <div className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        Forward new mentions, comments, and reminders to system notifications.
                      </div>
                    </div>
                    <Switch
                      checked={desktopConfig.nativeNotifications}
                      onCheckedChange={(checked) => {
                        void onSaveDesktopConfig?.({
                          ...desktopConfig,
                          nativeNotifications: checked,
                        });
                      }}
                    />
                  </div>
                </div>
              </section>
            )}

            {/* ACCOUNT -> ABOUT & UPDATES */}
            {tab === 'about' && (
              <section data-testid="settings-panel-about" className="space-y-5">
                <div>
                  <h3 className="text-[15px] font-semibold">About &amp; Updates</h3>
                  <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    Check your installed Yesson app version and apply verified stable updates.
                  </p>
                </div>

                <div
                  className="space-y-4 rounded-[10px] border p-4"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium">
                        Yesson v
                        {(appPlatformInfo?.version ?? meta?.version ?? APP_VERSION).replace(
                          /^v/i,
                          '',
                        )}
                      </div>
                      <div
                        className="mt-0.5 text-[12px]"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        Platform:{' '}
                        {appPlatformInfo?.platform === 'windows'
                          ? 'Windows Desktop'
                          : appPlatformInfo?.platform === 'macos'
                            ? 'macOS Desktop'
                            : appPlatformInfo?.platform === 'linux'
                              ? 'Linux Desktop'
                              : appPlatformInfo?.platform === 'android'
                                ? 'Android App (APK)'
                                : 'Web / PWA'}
                      </div>
                    </div>

                    {appPlatformInfo && appPlatformInfo.platform !== 'web' && onCheckForUpdates && (
                      <Button
                        size="sm"
                        variant="secondary"
                        data-testid="settings-check-updates-btn"
                        disabled={
                          appUpdateChecking || appUpdateInstalling || isLocalOnlyUpdatesSuppressed
                        }
                        title={
                          isLocalOnlyUpdatesSuppressed
                            ? LOCAL_ONLY_UPDATE_DISABLED_REASON
                            : undefined
                        }
                        onClick={() => {
                          void onCheckForUpdates();
                        }}
                      >
                        <RefreshCw
                          size={12}
                          className={appUpdateChecking ? 'mr-1.5 animate-spin' : 'mr-1.5'}
                        />
                        {appUpdateChecking ? 'Checking…' : 'Check for Updates'}
                      </Button>
                    )}
                  </div>

                  {appPlatformInfo &&
                    appPlatformInfo.platform !== 'web' &&
                    onToggleAutoCheckUpdates && (
                      <div
                        className="flex items-center justify-between gap-4 rounded-[8px] border px-3 py-2.5"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      >
                        <div>
                          <div className="text-[12.5px] font-medium">Allow app update checks</div>
                          <div
                            className="text-[11.5px]"
                            style={{ color: 'var(--yesson-text-muted)' }}
                          >
                            Check GitHub Releases automatically on startup and allow manual update
                            checks (works in Local-Only mode; turn off for strict air-gapped use).
                          </div>
                        </div>
                        <Switch
                          data-testid="settings-auto-check-updates-toggle"
                          checked={autoCheckUpdates}
                          disabled={appUpdateInstalling}
                          ariaLabel="Allow app update checks"
                          onCheckedChange={(checked) => {
                            void onToggleAutoCheckUpdates(checked);
                          }}
                        />
                      </div>
                    )}

                  {(!appPlatformInfo || appPlatformInfo.platform === 'web') && (
                    <div
                      className="rounded-[8px] border px-3 py-2.5 text-[12px]"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      Web and installed PWA clients automatically receive updates from your
                      self-hosted Yesson server whenever you reload.
                    </div>
                  )}

                  {isLocalOnlyUpdatesSuppressed && (
                    <div
                      data-testid="settings-updates-local-only-notice"
                      className="rounded-[8px] border px-3 py-2.5 text-[12px]"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      {LOCAL_ONLY_UPDATE_DISABLED_REASON} Turn on{' '}
                      <strong>Allow app update checks</strong> above to check GitHub Releases for
                      updates.
                    </div>
                  )}

                  {appUpdateError && (
                    <div
                      data-testid="settings-updates-error"
                      className="rounded-[8px] border px-3 py-2 text-[12px] text-red-600 dark:text-red-400"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      {appUpdateError}
                    </div>
                  )}

                  {appUpdateInfo && !isLocalOnlyUpdatesSuppressed && (
                    <div
                      data-testid="settings-updates-status"
                      className="space-y-3 rounded-[8px] border p-3"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg-subtle)',
                      }}
                    >
                      {appUpdateInfo.updateAvailable ? (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-[12.5px] font-semibold">
                                Yesson v{(appUpdateInfo.latestVersion ?? '').replace(/^v/i, '')} is
                                available
                              </div>
                              <div
                                className="text-[11.5px]"
                                style={{ color: 'var(--yesson-text-muted)' }}
                              >
                                Installed: v{appUpdateInfo.currentVersion.replace(/^v/i, '')}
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
                                <Download size={12} className="mr-1.5" />
                                {appUpdateInstalling ? 'Updating…' : 'Update & Restart'}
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
                                  <ExternalLink size={12} className="mr-1.5" />
                                  Download Update APK
                                </Button>
                              )
                            )}
                          </div>

                          {appUpdateInstalling && (
                            <div className="space-y-1">
                              <div
                                role="progressbar"
                                aria-label="Update download progress"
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
                                    ? `Downloading update (${appUpdateProgress.percent}%)…`
                                    : 'Downloading verified update…')}
                              </div>
                            </div>
                          )}

                          {appUpdateInfo.releaseNotes && (
                            <p
                              className="whitespace-pre-line text-[11.5px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              {appUpdateInfo.releaseNotes}
                            </p>
                          )}

                          {appUpdateInfo.sha256 && (
                            <div
                              className="truncate font-mono text-[10.5px]"
                              style={{ color: 'var(--yesson-text-muted)' }}
                            >
                              SHA-256: {appUpdateInfo.sha256}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="flex items-center gap-2 text-[12px]">
                          <Check size={14} className="text-emerald-600 dark:text-emerald-400" />
                          <span>
                            {appUpdateInfo.disabledReason ??
                              `You are up to date (v${appUpdateInfo.currentVersion.replace(/^v/i, '')}).`}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
