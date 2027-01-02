import { AdvancedDisclosure, Button, HelpTip } from '@yesson/ui';
import { Check, Copy, Globe, KeyRound, Laptop, Network, ShieldCheck, X } from 'lucide-react';
import { useState } from 'react';
import { getServerRootUrl } from '../lib/server-config';
import { useI18n } from '../lib/i18n/I18nProvider';

export type ConnectivityTierId = 'remote_mcp' | 'openapi_actions' | 'local_bridge';

export interface ConnectionsSetupDrawerProps {
  open: boolean;
  onClose: () => void;
}

function resolveDisplayOrigins(): { apiOrigin: string; mcpOrigin: string } {
  const configured = getServerRootUrl();
  if (configured) {
    return {
      apiOrigin: configured,
      mcpOrigin: configured.replace(/:3001$/, ':3002'),
    };
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    const apiOrigin = origin.endsWith(':5173') ? origin.replace(/:5173$/, ':3001') : origin;
    const mcpOrigin = apiOrigin.replace(/:3001$/, ':3002');
    return { apiOrigin, mcpOrigin };
  }
  return {
    apiOrigin: 'https://yesson.example.com',
    mcpOrigin: 'https://mcp.yesson.example.com',
  };
}

export function ConnectionsSetupDrawer({ open, onClose }: ConnectionsSetupDrawerProps) {
  const { t } = useI18n();
  const [activeTier, setActiveTier] = useState<ConnectivityTierId>('remote_mcp');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const { apiOrigin, mcpOrigin } = resolveDisplayOrigins();
  const mcpEndpoint = `${mcpOrigin}/mcp`;
  const rfc9728Url = `${mcpOrigin}/.well-known/oauth-protected-resource`;
  const rfc8414Url = `${apiOrigin}/.well-known/oauth-authorization-server`;
  const openApiUrl = `${apiOrigin}/openapi.json`;
  const stdioConfigJson = JSON.stringify(
    {
      mcpServers: {
        yesson: {
          command: 'yesson',
          args: ['mcp', 'stdio'],
          env: {
            YESSON_API_URL: apiOrigin,
            YESSON_API_TOKEN: '<your-scoped-integration-token>',
          },
        },
      },
    },
    null,
    2,
  );

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  };

  return (
    <div
      data-testid="connections-setup-drawer"
      role="region"
      aria-label={t('connections.externalAiAndClientConnectivitySetup')}
      className="rounded-lg border p-3.5 space-y-3"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-subtle)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 font-semibold text-[13px]">
            <Network size={14} />
            <span>{t('connections.connectAiAssistantsAndExternalTools')}</span>
            <HelpTip
              content={t('connections.allConnectionMethodsEnforcePageLevel')}
              ariaLabel={t('connections.aboutConnectionSecurity')}
            />
          </div>
          <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.chooseHowYourExternalAiAssistant')}
          </p>
        </div>
        <button
          type="button"
          data-testid="connections-setup-drawer-close"
          aria-label={t('connections.closeConnectivitySetup')}
          onClick={onClose}
          className="rounded p-1 transition-colors"
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <X size={14} />
        </button>
      </div>

      {/* 3 Verified Connectivity Tiers */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3" role="tablist">
        {(
          [
            {
              id: 'remote_mcp',
              label: t('connections.publicHttpsRemoteMcp'),
              sub: t('connections.claudeWebChatGPTConnectors'),
              icon: Globe,
            },
            {
              id: 'openapi_actions',
              label: t('connections.openAPIActionsExtensions'),
              sub: t('connections.restFallbackWithoutRemoteMcp'),
              icon: KeyRound,
            },
            {
              id: 'local_bridge',
              label: t('connections.localLanBridge'),
              sub: t('connections.yessonMcpStdioSecureTunnel'),
              icon: Laptop,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTier === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`connectivity-tab-${tab.id}`}
              onClick={() => setActiveTier(tab.id)}
              className="rounded-md border p-2 text-left transition-colors"
              style={{
                borderColor: active ? 'var(--yesson-accent)' : 'var(--yesson-border)',
                backgroundColor: active ? 'var(--yesson-bg)' : 'transparent',
              }}
            >
              <div className="flex items-center gap-1.5 font-medium text-[11px]">
                <Icon size={12} />
                <span>{tab.label}</span>
              </div>
              <div className="mt-0.5 text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {tab.sub}
              </div>
            </button>
          );
        })}
      </div>

      {/* Tier 1: Public HTTPS Remote MCP */}
      {activeTier === 'remote_mcp' && (
        <div data-testid="connectivity-panel-remote-mcp" className="space-y-2.5 text-[11px]">
          <p style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.for')} <strong>Claude Web</strong>,{' '}
            <strong>{t('connections.chatGPTCustomConnectors')}</strong>
            {t('connections.andWebAiAssistantsRequiresAn')}
          </p>

          <div className="space-y-0.5">
            <div className="text-[10px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('connections.mcpServerUrl')}
            </div>
            <div className="flex items-center gap-1.5">
              <code
                className="flex-1 truncate rounded border px-2 py-1 font-mono text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }}
              >
                {mcpEndpoint}
              </code>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('connections.copyMcpServerUrl')}
                onClick={() => copyText('mcp-url', mcpEndpoint)}
              >
                {copiedId === 'mcp-url' ? <Check size={11} /> : <Copy size={11} />}
              </Button>
            </div>
          </div>

          <AdvancedDisclosure label={t('connections.oAuthDiscoveryEndpoints')}>
            <div className="space-y-1.5">
              {[
                {
                  id: 'protected-resource',
                  label: t('connections.protectedResourceMetadata'),
                  value: rfc9728Url,
                },
                {
                  id: 'auth-server',
                  label: t('connections.authorizationServerMetadata'),
                  value: rfc8414Url,
                },
              ].map((row) => (
                <div key={row.id} className="space-y-0.5">
                  <div
                    className="text-[10px] font-medium"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {row.label}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <code
                      className="flex-1 truncate rounded border px-2 py-1 font-mono text-[11px]"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg)',
                      }}
                    >
                      {row.value}
                    </code>
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('connections.copyLabel', { label: row.label })}
                      onClick={() => copyText(row.id, row.value)}
                    >
                      {copiedId === row.id ? <Check size={11} /> : <Copy size={11} />}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </AdvancedDisclosure>

          <div
            className="flex items-start gap-1.5 rounded border p-2 text-[10px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <ShieldCheck size={13} className="shrink-0 mt-0.5" />
            <span>
              <strong>{t('connections.readOnlyByDefault')}</strong>{' '}
              {t('connections.newExternalOAuthAppsCanSearch')}
            </span>
          </div>
        </div>
      )}

      {/* Tier 2: OpenAPI Actions / Extensions Fallback */}
      {activeTier === 'openapi_actions' && (
        <div data-testid="connectivity-panel-openapi-actions" className="space-y-2.5 text-[11px]">
          <p style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.fallbackForWebPlatformsCustomGpt')} <strong>OpenAPI 3.1</strong>{' '}
            {t('connections.specificationWithoutArbitraryRemoteMcpSupport')}
          </p>

          <div className="space-y-0.5">
            <div className="text-[10px] font-medium" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('connections.openAPI31SpecificationUrl')}
            </div>
            <div className="flex items-center gap-1.5">
              <code
                className="flex-1 truncate rounded border px-2 py-1 font-mono text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }}
              >
                {openApiUrl}
              </code>
              <Button
                size="sm"
                variant="secondary"
                aria-label={t('connections.copyOpenAPIUrl')}
                onClick={() => copyText('openapi-url', openApiUrl)}
              >
                {copiedId === 'openapi-url' ? <Check size={11} /> : <Copy size={11} />}
              </Button>
            </div>
          </div>

          <div
            className="rounded border p-2 space-y-1 font-mono text-[10px]"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            <div className="font-sans font-semibold text-[11px] mb-1">
              {t('connections.botAclRetrievalEndpointsRequire')} <code>read_retrieval</code> +{' '}
              <code>Notion-Version: 2026-12-01</code>)
            </div>
            <div>{t('connections.postV1RetrievalSearchHybridLexical')}</div>
            <div>{t('connections.getV1RetrievalPagesAnd123')}</div>
            <div>{t('connections.getV1RetrievalBlocksAnd123')}</div>
            <div>{t('connections.getV1RetrievalGraph13')}</div>
          </div>
        </div>
      )}

      {/* Tier 3: Local / LAN Bridge */}
      {activeTier === 'local_bridge' && (
        <div data-testid="connectivity-panel-local-bridge" className="space-y-2.5 text-[11px]">
          <p style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.for')} <strong>Claude Desktop</strong>, <strong>Cursor</strong>,{' '}
            <strong>Codex</strong>
            {t('connections.and')} <strong>Gemini CLI</strong>{' '}
            {t('connections.onYourComputerWorksOfflineWith')}
          </p>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span
                className="text-[10px] font-medium"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                {t('connections.desktopMcpConfiguration')}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => copyText('stdio-json', stdioConfigJson)}
              >
                {copiedId === 'stdio-json' ? (
                  <Check size={11} className="mr-1" />
                ) : (
                  <Copy size={11} className="mr-1" />
                )}
                {t('connections.copyJson')}
              </Button>
            </div>
            <pre
              className="overflow-x-auto rounded border p-2 font-mono text-[10px]"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              {stdioConfigJson}
            </pre>
          </div>

          <div
            className="rounded border p-2 text-[10px] space-y-1"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            <div>
              <strong>{t('connections.optionalSecureTunnel')}</strong>{' '}
              {t('connections.toReachAHomeServerFrom')} <strong>Cloudflare Tunnel</strong>{' '}
              {t('connections.or')} <strong>Tailscale Funnel</strong> {t('connections.configInThe')}{' '}
              <a href="/hosting" className="underline">
                {t('nav.hostingPortal')}
              </a>
              .
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
