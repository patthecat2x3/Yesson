import type { HostNetworkDiagnosticsResponse, LanTlsPath } from '@yesson/contracts';
import { AdvancedDisclosure, Button, Checkbox, HelpTip } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Lock,
  Play,
  QrCode,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Square,
  Terminal,
  Wifi,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import {
  type DesktopHostLogEntry,
  type DesktopHostStatusSnapshot,
  hostGetLogs,
  hostRestart,
  hostStart,
  hostStop,
  hostSwitchBindMode,
} from '../../lib/desktop-bridge';
import {
  buildFirewallChecklist,
  buildLanConnectUrls,
  buildLanHttpsGuide,
  renderLanQrSvg,
} from '../../lib/hosting';

export interface LocalLanHostPanelProps {
  isDesktop: boolean;
  networkDiagnostics: HostNetworkDiagnosticsResponse | null;
  desktopHostStatus: DesktopHostStatusSnapshot | null;
  onDesktopStatusChanged?: (snapshot: DesktopHostStatusSnapshot) => void;
  onNotify: (message: string) => void;
}

const LAN_TLS_TABS: ReadonlyArray<{ id: LanTlsPath; label: string }> = [
  { id: 'caddy_local_ca', label: 'Caddy Local CA' },
  { id: 'custom_tls_cert', label: 'Custom TLS Cert' },
  { id: 'tailscale_wireguard', label: 'Tailscale / WireGuard' },
];

