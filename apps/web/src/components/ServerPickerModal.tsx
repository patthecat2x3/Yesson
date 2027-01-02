import { createUuidV7 } from '@yesson/contracts';
import { Button, Dialog } from '@yesson/ui';
import { CheckCircle2, Loader2, Plus, Server, Trash2, WifiOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type DesktopConfig,
  type ServerProbeResult,
  desktopTestServer,
} from '../lib/desktop-bridge';
import { useI18n } from '../lib/i18n/I18nProvider';
import { type ServerProfile, normalizeServerUrl, normalizeWsUrl } from '../lib/server-config';

export interface ServerPickerModalProps {
  open: boolean;
  isFirstLaunch: boolean;
  config: DesktopConfig;
  onClose: () => void;
  onApplyServer: (nextConfig: DesktopConfig) => Promise<void> | void;
  onOpenHostingPortal?: () => void;
}

export function ServerPickerModal({
  open,
  isFirstLaunch,
  config,
  onClose,
  onApplyServer,
  onOpenHostingPortal,
}: ServerPickerModalProps) {
  const { t, tSource } = useI18n();
  const [nameInput, setNameInput] = useState('');
  const [urlInput, setUrlInput] = useState(config.activeServerUrl ?? 'http://127.0.0.1:3001');
  const [wsInput, setWsInput] = useState(config.activeWsUrl ?? '');
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ServerProbeResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setUrlInput(config.activeServerUrl ?? 'http://127.0.0.1:3001');
    setWsInput(config.activeWsUrl ?? '');
    setNameInput('');
    setProbe(null);
    setFormError(null);
  }, [open, config.activeServerUrl, config.activeWsUrl]);

  const handleTest = async () => {
    setFormError(null);
    setProbing(true);
    try {
      const result = await desktopTestServer(urlInput);
      setProbe(result);
    } finally {
      setProbing(false);
    }
  };

  const handleSaveAndConnect = async () => {
    setFormError(null);
    let normalizedUrl: string;
    let normalizedWs: string | null;
    try {
      normalizedUrl = normalizeServerUrl(urlInput);
      normalizedWs = normalizeWsUrl(wsInput);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('startup.invalidServerUrl'));
      return;
    }

    setSaving(true);
    try {
      const parsedHost = new URL(normalizedUrl).host;
      const profileName = nameInput.trim() || parsedHost;
      const now = new Date().toISOString();
      const existing = config.profiles.find((p) => p.url === normalizedUrl);
      const nextProfiles: ServerProfile[] = existing
        ? config.profiles.map((p) =>
            p.url === normalizedUrl
              ? {
                  ...p,
                  name: nameInput.trim() || p.name,
                  wsUrl: normalizedWs,
                  lastConnectedAt: now,
                }
              : p,
          )
        : [
            {
              id: createUuidV7(),
              name: profileName,
              url: normalizedUrl,
              wsUrl: normalizedWs,
              lastConnectedAt: now,
            },
            ...config.profiles,
          ];

      await onApplyServer({
        ...config,
        activeServerUrl: normalizedUrl,
        activeWsUrl: normalizedWs,
        profiles: nextProfiles,
        onboardingCompleted: true,
      });
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : t('startup.failedToSaveServerConfiguration'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSwitchProfile = async (profile: ServerProfile) => {
    setSaving(true);
    setFormError(null);
    try {
      const now = new Date().toISOString();
      const nextProfiles = config.profiles.map((p) =>
        p.id === profile.id ? { ...p, lastConnectedAt: now } : p,
      );
      await onApplyServer({
        ...config,
        activeServerUrl: profile.url,
        activeWsUrl: profile.wsUrl ?? null,
        profiles: nextProfiles,
        onboardingCompleted: true,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveProfile = async (profileId: string) => {
    const target = config.profiles.find((p) => p.id === profileId);
    const nextProfiles = config.profiles.filter((p) => p.id !== profileId);
    const removingActive = target && target.url === config.activeServerUrl;
    await onApplyServer({
      ...config,
      activeServerUrl: removingActive ? null : config.activeServerUrl,
      activeWsUrl: removingActive ? null : config.activeWsUrl,
      profiles: nextProfiles,
    });
  };

  const handleContinueLocal = async () => {
    setSaving(true);
    try {
      await onApplyServer({
        ...config,
        activeServerUrl: null,
        activeWsUrl: null,
        onboardingCompleted: true,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isFirstLaunch) onClose();
      }}
      title={t('startup.connectToSelfHostedYessonServer')}
      dismissOnBackdrop={!isFirstLaunch}
      dismissOnEscape={!isFirstLaunch}
      data-testid="server-picker-modal"
      className="w-full max-w-lg p-5"
    >
      {/* Header */}
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px]"
            style={{ backgroundColor: 'var(--yesson-bg-subtle)' }}
          >
            <Server size={17} className="opacity-80" />
          </div>
          <div>
            <h2 className="text-[15px] font-semibold">
              {isFirstLaunch ? t('startup.connectYourServer') : t('startup.switchServer')}
            </h2>
            <p className="text-[12.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('startup.connectToAnyLocalLanNas')}
            </p>
          </div>
        </div>
        {!isFirstLaunch && (
          <button
            type="button"
            aria-label={t('startup.closeServerPicker')}
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-65 hover:opacity-100 yesson-hover cursor-pointer"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {/* Saved Profiles */}
      {config.profiles.length > 0 && (
        <div className="mb-4">
          <div
            className="mb-1.5 text-[11.5px] font-medium"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('startup.savedInstances')}
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {config.profiles.map((profile) => {
              const isActive = profile.url === config.activeServerUrl;
              return (
                <div
                  key={profile.id}
                  className="flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-[12.5px]"
                  style={{
                    backgroundColor: isActive
                      ? 'var(--yesson-accent-subtle)'
                      : 'var(--yesson-bg-subtle)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{profile.name}</div>
                    <div
                      className="truncate text-[11.5px]"
                      style={{ color: 'var(--yesson-text-muted)' }}
                    >
                      {profile.url}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant={isActive ? 'ghost' : 'secondary'}
                      size="sm"
                      disabled={saving || isActive}
                      onClick={() => void handleSwitchProfile(profile)}
                    >
                      {isActive ? t('startup.active') : t('common.connect')}
                    </Button>
                    <button
                      type="button"
                      aria-label={t('common.removeName', { name: profile.name })}
                      onClick={() => void handleRemoveProfile(profile.id)}
                      className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-60 hover:opacity-100 yesson-hover cursor-pointer"
                      style={{ color: 'var(--yesson-danger)' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* New / Edit Server Form */}
      <div className="space-y-3">
        <div>
          <label htmlFor="yesson-server-url" className="mb-1 block text-[12px] font-medium">
            {t('hosting.serverUrl')}
          </label>
          <div className="flex gap-2">
            <div
              className="yesson-input-shell flex h-9 flex-1 items-center rounded-[7px] border px-2.5"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <input
                id="yesson-server-url"
                data-testid="server-picker-url-input"
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  setProbe(null);
                  setFormError(null);
                }}
                placeholder={t('startup.http1270013001')}
                className="w-full bg-transparent text-[13px] outline-none placeholder:opacity-45"
                style={{ color: 'var(--yesson-text)' }}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="md"
              data-testid="server-picker-test-btn"
              disabled={probing || !urlInput.trim()}
              onClick={() => void handleTest()}
              className="h-9"
            >
              {probing ? <Loader2 size={13} className="animate-spin" /> : null}
              {t('startup.test')}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="yesson-server-name" className="mb-1 block text-[12px] font-medium">
              {t('hosting.label')} <span className="opacity-55">{t('common.optional')}</span>
            </label>
            <div
              className="yesson-input-shell flex h-8 items-center rounded-[7px] border px-2.5"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <input
                id="yesson-server-name"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={t('startup.homeNasVps')}
                className="w-full bg-transparent text-[12.5px] outline-none placeholder:opacity-45"
                style={{ color: 'var(--yesson-text)' }}
              />
            </div>
          </div>
          <div>
            <label htmlFor="yesson-server-ws" className="mb-1 block text-[12px] font-medium">
              {t('startup.webSocketUrl')} <span className="opacity-55">{t('common.optional')}</span>
            </label>
            <div
              className="yesson-input-shell flex h-8 items-center rounded-[7px] border px-2.5"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <input
                id="yesson-server-ws"
                type="text"
                value={wsInput}
                onChange={(e) => setWsInput(e.target.value)}
                placeholder={t('startup.autoDerived')}
                className="w-full bg-transparent text-[12.5px] outline-none placeholder:opacity-45"
                style={{ color: 'var(--yesson-text)' }}
              />
            </div>
          </div>
        </div>

        {/* Live Probe Result */}
        {probe && (
          <div
            data-testid="server-picker-probe-result"
            className="flex items-start gap-2 rounded-[8px] px-3 py-2 text-[12px]"
            style={{
              backgroundColor: probe.ok
                ? 'var(--yesson-status-ok-bg)'
                : 'var(--yesson-status-critical-bg)',
              color: probe.ok ? undefined : 'var(--yesson-status-critical-fg)',
            }}
          >
            {probe.ok ? (
              <CheckCircle2
                size={14}
                className="mt-0.5 shrink-0"
                style={{ color: 'var(--yesson-status-ok-fg)' }}
              />
            ) : (
              <WifiOff size={14} className="mt-0.5 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              {probe.ok ? (
                <div>
                  <span className="font-medium">{t('startup.reachable')}</span> ({probe.latencyMs}{' '}
                  ms)
                  {probe.version ? ` · v${probe.version}` : ''}
                  {probe.healthStatus ? ` · ${probe.healthStatus}` : ''}
                </div>
              ) : (
                <div>{probe.error ? tSource(probe.error) : t('startup.couldNotReachServer')}</div>
              )}
            </div>
          </div>
        )}

        {formError && (
          <div
            className="rounded-[7px] px-3 py-2 text-[12px]"
            style={{
              backgroundColor: 'var(--yesson-status-critical-bg)',
              color: 'var(--yesson-status-critical-fg)',
            }}
          >
            {tSource(formError)}
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div
        className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3.5"
        style={{ borderColor: 'var(--yesson-border-subtle)' }}
      >
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="server-picker-local-btn"
            disabled={saving}
            onClick={() => void handleContinueLocal()}
          >
            {t('startup.localMode')}
          </Button>
          {onOpenHostingPortal && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="server-picker-hosting-portal-btn"
              onClick={() => {
                onClose();
                onOpenHostingPortal();
              }}
            >
              {t('startup.hostingGuide')}
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!isFirstLaunch && (
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            size="sm"
            data-testid="server-picker-save-btn"
            disabled={saving || !urlInput.trim()}
            onClick={() => void handleSaveAndConnect()}
          >
            <Plus size={14} />
            {t('startup.saveAndConnect')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
