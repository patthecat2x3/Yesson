import { AdvancedDisclosure, Button, HelpTip, Select, Switch, Tabs } from '@yesson/ui';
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
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { MessageKey } from '../../lib/i18n/types';

export type CloudPresetCategory = 'docker_vps' | 'paas' | 'tunnel';

export interface CloudPresetsPanelProps {
  onNotify: (message: string) => void;
}

const PRESET_CATEGORIES: ReadonlyArray<{
  id: CloudPresetCategory;
  title: MessageKey;
  subtitle: MessageKey;
}> = [
  {
    id: 'docker_vps',
    title: 'hosting.dockerVps',
    subtitle: 'hosting.ubuntuDebianCaddyLetsEncrypt1',
  },
  {
    id: 'paas',
    title: 'hosting.persistentVolumePaaS',
    subtitle: 'hosting.coolifyRailwayFlyIoAndRender',
  },
  {
    id: 'tunnel',
    title: 'hosting.homePcTunnel',
    subtitle: 'hosting.cloudflareTunnelAndTailscaleFunnelZero',
  },
];

function mimeForFile(file: PresetGeneratedFile): string {
  if (file.language === 'yaml') return 'text/yaml;charset=utf-8';
  if (file.language === 'bash') return 'text/x-shellscript;charset=utf-8';
  return 'text/plain;charset=utf-8';
}

