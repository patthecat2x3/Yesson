import type { HealthResponse, MetaResponse } from '@yesson/contracts';
import { Button, Kbd, type ThemePreference } from '@yesson/ui';
import {
  Activity,
  Building2,
  Check,
  Code2,
  Download,
  Globe,
  Monitor,
  Moon,
  Palette,
  Sun,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type ClientPermissionLevel,
  PERMISSION_LEVEL_LABELS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { StartOfWeek, UserPreferences, WorkspaceRecord } from '../types/workspace';
import { NotionImportPanel } from './NotionImportPanel';

export type SettingsTab = 'preferences' | 'workspace' | 'import' | 'developer' | 'status';

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  prefs: UserPreferences;
  onUpdatePrefs: (patch: Partial<UserPreferences>) => void;
  activeWorkspace: WorkspaceRecord;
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

export function SettingsModal({
  open,
  onClose,
  initialTab = 'preferences',
  prefs,
  onUpdatePrefs,
  activeWorkspace,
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
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [wsNameDraft, setWsNameDraft] = useState(activeWorkspace.name);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const timezoneOptions = TIMEZONES.includes(prefs.timezone as (typeof TIMEZONES)[number])
    ? [...TIMEZONES]
    : [prefs.timezone, ...TIMEZONES];

  const themeOptions: ReadonlyArray<{
    id: ThemePreference;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'light', label: 'Light', icon: <Sun size={15} /> },
    { id: 'dark', label: 'Dark', icon: <Moon size={15} /> },
    { id: 'system', label: 'System', icon: <Monitor size={15} /> },
  ];

  return (
    <div
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[540px] w-full max-w-3xl overflow-hidden rounded-xl border"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          boxShadow: 'var(--yesson-shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Settings Nav */}
        <aside
          className="w-48 shrink-0 border-r p-3 space-y-1 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider opacity-55">
            Settings
          </div>
          <button
            type="button"
            data-testid="settings-tab-preferences"
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
              tab === 'preferences' ? 'font-medium' : 'opacity-75 hover:bg-neutral-500/10'
            }`}
            style={{
              backgroundColor: tab === 'preferences' ? 'var(--yesson-bg-active)' : undefined,
            }}
            onClick={() => setTab('preferences')}
          >
            <Palette size={14} />
            Preferences
          </button>
          <button
            type="button"
            data-testid="settings-tab-workspace"
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
              tab === 'workspace' ? 'font-medium' : 'opacity-75 hover:bg-neutral-500/10'
            }`}
            style={{
              backgroundColor: tab === 'workspace' ? 'var(--yesson-bg-active)' : undefined,
            }}
            onClick={() => {
              setWsNameDraft(activeWorkspace.name);
              setTab('workspace');
            }}
          >
            <Building2 size={14} />
            Workspace
          </button>
          <button
            type="button"
            data-testid="settings-tab-import"
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
              tab === 'import' ? 'font-medium' : 'opacity-75 hover:bg-neutral-500/10'
            }`}
            style={{
              backgroundColor: tab === 'import' ? 'var(--yesson-bg-active)' : undefined,
            }}
            onClick={() => setTab('import')}
          >
            <Download size={14} />
            Import
          </button>
          {currentUser && onChangeActorAndPermission && (
            <button
              type="button"
              data-testid="settings-tab-developer"
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
                tab === 'developer' ? 'font-medium' : 'opacity-75 hover:bg-neutral-500/10'
              }`}
              style={{
                backgroundColor: tab === 'developer' ? 'var(--yesson-bg-active)' : undefined,
              }}
              onClick={() => setTab('developer')}
            >
              <Code2 size={14} />
              Developer
            </button>
          )}
          <button
            type="button"
            data-testid="settings-tab-status"
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left cursor-pointer ${
              tab === 'status' ? 'font-medium' : 'opacity-75 hover:bg-neutral-500/10'
            }`}
            style={{
              backgroundColor: tab === 'status' ? 'var(--yesson-bg-active)' : undefined,
            }}
            onClick={() => {
              setTab('status');
              onRefreshStatus();
            }}
          >
            <Activity size={14} />
            Server Status
          </button>
        </aside>

        {/* Right Settings Content */}
        <div className="flex flex-1 flex-col min-w-0">
          <div
            className="flex items-center justify-between border-b px-5 py-3"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            <h2 className="text-sm font-semibold">
              {tab === 'preferences'
                ? 'My Preferences'
                : tab === 'workspace'
                  ? 'Workspace Settings'
                  : tab === 'import'
                    ? 'Import'
                    : tab === 'developer'
                      ? 'Developer · Collaborator Simulator'
                      : 'Server Status'}
            </h2>
            <button
              type="button"
              data-testid="close-settings-modal"
              aria-label="Close settings"
              className="rounded p-1 hover:bg-neutral-500/15 cursor-pointer"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-6 text-xs">
            {tab === 'preferences' && (
              <>
                {/* Appearance */}
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-medium">Appearance</h3>
                      <p className="opacity-65">
                        Choose how Yesson looks on this device. Quick toggle with{' '}
                        <Kbd>Ctrl+Shift+L</Kbd>.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {themeOptions.map((opt) => {
                      const active = prefs.theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`theme-option-${opt.id}`}
                          aria-pressed={active}
                          className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 font-medium transition-colors cursor-pointer ${
                            active
                              ? 'border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'hover:bg-neutral-500/10'
                          }`}
                          style={active ? undefined : { borderColor: 'var(--yesson-border)' }}
                          onClick={() => onUpdatePrefs({ theme: opt.id })}
                        >
                          {opt.icon}
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Language & Region */}
                <section
                  className="space-y-4 border-t pt-5"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="flex items-center gap-2">
                    <Globe size={15} className="opacity-70" />
                    <h3 className="text-sm font-medium">Language &amp; Region</h3>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="space-y-1.5 block">
                      <span className="font-medium block">Language</span>
                      <select
                        data-testid="pref-language"
                        value={prefs.language}
                        onChange={(e) => onUpdatePrefs({ language: e.target.value })}
                        className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg)',
                        }}
                      >
                        {LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.code}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="font-medium block">Time zone</span>
                      <select
                        data-testid="pref-timezone"
                        value={prefs.timezone}
                        onChange={(e) => onUpdatePrefs({ timezone: e.target.value })}
                        className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                        style={{
                          borderColor: 'var(--yesson-border)',
                          backgroundColor: 'var(--yesson-bg)',
                        }}
                      >
                        {timezoneOptions.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="flex items-center justify-between rounded-lg border px-3 py-2.5" style={{ borderColor: 'var(--yesson-border)' }}>
                    <div>
                      <div className="font-medium">Start week on Monday</div>
                      <div className="opacity-65">
                        Applies to calendars, date pickers, and reminders.
                      </div>
                    </div>
                    <select
                      data-testid="pref-start-of-week"
                      value={prefs.startOfWeek}
                      onChange={(e) =>
                        onUpdatePrefs({ startOfWeek: e.target.value as StartOfWeek })
                      }
                      className="rounded-md border px-2 py-1 text-xs outline-none focus:border-blue-500"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg)',
                      }}
                    >
                      <option value="monday">Monday</option>
                      <option value="sunday">Sunday</option>
                    </select>
                  </div>
                </section>
              </>
            )}

            {tab === 'workspace' && (
              <section className="space-y-4">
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
                      className="flex-1 rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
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
                <p className="opacity-65 leading-relaxed">
                  Yesson is self-hosted with zero artificial limits on pages, blocks, history, or workspaces.
                </p>
              </section>
            )}

            {tab === 'import' && <NotionImportPanel workspaceId={activeWorkspace.id} />}

            {tab === 'developer' && currentUser && onChangeActorAndPermission && (
              <section className="space-y-4" data-testid="settings-developer-panel">
                <div>
                  <h3 className="text-sm font-medium">Active Collaborator &amp; Permission Level</h3>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
                    Simulate different collaborator roles and ACL permission levels locally. Current:{' '}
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
                          backgroundColor: selected
                            ? 'var(--yesson-accent-subtle, rgba(35, 131, 226, 0.14))'
                            : undefined,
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

            {tab === 'status' && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="opacity-70">Contracts, Storage &amp; Server Health Round-Trip</p>
                  <Button variant="secondary" onClick={onRefreshStatus} disabled={statusLoading}>
                    {statusLoading ? 'Checking…' : 'Refresh'}
                  </Button>
                </div>

                {statusError && (
                  <p className="rounded-md bg-red-500/10 px-3 py-2 text-red-600 dark:text-red-400" role="alert">
                    {statusError}
                  </p>
                )}

                {health && (
                  <dl className="grid grid-cols-2 gap-3 rounded-lg border p-4" style={{ borderColor: 'var(--yesson-border)' }}>
                    <div>
                      <dt className="opacity-60">Status</dt>
                      <dd className="font-mono font-medium">{health.status}</dd>
                    </div>
                    <div>
                      <dt className="opacity-60">Version</dt>
                      <dd className="font-mono">{health.version}</dd>
                    </div>
                    <div>
                      <dt className="opacity-60">PostgreSQL</dt>
                      <dd className="font-mono">{health.checks.postgres}</dd>
                    </div>
                    <div>
                      <dt className="opacity-60">Valkey</dt>
                      <dd className="font-mono">{health.checks.valkey}</dd>
                    </div>
                    <div>
                      <dt className="opacity-60">Storage</dt>
                      <dd className="font-mono">
                        {health.checks.storage} ({meta?.storage_driver ?? 'local-fs'})
                      </dd>
                    </div>
                    <div>
                      <dt className="opacity-60">API Version</dt>
                      <dd className="font-mono">{meta?.api_version ?? '—'}</dd>
                    </div>
                  </dl>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
