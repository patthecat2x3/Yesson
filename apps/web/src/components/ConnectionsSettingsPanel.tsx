import {
  DEFAULT_INTEGRATION_CAPABILITIES,
  DEFAULT_OAUTH_READ_ONLY_CAPABILITIES,
  type IntegrationApp,
  type IntegrationCapabilities,
  type IntegrationKind,
  type UserInfoCapability,
} from '@yesson/contracts';
import { Button, Checkbox, HelpTip, Select, Tooltip } from '@yesson/ui';
import {
  Check,
  Copy,
  KeyRound,
  Network,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createIntegration,
  deleteIntegration,
  listIntegrations,
  revokeOAuthGrant,
  rotateIntegrationSecret,
  updateIntegration,
} from '../lib/integrations';
import { ConnectionsSetupDrawer } from './ConnectionsSetupDrawer';
import { IntegrationWebhooksSection } from './IntegrationWebhooksSection';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface ConnectionsSettingsPanelProps {
  workspaceId: string;
  actorId?: string | undefined;
  isLocalOnlyMode?: boolean | undefined;
  isConnectedToServer?: boolean | undefined;
  onConnectServer?: (() => void) | undefined;
  onOpenSearchRag?: (() => void) | undefined;
}

function defaultCapabilitiesForKind(kind: IntegrationKind): IntegrationCapabilities {
  return kind === 'public_oauth'
    ? { ...DEFAULT_OAUTH_READ_ONLY_CAPABILITIES }
    : { ...DEFAULT_INTEGRATION_CAPABILITIES };
}

