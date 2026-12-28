import { Button, Switch } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  Globe,
  KeyRound,
  Layers,
  Network,
  Terminal,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import {
  createDefaultDockerVpsConfig,
  createDefaultPaasConfig,
  createDefaultTunnelConfig,
  DOCKER_VPS_PROVIDER_META,
  type DockerVpsPresetConfig,
  type DockerVpsProvider,
  downloadTextFile,
  generateDockerVpsPreset,
  generatePaasPreset,
  generateRandomHex,
  generateTunnelPreset,
  type HostingSecurityPreset,
  PAAS_PLATFORM_META,
  type PaasBlobStorageMode,
  type PaasPlatform,
  type PaasPresetConfig,
  type PresetGeneratedFile,
  type TailscaleExposureMode,
  type TunnelPresetConfig,
  type TunnelProvider,
  type VpsBlobStorageMode,
} from '../../lib/hosting';

export type CloudPresetCategory = 'docker_vps' | 'paas' | 'tunnel';

export interface CloudPresetsPanelProps {
  onNotify: (message: string) => void;
}

const PRESET_CATEGORIES: ReadonlyArray<{
  id: CloudPresetCategory;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'docker_vps',
    title: 'Docker VPS',
    subtitle: 'Ubuntu/Debian + Caddy Let’s Encrypt + 1-command bootstrap',
  },
  {
    id: 'paas',
    title: 'Persistent-Volume PaaS',
    subtitle: 'Coolify, Railway, Fly.io & Render + Postgres + S3/Volume',
  },
  {
    id: 'tunnel',
    title: 'Home PC + Tunnel',
    subtitle: 'Cloudflare Tunnel & Tailscale Funnel (zero port forwarding)',
  },
];

function mimeForFile(file: PresetGeneratedFile): string {
  if (file.language === 'yaml') return 'text/yaml;charset=utf-8';
  if (file.language === 'bash') return 'text/x-shellscript;charset=utf-8';
  return 'text/plain;charset=utf-8';
}