export function LocalLanHostPanel({
  isDesktop,
  networkDiagnostics,
  desktopHostStatus,
  onDesktopStatusChanged,
  onNotify,
}: LocalLanHostPanelProps) {
  const idPrefix = useId();
  const [selectedTlsPath, setSelectedTlsPath] = useState<LanTlsPath>('caddy_local_ca');
  const [lanHostname, setLanHostname] = useState('yesson.local');
  const [manualLanIp, setManualLanIp] = useState('');
  const [customCertPath, setCustomCertPath] = useState('/etc/caddy/certs/server.crt');
  const [customKeyPath, setCustomKeyPath] = useState('/etc/caddy/certs/server.key');
  const [checkedFirewallIds, setCheckedFirewallIds] = useState<Record<string, boolean>>({});
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleNotice, setLifecycleNotice] = useState<string | null>(null);
  const [webSimRunning, setWebSimRunning] = useState<boolean>(() =>
    Boolean(networkDiagnostics && !networkDiagnostics.is_loopback_bind),
  );
  const [desktopLogs, setDesktopLogs] = useState<DesktopHostLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const detectedLanIps = useMemo(() => {
    const out: string[] = [];
    if (desktopHostStatus?.lanStatus.lanIpv4Addresses.length) {
      for (const ip of desktopHostStatus.lanStatus.lanIpv4Addresses) {
        if (!out.includes(ip)) out.push(ip);
      }
    }
    if (networkDiagnostics?.lan_addresses.length) {
      for (const entry of networkDiagnostics.lan_addresses) {
        if (entry.family === 'IPv4' && !out.includes(entry.address)) {
          out.push(entry.address);
        }
      }
    }
    if (manualLanIp.trim() && !out.includes(manualLanIp.trim())) {
      out.unshift(manualLanIp.trim());
    }
    if (out.length === 0) {
      out.push('192.168.1.42');
    }
    return out;
  }, [desktopHostStatus, networkDiagnostics, manualLanIp]);

  const effectivePort =
    desktopHostStatus?.ports.serverPort ?? networkDiagnostics?.bind_port ?? 3001;

  const isRunning = desktopHostStatus
    ? desktopHostStatus.state === 'running' || desktopHostStatus.state === 'starting'
    : webSimRunning || Boolean(networkDiagnostics && !networkDiagnostics.is_loopback_bind);

  const connectUrls = useMemo(
    () =>
      buildLanConnectUrls({
        lanIps: detectedLanIps,
        port: effectivePort,
        tlsPath: selectedTlsPath,
        publicHttpsUrl: networkDiagnostics?.auth_base_url?.startsWith('https://')
          ? networkDiagnostics.auth_base_url
          : null,
      }),
    [detectedLanIps, effectivePort, selectedTlsPath, networkDiagnostics?.auth_base_url],
  );

  const primaryConnectUrl = connectUrls[0] ?? `https://${detectedLanIps[0]}`;
  const qrSvg = useMemo(() => renderLanQrSvg(primaryConnectUrl), [primaryConnectUrl]);

  const firewallItems = useMemo(() => buildFirewallChecklist(effectivePort, 443), [effectivePort]);
  const completedFirewallCount = firewallItems.filter((item) => checkedFirewallIds[item.id]).length;

  const httpsGuide = useMemo(
    () =>
      buildLanHttpsGuide(selectedTlsPath, {
        lanIp: detectedLanIps[0] ?? '192.168.1.42',
        domain: lanHostname,
        port: effectivePort,
        certPath: customCertPath,
        keyPath: customKeyPath,
      }),
    [selectedTlsPath, detectedLanIps, lanHostname, effectivePort, customCertPath, customKeyPath],
  );

  const pwaReady = desktopHostStatus
    ? desktopHostStatus.lanStatus.pwaAndWebauthnReady
    : (networkDiagnostics?.pwa_and_webauthn_ready ?? selectedTlsPath !== undefined);

  const handleToggleHost = async (action: 'start' | 'stop' | 'restart') => {
    setLifecycleBusy(true);
    setLifecycleNotice(null);
    try {
      if (isDesktop) {
        if (action === 'start') {
          await hostSwitchBindMode({
            bindMode: 'lan',
            requireAuth: true,
            lanTlsMode: selectedTlsPath,
            ...(selectedTlsPath === 'custom_tls_cert'
              ? { customTlsCertPath: customCertPath, customTlsKeyPath: customKeyPath }
              : {}),
            restartIfRunning: false,
          });
          const snap = await hostStart();
          if (snap) onDesktopStatusChanged?.(snap);
          setLifecycleNotice('Local network host started with account sign-in required.');
        } else if (action === 'stop') {
          const snap = await hostStop();
          if (snap) onDesktopStatusChanged?.(snap);
          setLifecycleNotice('Local LAN host stopped cleanly.');
        } else {
          const snap = await hostRestart();
          if (snap) onDesktopStatusChanged?.(snap);
          setLifecycleNotice('Local LAN host restarted.');
        }
      } else {
        if (action === 'start') {
          setWebSimRunning(true);
          setLifecycleNotice(
            'Local network mode ready. In the desktop app, this button starts and stops the bundled local database and server for your private network with sign-in required.',
          );
        } else if (action === 'stop') {
          setWebSimRunning(false);
          setLifecycleNotice(
            'LAN exposure paused in local host view. Use Tauri Desktop or "docker compose stop" on remote servers to halt the process.',
          );
        } else {
          setWebSimRunning(true);
          setLifecycleNotice('LAN host configuration refreshed.');
        }
      }
      onNotify(`LAN host ${action} completed`);
    } catch (err) {
      setLifecycleNotice(err instanceof Error ? err.message : `Failed to ${action} LAN host`);
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleLoadDesktopLogs = async () => {
    if (!isDesktop) return;
    setLogsLoading(true);
    try {
      const entries = await hostGetLogs({ limit: 40 });
      setDesktopLogs(entries);
    } finally {
      setLogsLoading(false);
    }
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify(`${label} copied`);
    } catch {
      onNotify(`Unable to copy ${label}`);
    }
  };

  return (
    <div data-testid="hosting-mode-lan-panel" className="space-y-5">
      {/* Start / Stop Lifecycle Card */}
      <section
        className="rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Wifi size={18} aria-hidden="true" />
              <h2 className="text-base font-semibold">Local / LAN Host</h2>
              <span
                data-testid="lan-host-running-badge"
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text)',
                }}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: isRunning ? '#16a34a' : '#737373' }}
                  aria-hidden="true"
                />
                {isRunning ? 'LAN Host Running' : 'LAN Host Stopped'}
              </span>
            </div>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              Share Yesson from this computer to phones, tablets, and laptops on your private home
              or office network. Account sign-in is always required.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRunning ? (
              <Button
                type="button"
                variant="primary"
                data-testid="lan-host-start-btn"
                disabled={lifecycleBusy}
                onClick={() => void handleToggleHost('start')}
              >
                <Play size={14} className="mr-1.5" aria-hidden="true" />
                Start LAN Host
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="lan-host-restart-btn"
                  disabled={lifecycleBusy}
                  onClick={() => void handleToggleHost('restart')}
                >
                  <RotateCw size={14} className="mr-1.5" aria-hidden="true" />
                  Restart
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="lan-host-stop-btn"
                  disabled={lifecycleBusy}
                  onClick={() => void handleToggleHost('stop')}
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-danger)',
                    color: 'var(--yesson-danger)',
                  }}
                >
                  <Square size={13} className="mr-1.5" aria-hidden="true" />
                  Stop LAN Host
                </Button>
              </>
            )}
          </div>
        </div>

        {/* MS-14 Auth & HTTPS Posture Banner */}
        <div
          className="mt-4 flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Lock size={13} aria-hidden="true" />
            <span>Sign-in required for all network devices</span>
          </span>
          <span aria-hidden="true">·</span>
          <span data-testid="lan-pwa-readiness-status" className="inline-flex items-center gap-1.5">
            {pwaReady ? (
              <CheckCircle2 size={13} aria-hidden="true" />
            ) : (
              <ShieldAlert size={13} aria-hidden="true" />
            )}
            {pwaReady
              ? 'HTTPS / Secure Context ready for Mobile PWA & Passkeys'
              : 'Plain HTTP detected — configure HTTPS-on-LAN below for Mobile PWA & Passkeys'}
          </span>
        </div>

        {lifecycleNotice && (
          <div
            data-testid="lan-lifecycle-notice"
            role="status"
            className="mt-3 rounded-md border px-3 py-2 text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text)',
            }}
          >
            {lifecycleNotice}
          </div>
        )}
      </section>

      {/* LAN IP + Scannable QR Code + Firewall Checklist */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* LAN IP & QR Code Card */}
        <section
          className="rounded-lg border p-5 space-y-4"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center gap-2">
            <QrCode size={16} aria-hidden="true" />
            <h3 className="text-sm font-semibold">LAN IP &amp; Scannable QR Code</h3>
          </div>

          <div className="flex flex-col items-start gap-4 sm:flex-row">
            <div
              data-testid="lan-qr-code-container"
              className="shrink-0 rounded-lg border p-2.5"
              style={{ borderColor: 'var(--yesson-border)', backgroundColor: '#ffffff' }}
            >
              {qrSvg ? (
                <div data-testid="lan-qr-svg" dangerouslySetInnerHTML={{ __html: qrSvg }} />
              ) : (
                <div
                  className="flex h-[184px] w-[184px] items-center justify-center text-xs"
                  style={{ color: '#37352f' }}
                >
                  Enter a valid LAN URL
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <p className="text-xs font-medium">Primary LAN Connect URL</p>
                <div className="mt-1 flex items-center gap-2">
                  <code
                    data-testid="lan-primary-url"
                    className="block min-w-0 flex-1 truncate rounded border px-2.5 py-1.5 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--yesson-bg-subtle)',
                      borderColor: 'var(--yesson-border)',
                    }}
                  >
                    {primaryConnectUrl}
                  </code>
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="lan-copy-url-btn"
                    onClick={() => void handleCopy(primaryConnectUrl, 'LAN URL')}
                  >
                    <Copy size={13} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
                  Detected LAN Addresses
                </p>
                <ul data-testid="lan-ip-list" className="mt-1 space-y-1">
                  {detectedLanIps.map((ip) => (
                    <li key={ip} className="text-xs font-mono">
                      {ip}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <AdvancedDisclosure label="Custom IP or hostname override">
            <div>
              <label
                htmlFor={`${idPrefix}-manual-lan-ip`}
                className="mb-1 block text-xs font-medium"
              >
                Override LAN IP / Hostname (Optional)
              </label>
              <input
                id={`${idPrefix}-manual-lan-ip`}
                data-testid="lan-manual-ip-input"
                type="text"
                value={manualLanIp}
                onChange={(e) => setManualLanIp(e.target.value)}
                placeholder="e.g. 192.168.1.42"
                className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </AdvancedDisclosure>
        </section>

        {/* Firewall Prompt Checklist */}
        <section
          data-testid="lan-firewall-checklist"
          className="rounded-lg border p-5 space-y-3"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Firewall Prompt Checklist</h3>
            <span
              data-testid="lan-firewall-progress"
              className="rounded-full border px-2 py-0.5 text-xs font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {completedFirewallCount} / {firewallItems.length} verified
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <span>Allow inbound connections on private networks only.</span>
            <HelpTip
              content="Keep Public Wi-Fi blocked in your firewall so unknown devices on shared networks cannot reach your server."
              ariaLabel="About private network firewall rules"
            />
          </div>

          <div className="space-y-2.5">
            {firewallItems.map((item) => {
              const checked = Boolean(checkedFirewallIds[item.id]);
              return (
                <div
                  key={item.id}
                  data-testid={`firewall-item-${item.id}`}
                  className="rounded-md border p-3 space-y-2"
                  style={{
                    backgroundColor: 'var(--yesson-bg-subtle)',
                    borderColor: 'var(--yesson-border)',
                  }}
                >
                  <Checkbox
                    data-testid={`firewall-checkbox-${item.id}`}
                    checked={checked}
                    onCheckedChange={(next) =>
                      setCheckedFirewallIds((prev) => ({
                        ...prev,
                        [item.id]: next,
                      }))
                    }
                    label={
                      <span className="text-xs font-semibold">
                        [{item.os}] {item.title}
                      </span>
                    }
                    description={item.description}
                  />
                  <div className="flex items-start gap-2 pl-6">
                    <code
                      className="block min-w-0 flex-1 overflow-x-auto break-all rounded border px-2 py-1 text-[11px] font-mono"
                      style={{
                        backgroundColor: 'var(--yesson-bg)',
                        borderColor: 'var(--yesson-border)',
                      }}
                    >
                      {item.command}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopy(item.command, `${item.os} firewall rule`)}
                      aria-label={`Copy ${item.os} firewall command`}
                      className="shrink-0 rounded border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      Copy
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Guided HTTPS-on-LAN Setup (ADR-0009) */}
      <section
        data-testid="lan-https-guide-section"
        className="rounded-lg border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Guided HTTPS-on-LAN Setup</h3>
            <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              Mobile PWAs (Service Worker offline boot), WebAuthn Passkeys, and Secure cookies
              require an HTTPS origin on LAN devices. Choose one of the three supported paths:
            </p>
          </div>
        </div>

        {/* 3 Path Selector */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="HTTPS on LAN methods">
          {LAN_TLS_TABS.map((tab) => {
            const active = selectedTlsPath === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`lan-tls-tab-${tab.id}`}
                onClick={() => setSelectedTlsPath(tab.id)}
                className="rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--yesson-accent-bg)' : 'var(--yesson-bg)',
                  color: active ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                  borderColor: active ? 'var(--yesson-accent-bg)' : 'var(--yesson-border)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Optional Parameters */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${idPrefix}-lan-domain`} className="mb-1 block text-xs font-medium">
              LAN Hostname
            </label>
            <input
              id={`${idPrefix}-lan-domain`}
              data-testid="lan-hostname-input"
              type="text"
              value={lanHostname}
              onChange={(e) => setLanHostname(e.target.value)}
              className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          {selectedTlsPath === 'custom_tls_cert' && (
            <>
              <div>
                <label htmlFor={`${idPrefix}-cert-path`} className="mb-1 block text-xs font-medium">
                  TLS Certificate Path (<code>.crt</code> / <code>.pem</code>)
                </label>
                <input
                  id={`${idPrefix}-cert-path`}
                  data-testid="lan-custom-cert-input"
                  type="text"
                  value={customCertPath}
                  onChange={(e) => setCustomCertPath(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
              <div>
                <label htmlFor={`${idPrefix}-key-path`} className="mb-1 block text-xs font-medium">
                  TLS Private Key Path (<code>.key</code>)
                </label>
                <input
                  id={`${idPrefix}-key-path`}
                  data-testid="lan-custom-key-input"
                  type="text"
                  value={customKeyPath}
                  onChange={(e) => setCustomKeyPath(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </>
          )}
        </div>

        {/* Active Guide Content */}
        <div
          data-testid={`lan-tls-guide-${httpsGuide.id}`}
          className="rounded-md border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">{httpsGuide.title}</h4>
            <span
              className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              {httpsGuide.badge}
            </span>
          </div>
          <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
            {httpsGuide.summary}
          </p>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs">
            {httpsGuide.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>

          <div
            className="rounded-md border p-3"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div className="mb-1.5 flex items-center justify-between">
              <span
                className="text-[11px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {httpsGuide.snippetLabel}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy(httpsGuide.snippet, httpsGuide.snippetLabel)}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
              >
                <Copy size={11} aria-hidden="true" />
                Copy
              </button>
            </div>
            <pre className="overflow-x-auto text-[11.5px] font-mono whitespace-pre-wrap">
              {httpsGuide.snippet}
            </pre>
          </div>
        </div>

        {/* Optional Tauri Desktop Structured Log Tail */}
        {isDesktop && (
          <AdvancedDisclosure label="Host process logs">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <Terminal size={13} aria-hidden="true" />
                  Recent server logs (secrets automatically hidden)
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={logsLoading}
                  onClick={() => void handleLoadDesktopLogs()}
                >
                  <RefreshCw
                    size={12}
                    className={logsLoading ? 'animate-spin' : ''}
                    aria-hidden="true"
                  />
                  Refresh logs
                </Button>
              </div>
              {desktopLogs.length > 0 && (
                <div
                  className="max-h-48 overflow-y-auto rounded-md border p-2.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                  }}
                >
                  {desktopLogs.map((entry) => (
                    <div key={entry.seq} className="leading-relaxed">
                      [{entry.component}:{entry.level}] {entry.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </AdvancedDisclosure>
        )}

        {networkDiagnostics?.tls_status === 'insecure_lan_http' && (
          <div
            className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              borderColor: 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-danger)',
            }}
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Your local server is currently using unencrypted HTTP. Enable one of the HTTPS options
              above before connecting mobile devices.
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
