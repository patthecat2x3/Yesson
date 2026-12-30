import { createUuidV7 } from '@yesson/contracts';
import { CheckCircle2, Loader2, Plus, Server, Trash2, WifiOff, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type DesktopConfig,
  type ServerProbeResult,
  desktopTestServer,
} from '../lib/desktop-bridge';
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

  if (!open) return null;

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
      setFormError(err instanceof Error ? err.message : 'Invalid server URL');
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
      setFormError(err instanceof Error ? err.message : 'Failed to save server configuration');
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
    <div
      data-testid="server-picker-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Connect to Self-Hosted Yesson Server"
      className="fixed inset-0 z-[var(--yesson-z-modal,65)] flex items-center justify-center bg-black/45 p-4"
      onClick={() => {
        if (!isFirstLaunch) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-[12px] border p-5 shadow-2xl"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-[8px] border"
              style={{
                backgroundColor: 'var(--yesson-bg-sidebar)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <Server size={18} />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">
                {isFirstLaunch ? 'Connect Your Yesson Server' : 'Switch Yesson Server'}
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Connect to any self-hosted local, LAN/NAS, or VPS instance. Zero cloud lock-in.
              </p>
            </div>
          </div>
          {!isFirstLaunch && (
            <button
              type="button"
              aria-label="Close server picker"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Saved Profiles */}
        {config.profiles.length > 0 && (
          <div className="mb-4">
            <div
              className="mb-1.5 text-[11px] font-medium uppercase tracking-wide"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Saved Instances
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {config.profiles.map((profile) => {
                const isActive = profile.url === config.activeServerUrl;
                return (
                  <div
                    key={profile.id}
                    className="flex items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2 text-[12.5px]"
                    style={{
                      borderColor: isActive ? '#2383e2' : 'var(--yesson-border)',
                      backgroundColor: isActive ? 'rgba(35, 131, 226, 0.08)' : 'transparent',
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
                      <button
                        type="button"
                        disabled={saving || isActive}
                        onClick={() => void handleSwitchProfile(profile)}
                        className="rounded-[6px] border px-2 py-1 text-[11.5px] font-medium yesson-hover disabled:opacity-50 cursor-pointer"
                        style={{ borderColor: 'var(--yesson-border)' }}
                      >
                        {isActive ? 'Active' : 'Connect'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${profile.name}`}
                        onClick={() => void handleRemoveProfile(profile.id)}
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] opacity-65 hover:text-red-500 hover:opacity-100 yesson-hover cursor-pointer"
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
              Self-Hosted Server URL
            </label>
            <div className="flex gap-2">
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
                placeholder="http://127.0.0.1:3001 or https://yesson.my-nas.local"
                className="h-9 flex-1 rounded-[7px] border bg-transparent px-2.5 text-[13px] outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
              <button
                type="button"
                data-testid="server-picker-test-btn"
                disabled={probing || !urlInput.trim()}
                onClick={() => void handleTest()}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-[7px] border px-3 text-[12.5px] font-medium yesson-hover disabled:opacity-50 cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                {probing ? <Loader2 size={13} className="animate-spin" /> : null}
                Test Connection
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="yesson-server-name" className="mb-1 block text-[12px] font-medium">
                Instance Label <span className="opacity-55">(optional)</span>
              </label>
              <input
                id="yesson-server-name"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Home NAS, Local Dev, VPS..."
                className="h-8 w-full rounded-[7px] border bg-transparent px-2.5 text-[12.5px] outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
            <div>
              <label htmlFor="yesson-server-ws" className="mb-1 block text-[12px] font-medium">
                Realtime WS URL <span className="opacity-55">(optional)</span>
              </label>
              <input
                id="yesson-server-ws"
                type="text"
                value={wsInput}
                onChange={(e) => setWsInput(e.target.value)}
                placeholder="Auto-derived (ws://...)"
                className="h-8 w-full rounded-[7px] border bg-transparent px-2.5 text-[12.5px] outline-none focus:border-[#2383e2]"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </div>
          </div>

          {/* Live Probe Result */}
          {probe && (
            <div
              data-testid="server-picker-probe-result"
              className="flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[12px]"
              style={{
                borderColor: probe.ok ? 'rgba(34, 197, 94, 0.45)' : 'rgba(239, 68, 68, 0.45)',
                backgroundColor: probe.ok ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.08)',
              }}
            >
              {probe.ok ? (
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-500" />
              ) : (
                <WifiOff size={15} className="mt-0.5 shrink-0 text-red-500" />
              )}
              <div className="min-w-0 flex-1">
                {probe.ok ? (
                  <div>
                    <span className="font-medium">Reachable</span> ({probe.latencyMs} ms)
                    {probe.version ? ` · v${probe.version}` : ''}
                    {probe.healthStatus ? ` · health: ${probe.healthStatus}` : ''}
                  </div>
                ) : (
                  <div className="text-red-500">{probe.error ?? 'Could not reach server'}</div>
                )}
              </div>
            </div>
          )}

          {formError && (
            <div className="rounded-[7px] bg-red-500/10 px-3 py-2 text-[12px] text-red-500">
              {formError}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className="mt-5 flex items-center justify-between gap-2 border-t pt-3.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="server-picker-local-btn"
              disabled={saving}
              onClick={() => void handleContinueLocal()}
              className="rounded-[7px] px-3 py-1.5 text-[12.5px] opacity-80 hover:opacity-100 yesson-hover cursor-pointer"
            >
              Continue in Local Mode
            </button>
            {onOpenHostingPortal && (
              <button
                type="button"
                data-testid="server-picker-hosting-portal-btn"
                onClick={() => {
                  onClose();
                  onOpenHostingPortal();
                }}
                className="rounded-[7px] border px-3 py-1.5 text-[12.5px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                Hosting Portal
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isFirstLaunch && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-[7px] border px-3 py-1.5 text-[12.5px] yesson-hover cursor-pointer"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              data-testid="server-picker-save-btn"
              disabled={saving || !urlInput.trim()}
              onClick={() => void handleSaveAndConnect()}
              className="flex items-center gap-1.5 rounded-[7px] bg-[#2383e2] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#1a73cc] disabled:opacity-50 cursor-pointer"
            >
              <Plus size={14} />
              Save &amp; Connect
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