export function CloudPresetsPanel({ onNotify }: CloudPresetsPanelProps) {
  const { t, tSource } = useI18n();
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

  const vpsPreset = useMemo(() => generateDockerVpsPreset(vpsConfig, t), [vpsConfig, t]);
  const paasPreset = useMemo(() => generatePaasPreset(paasConfig, t), [paasConfig, t]);
  const tunnelPreset = useMemo(() => generateTunnelPreset(tunnelConfig, t), [tunnelConfig, t]);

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
      onNotify(t('hosting.labelCopied', { label }));
    } catch {
      onNotify(t('hosting.unableToCopyLabel', { label }));
    }
  };

  const handleDownloadAll = () => {
    for (const file of activeFiles) {
      downloadTextFile(file.filename, file.content, mimeForFile(file));
    }
    onNotify(
      t('hosting.downloadedCountCategoryPresetFiles', {
        count: activeFiles.length,
        category: category.replace('_', ' '),
      }),
    );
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
    onNotify(t('hosting.regeneratedFresh32ByteCryptographicSecrets'));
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
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Cloud size={16} aria-hidden="true" />
              {t('hosting.cloudVpsAndTunnelPresets')}
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('hosting.generateReadyToRunConfigsFor')}
            </p>
          </div>

          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="cloud-regenerate-secrets-btn"
            onClick={handleRegenerateSecrets}
          >
            <KeyRound size={13} aria-hidden="true" />
            <span>{t('hosting.regenerateSecrets')}</span>
          </Button>
        </div>

        <div
          role="tablist"
          aria-label={t('hosting.cloudAndTunnelDeploymentPresets')}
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
                  {t(item.title)}
                </span>
                <span
                  className="text-[11.5px]"
                  style={{ color: selected ? 'var(--yesson-text)' : 'var(--yesson-text-muted)' }}
                >
                  {t(item.subtitle)}
                </span>
              </button>
            );
          })}
        </div>

        {/* (a) Docker VPS Form */}
        {category === 'docker_vps' && (
          <div data-testid="cloud-vps-form" className="space-y-4 pt-1">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-provider`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.vpsProviderOsTarget')}
                </label>
                <Select
                  id={`${idPrefix}-vps-provider`}
                  data-testid="vps-provider-select"
                  fullWidth
                  value={vpsConfig.provider}
                  onValueChange={(val) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      provider: val as DockerVpsProvider,
                    }))
                  }
                  options={(Object.keys(DOCKER_VPS_PROVIDER_META) as DockerVpsProvider[]).map(
                    (key) => ({
                      value: key,
                      label: tSource(DOCKER_VPS_PROVIDER_META[key].label),
                    }),
                  )}
                />
                <p className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {tSource(DOCKER_VPS_PROVIDER_META[vpsConfig.provider].recommendedPlan)}
                </p>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-vps-ram`} className="mb-1 block text-xs font-medium">
                  {t('hosting.vpsRamTier')}
                </label>
                <Select
                  id={`${idPrefix}-vps-ram`}
                  data-testid="vps-ram-select"
                  fullWidth
                  value={String(vpsConfig.ramTierMb)}
                  onValueChange={(val) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      ramTierMb: Number(val) as 512 | 1024 | 2048 | 4096,
                    }))
                  }
                  options={[
                    { value: '512', label: t('hosting.512MiBDegradedPdfMarkdownHtml') },
                    { value: '1024', label: t('hosting.1GiBMinimumForPdfExport') },
                    { value: '2048', label: t('hosting.2GiBRecommended') },
                    { value: '4096', label: t('hosting.4GiBTeamOracleFreeArm') },
                  ]}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-vps-preset`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.securityPreset')}
                </label>
                <Select
                  id={`${idPrefix}-vps-preset`}
                  data-testid="vps-security-preset-select"
                  fullWidth
                  value={vpsConfig.securityPreset}
                  onValueChange={(val) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      securityPreset: val as HostingSecurityPreset,
                    }))
                  }
                  options={[
                    { value: 'low', label: t('security.level.low') },
                    { value: 'medium', label: t('hosting.mediumDefault') },
                    { value: 'high', label: t('hosting.highHardened') },
                    { value: 'extreme', label: t('hosting.extremeZeroTrust') },
                  ]}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-domain`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.publicDomainLetsEncryptAutomaticHttps')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-vps-usercontent`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.isolatedUserContentOrigin')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor={`${idPrefix}-vps-acme`} className="mb-1 block text-xs font-medium">
                  {t('hosting.letsEncryptAcmeEmail')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-vps-storage`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.blobStorage')}
                </label>
                <Select
                  id={`${idPrefix}-vps-storage`}
                  data-testid="vps-storage-select"
                  fullWidth
                  value={vpsConfig.blobStorage}
                  onValueChange={(val) =>
                    setVpsConfig((prev) => ({
                      ...prev,
                      blobStorage: val as VpsBlobStorageMode,
                    }))
                  }
                  options={[
                    { value: 'local-fs', label: t('hosting.localSsdVolumeLocalFs') },
                    { value: 'seaweedfs', label: t('hosting.selfHostedSeaweedFSS3') },
                    { value: 'external_s3', label: t('hosting.externalS3CloudflareR2BackblazeB2') },
                  ]}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-vps-ssh`} className="mb-1 block text-xs font-medium">
                  {t('hosting.sshPortUfwAllow')}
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
                    borderColor: 'var(--yesson-border)',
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
                    {t('hosting.s3EndpointUrl')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-vps-s3-reg`}
                    className="mb-1 block text-xs font-medium"
                  >
                    {t('hosting.s3Region')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-vps-s3-bkt`}
                    className="mb-1 block text-xs font-medium"
                  >
                    {t('hosting.s3Bucket')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              </div>
            )}

            <AdvancedDisclosure
              label={t('hosting.advancedServerOptions')}
              description={t('hosting.swapMemoryValkeyCacheAndRemote')}
              count={3}
              data-testid="vps-advanced-options"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div
                  className="flex items-center justify-between gap-2 rounded-md border px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--yesson-bg-subtle)',
                    borderColor: 'var(--yesson-border)',
                  }}
                >
                  <div>
                    <div className="flex items-center gap-1">
                      <p className="text-xs font-semibold">{t('hosting.2GiBSwapMemory')}</p>
                      <HelpTip
                        content={t('hosting.addsDiskSwapSpaceSoSmall')}
                        ariaLabel={t('hosting.aboutSwapMemory')}
                      />
                    </div>
                    <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('hosting.recommendedOn12GiBVps')}
                    </p>
                  </div>
                  <Switch
                    checked={vpsConfig.installSwap}
                    onCheckedChange={(checked) =>
                      setVpsConfig((prev) => ({ ...prev, installSwap: checked }))
                    }
                    ariaLabel={t('hosting.create2GiBSwapfile')}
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
                    <p className="text-xs font-semibold">{t('hosting.valkeyCache')}</p>
                    <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('hosting.optionalForMultiServerSync')}
                    </p>
                  </div>
                  <Switch
                    checked={vpsConfig.enableValkey}
                    onCheckedChange={(checked) =>
                      setVpsConfig((prev) => ({ ...prev, enableValkey: checked }))
                    }
                    ariaLabel={t('hosting.enableValkeyOnVps')}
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
                    <p className="text-xs font-semibold">{t('hosting.remoteAiAccessMcp')}</p>
                    <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                      {t('hosting.connectExternalAiAssistants')}
                    </p>
                  </div>
                  <Switch
                    checked={vpsConfig.enableMcp}
                    onCheckedChange={(checked) =>
                      setVpsConfig((prev) => ({ ...prev, enableMcp: checked }))
                    }
                    ariaLabel={t('hosting.enableMcpOnVps')}
                    data-testid="vps-mcp-switch"
                  />
                </div>
              </div>
            </AdvancedDisclosure>
          </div>
        )}

        {/* (b) Persistent-Volume PaaS Form */}
        {category === 'paas' && (
          <div data-testid="cloud-paas-form" className="space-y-4 pt-1">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-paas-platform`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.paaSPlatform')}
                </label>
                <Select
                  id={`${idPrefix}-paas-platform`}
                  data-testid="paas-platform-select"
                  value={paasConfig.platform}
                  onValueChange={(val) => {
                    const nextPlatform = val as PaasPlatform;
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
                  options={(Object.keys(PAAS_PLATFORM_META) as PaasPlatform[]).map((p) => ({
                    value: p,
                    label: tSource(PAAS_PLATFORM_META[p].label),
                  }))}
                />
                <p className="mt-1 text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {tSource(PAAS_PLATFORM_META[paasConfig.platform].summary)}
                </p>
              </div>

              <div>
                <label htmlFor={`${idPrefix}-paas-app`} className="mb-1 block text-xs font-medium">
                  {t('hosting.appServiceName')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-paas-region`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.region')}
                </label>
                <input
                  id={`${idPrefix}-paas-region`}
                  data-testid="paas-region-input"
                  type="text"
                  value={paasConfig.region}
                  onChange={(e) => setPaasConfig((prev) => ({ ...prev, region: e.target.value }))}
                  placeholder={t('hosting.iadFraOregon')}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-paas-domain`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.customDomain')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-paas-storage`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.blobStorageWiring')}
                </label>
                <Select
                  id={`${idPrefix}-paas-storage`}
                  data-testid="paas-storage-select"
                  value={paasConfig.blobStorage}
                  onValueChange={(val) =>
                    setPaasConfig((prev) => ({
                      ...prev,
                      blobStorage: val as PaasBlobStorageMode,
                    }))
                  }
                  options={[
                    { value: 'volume', label: t('hosting.persistentVolumeVarLibYesson') },
                    { value: 's3', label: t('hosting.externalS3CloudflareR2BackblazeB2S3') },
                  ]}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-paas-ram`} className="mb-1 block text-xs font-medium">
                  {t('hosting.containerMemory')}
                </label>
                <Select
                  id={`${idPrefix}-paas-ram`}
                  data-testid="paas-ram-select"
                  value={String(paasConfig.memoryMb)}
                  onValueChange={(val) =>
                    setPaasConfig((prev) => ({
                      ...prev,
                      memoryMb: Number(val) as 512 | 1024 | 2048,
                    }))
                  }
                  options={[
                    { value: '512', label: t('hosting.512MiBDegradedPdfMarkdownHtml') },
                    { value: '1024', label: t('hosting.1GiBPdfExportEnabled') },
                    { value: '2048', label: t('hosting.2GiBRecommended') },
                  ]}
                />
              </div>
            </div>

            {paasConfig.blobStorage === 'volume' ? (
              <div className="max-w-xs">
                <label
                  htmlFor={`${idPrefix}-paas-vol-gb`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.persistentVolumeSizeGb')}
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
                    borderColor: 'var(--yesson-border)',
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
                    {t('hosting.s3Endpoint')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-paas-s3-reg`}
                    className="mb-1 block text-xs font-medium"
                  >
                    {t('hosting.s3Region')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-paas-s3-bkt`}
                    className="mb-1 block text-xs font-medium"
                  >
                    {t('hosting.s3Bucket')}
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
                      borderColor: 'var(--yesson-border)',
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
            <div className="grid gap-3 md:grid-cols-2">
              <div className="md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-tunnel-provider`}
                  className="mb-1 block text-xs font-medium"
                >
                  {t('hosting.zeroPortForwardTunnelProvider')}
                </label>
                <Select
                  id={`${idPrefix}-tunnel-provider`}
                  data-testid="tunnel-provider-select"
                  value={tunnelConfig.provider}
                  onValueChange={(val) => {
                    const nextProv = val as TunnelProvider;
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
                  options={[
                    {
                      value: 'cloudflare_tunnel',
                      label: t('hosting.cloudflareTunnelCustomDomainHttps'),
                    },
                    {
                      value: 'tailscale_funnel',
                      label: 'Tailscale Funnel / Serve (*.ts.net HTTPS)',
                    },
                  ]}
                />
              </div>

              {tunnelConfig.provider === 'tailscale_funnel' ? (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-ts-mode`} className="mb-1 block text-xs font-medium">
                    {t('hosting.tailscaleExposureScope')}
                  </label>
                  <Select
                    id={`${idPrefix}-ts-mode`}
                    data-testid="tunnel-tailscale-mode-select"
                    value={tunnelConfig.tailscaleMode}
                    onValueChange={(val) =>
                      setTunnelConfig((prev) => ({
                        ...prev,
                        tailscaleMode: val as TailscaleExposureMode,
                      }))
                    }
                    options={[
                      {
                        value: 'funnel_public',
                        label: t('hosting.tailscaleFunnelPublicInternetHttpsZero'),
                      },
                      {
                        value: 'serve_tailnet',
                        label: t('hosting.tailscaleServePrivateTailnetDevicesOnly'),
                      },
                    ]}
                  />
                </div>
              ) : (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-cf-name`} className="mb-1 block text-xs font-medium">
                    {t('hosting.cloudflareTunnelName')}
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
                      borderColor: 'var(--yesson-border)',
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
                    ? t('hosting.tailscaleMagicDNSHostnameTsNet')
                    : t('hosting.publicDomainCloudflareDns')}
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
                    borderColor: 'var(--yesson-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              {tunnelConfig.provider === 'cloudflare_tunnel' && (
                <div className="md:col-span-2">
                  <label htmlFor={`${idPrefix}-tun-uc`} className="mb-1 block text-xs font-medium">
                    {t('hosting.isolatedUserContentOrigin')}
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
                      borderColor: 'var(--yesson-border)',
                      color: 'var(--yesson-text)',
                    }}
                  />
                </div>
              )}
            </div>

            <AdvancedDisclosure
              label={t('hosting.advancedHostSecurity')}
              description={t('hosting.restrictHostAdministrationToThisComputer')}
              data-testid="tunnel-advanced-options"
            >
              <div
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-semibold">
                      {t('hosting.keepHostAdministrationRestrictedToThis')}
                    </p>
                    <HelpTip
                      content={t('hosting.blocksHostManagementRoutesOverThe')}
                      ariaLabel={t('hosting.aboutLocalOnlyHostAdministration')}
                    />
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('hosting.preventsHostManagementActionsFromBeing')}
                  </p>
                </div>
                <Switch
                  checked={tunnelConfig.lockHostAdminToLoopback}
                  onCheckedChange={(checked) =>
                    setTunnelConfig((prev) => ({ ...prev, lockHostAdminToLoopback: checked }))
                  }
                  ariaLabel={t('hosting.lockHostAdminToLoopback')}
                  data-testid="tunnel-loopback-admin-switch"
                />
              </div>
            </AdvancedDisclosure>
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
                  className="mt-0.5 shrink-0"
                  style={{ color: 'var(--yesson-status-warn-fg)' }}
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
          <Tabs
            variant="segmented"
            ariaLabel={t('hosting.generatedPresetFiles')}
            value={activeFile.id}
            onValueChange={(val) =>
              setActiveFileIdByCategory((prev) => ({ ...prev, [category]: val }))
            }
            options={activeFiles.map((file) => ({
              value: file.id,
              label: file.filename,
              'data-testid': `cloud-file-tab-${file.id}`,
            }))}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              data-testid="cloud-copy-active-file-btn"
              onClick={() => void handleCopy(activeFile.content, activeFile.filename)}
            >
              <Copy size={13} className="mr-1.5" aria-hidden="true" />
              {t('hosting.copyFile')}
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
              {t('hosting.downloadFilename', { filename: activeFile.filename })}
            </Button>
            <Button
              type="button"
              variant="primary"
              data-testid="cloud-download-all-btn"
              onClick={handleDownloadAll}
            >
              <Download size={13} className="mr-1.5" aria-hidden="true" />
              {t('hosting.downloadAll')}
            </Button>
          </div>
        </div>

        <pre
          data-testid="cloud-generated-file-preview"
          tabIndex={0}
          aria-label={t('hosting.generatedConfigurationFilePreview')}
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
                  {t('hosting.vpsBootstrapCommandRunAfterCopying')}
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
                  void handleCopy(vpsPreset.oneCommandBootstrap, t('hosting.1CommandVpsBootstrap'))
                }
              >
                <Copy size={12} className="mr-1.5" aria-hidden="true" />
                {t('common.copy')}
              </Button>
            </div>

            <div
              className="rounded-md border p-3 text-xs space-y-1"
              style={{
                backgroundColor: 'var(--yesson-bg-subtle)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              <p className="font-semibold">{t('hosting.requiredDnsRecordsPointToYour')}</p>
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
              {t('hosting.deploymentChecklistValue', {
                value: category === 'paas' ? paasPreset.platformLabel : tunnelPreset.providerLabel,
              })}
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
