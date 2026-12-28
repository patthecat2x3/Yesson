import type { SecurityPreset } from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  PlugZap,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import {
  createDefaultNasBundleConfig,
  downloadTextFile,
  generateNasDeploymentBundle,
  generateRandomHex,
  type HostConnectionTestResult,
  type NasBundleConfig,
  type NasObjectStorageProfile,
  type NasTlsMode,
  testHostConnection,
} from '../../lib/hosting';

export interface NasBundlePanelProps {
  defaultTestUrl: string;
  onNotify: (message: string) => void;
}

type BundlePreviewTab = 'env' | 'compose' | 'caddy' | 'garage';

export function NasBundlePanel({ defaultTestUrl, onNotify }: NasBundlePanelProps) {
  const idPrefix = useId();
  const [config, setConfig] = useState<NasBundleConfig>(() => createDefaultNasBundleConfig());
  const [activeFileTab, setActiveFileTab] = useState<BundlePreviewTab>('compose');
  const [testUrl, setTestUrl] = useState<string>(defaultTestUrl);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionResult, setConnectionResult] = useState<HostConnectionTestResult | null>(null);

  const bundle = useMemo(() => generateNasDeploymentBundle(config), [config]);

  const effectiveTab: BundlePreviewTab =
    activeFileTab === 'garage' && !bundle.garageToml ? 'compose' : activeFileTab;

  const activeFileInfo = useMemo(() => {
    switch (effectiveTab) {
      case 'env':
        return { filename: '.env', content: bundle.envFile };
      case 'caddy':
        return { filename: 'Caddyfile', content: bundle.caddyfile };
      case 'garage':
        return { filename: 'garage.toml', content: bundle.garageToml ?? '' };
      default:
        return { filename: 'docker-compose.prod.yml', content: bundle.dockerComposeYml };
    }
  }, [effectiveTab, bundle]);

  const handleDomainChange = (nextDomain: string) => {
    const clean = nextDomain.trim();
    const prevDerived = `usercontent.${config.domain.trim()}`;
    const shouldSyncUsercontent =
      !config.usercontentDomain.trim() || config.usercontentDomain.trim() === prevDerived;
    setConfig((prev) => ({
      ...prev,
      domain: nextDomain,
      ...(shouldSyncUsercontent && clean ? { usercontentDomain: `usercontent.${clean}` } : {}),
    }));
  };

  const handleRegenerateSecrets = () => {
    setConfig((prev) => ({
      ...prev,
      secrets: {
        authSecret: generateRandomHex(32),
        hostAdminToken: generateRandomHex(32),
        postgresPassword: generateRandomHex(24),
        s3AccessKey: `yesson_${generateRandomHex(10)}`,
        s3SecretKey: generateRandomHex(32),
        garageRpcSecret: generateRandomHex(32),
      },
    }));
    onNotify('Regenerated fresh 32-byte cryptographic secrets');
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify(`${label} copied`);
    } catch {
      onNotify(`Unable to copy ${label}`);
    }
  };

  const handleDownloadAll = () => {
    downloadTextFile('.env', bundle.envFile);
    downloadTextFile('docker-compose.prod.yml', bundle.dockerComposeYml, 'text/yaml;charset=utf-8');
    downloadTextFile('Caddyfile', bundle.caddyfile);
    if (bundle.garageToml) {
      downloadTextFile('garage.toml', bundle.garageToml);
    }
    onNotify('Downloaded NAS deployment bundle files');
  };

  const handleRunConnectionTest = async () => {
    setTestingConnection(true);
    try {
      const result = await testHostConnection(testUrl);
      setConnectionResult(result);
    } finally {
      setTestingConnection(false);
    }
  };

  return (
    <div data-testid="hosting-mode-nas-panel" className="space-y-5">
      {/* Configuration Form */}
      <section
        className="rounded-lg border p-5 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Server size={18} aria-hidden="true" />
              Mode 3 — Own NAS / Internal Server (Docker Bundle Generator)
            </h2>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              Generate a hardened, non-root production Docker stack (<code>.env</code> +{' '}
              <code>docker-compose.prod.yml</code> + <code>Caddyfile</code> + optional SeaweedFS or
              Garage S3) for Synology, TrueNAS, Unraid, or any internal Linux server.
            </p>
          </div>

          <Button
            type="button"
            variant="secondary"
            data-testid="nas-regenerate-secrets-btn"
            onClick={handleRegenerateSecrets}
          >
            <KeyRound size={14} className="mr-1.5" aria-hidden="true" />
            Regenerate Secrets
          </Button>
        </div>

        {/* Domain & Ports */}
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div className="md:col-span-2 lg:col-span-2">
            <label htmlFor={`${idPrefix}-nas-domain`} className="mb-1 block text-xs font-medium">
              Primary Domain / LAN Hostname
            </label>
            <input
              id={`${idPrefix}-nas-domain`}
              data-testid="nas-domain-input"
              type="text"
              value={config.domain}
              onChange={(e) => handleDomainChange(e.target.value)}
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div className="md:col-span-2 lg:col-span-2">
            <label
              htmlFor={`${idPrefix}-nas-usercontent-domain`}
              className="mb-1 block text-xs font-medium"
            >
              Isolated User-Content Origin (`USERCONTENT_ORIGIN`)
            </label>
            <input
              id={`${idPrefix}-nas-usercontent-domain`}
              data-testid="nas-usercontent-domain-input"
              type="text"
              value={config.usercontentDomain}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, usercontentDomain: e.target.value }))
              }
              className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>

          <div>
            <label htmlFor={`${idPrefix}-nas-tls`} className="mb-1 block text-xs font-medium">
              HTTPS / TLS Mode
            </label>
            <select
              id={`${idPrefix}-nas-tls`}
              data-testid="nas-tls-mode-select"
              value={config.tlsMode}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, tlsMode: e.target.value as NasTlsMode }))
              }
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <option value="internal">Caddy Local CA (`tls internal`)</option>
              <option value="acme">Automatic Let’s Encrypt (ACME)</option>
              <option value="custom_cert">Custom TLS Certificate</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${idPrefix}-nas-storage`} className="mb-1 block text-xs font-medium">
              Blob Storage Profile
            </label>
            <select
              id={`${idPrefix}-nas-storage`}
              data-testid="nas-storage-profile-select"
              value={config.objectStorage}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  objectStorage: e.target.value as NasObjectStorageProfile,
                }))
              }
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <option value="local-fs">Local Docker Volume (`local-fs`)</option>
              <option value="seaweedfs">SeaweedFS S3 (Apache-2.0)</option>
              <option value="garage">Garage S3 (AGPL-3.0)</option>
            </select>
          </div>

          <div>
            <label htmlFor={`${idPrefix}-nas-preset`} className="mb-1 block text-xs font-medium">
              Security Preset
            </label>
            <select
              id={`${idPrefix}-nas-preset`}
              data-testid="nas-security-preset-select"
              value={config.securityPreset}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  securityPreset: e.target.value as Exclude<SecurityPreset, 'local_only'>,
                }))
              }
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <option value="low">Low</option>
              <option value="medium">Medium (Safe Default)</option>
              <option value="high">High (Hardened)</option>
              <option value="extreme">Extreme (Zero-Trust)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${idPrefix}-nas-http`} className="mb-1 block text-xs font-medium">
                HTTP Port
              </label>
              <input
                id={`${idPrefix}-nas-http`}
                data-testid="nas-http-port-input"
                type="number"
                min={1}
                max={65535}
                value={config.httpPort}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, httpPort: Number(e.target.value) || 80 }))
                }
                className="w-full rounded-md border px-2 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
            <div>
              <label htmlFor={`${idPrefix}-nas-https`} className="mb-1 block text-xs font-medium">
                HTTPS Port
              </label>
              <input
                id={`${idPrefix}-nas-https`}
                data-testid="nas-https-port-input"
                type="number"
                min={1}
                max={65535}
                value={config.httpsPort}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, httpsPort: Number(e.target.value) || 443 }))
                }
                className="w-full rounded-md border px-2 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-control-border)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>
          </div>
        </div>

        {config.tlsMode === 'acme' && (
          <div className="max-w-md">
            <label htmlFor={`${idPrefix}-acme-email`} className="mb-1 block text-xs font-medium">
              ACME Certificate Email (Let’s Encrypt)
            </label>
            <input
              id={`${idPrefix}-acme-email`}
              data-testid="nas-acme-email-input"
              type="email"
              value={config.acmeEmail}
              onChange={(e) => setConfig((prev) => ({ ...prev, acmeEmail: e.target.value }))}
              placeholder="ops@example.com"
              className="w-full rounded-md border px-2.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
        )}

        {/* Optional Modular Compose Profiles */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div
            className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div>
              <p className="text-xs font-semibold">Enable Valkey 8 (`--profile valkey`)</p>
              <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Optional for multi-replica realtime sync &amp; distributed rate limits (omit on
                single-node NAS to save RAM).
              </p>
            </div>
            <Switch
              checked={config.enableValkey}
              onCheckedChange={(checked) =>
                setConfig((prev) => ({ ...prev, enableValkey: checked }))
              }
              ariaLabel="Enable Valkey profile"
              data-testid="nas-valkey-switch"
            />
          </div>

          <div
            className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <div>
              <p className="text-xs font-semibold">Enable Remote MCP (`--profile mcp`)</p>
              <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Exposes Streamable HTTP MCP under <code>/mcp</code> with OAuth 2.1 &amp; ACL
                enforcement.
              </p>
            </div>
            <Switch
              checked={config.enableMcp}
              onCheckedChange={(checked) => setConfig((prev) => ({ ...prev, enableMcp: checked }))}
              ariaLabel="Enable MCP profile"
              data-testid="nas-mcp-switch"
            />
          </div>
        </div>

        {bundle.warnings.length > 0 && (
          <div
            data-testid="nas-bundle-warnings"
            className="rounded-md border px-3 py-2 text-xs space-y-1"
            style={{
              borderColor: 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
              color: 'var(--yesson-danger)',
            }}
          >
            {bundle.warnings.map((w) => (
              <p key={w} className="flex items-start gap-1.5">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}
      </section>

      {/* Generated Bundle File Viewer + Download */}
      <section
        className="rounded-lg border p-5 space-y-3"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label="Generated NAS bundle files"
          >
            {(
              [
                { id: 'compose', label: 'docker-compose.prod.yml' },
                { id: 'env', label: '.env' },
                { id: 'caddy', label: 'Caddyfile' },
                ...(bundle.garageToml ? [{ id: 'garage' as const, label: 'garage.toml' }] : []),
              ] as ReadonlyArray<{ id: BundlePreviewTab; label: string }>
            ).map((t) => {
              const active = effectiveTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`nas-file-tab-${t.id}`}
                  onClick={() => setActiveFileTab(t.id)}
                  className="rounded-md border px-2.5 py-1.5 text-xs font-mono cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--yesson-accent-bg)' : 'var(--yesson-bg)',
                    color: active ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                    borderColor: active
                      ? 'var(--yesson-accent-bg)'
                      : 'var(--yesson-control-border)',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="nas-copy-active-file-btn"
              onClick={() => void handleCopy(activeFileInfo.content, activeFileInfo.filename)}
            >
              <Copy size={13} className="mr-1.5" aria-hidden="true" />
              Copy File
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="nas-download-active-file-btn"
              onClick={() => downloadTextFile(activeFileInfo.filename, activeFileInfo.content)}
            >
              <Download size={13} className="mr-1.5" aria-hidden="true" />
              Download {activeFileInfo.filename}
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="nas-download-all-btn"
              onClick={handleDownloadAll}
            >
              <Download size={13} className="mr-1.5" aria-hidden="true" />
              Download All
            </Button>
          </div>
        </div>

        <pre
          data-testid="nas-generated-file-preview"
          className="max-h-80 overflow-auto rounded-md border p-3 text-[11.5px] font-mono leading-relaxed"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
          {activeFileInfo.content}
        </pre>

        {/* Launch Command Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <div className="min-w-0 flex-1">
            <span className="text-[11px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              Launch Command
            </span>
            <code
              data-testid="nas-launch-command"
              className="mt-0.5 block overflow-x-auto text-xs font-mono"
            >
              {bundle.commands.up}
            </code>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleCopy(bundle.commands.up, 'Launch command')}
          >
            <Copy size={12} className="mr-1.5" aria-hidden="true" />
            Copy
          </Button>
        </div>
      </section>

      {/* Live Connection Tester */}
      <section
        data-testid="nas-connection-tester"
        className="rounded-lg border p-5 space-y-3"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <PlugZap size={16} aria-hidden="true" />
          <h3 className="text-sm font-semibold">Live NAS / Server Connection Tester</h3>
        </div>
        <p className="text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
          Verify live `/health` reachability, latency, PostgreSQL/storage readiness, and HTTPS
          origin posture before connecting clients.
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={`${idPrefix}-test-url`} className="sr-only">
            Target NAS or server URL
          </label>
          <input
            id={`${idPrefix}-test-url`}
            data-testid="nas-test-url-input"
            type="url"
            value={testUrl}
            onChange={(e) => setTestUrl(e.target.value)}
            placeholder="https://yesson.home.arpa"
            className="min-w-0 flex-1 rounded-md border px-3 py-2 text-xs font-mono"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-control-border)',
              color: 'var(--yesson-text)',
            }}
          />
          <Button
            type="button"
            variant="primary"
            data-testid="nas-test-connection-btn"
            disabled={testingConnection}
            onClick={() => void handleRunConnectionTest()}
          >
            {testingConnection ? 'Testing…' : 'Test Connection'}
          </Button>
        </div>

        {connectionResult && (
          <div
            data-testid="nas-connection-test-result"
            role="status"
            className="rounded-md border p-3.5 text-xs space-y-2"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: connectionResult.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
            }}
          >
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              {connectionResult.ok ? (
                <CheckCircle2 size={15} aria-hidden="true" />
              ) : (
                <AlertTriangle size={15} aria-hidden="true" />
              )}
              <span>
                {connectionResult.ok
                  ? `Connected to ${connectionResult.normalizedUrl} (${connectionResult.latencyMs} ms)`
                  : `Connection failed: ${connectionResult.error ?? 'Unreachable'}`}
              </span>
            </div>

            {connectionResult.ok && (
              <div
                className="flex flex-wrap gap-3 text-[11.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <span>
                  Status:{' '}
                  <strong style={{ color: 'var(--yesson-text)' }}>
                    {connectionResult.healthStatus ?? 'ok'}
                  </strong>
                </span>
                {connectionResult.version && (
                  <span>
                    Version:{' '}
                    <strong style={{ color: 'var(--yesson-text)' }}>
                      {connectionResult.version}
                    </strong>
                  </span>
                )}
                {connectionResult.services.postgres && (
                  <span>
                    PostgreSQL:{' '}
                    <strong style={{ color: 'var(--yesson-text)' }}>
                      {connectionResult.services.postgres}
                    </strong>
                  </span>
                )}
                {connectionResult.services.storage && (
                  <span>
                    Storage:{' '}
                    <strong style={{ color: 'var(--yesson-text)' }}>
                      {connectionResult.services.storage}
                    </strong>
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {connectionResult.pwaAndWebauthnReady
                    ? 'Secure Origin (PWA & Passkeys OK)'
                    : 'Plain HTTP (HTTPS recommended)'}
                </span>
              </div>
            )}

            {connectionResult.hints.length > 0 && (
              <ul
                className="list-disc space-y-1 pl-4 text-[11.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {connectionResult.hints.map((hint) => (
                  <li key={hint}>{hint}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