export function CloudPresetsPanel({ onNotify }: CloudPresetsPanelProps) {
  const idPrefix = useId();
  const [category, setCategory] = useState<CloudPresetCategory>('docker_vps');

  const [vpsConfig, setVpsConfig] = useState<DockerVpsPresetConfig>(() =>
    createDefaultDockerVpsConfig(),
  );
  const [paasConfig, setPaasConfig] = useState<PaasPresetConfig>(() => createDefaultPaasConfig());
  const [tunnelConfig, setTunnelConfig] = useState<TunnelPresetConfig>(() =>
    createDefaultTunnelConfig(),
  );

  const [activeFileIdByCategory, setActiveFileIdByCategory] = useState<
    Record<CloudPresetCategory, string>
  >({
    docker_vps: 'bootstrap',
    paas: 'coolify-compose',
    tunnel: 'cf-compose',
  });

  const vpsPreset = useMemo(() => generateDockerVpsPreset(vpsConfig), [vpsConfig]);
  const paasPreset = useMemo(() => generatePaasPreset(paasConfig), [paasConfig]);
  const tunnelPreset = useMemo(() => generateTunnelPreset(tunnelConfig), [tunnelConfig]);

  const activeFiles: PresetGeneratedFile[] =
    category === 'docker_vps'
      ? vpsPreset.files
      : category === 'paas'
        ? paasPreset.files
        : tunnelPreset.files;

  const selectedFileId = activeFileIdByCategory[category];
  const activeFile = activeFiles.find((f) => f.id === selectedFileId) ?? activeFiles[0]!;

  const activeWarnings =
    category === 'docker_vps'
      ? vpsPreset.warnings
      : category === 'paas'
        ? paasPreset.warnings
        : tunnelPreset.warnings;

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify(`${label} copied`);
    } catch {
      onNotify(`Unable to copy ${label}`);
    }
  };

  const handleDownloadAll = () => {
    for (const file of activeFiles) {
      downloadTextFile(file.filename, file.content, mimeForFile(file));
    }
    onNotify(`Downloaded ${activeFiles.length} ${category.replace('_', ' ')} preset files`);
  };

  const handleRegenerateSecrets = () => {
    if (category === 'docker_vps') {
      setVpsConfig((prev) => ({
        ...prev,
        secrets: {
          authSecret: generateRandomHex(32),
          hostAdminToken: generateRandomHex(32),
          postgresPassword: generateRandomHex(24),
          s3AccessKey: `yesson_${generateRandomHex(10)}`,
          s3SecretKey: generateRandomHex(32),
        },
      }));
    } else if (category === 'paas') {
      setPaasConfig((prev) => ({
        ...prev,
        secrets: {
          authSecret: generateRandomHex(32),
          hostAdminToken: generateRandomHex(32),
          postgresPassword: generateRandomHex(24),
          s3AccessKey: `yesson_${generateRandomHex(10)}`,
          s3SecretKey: generateRandomHex(32),
        },
      }));
    } else {
      setTunnelConfig((prev) => ({
        ...prev,
        secrets: {
          authSecret: generateRandomHex(32),
          hostAdminToken: generateRandomHex(32),
          postgresPassword: generateRandomHex(24),
        },
      }));
    }
    onNotify('Regenerated fresh 32-byte cryptographic secrets');
  };

  const handleVpsDomainChange = (nextDomain: string) => {
    const clean = nextDomain.trim();
    const prevDerived = `usercontent.${vpsConfig.domain.trim()}`;
    const shouldSync =
      !vpsConfig.usercontentDomain.trim() || vpsConfig.usercontentDomain.trim() === prevDerived;
    setVpsConfig((prev) => ({
      ...prev,
      domain: nextDomain,
      ...(shouldSync && clean ? { usercontentDomain: `usercontent.${clean}` } : {}),
    }));
  };

  const handlePaasDomainChange = (nextDomain: string) => {
    const clean = nextDomain.trim();
    const prevDerived = `usercontent.${paasConfig.domain.trim()}`;
    const shouldSync =
      !paasConfig.usercontentDomain.trim() || paasConfig.usercontentDomain.trim() === prevDerived;
    setPaasConfig((prev) => ({
      ...prev,
      domain: nextDomain,
      ...(shouldSync && clean ? { usercontentDomain: `usercontent.${clean}` } : {}),
    }));
  };

  const handleTunnelDomainChange = (nextDomain: string) => {
    const clean = nextDomain.trim();
    const prevDerived = `usercontent.${tunnelConfig.domain.trim()}`;
    const shouldSync =
      !tunnelConfig.usercontentDomain.trim() ||
      tunnelConfig.usercontentDomain.trim() === prevDerived;
    setTunnelConfig((prev) => ({
      ...prev,
      domain: nextDomain,
      ...(shouldSync && clean ? { usercontentDomain: `usercontent.${clean}` } : {}),
    }));
  };

  const renderCategoryIcon = (cat: CloudPresetCategory) => {
    switch (cat) {
      case 'docker_vps':
        return <Globe size={15} aria-hidden="true" />;
      case 'paas':
        return <Layers size={15} aria-hidden="true" />;
      case 'tunnel':
        return <Network size={15} aria-hidden="true" />;
    }
  };

  return (
    <div data-testid="hosting-mode-cloud-presets-panel" className="space-y-5">
      {/* Header + 3-Preset Category Switcher */}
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
              <Cloud size={18} aria-hidden="true" />
              Mode 4 — Low-Cost Cloud, VPS &amp; Zero-Port-Forward Tunnels
            </h2>
            <p className="text-sm" style={{ color: 'var(--yesson-text-muted)' }}>
              Generate copy-ready, security-hardened configs for Ubuntu/Debian Docker VPS hosts,
              persistent-volume PaaS platforms (Coolify, Railway, Fly.io, Render), or Home PC
              tunnels (Cloudflare Tunnel / Tailscale Funnel) — zero ephemeral-serverless traps.
            </p>
          </div>

          <Button
            type="button"
            variant="secondary"
            data-testid="cloud-regenerate-secrets-btn"
            onClick={handleRegenerateSecrets}
          >
            <KeyRound size={14} className="mr-1.5" aria-hidden="true" />
            Regenerate Secrets
          </Button>
        </div>

        <div
          role="tablist"
          aria-label="Cloud and tunnel deployment presets"
          className="grid gap-2.5 md:grid-cols-3"
        >
          {PRESET_CATEGORIES.map((item) => {
            const selected = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`cloud-preset-tab-${item.id}`}
                onClick={() => setCategory(item.id)}
                className="flex flex-col items-start gap-1 rounded-lg border p-3.5 text-left transition-colors cursor-pointer"
                style={{
                  backgroundColor: selected
                    ? 'var(--yesson-accent-subtle)'
                    : 'var(--yesson-bg-subtle)',
                  borderColor: selected ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                  color: 'var(--yesson-text)',
                }}
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  {renderCategoryIcon(item.id)}
                  {item.title}
                </span>
                <span className="text-[11.5px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {item.subtitle}
                </span>
              </button>
            );
          })}
        </div>

        {/* (a) Docker VPS Form */}
        {category === 'docker_vps' && (
          <div data-testid="cloud-vps-form" className="space-y-4 pt-1">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-provider`}
                  className="mb-1 block text-xs font-medium"
                >
                  VPS Provider / OS Target
                </label>
                <select
                  id={`${idPrefix}-vps-provider`}
                  data-testid="vps-provider-select"
                  value={vpsConfig.provider}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      provider: e.target.value as DockerVpsProvider,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  {(Object.keys(DOCKER_VPS_PROVIDER_META) as DockerVpsProvider[]).map((key) => (
                    <option key={key} value={key}>
                      {DOCKER_VPS_PROVIDER_META[key].label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {DOCKER_VPS_PROVIDER_META[vpsConfig.provider].recommendedPlan}
                </p>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-vps-ram`} className="mb-1 block text-xs font-medium">
                  VPS RAM Tier
                </label>
                <select
                  id={`${idPrefix}-vps-ram`}
                  data-testid="vps-ram-select"
                  value={vpsConfig.ramTierMb}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      ramTierMb: Number(e.target.value) as 512 | 1024 | 2048 | 4096,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <option value={512}>512 MiB (Degraded PDF · Markdown/HTML/CSV OK)</option>
                  <option value={1024}>1 GiB (Minimum for PDF Export)</option>
                  <option value={2048}>2 GiB (Recommended)</option>
                  <option value={4096}>4+ GiB (Team / Oracle Free ARM)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-vps-preset`}
                  className="mb-1 block text-xs font-medium"
                >
                  Security Preset
                </label>
                <select
                  id={`${idPrefix}-vps-preset`}
                  data-testid="vps-security-preset-select"
                  value={vpsConfig.securityPreset}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      securityPreset: e.target.value as HostingSecurityPreset,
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
                  <option value="medium">Medium (Default)</option>
                  <option value="high">High (Hardened)</option>
                  <option value="extreme">Extreme (Zero-Trust)</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-domain`}
                  className="mb-1 block text-xs font-medium"
                >
                  Public Domain (Let’s Encrypt Automatic HTTPS)
                </label>
                <input
                  id={`${idPrefix}-vps-domain`}
                  data-testid="vps-domain-input"
                  type="text"
                  value={vpsConfig.domain}
                  onChange={(e) => handleVpsDomainChange(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-usercontent`}
                  className="mb-1 block text-xs font-medium"
                >
                  Isolated User-Content Origin (`USERCONTENT_ORIGIN`)
                </label>
                <input
                  id={`${idPrefix}-vps-usercontent`}
                  data-testid="vps-usercontent-input"
                  type="text"
                  value={vpsConfig.usercontentDomain}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({ ...prev, usercontentDomain: e.target.value }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor={`${idPrefix}-vps-acme`} className="mb-1 block text-xs font-medium">
                  Let’s Encrypt ACME Email
                </label>
                <input
                  id={`${idPrefix}-vps-acme`}
                  data-testid="vps-acme-email-input"
                  type="email"
                  value={vpsConfig.acmeEmail}
                  onChange={(e) => setVpsConfig((prev) => ({ ...prev, acmeEmail: e.target.value }))}
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-vps-storage`}
                  className="mb-1 block text-xs font-medium"
                >
                  Blob Storage
                </label>
                <select
                  id={`${idPrefix}-vps-storage`}
                  data-testid="vps-storage-select"
                  value={vpsConfig.blobStorage}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      blobStorage: e.target.value as VpsBlobStorageMode,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <option value="local-fs">Local SSD Volume (`local-fs`)</option>
                  <option value="seaweedfs">Self-Hosted SeaweedFS S3</option>
                  <option value="external_s3">External S3 (Cloudflare R2 / Backblaze B2)</option>
                </select>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-vps-ssh`} className="mb-1 block text-xs font-medium">
                  SSH Port (UFW Allow)
                </label>
                <input
                  id={`${idPrefix}-vps-ssh`}
                  data-testid="vps-ssh-port-input"
                  type="number"
                  min={1}
                  max={65535}
                  value={vpsConfig.sshPort}
                  onChange={(e) =>
                    setVpsConfig((prev) => ({ ...prev, sshPort: Number(e.target.value) || 22 }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </div>

            {vpsConfig.blobStorage === 'external_s3' && (
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label
                    htmlFor={`${idPrefix}-vps-s3-ep`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Endpoint URL
                  </label>
                  <input
                    id={`${idPrefix}-vps-s3-ep`}
                    type="text"
                    value={vpsConfig.externalS3Endpoint}
                    onChange={(e) =>
                      setVpsConfig((prev) => ({ ...prev, externalS3Endpoint: e.target.value }))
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
                  <label
                    htmlFor={`${idPrefix}-vps-s3-reg`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Region
                  </label>
                  <input
                    id={`${idPrefix}-vps-s3-reg`}
                    type="text"
                    value={vpsConfig.externalS3Region}
                    onChange={(e) =>
                      setVpsConfig((prev) => ({ ...prev, externalS3Region: e.target.value }))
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
                  <label
                    htmlFor={`${idPrefix}-vps-s3-bkt`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Bucket
                  </label>
                  <input
                    id={`${idPrefix}-vps-s3-bkt`}
                    type="text"
                    value={vpsConfig.externalS3Bucket}
                    onChange={(e) =>
                      setVpsConfig((prev) => ({ ...prev, externalS3Bucket: e.target.value }))
                    }
                    className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-control-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-3">
              <div
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <div>
                  <p className="text-xs font-semibold">2 GiB Swapfile</p>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    Prevents OOM spikes on 1–2 GiB VPS
                  </p>
                </div>
                <Switch
                  checked={vpsConfig.installSwap}
                  onCheckedChange={(checked) =>
                    setVpsConfig((prev) => ({ ...prev, installSwap: checked }))
                  }
                  ariaLabel="Create 2 GiB swapfile"
                  data-testid="vps-swap-switch"
                />
              </div>

              <div
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <div>
                  <p className="text-xs font-semibold">Valkey 8 Cache</p>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    Optional multi-replica sync
                  </p>
                </div>
                <Switch
                  checked={vpsConfig.enableValkey}
                  onCheckedChange={(checked) =>
                    setVpsConfig((prev) => ({ ...prev, enableValkey: checked }))
                  }
                  ariaLabel="Enable Valkey on VPS"
                  data-testid="vps-valkey-switch"
                />
              </div>

              <div
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <div>
                  <p className="text-xs font-semibold">Remote MCP (`/mcp`)</p>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    Streamable HTTP + OAuth 2.1
                  </p>
                </div>
                <Switch
                  checked={vpsConfig.enableMcp}
                  onCheckedChange={(checked) =>
                    setVpsConfig((prev) => ({ ...prev, enableMcp: checked }))
                  }
                  ariaLabel="Enable MCP on VPS"
                  data-testid="vps-mcp-switch"
                />
              </div>
            </div>
          </div>
        )}

        {/* (b) Persistent-Volume PaaS Form */}
        {category === 'paas' && (
          <div data-testid="cloud-paas-form" className="space-y-4 pt-1">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-paas-platform`}
                  className="mb-1 block text-xs font-medium"
                >
                  PaaS Platform
                </label>
                <select
                  id={`${idPrefix}-paas-platform`}
                  data-testid="paas-platform-select"
                  value={paasConfig.platform}
                  onChange={(e) => {
                    const nextPlatform = e.target.value as PaasPlatform;
                    setPaasConfig((prev) => ({ ...prev, platform: nextPlatform }));
                    setActiveFileIdByCategory((prev) => ({
                      ...prev,
                      paas:
                        nextPlatform === 'coolify'
                          ? 'coolify-compose'
                          : nextPlatform === 'railway'
                            ? 'railway-toml'
                            : nextPlatform === 'fly'
                              ? 'fly-toml'
                              : 'render-yaml',
                    }));
                  }}
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  {(Object.keys(PAAS_PLATFORM_META) as PaasPlatform[]).map((p) => (
                    <option key={p} value={p}>
                      {PAAS_PLATFORM_META[p].label}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {PAAS_PLATFORM_META[paasConfig.platform].summary}
                </p>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-paas-app`} className="mb-1 block text-xs font-medium">
                  App / Service Name
                </label>
                <input
                  id={`${idPrefix}-paas-app`}
                  data-testid="paas-app-name-input"
                  type="text"
                  value={paasConfig.appName}
                  onChange={(e) => setPaasConfig((prev) => ({ ...prev, appName: e.target.value }))}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-paas-region`}
                  className="mb-1 block text-xs font-medium"
                >
                  Region
                </label>
                <input
                  id={`${idPrefix}-paas-region`}
                  data-testid="paas-region-input"
                  type="text"
                  value={paasConfig.region}
                  onChange={(e) => setPaasConfig((prev) => ({ ...prev, region: e.target.value }))}
                  placeholder="iad / fra / oregon"
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-paas-domain`}
                  className="mb-1 block text-xs font-medium"
                >
                  Custom Domain (`AUTH_BASE_URL`)
                </label>
                <input
                  id={`${idPrefix}-paas-domain`}
                  data-testid="paas-domain-input"
                  type="text"
                  value={paasConfig.domain}
                  onChange={(e) => handlePaasDomainChange(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-paas-storage`}
                  className="mb-1 block text-xs font-medium"
                >
                  Blob Storage Wiring
                </label>
                <select
                  id={`${idPrefix}-paas-storage`}
                  data-testid="paas-storage-select"
                  value={paasConfig.blobStorage}
                  onChange={(e) =>
                    setPaasConfig((prev) => ({
                      ...prev,
                      blobStorage: e.target.value as PaasBlobStorageMode,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <option value="volume">Persistent Volume (`/var/lib/yesson`)</option>
                  <option value="s3">External S3 (Cloudflare R2 / Backblaze B2 / S3)</option>
                </select>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-paas-ram`} className="mb-1 block text-xs font-medium">
                  Container Memory
                </label>
                <select
                  id={`${idPrefix}-paas-ram`}
                  data-testid="paas-ram-select"
                  value={paasConfig.memoryMb}
                  onChange={(e) =>
                    setPaasConfig((prev) => ({
                      ...prev,
                      memoryMb: Number(e.target.value) as 512 | 1024 | 2048,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <option value={512}>512 MiB (Degraded PDF · Markdown/HTML/CSV OK)</option>
                  <option value={1024}>1 GiB (PDF Export Enabled)</option>
                  <option value={2048}>2 GiB (Recommended)</option>
                </select>
              </div>
            </div>

            {paasConfig.blobStorage === 'volume' ? (
              <div className="max-w-xs">
                <label
                  htmlFor={`${idPrefix}-paas-vol-gb`}
                  className="mb-1 block text-xs font-medium"
                >
                  Persistent Volume Size (GB)
                </label>
                <input
                  id={`${idPrefix}-paas-vol-gb`}
                  data-testid="paas-volume-size-input"
                  type="number"
                  min={1}
                  max={1000}
                  value={paasConfig.volumeSizeGb}
                  onChange={(e) =>
                    setPaasConfig((prev) => ({
                      ...prev,
                      volumeSizeGb: Number(e.target.value) || 10,
                    }))
                  }
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label
                    htmlFor={`${idPrefix}-paas-s3-ep`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Endpoint
                  </label>
                  <input
                    id={`${idPrefix}-paas-s3-ep`}
                    data-testid="paas-s3-endpoint-input"
                    type="text"
                    value={paasConfig.s3Endpoint}
                    onChange={(e) =>
                      setPaasConfig((prev) => ({ ...prev, s3Endpoint: e.target.value }))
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
                  <label
                    htmlFor={`${idPrefix}-paas-s3-reg`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Region
                  </label>
                  <input
                    id={`${idPrefix}-paas-s3-reg`}
                    type="text"
                    value={paasConfig.s3Region}
                    onChange={(e) =>
                      setPaasConfig((prev) => ({ ...prev, s3Region: e.target.value }))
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
                  <label
                    htmlFor={`${idPrefix}-paas-s3-bkt`}
                    className="mb-1 block text-xs font-medium"
                  >
                    S3 Bucket
                  </label>
                  <input
                    id={`${idPrefix}-paas-s3-bkt`}
                    type="text"
                    value={paasConfig.s3Bucket}
                    onChange={(e) =>
                      setPaasConfig((prev) => ({ ...prev, s3Bucket: e.target.value }))
                    }
                    className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-control-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* (c) Home PC + Zero-Port-Forward Tunnel Form */}
        {category === 'tunnel' && (
          <div data-testid="cloud-tunnel-form" className="space-y-4 pt-1">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-tunnel-provider`}
                  className="mb-1 block text-xs font-medium"
                >
                  Zero-Port-Forward Tunnel Provider
                </label>
                <select
                  id={`${idPrefix}-tunnel-provider`}
                  data-testid="tunnel-provider-select"
                  value={tunnelConfig.provider}
                  onChange={(e) => {
                    const nextProv = e.target.value as TunnelProvider;
                    setTunnelConfig((prev) => ({
                      ...prev,
                      provider: nextProv,
                      domain:
                        nextProv === 'tailscale_funnel' && !prev.domain.endsWith('.ts.net')
                          ? 'home-pc.tailnet.ts.net'
                          : nextProv === 'cloudflare_tunnel' && prev.domain.endsWith('.ts.net')
                            ? 'notes.example.com'
                            : prev.domain,
                    }));
                    setActiveFileIdByCategory((prev) => ({
                      ...prev,
                      tunnel: nextProv === 'cloudflare_tunnel' ? 'cf-compose' : 'ts-sh',
                    }));
                  }}
                  className="w-full rounded-md border px-2.5 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <option value="cloudflare_tunnel">
                    Cloudflare Tunnel (`cloudflared` · Custom Domain HTTPS)
                  </option>
                  <option value="tailscale_funnel">
                    Tailscale Funnel / Serve (`*.ts.net` Automatic HTTPS)
                  </option>
                </select>
              </div>

              {tunnelConfig.provider === 'tailscale_funnel' ? (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-ts-mode`} className="mb-1 block text-xs font-medium">
                    Tailscale Exposure Scope
                  </label>
                  <select
                    id={`${idPrefix}-ts-mode`}
                    data-testid="tunnel-tailscale-mode-select"
                    value={tunnelConfig.tailscaleMode}
                    onChange={(e) =>
                      setTunnelConfig((prev) => ({
                        ...prev,
                        tailscaleMode: e.target.value as TailscaleExposureMode,
                      }))
                    }
                    className="w-full rounded-md border px-2.5 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-control-border)',
                      color: 'var(--yesson-text)',
                    }}
                  >
                    <option value="funnel_public">
                      Tailscale Funnel (Public Internet HTTPS, Zero Port Forward)
                    </option>
                    <option value="serve_tailnet">
                      Tailscale Serve (Private Tailnet Devices Only)
                    </option>
                  </select>
                </div>
              ) : (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-cf-name`} className="mb-1 block text-xs font-medium">
                    Cloudflare Tunnel Name
                  </label>
                  <input
                    id={`${idPrefix}-cf-name`}
                    data-testid="tunnel-name-input"
                    type="text"
                    value={tunnelConfig.tunnelName}
                    onChange={(e) =>
                      setTunnelConfig((prev) => ({ ...prev, tunnelName: e.target.value }))
                    }
                    className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-control-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              )}

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-tun-domain`}
                  className="mb-1 block text-xs font-medium"
                >
                  {tunnelConfig.provider === 'tailscale_funnel'
                    ? 'Tailscale MagicDNS Hostname (`*.ts.net`)'
                    : 'Public Domain (Cloudflare DNS)'}
                </label>
                <input
                  id={`${idPrefix}-tun-domain`}
                  data-testid="tunnel-domain-input"
                  type="text"
                  value={tunnelConfig.domain}
                  onChange={(e) => handleTunnelDomainChange(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              {tunnelConfig.provider === 'cloudflare_tunnel' && (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-tun-uc`} className="mb-1 block text-xs font-medium">
                    Isolated User-Content Origin (`USERCONTENT_ORIGIN`)
                  </label>
                  <input
                    id={`${idPrefix}-tun-uc`}
                    data-testid="tunnel-usercontent-input"
                    type="text"
                    value={tunnelConfig.usercontentDomain}
                    onChange={(e) =>
                      setTunnelConfig((prev) => ({ ...prev, usercontentDomain: e.target.value }))
                    }
                    className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                    style={{
                      backgroundColor: 'var(--yesson-bg)',
                      borderColor: 'var(--yesson-control-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              )}
            </div>

            <div
              className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <div>
                <p className="text-xs font-semibold">
                  Lock `/host-admin/*` Control Plane to Local Home PC Loopback
                </p>
                <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  Sets <code>HOST_ADMIN_LOOPBACK_ONLY=true</code> so host administration is never
                  exposed through the public tunnel.
                </p>
              </div>
              <Switch
                checked={tunnelConfig.lockHostAdminToLoopback}
                onCheckedChange={(checked) =>
                  setTunnelConfig((prev) => ({ ...prev, lockHostAdminToLoopback: checked }))
                }
                ariaLabel="Lock host admin to loopback"
                data-testid="tunnel-loopback-admin-switch"
              />
            </div>
          </div>
        )}

        {/* Warnings */}
        {activeWarnings.length > 0 && (
          <div
            data-testid="cloud-preset-warnings"
            role="status"
            className="rounded-md border px-3.5 py-2.5 text-xs space-y-1.5"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            {activeWarnings.map((w) => (
              <p key={w} className="flex items-start gap-2">
                <AlertTriangle
                  size={14}
                  className="mt-0.5 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span>{w}</span>
              </p>
            ))}
          </div>
        )}
      </section>

      {/* Generated Config Files Viewer */}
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
            aria-label="Generated preset files"
          >
            {activeFiles.map((file) => {
              const selected = activeFile.id === file.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`cloud-file-tab-${file.id}`}
                  onClick={() =>
                    setActiveFileIdByCategory((prev) => ({ ...prev, [category]: file.id }))
                  }
                  className="rounded-md border px-2.5 py-1.5 text-xs font-mono cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--yesson-accent-bg)' : 'var(--yesson-bg)',
                    color: selected ? 'var(--yesson-accent-fg)' : 'var(--yesson-text)',
                    borderColor: selected
                      ? 'var(--yesson-accent-bg)'
                      : 'var(--yesson-control-border)',
                  }}
                >
                  {file.filename}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="cloud-copy-active-file-btn"
              onClick={() => void handleCopy(activeFile.content, activeFile.filename)}
            >
              <Copy size={13} className="mr-1.5" aria-hidden="true" />
              Copy File
            </Button>
            <Button
              type="button"
              variant="secondary"
              data-testid="cloud-download-active-file-btn"
              onClick={() =>
                downloadTextFile(activeFile.filename, activeFile.content, mimeForFile(activeFile))
              }
            >
              <Download size={13} className="mr-1.5" aria-hidden="true" />
              Download {activeFile.filename}
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="cloud-download-all-btn"
              onClick={handleDownloadAll}
            >
              <Download size={13} className="mr-1.5" aria-hidden="true" />
              Download All
            </Button>
          </div>
        </div>

        <pre
          data-testid="cloud-generated-file-preview"
          className="max-h-96 overflow-auto rounded-md border p-3 text-[11.5px] font-mono leading-relaxed"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
            color: 'var(--yesson-text)',
          }}
        >
          {activeFile.content}
        </pre>

        {/* Quick-Start Command / Checklist */}
        {category === 'docker_vps' && (
          <div className="space-y-2.5">
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <div className="min-w-0 flex-1">
                <span
                  className="flex items-center gap-1 text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <Terminal size={12} aria-hidden="true" />
                  1-Command VPS Bootstrap (run after copying `bootstrap.sh` to your VPS)
                </span>
                <code
                  data-testid="vps-one-command-bootstrap"
                  className="mt-0.5 block overflow-x-auto text-xs font-mono"
                >
                  {vpsPreset.oneCommandBootstrap}
                </code>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void handleCopy(vpsPreset.oneCommandBootstrap, '1-command VPS bootstrap')
                }
              >
                <Copy size={12} className="mr-1.5" aria-hidden="true" />
                Copy
              </Button>
            </div>

            <div
              className="rounded-md border p-3 text-xs space-y-1"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <p className="font-semibold">
                Required DNS Records (point to your VPS IP before running)
              </p>
              <ul
                className="space-y-1 font-mono text-[11.5px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {vpsPreset.dnsRecords.map((rec) => (
                  <li key={rec.host}>
                    {rec.type} · <strong style={{ color: 'var(--yesson-text)' }}>{rec.host}</strong>{' '}
                    → {rec.value}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {(category === 'paas' || category === 'tunnel') && (
          <div
            className="rounded-md border p-3.5 text-xs space-y-2"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            <p className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 size={14} aria-hidden="true" />
              Deployment Checklist (
              {category === 'paas' ? paasPreset.platformLabel : tunnelPreset.providerLabel})
            </p>
            <ol
              className="list-decimal space-y-1 pl-4 text-[11.5px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {(category === 'paas' ? paasPreset.deploySteps : tunnelPreset.setupSteps).map(
                (step) => (
                  <li key={step}>{step}</li>
                ),
              )}
            </ol>
          </div>
        )}
      </section>
    </div>
  );
}
