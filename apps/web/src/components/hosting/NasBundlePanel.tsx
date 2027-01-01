import type { SecurityPreset } from '@yesson/contracts';
import { Button, HelpTip, Input, Select, SettingRow, Switch, Tabs } from '@yesson/ui';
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
    onNotify('Regenerated fresh security keys');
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
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Server size={16} aria-hidden="true" />
              Docker Stack Configuration
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
              Generate a production Docker Compose stack with Caddy HTTPS and optional S3 storage
              for Synology, TrueNAS, Unraid, or any internal Linux server.
            </p>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="nas-regenerate-secrets-btn"
            onClick={handleRegenerateSecrets}
          >
            <KeyRound size={13} aria-hidden="true" />
            <span>Regenerate secrets</span>
          </Button>
        </div>

        {/* Domain & Ports (Clean 2-col / 3-col 32px form rows) */}
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${idPrefix}-nas-domain`} className="mb-1 block text-xs font-medium">
                Primary domain / LAN hostname
              </label>
              <Input
                id={`${idPrefix}-nas-domain`}
                inputSize="md"
                data-testid="nas-domain-input"
                type="text"
                value={config.domain}
                onChange={(e) => handleDomainChange(e.target.value)}
                className="font-mono"
              />
            </div>

            <div>
              <label
                htmlFor={`${idPrefix}-nas-usercontent-domain`}
                className="mb-1 flex items-center gap-1 text-xs font-medium"
              >
                <span>File &amp; media domain</span>
                <HelpTip
                  content="Serves uploaded files from a separate origin so user attachments stay isolated from workspace cookies."
                  ariaLabel="About isolated file domain"
                />
              </label>
              <Input
                id={`${idPrefix}-nas-usercontent-domain`}
                inputSize="md"
                data-testid="nas-usercontent-domain-input"
                type="text"
                value={config.usercontentDomain}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, usercontentDomain: e.target.value }))
                }
                className="font-mono"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={`${idPrefix}-nas-tls`} className="mb-1 block text-xs font-medium">
                HTTPS / TLS mode
              </label>
              <Select
                id={`${idPrefix}-nas-tls`}
                size="md"
                fullWidth
                data-testid="nas-tls-mode-select"
                value={config.tlsMode}
                onValueChange={(val) =>
                  setConfig((prev) => ({ ...prev, tlsMode: val as NasTlsMode }))
                }
                options={[
                  { value: 'internal', label: 'Caddy Local CA' },
                  { value: 'acme', label: 'Automatic Let’s Encrypt' },
                  { value: 'custom_cert', label: 'Custom TLS certificate' },
                ]}
              />
            </div>

            <div>
              <label htmlFor={`${idPrefix}-nas-storage`} className="mb-1 block text-xs font-medium">
                File storage
              </label>
              <Select
                id={`${idPrefix}-nas-storage`}
                size="md"
                fullWidth
                data-testid="nas-storage-profile-select"
                value={config.objectStorage}
                onValueChange={(val) =>
                  setConfig((prev) => ({
                    ...prev,
                    objectStorage: val as NasObjectStorageProfile,
                  }))
                }
                options={[
                  { value: 'local-fs', label: 'Local Docker volume' },
                  { value: 'seaweedfs', label: 'SeaweedFS S3' },
                  { value: 'garage', label: 'Garage S3' },
                ]}
              />
            </div>

            <div>
              <label htmlFor={`${idPrefix}-nas-preset`} className="mb-1 block text-xs font-medium">
                Security preset
              </label>
              <Select
                id={`${idPrefix}-nas-preset`}
                size="md"
                fullWidth
                data-testid="nas-security-preset-select"
                value={config.securityPreset}
                onValueChange={(val) =>
                  setConfig((prev) => ({
                    ...prev,
                    securityPreset: val as Exclude<SecurityPreset, 'local_only'>,
                  }))
                }
                options={[
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium (Default)' },
                  { value: 'high', label: 'High' },
                  { value: 'extreme', label: 'Extreme' },
                ]}
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${idPrefix}-nas-http`} className="mb-1 block text-xs font-medium">
                HTTP port
              </label>
              <Input
                id={`${idPrefix}-nas-http`}
                inputSize="md"
                data-testid="nas-http-port-input"
                type="number"
                min={1}
                max={65535}
                value={config.httpPort}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, httpPort: Number(e.target.value) || 80 }))
                }
              />
            </div>
            <div>
              <label htmlFor={`${idPrefix}-nas-https`} className="mb-1 block text-xs font-medium">
                HTTPS port
              </label>
              <Input
                id={`${idPrefix}-nas-https`}
                inputSize="md"
                data-testid="nas-https-port-input"
                type="number"
                min={1}
                max={65535}
                value={config.httpsPort}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, httpsPort: Number(e.target.value) || 443 }))
                }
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
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
        )}

        {/* Optional Modular Compose Profiles (flat hairline rows) */}
        <div
          className="divide-y divide-[var(--yesson-border-subtle)] border-t"
          style={{ borderColor: 'var(--yesson-border-subtle)' }}
        >
          <SettingRow
            title="Enable Valkey cache"
            description="Optional for multi-server deployments. Leave off on a single NAS to save memory."
            control={
              <Switch
                checked={config.enableValkey}
                onCheckedChange={(checked) =>
                  setConfig((prev) => ({ ...prev, enableValkey: checked }))
                }
                ariaLabel="Enable Valkey cache"
                data-testid="nas-valkey-switch"
              />
            }
          />
          <SettingRow
            title="Enable remote AI access (MCP)"
            description="Lets external AI assistants connect securely with workspace permissions."
            control={
              <Switch
                checked={config.enableMcp}
                onCheckedChange={(checked) =>
                  setConfig((prev) => ({ ...prev, enableMcp: checked }))
                }
                ariaLabel="Enable remote MCP"
                data-testid="nas-mcp-switch"
              />
            }
          />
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
          <Tabs
            variant="segmented"
            ariaLabel="Generated NAS bundle files"
            value={effectiveTab}
            onValueChange={(val) => setActiveFileTab(val as BundlePreviewTab)}
            options={[
              {
                value: 'compose',
                label: 'docker-compose.prod.yml',
                'data-testid': 'nas-file-tab-compose',
              },
              { value: 'env', label: '.env', 'data-testid': 'nas-file-tab-env' },
              { value: 'caddy', label: 'Caddyfile', 'data-testid': 'nas-file-tab-caddy' },
              ...(bundle.garageToml
                ? [
                    {
                      value: 'garage' as const,
                      label: 'garage.toml',
                      'data-testid': 'nas-file-tab-garage',
                    },
                  ]
                : []),
            ]}
          />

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
          Verify live server reachability, latency, PostgreSQL/storage readiness, and HTTPS posture
          before connecting clients.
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
              borderColor: 'var(--yesson-border)',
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