export function ConnectionsSettingsPanel({
  workspaceId,
  actorId,
  isLocalOnlyMode = false,
  isConnectedToServer,
  onConnectServer,
  onOpenSearchRag,
}: ConnectionsSettingsPanelProps) {
  const { t } = useI18n();
  const isOfflineLocal = isConnectedToServer === false || isLocalOnlyMode;
  const [integrations, setIntegrations] = useState<IntegrationApp[]>([]);
  const [loading, setLoading] = useState(!isOfflineLocal);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | IntegrationKind>('all');

  const [showCreate, setShowCreate] = useState(false);
  const [showConnectivitySetup, setShowConnectivitySetup] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<IntegrationKind>('internal');
  const [capabilities, setCapabilities] = useState<IntegrationCapabilities>(() =>
    defaultCapabilitiesForKind('internal'),
  );
  const [redirectUrisText, setRedirectUrisText] = useState('https://example.com/oauth/callback');
  const [submitting, setSubmitting] = useState(false);

  const [revealedSecret, setRevealedSecret] = useState<{
    label: string;
    value: string;
    appName: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const refresh = useCallback(async () => {
    if (isOfflineLocal) {
      setIntegrations([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listIntegrations(workspaceId, actorId);
      setIntegrations(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToLoadIntegrations'));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, actorId, isOfflineLocal, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCreate = async () => {
    if (!name.trim()) {
      setError(t('connections.integrationNameIsRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const redirectUris =
        kind === 'public_oauth'
          ? redirectUrisText
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];

      const res = await createIntegration(
        {
          workspace_id: workspaceId,
          name: name.trim(),
          description: description.trim(),
          kind,
          capabilities,
          redirect_uris: redirectUris,
        },
        actorId,
      );
      setShowCreate(false);
      setName('');
      setDescription('');
      setCapabilities(defaultCapabilitiesForKind(kind));

      const secretVal = res.secret ?? res.client_secret;
      if (secretVal) {
        setRevealedSecret({
          label:
            kind === 'internal'
              ? t('connections.internalIntegrationSecret')
              : t('connections.oAuthClientSecret'),
          value: secretVal,
          appName: res.integration.name,
        });
        setCopiedSecret(false);
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToCreateIntegration'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRotate = async (app: IntegrationApp) => {
    setError(null);
    try {
      const rotated = await rotateIntegrationSecret(workspaceId, app.id, actorId);
      setRevealedSecret({
        label:
          app.kind === 'internal'
            ? t('connections.rotatedInternalSecret')
            : t('connections.rotatedOAuthClientSecret'),
        value: rotated.secret,
        appName: app.name,
      });
      setCopiedSecret(false);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToRotateSecret'));
    }
  };

  const handleToggleActive = async (app: IntegrationApp) => {
    setError(null);
    try {
      await updateIntegration(
        app.id,
        { workspace_id: workspaceId, is_active: !app.is_active },
        actorId,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToUpdateIntegration'));
    }
  };

  const handleDelete = async (app: IntegrationApp) => {
    setError(null);
    try {
      await deleteIntegration(workspaceId, app.id, actorId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToDeleteIntegration'));
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    setError(null);
    try {
      await revokeOAuthGrant(workspaceId, grantId, actorId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('connections.failedToRevokeOAuthGrant'));
    }
  };

  const filtered = integrations.filter((item) => filter === 'all' || item.kind === filter);

  return (
    <section data-testid="connections-settings-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <p className="leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.connectExternalAiAssistantsClaudeChatGPT')}
          </p>
          <HelpTip
            content={t('connections.grantAccessToSpecificPagesOr')}
            ariaLabel={t('connections.aboutConnectionPermissions')}
          />
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSearchRag && (
            <Button
              data-testid="connections-open-search-rag-btn"
              size="sm"
              variant="ghost"
              onClick={onOpenSearchRag}
            >
              {t('connections.aiSearchSettings')}
            </Button>
          )}
          <Button
            data-testid="connections-setup-drawer-btn"
            size="sm"
            variant="secondary"
            onClick={() => setShowConnectivitySetup((v) => !v)}
          >
            <Network size={13} />
            {t('connections.connectAiMcp')}
          </Button>
          <Button
            data-testid="connections-new-btn"
            size="sm"
            variant="primary"
            onClick={() => setShowCreate((v) => !v)}
          >
            <Plus size={13} />
            {t('connections.newIntegration')}
          </Button>
        </div>
      </div>

      {/* Verified Per-Client Connectivity Setup Drawer (SDD-05 v2.0) */}
      <ConnectionsSetupDrawer
        open={showConnectivitySetup}
        onClose={() => setShowConnectivitySetup(false)}
      />

      {/* Local-Only Calm Empty State */}
      {isOfflineLocal && (
        <div
          data-testid="connections-local-only-notice"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-text-muted)',
          }}
        >
          <span>{t('connections.apiTokensOAuth21Apps')}</span>
          {onConnectServer && (
            <Button size="sm" variant="secondary" onClick={onConnectServer}>
              {t('common.connectServer2')}
            </Button>
          )}
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5">
        {(['all', 'internal', 'public_oauth'] as const).map((f) => (
          <button
            key={f}
            type="button"
            data-testid={`connections-filter-${f}`}
            onClick={() => setFilter(f)}
            className="rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors"
            style={{
              borderColor: filter === f ? 'var(--yesson-accent)' : 'var(--yesson-border)',
              backgroundColor: filter === f ? 'var(--yesson-bg-subtle)' : 'transparent',
            }}
          >
            {f === 'all'
              ? t('common.all')
              : f === 'internal'
                ? t('connections.internal')
                : 'OAuth 2.1'}
          </button>
        ))}
      </div>

      {/* One-time Secret Reveal Banner */}
      {revealedSecret && (
        <div
          data-testid="connections-secret-banner"
          className="rounded-lg border p-3 space-y-2"
          style={{
            borderColor: 'var(--yesson-accent)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5">
              <KeyRound size={13} />
              {revealedSecret.label} — {revealedSecret.appName}
            </span>
            <button
              type="button"
              className="text-[11px] underline"
              style={{ color: 'var(--yesson-text-muted)' }}
              onClick={() => setRevealedSecret(null)}
            >
              {t('connections.dismiss')}
            </button>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.copyAndStoreThisSecretNow')}
          </p>
          <div className="flex items-center gap-2">
            <code
              data-testid="connections-secret-value"
              className="flex-1 truncate rounded border px-2 py-1 text-[11px] font-mono select-all"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              {revealedSecret.value}
            </code>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(revealedSecret.value);
                setCopiedSecret(true);
              }}
            >
              {copiedSecret ? <Check size={12} /> : <Copy size={12} />}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div
          data-testid="connections-error"
          className="rounded-md border px-3 py-2 text-[11px]"
          style={{
            borderColor: 'var(--yesson-status-critical-border)',
            backgroundColor: 'var(--yesson-status-critical-bg)',
            color: 'var(--yesson-status-critical-fg)',
          }}
        >
          {error}
        </div>
      )}

      {/* Create Form */}
      {showCreate && (
        <div
          data-testid="connections-create-form"
          className="rounded-lg border p-3.5 space-y-3"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="font-semibold text-[13px]">{t('connections.createIntegration')}</div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium">{t('connections.name')}</span>
              <input
                data-testid="connections-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('connections.eGCiSyncBot')}
                className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-medium">{t('search.type')}</span>
              <Select
                data-testid="connections-kind-select"
                ariaLabel={t('connections.integrationType')}
                value={kind}
                onValueChange={(val) => {
                  const nextKind = val as IntegrationKind;
                  setKind(nextKind);
                  setCapabilities(defaultCapabilitiesForKind(nextKind));
                }}
                options={[
                  { value: 'internal', label: t('connections.internalIntegrationBearerToken') },
                  {
                    value: 'public_oauth',
                    label: t('connections.publicOAuth21AppPkce'),
                  },
                ]}
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium">{t('nav.description')}</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('connections.optionalDescription')}
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none"
              style={{ borderColor: 'var(--yesson-border)' }}
            />
          </label>

          {kind === 'public_oauth' && (
            <label className="block space-y-1">
              <span className="flex items-center gap-1.5 text-[11px] font-medium">
                {t('connections.allowedRedirectURIsOnePerLine')}
                <span
                  className="rounded px-1.5 py-0.5 text-[10px]"
                  style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                >
                  {t('connections.pkceS256Required')}
                </span>
              </span>
              <textarea
                data-testid="connections-redirect-uris-input"
                rows={2}
                value={redirectUrisText}
                onChange={(e) => setRedirectUrisText(e.target.value)}
                className="w-full rounded-md border bg-transparent px-2.5 py-1.5 font-mono text-[11px] outline-none"
                style={{ borderColor: 'var(--yesson-border)' }}
              />
            </label>
          )}

          {/* Scopes / Capabilities */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="text-[11px] font-medium">{t('connections.capabilities')}</div>
              {kind === 'public_oauth' && (
                <span
                  data-testid="connections-oauth-readonly-badge"
                  className="rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: 'var(--yesson-bg-hover)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  {t('connections.readOnlyDefault')}
                  <code>read_content</code>, <code>read_comments</code>, <code>read_retrieval</code>
                  {t('connections.writesRequireOptIn')}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  ['read_content', t('connections.readContent')],
                  ['read_comments', t('connections.readComments')],
                  ['read_retrieval', t('connections.readRetrievalV1Retrieval')],
                  ['insert_content', t('connections.insertContentWrite')],
                  ['update_content', t('connections.updateContentWrite')],
                  ['insert_comments', t('connections.insertCommentsWrite')],
                ] as const
              ).map(([capKey, label]) => (
                <Checkbox
                  key={capKey}
                  data-testid={`connections-cap-${capKey}`}
                  checked={capabilities[capKey]}
                  onCheckedChange={(checked) =>
                    setCapabilities((prev) => ({ ...prev, [capKey]: checked }))
                  }
                  label={<span className="text-xs">{label}</span>}
                />
              ))}
            </div>
            <div className="pt-1">
              <span className="block text-[11px] font-medium mb-1">
                {t('connections.userInformation')}
              </span>
              <Select
                ariaLabel={t('connections.userInformationAccess')}
                value={capabilities.read_user_info}
                onValueChange={(val) =>
                  setCapabilities((prev) => ({
                    ...prev,
                    read_user_info: val as UserInfoCapability,
                  }))
                }
                className="h-7 text-[11px]"
                options={[
                  { value: 'none', label: t('connections.noUserInformation') },
                  { value: 'no_email', label: t('connections.readUserInfoWithoutEmail') },
                  { value: 'with_email', label: t('connections.readUserInfoIncludingEmail') },
                ]}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setShowCreate(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              data-testid="connections-submit-create-btn"
              size="sm"
              variant="primary"
              disabled={submitting}
              onClick={() => void handleCreate()}
            >
              {submitting ? t('common.creating') : t('nav.create')}
            </Button>
          </div>
        </div>
      )}

      {/* Integration List */}
      {loading ? (
        <div className="py-4 text-center" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('connections.loadingIntegrations')}
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="rounded-lg border p-4 text-center space-y-1"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <Plug size={18} className="mx-auto opacity-60" />
          <div className="font-medium">{t('connections.noIntegrationsYet')}</div>
          <p style={{ color: 'var(--yesson-text-muted)' }}>
            {t('connections.createAnInternalIntegrationOrOAuth')} <code>/v1/*</code>{' '}
            {t('connections.restApi')}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((app) => (
            <div
              key={app.id}
              data-testid={`integration-card-${app.id}`}
              className="rounded-lg border p-3 space-y-2"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold truncate">{app.name}</span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                      style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                    >
                      {app.kind === 'internal' ? t('connections.internal') : 'OAuth 2.1'}
                    </span>
                    {!app.is_active && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--yesson-status-warn-bg)',
                          color: 'var(--yesson-status-warn-fg)',
                        }}
                      >
                        {t('automations.paused')}
                      </span>
                    )}
                  </div>
                  {app.description && (
                    <p className="text-[11px] mt-0.5" style={{ color: 'var(--yesson-text-muted)' }}>
                      {app.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <Tooltip content={t('connections.rotateSecret')} side="bottom">
                    <Button size="sm" variant="secondary" onClick={() => void handleRotate(app)}>
                      <RefreshCw size={11} className="mr-1" />
                      {t('connections.rotate')}
                    </Button>
                  </Tooltip>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleToggleActive(app)}
                  >
                    {app.is_active ? t('graph.pause') : t('common.resume')}
                  </Button>
                  <Tooltip content={t('connections.deleteIntegration')} side="bottom">
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('connections.deleteIntegration')}
                      onClick={() => void handleDelete(app)}
                    >
                      <Trash2 size={11} />
                    </Button>
                  </Tooltip>
                </div>
              </div>

              {/* Token / OAuth Client Summary */}
              <div
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <span className="flex items-center gap-1">
                  <Shield size={11} />
                  {t('connections.botId')}{' '}
                  <code className="font-mono">{app.bot_user_id.slice(0, 13)}…</code>
                </span>
                {app.kind === 'internal' && app.active_tokens && app.active_tokens[0] && (
                  <span>
                    {t('connections.token')}{' '}
                    <code className="font-mono">{app.active_tokens[0].token_prefix}…</code>
                  </span>
                )}
                {app.oauth_client && (
                  <span>
                    {t('connections.clientId')}{' '}
                    <code className="font-mono">{app.oauth_client.client_id}</code>
                  </span>
                )}
              </div>

              {/* Active OAuth Grants */}
              {app.active_grants && app.active_grants.length > 0 && (
                <div
                  className="border-t pt-2 space-y-1"
                  style={{ borderColor: 'var(--yesson-border)' }}
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wide opacity-70">
                    {t('connections.activeOAuthGrantsCount', { count: app.active_grants.length })}
                  </div>
                  {app.active_grants.map((grant) => (
                    <div
                      key={grant.id}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('connections.grantIdCountPageS', {
                          id: grant.id.slice(0, 8),
                          count: grant.selected_page_ids.length,
                        })}
                      </span>
                      <button
                        type="button"
                        className="hover:underline text-[11px] cursor-pointer"
                        style={{ color: 'var(--yesson-danger)' }}
                        onClick={() => void handleRevokeGrant(grant.id)}
                      >
                        {t('common.revoke')}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Outbound Webhooks & Delivery Log Viewer */}
              <IntegrationWebhooksSection
                workspaceId={workspaceId}
                appId={app.id}
                appName={app.name}
                actorId={actorId}
                isLocalOnlyMode={isOfflineLocal}
                onSecretRevealed={(payload) => {
                  setRevealedSecret(payload);
                  setCopiedSecret(false);
                }}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
