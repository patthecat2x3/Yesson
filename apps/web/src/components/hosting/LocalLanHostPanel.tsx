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
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export interface LocalLanHostPanelProps {
  isDesktop: boolean;
  networkDiagnostics: HostNetworkDiagnosticsResponse | null;
  desktopHostStatus: DesktopHostStatusSnapshot | null;
  onDesktopStatusChanged?: (snapshot: DesktopHostStatusSnapshot) => void;
  onNotify: (message: string) => void;
}

const LAN_ACTION_LABELS = {
  start: { done: 'hosting.lanHostStarted', failed: 'hosting.failedToStartLanHost' },
  stop: { done: 'hosting.lanHostStoppedNotice', failed: 'hosting.failedToStopLanHost' },
  restart: { done: 'hosting.lanHostRestarted', failed: 'hosting.failedToRestartLanHost' },
} as const;

const LAN_TLS_TABS: ReadonlyArray<{ id: LanTlsPath; label: MessageKey }> = [
  { id: 'caddy_local_ca', label: 'hosting.caddyLocalCa' },
  { id: 'custom_tls_cert', label: 'hosting.customTlsCert' },
  { id: 'tailscale_wireguard', label: 'hosting.tailscaleWireguard' },
];

export function LocalLanHostPanel({
  isDesktop,
  networkDiagnostics,
  desktopHostStatus,
  onDesktopStatusChanged,
  onNotify,
}: LocalLanHostPanelProps) {
  const { t } = useI18n();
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

  const firewallItems = useMemo(
    () => buildFirewallChecklist(effectivePort, 443, t),
    [effectivePort, t],
  );
  const completedFirewallCount = firewallItems.filter((item) => checkedFirewallIds[item.id]).length;

  const httpsGuide = useMemo(
    () =>
      buildLanHttpsGuide(
        selectedTlsPath,
        {
          lanIp: detectedLanIps[0] ?? '192.168.1.42',
          domain: lanHostname,
          port: effectivePort,
          certPath: customCertPath,
          keyPath: customKeyPath,
        },
        t,
      ),
    [selectedTlsPath, detectedLanIps, lanHostname, effectivePort, customCertPath, customKeyPath, t],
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
          setLifecycleNotice(t('hosting.localNetworkHostStartedWithAccount'));
        } else if (action === 'stop') {
          const snap = await hostStop();
          if (snap) onDesktopStatusChanged?.(snap);
          setLifecycleNotice(t('hosting.localLanHostStoppedCleanly'));
        } else {
          const snap = await hostRestart();
          if (snap) onDesktopStatusChanged?.(snap);
          setLifecycleNotice(t('hosting.localLanHostRestarted'));
        }
      } else {
        if (action === 'start') {
          setWebSimRunning(true);
          setLifecycleNotice(t('hosting.localNetworkModeReadyInThe'));
        } else if (action === 'stop') {
          setWebSimRunning(false);
          setLifecycleNotice(t('hosting.lanExposurePausedInLocalHost'));
        } else {
          setWebSimRunning(true);
          setLifecycleNotice(t('hosting.lanHostConfigurationRefreshed'));
        }
      }
      onNotify(t(LAN_ACTION_LABELS[action].done));
    } catch (err) {
      setLifecycleNotice(err instanceof Error ? err.message : t(LAN_ACTION_LABELS[action].failed));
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
      onNotify(t('hosting.labelCopied', { label }));
    } catch {
      onNotify(t('hosting.unableToCopyLabel', { label }));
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
              <h2 className="text-base font-semibold">{t('hosting.localLanHost')}</h2>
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
                {isRunning ? t('hosting.lanHostRunning') : t('hosting.lanHostStopped')}
              </span>
            </div>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.shareYessonFromThisComputerTo')}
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
                {t('hosting.startLanHost')}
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
                  {t('hosting.restart')}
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
                  {t('hosting.stopLanHost')}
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
            <span>{t('hosting.signInRequiredForAllNetwork')}</span>
          </span>
          <span aria-hidden="true">·</span>
          <span data-testid="lan-pwa-readiness-status" className="inline-flex items-center gap-1.5">
            {pwaReady ? (
              <CheckCircle2 size={13} aria-hidden="true" />
            ) : (
              <ShieldAlert size={13} aria-hidden="true" />
            )}
            {pwaReady
              ? t('hosting.httpsSecureContextReadyForMobile')
              : t('hosting.plainHttpDetectedConfigureHttpsOn')}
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
            <h3 className="text-sm font-semibold">{t('hosting.lanIpAndScannableQrCode')}</h3>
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
                  {t('hosting.enterAValidLanUrl')}
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <p className="text-xs font-medium">{t('hosting.primaryLanConnectUrl')}</p>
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
                    onClick={() => void handleCopy(primaryConnectUrl, t('hosting.lanUrl'))}
                  >
                    <Copy size={13} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('hosting.detectedLanAddresses')}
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

          <AdvancedDisclosure label={t('hosting.customIpOrHostnameOverride')}>
            <div>
              <label
                htmlFor={`${idPrefix}-manual-lan-ip`}
                className="mb-1 block text-xs font-medium"
              >
                {t('hosting.overrideLanIpHostnameOptional')}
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
            <h3 className="text-sm font-semibold">{t('hosting.firewallPromptChecklist')}</h3>
            <span
              data-testid="lan-firewall-progress"
              className="rounded-full border px-2 py-0.5 text-xs font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              {t('hosting.completedFirewallCountCountVerified', {
                completedFirewallCount,
                count: firewallItems.length,
              })}
            </span>
          </div>

          <div
            className="flex items-center gap-1.5 text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <span>{t('hosting.allowInboundConnectionsOnPrivateNetworks')}</span>
            <HelpTip
              content={t('hosting.keepPublicWiFiBlockedIn')}
              ariaLabel={t('hosting.aboutPrivateNetworkFirewallRules')}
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
                      onClick={() =>
                        void handleCopy(item.command, t('hosting.osFirewallRule', { os: item.os }))
                      }
                      aria-label={t('hosting.copyOsFirewallCommand', { os: item.os })}
                      className="shrink-0 rounded border px-2 py-1 text-[11px] font-medium yesson-hover cursor-pointer"
                      style={{ borderColor: 'var(--yesson-border)' }}
                    >
                      {t('common.copy')}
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
            <h3 className="text-sm font-semibold">{t('hosting.guidedHttpsOnLanSetup')}</h3>
            <p className="mt-1 text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.mobilePWAsServiceWorkerOfflineBoot')}
            </p>
          </div>
        </div>

        {/* 3 Path Selector */}
        <div
          className="flex flex-wrap gap-2"
          role="tablist"
          aria-label={t('hosting.httpsOnLanMethods')}
        >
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
                {t(tab.label)}
              </button>
            );
          })}
        </div>

        {/* Optional Parameters */}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={`${idPrefix}-lan-domain`} className="mb-1 block text-xs font-medium">
              {t('hosting.lanHostname')}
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
                  {t('hosting.tlsCertificatePath')}
                  <code>.crt</code> / <code>.pem</code>)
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
                  {t('hosting.tlsPrivateKeyPath')}
                  <code>.key</code>)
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
                {t('common.copy')}
              </button>
            </div>
            <pre className="overflow-x-auto text-[11.5px] font-mono whitespace-pre-wrap">
              {httpsGuide.snippet}
            </pre>
          </div>
        </div>

        {/* Optional Tauri Desktop Structured Log Tail */}
        {isDesktop && (
          <AdvancedDisclosure label={t('hosting.hostProcessLogs')}>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <Terminal size={13} aria-hidden="true" />
                  {t('hosting.recentServerLogsSecretsAutomaticallyHidden')}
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
                  {t('hosting.refreshLogs')}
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
            <span>{t('hosting.yourLocalServerIsCurrentlyUsing')}</span>
          </div>
        )}
      </section>
    </div>
  );
}
