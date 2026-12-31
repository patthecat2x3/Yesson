import type { GDriveAuthMode, GDriveConfigResponse, GDriveTestResult } from '@yesson/contracts';
import { Button } from '@yesson/ui';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import {
  fetchGDriveConfig,
  formatBytes,
  type HostPortalAuthConfig,
  HostingApiError,
  saveGDriveConfig,
  testGDriveConnectivity,
} from '../../lib/hosting';

export interface GoogleDriveWizardPanelProps {
  auth: HostPortalAuthConfig;
  serverBaseUrl: string;
  canCallHostAdmin: boolean;
  onNotify: (message: string) => void;
}

export function GoogleDriveWizardPanel({
  auth,
  serverBaseUrl,
  canCallHostAdmin,
  onNotify,
}: GoogleDriveWizardPanelProps) {
  const idPrefix = useId();

  const [config, setConfig] = useState<GDriveConfigResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [showAdvancedEndpoints, setShowAdvancedEndpoints] = useState(false);

  // Editable form state
  const [mode, setMode] = useState<GDriveAuthMode>('byo_oauth');
  const [tier2Enabled, setTier2Enabled] = useState(true);
  const [tier3Enabled, setTier3Enabled] = useState(true);
  const [folderId, setFolderId] = useState('root');
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthClientSecret, setOauthClientSecret] = useState('');
  const [oauthRefreshToken, setOauthRefreshToken] = useState('');
  const [oauthAccessToken, setOauthAccessToken] = useState('');
  const [oauthTokenUrl, setOauthTokenUrl] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [uploadBaseUrl, setUploadBaseUrl] = useState('');

  // rclone serve s3 bridge fields
  const [rcloneS3Endpoint, setRcloneS3Endpoint] = useState('http://127.0.0.1:8080');
  const [rcloneS3Bucket, setRcloneS3Bucket] = useState('yesson-blobs');
  const [rcloneS3AccessKeyId, setRcloneS3AccessKeyId] = useState('');
  const [rcloneS3SecretAccessKey, setRcloneS3SecretAccessKey] = useState('');

  // Tier-3 rclone encrypted backups & Obsidian mirror
  const [rcloneRemoteName, setRcloneRemoteName] = useState('gdrive');
  const [backupTargetPath, setBackupTargetPath] = useState('yesson-backups');
  const [encryptWithCrypt, setEncryptWithCrypt] = useState(true);
  const [cryptPassword, setCryptPassword] = useState('');
  const [obsidianMirrorEnabled, setObsidianMirrorEnabled] = useState(true);
  const [obsidianMirrorPath, setObsidianMirrorPath] = useState('yesson-obsidian-mirror');
  const [syncDrRemote, setSyncDrRemote] = useState(true);

  const [lastTest, setLastTest] = useState<GDriveTestResult | null>(null);

  const applyServerConfig = useCallback((cfg: GDriveConfigResponse) => {
    setConfig(cfg);
    setMode(cfg.mode);
    setTier2Enabled(cfg.tier2_enabled);
    setTier3Enabled(cfg.tier3_rclone_enabled);
    setFolderId(cfg.folder_id);
    setOauthClientId(cfg.oauth_client_id ?? '');
    setOauthTokenUrl(cfg.oauth_token_url ?? '');
    setApiBaseUrl(cfg.api_base_url ?? '');
    setUploadBaseUrl(cfg.upload_base_url ?? '');
    setRcloneS3Endpoint(cfg.rclone_s3_endpoint ?? 'http://127.0.0.1:8080');
    setRcloneS3Bucket(cfg.rclone_s3_bucket);
    setRcloneRemoteName(cfg.rclone_remote_name);
    setBackupTargetPath(cfg.backup_target_path);
    setEncryptWithCrypt(cfg.encrypt_with_crypt);
    setObsidianMirrorEnabled(cfg.obsidian_mirror_enabled);
    setObsidianMirrorPath(cfg.obsidian_mirror_path);
    setLastTest(cfg.last_test);
  }, []);

  const loadConfig = useCallback(async () => {
    if (!canCallHostAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchGDriveConfig(auth, serverBaseUrl.trim() || null);
      applyServerConfig(res);
    } catch (err) {
      setError(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Unable to load Google Drive configuration',
      );
    } finally {
      setLoading(false);
    }
  }, [auth, canCallHostAdmin, serverBaseUrl, applyServerConfig]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!canCallHostAdmin) {
      setError('Authenticate to the Host Control Plane above to save encrypted credentials.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const secrets: Record<string, string> = {};
      if (oauthClientSecret.trim()) secrets['client_secret'] = oauthClientSecret.trim();
      if (oauthRefreshToken.trim()) secrets['refresh_token'] = oauthRefreshToken.trim();
      if (oauthAccessToken.trim()) secrets['access_token'] = oauthAccessToken.trim();
      if (rcloneS3AccessKeyId.trim()) {
        secrets['rclone_s3_access_key_id'] = rcloneS3AccessKeyId.trim();
      }
      if (rcloneS3SecretAccessKey.trim()) {
        secrets['rclone_s3_secret_access_key'] = rcloneS3SecretAccessKey.trim();
      }
      if (cryptPassword.trim()) secrets['crypt_password'] = cryptPassword.trim();

      const updated = await saveGDriveConfig(
        auth,
        {
          mode,
          tier2_enabled: tier2Enabled,
          tier3_rclone_enabled: tier3Enabled,
          folder_id: folderId.trim() || 'root',
          oauth_client_id: oauthClientId.trim() || null,
          oauth_token_url: oauthTokenUrl.trim() || null,
          api_base_url: apiBaseUrl.trim() || null,
          upload_base_url: uploadBaseUrl.trim() || null,
          rclone_s3_endpoint: rcloneS3Endpoint.trim() || null,
          rclone_s3_bucket: rcloneS3Bucket.trim() || 'yesson-blobs',
          rclone_remote_name: rcloneRemoteName.trim() || 'gdrive',
          backup_target_path: backupTargetPath.trim() || 'yesson-backups',
          obsidian_mirror_enabled: obsidianMirrorEnabled,
          obsidian_mirror_path: obsidianMirrorPath.trim() || 'yesson-obsidian-mirror',
          encrypt_with_crypt: encryptWithCrypt,
          sync_dr_remote: syncDrRemote,
          ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
        },
        serverBaseUrl.trim() || null,
      );
      applyServerConfig(updated);
      // Clear write-only secret inputs after encrypting via server CryptoKeyring
      setOauthClientSecret('');
      setOauthRefreshToken('');
      setOauthAccessToken('');
      setRcloneS3AccessKeyId('');
      setRcloneS3SecretAccessKey('');
      setCryptPassword('');
      onNotify(
        `Google Drive Tier-2/3 config saved (${updated.secret_keys_configured.length} encrypted secret(s))`,
      );
    } catch (err) {
      setError(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Failed to save Google Drive configuration',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnectivity = async () => {
    if (!canCallHostAdmin) {
      setError('Connect to /host-admin/* above before running a live connectivity & quota test.');
      return;
    }
    setTesting(true);
    setError(null);
    try {
      const tested = await testGDriveConnectivity(
        auth,
        {
          mode,
          folder_id: folderId.trim() || 'root',
          ...(mode === 'rclone_s3_bridge' && rcloneS3Endpoint.trim()
            ? {
                rclone_s3_endpoint: rcloneS3Endpoint.trim(),
                rclone_s3_bucket: rcloneS3Bucket.trim() || 'yesson-blobs',
              }
            : {}),
        },
        serverBaseUrl.trim() || null,
      );
      setLastTest(tested);
      onNotify(
        tested.ok
          ? `Google Drive connectivity test passed (${tested.latency_ms} ms)`
          : 'Google Drive connectivity test reported an error — inspect diagnostics below',
      );
    } catch (err) {
      setError(
        err instanceof HostingApiError
          ? `HTTP ${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Connectivity test request failed',
      );
    } finally {
      setTesting(false);
    }
  };

  const copySnippet = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Copied ${label}`);
    } catch {
      onNotify(`Unable to access clipboard — select and copy ${label} manually`);
    }
  };

  const previewSnippets = config?.snippets ?? {
    env_snippet_redacted:
      mode === 'rclone_s3_bridge'
        ? [
            'BLOB_STORE_DRIVER=s3',
            `BLOB_STORE_S3_ENDPOINT=${rcloneS3Endpoint || 'http://127.0.0.1:8080'}`,
            `BLOB_STORE_S3_BUCKET=${rcloneS3Bucket || 'yesson-blobs'}`,
            'BLOB_STORE_S3_REGION=us-east-1',
            'BLOB_STORE_S3_FORCE_PATH_STYLE=true',
            'BLOB_STORE_S3_ACCESS_KEY_ID=[REDACTED]',
            'BLOB_STORE_S3_SECRET_ACCESS_KEY=[REDACTED]',
          ].join('\n')
        : [
            'BLOB_STORE_DRIVER=gdrive',
            `BLOB_STORE_GDRIVE_FOLDER_ID=${folderId || 'root'}`,
            `BLOB_STORE_GDRIVE_CLIENT_ID=${oauthClientId || '<YOUR_BYO_GOOGLE_CLIENT_ID>'}`,
            'BLOB_STORE_GDRIVE_CLIENT_SECRET=[REDACTED]',
            'BLOB_STORE_GDRIVE_REFRESH_TOKEN=[REDACTED]',
          ].join('\n'),
    rclone_serve_s3_command: `rclone serve s3 ${rcloneRemoteName || 'gdrive'}:${rcloneS3Bucket || 'yesson-blobs'} --addr 127.0.0.1:8080 --auth-key [REDACTED],[REDACTED] --vfs-cache-mode writes`,
    rclone_crypt_config_redacted: `[${rcloneRemoteName || 'gdrive'}]\ntype = drive\nscope = drive.file\nroot_folder_id = ${folderId || 'root'}\nclient_id = ${oauthClientId || '<YOUR_BYO_GOOGLE_CLIENT_ID>'}\nclient_secret = [REDACTED]\ntoken = [REDACTED]\n\n[${rcloneRemoteName || 'gdrive'}-crypt]\ntype = crypt\nremote = ${rcloneRemoteName || 'gdrive'}:${backupTargetPath || 'yesson-backups'}\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = [REDACTED]`,
    backup_and_mirror_command: `RCLONE_REMOTE="${encryptWithCrypt ? `${rcloneRemoteName || 'gdrive'}-crypt` : rcloneRemoteName || 'gdrive'}:${backupTargetPath || 'yesson-backups'}" ./infra/scripts/backup.sh`,
    storage_migrate_command:
      mode === 'rclone_s3_bridge'
        ? `pnpm yesson storage migrate --from local-fs://./.yesson-data/blobs --to "s3://${rcloneS3Bucket || 'yesson-blobs'}?endpoint=${rcloneS3Endpoint || 'http://127.0.0.1:8080'}&forcePathStyle=true" --verify`
        : `pnpm yesson storage migrate --from local-fs://./.yesson-data/blobs --to "gdrive://${folderId || 'root'}" --verify`,
  };

  return (
    <div data-testid="gdrive-wizard-panel" className="space-y-5">
      {/* Architecture & Zero-CASA Banner */}
      <section
        className="rounded-lg border p-4 space-y-2.5"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive size={16} aria-hidden="true" />
            <h2 className="text-sm font-semibold">
              Google Drive Tier-2/3 Production GA (Option A — Zero CASA)
            </h2>
          </div>
          <span
            data-testid="gdrive-zero-casa-badge"
            className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <ShieldCheck size={12} aria-hidden="true" />
            Zero Centralized OAuth App · $0 CASA Audit Costs
          </span>
        </div>

        <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          Keep live PostgreSQL 17 on your local SSD, NAS, or VPS disk (never inside a Google Drive
          sync folder), while storing content-addressed Tier-2 attachments in{' '}
          <code className="font-mono">GDriveBlobStore</code> or{' '}
          <code className="font-mono">rclone serve s3 gdrive:</code> and syncing encrypted Tier-3
          nightly dumps + Obsidian Markdown mirrors via{' '}
          <code className="font-mono">rclone crypt</code>.
        </p>

        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-[11px]"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            borderColor: 'var(--yesson-border)',
          }}
        >
          <span>
            <strong>Architecture Note:</strong> Google Drive stores attachments (Tier-2 blobs) and
            encrypted nightly backups &amp; Obsidian mirrors (Tier-3), while live workspace state
            remains on local or server PostgreSQL for reliable relational queries and real-time
            sync.
          </span>
          {canCallHostAdmin && (
            <Button
              type="button"
              variant="secondary"
              data-testid="gdrive-refresh-btn"
              disabled={loading}
              onClick={() => void loadConfig()}
            >
              <RefreshCw size={12} aria-hidden="true" />
              <span>{loading ? 'Loading…' : 'Refresh'}</span>
            </Button>
          )}
        </div>
      </section>

      {error && (
        <div
          data-testid="gdrive-error-banner"
          role="alert"
          className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--yesson-danger)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-danger)',
          }}
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Mode Selector */}
      <section
        className="rounded-lg border p-4 space-y-4"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="space-y-1">
          <h3 className="text-xs font-semibold">1. Select Zero-CASA Integration Path</h3>
          <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            Both paths avoid Yesson-owned OAuth apps and protect secrets at rest with AES-256-GCM (
            <code className="font-mono">CryptoKeyring</code>).
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="Google Drive mode">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'byo_oauth'}
            data-testid="gdrive-mode-byo-oauth"
            onClick={() => setMode('byo_oauth')}
            className="rounded-lg border p-3 text-left transition-colors cursor-pointer space-y-1"
            style={{
              borderColor:
                mode === 'byo_oauth' ? 'var(--yesson-accent-bg)' : 'var(--yesson-control-border)',
              backgroundColor:
                mode === 'byo_oauth' ? 'var(--yesson-bg-subtle)' : 'var(--yesson-bg)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                Path A: BYO Google OAuth (<code className="font-mono">GDriveBlobStore</code>)
              </span>
              <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium">
                Native
              </span>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Connect Yesson directly to Drive API v3 with your own Google Cloud OAuth Client ID,
              Client Secret, and Refresh Token (encrypted via AES-256-GCM keyring).
            </p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={mode === 'rclone_s3_bridge'}
            data-testid="gdrive-mode-rclone-s3"
            onClick={() => setMode('rclone_s3_bridge')}
            className="rounded-lg border p-3 text-left transition-colors cursor-pointer space-y-1"
            style={{
              borderColor:
                mode === 'rclone_s3_bridge'
                  ? 'var(--yesson-accent-bg)'
                  : 'var(--yesson-control-border)',
              backgroundColor:
                mode === 'rclone_s3_bridge' ? 'var(--yesson-bg-subtle)' : 'var(--yesson-bg)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                Path B: <code className="font-mono">rclone serve s3 gdrive:</code> Bridge
              </span>
              <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium">
                Zero OAuth in App
              </span>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Expose Google Drive locally as an S3 endpoint via{' '}
              <code className="font-mono">rclone serve s3</code> and point Yesson&apos;s standard{' '}
              <code className="font-mono">s3</code> driver at loopback.
            </p>
          </button>
        </div>

        {/* Collapsible 4-Step BYO OAuth Guide */}
        {mode === 'byo_oauth' && (
          <div
            className="rounded-md border"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <button
              type="button"
              data-testid="gdrive-byo-guide-toggle"
              aria-expanded={showGuide}
              onClick={() => setShowGuide((prev) => !prev)}
              className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium cursor-pointer"
            >
              <span>Step-by-step: Create Your Own Google Cloud OAuth Credentials ($0 CASA)</span>
              {showGuide ? (
                <ChevronDown size={14} aria-hidden="true" />
              ) : (
                <ChevronRight size={14} aria-hidden="true" />
              )}
            </button>
            {showGuide && (
              <ol
                className="list-decimal space-y-1.5 border-t px-7 py-3 text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                <li>
                  Open Google Cloud Console, create a personal project (e.g.{' '}
                  <code className="font-mono">yesson-personal-drive</code>), and enable the{' '}
                  <strong>Google Drive API</strong>.
                </li>
                <li>
                  Configure OAuth Consent Screen (Internal for Google Workspace, or External with
                  your own email added as a Test User) requesting only{' '}
                  <code className="font-mono">https://www.googleapis.com/auth/drive.file</code>.
                </li>
                <li>
                  Under <strong>Credentials → Create OAuth Client ID</strong>, create a Desktop App
                  client and copy its <strong>Client ID</strong> and <strong>Client Secret</strong>.
                </li>
                <li>
                  Authorize once (via{' '}
                  <code className="font-mono">rclone authorize &quot;drive&quot;</code> or Google
                  OAuth Playground with your own client) to obtain your{' '}
                  <strong>Refresh Token</strong>, create a dedicated Drive folder, and paste its
                  Folder ID below.
                </li>
              </ol>
            )}
          </div>
        )}

        {/* Main Configuration Form */}
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                data-testid="gdrive-tier2-checkbox"
                checked={tier2Enabled}
                onChange={(e) => setTier2Enabled(e.target.checked)}
              />
              <span>Enable Tier-2 Blob Storage on Google Drive</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                data-testid="gdrive-tier3-checkbox"
                checked={tier3Enabled}
                onChange={(e) => setTier3Enabled(e.target.checked)}
              />
              <span>
                Enable Tier-3 Encrypted <code className="font-mono">rclone</code> Backups &amp;
                Mirror
              </span>
            </label>
          </div>

          {mode === 'byo_oauth' ? (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label
                  htmlFor={`${idPrefix}-folder-id`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  Google Drive Target Folder ID
                </label>
                <input
                  id={`${idPrefix}-folder-id`}
                  data-testid="gdrive-folder-id-input"
                  type="text"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  placeholder="root or 1AbCdEfGhIjKlMnOpQrStUv"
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
                  htmlFor={`${idPrefix}-client-id`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  BYO Google OAuth Client ID
                </label>
                <input
                  id={`${idPrefix}-client-id`}
                  data-testid="gdrive-oauth-client-id-input"
                  type="text"
                  value={oauthClientId}
                  onChange={(e) => setOauthClientId(e.target.value)}
                  placeholder="1234567890-abc.apps.googleusercontent.com"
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
                  htmlFor={`${idPrefix}-client-secret`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  BYO OAuth Client Secret (Write-Only, AES-256-GCM Encrypted)
                </label>
                <input
                  id={`${idPrefix}-client-secret`}
                  data-testid="gdrive-oauth-client-secret-input"
                  type="password"
                  autoComplete="off"
                  value={oauthClientSecret}
                  onChange={(e) => setOauthClientSecret(e.target.value)}
                  placeholder={
                    config?.secret_keys_configured.includes('client_secret')
                      ? '•••••••• (encrypted in keyring — leave blank to keep)'
                      : 'GOCSPX-...'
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
                  htmlFor={`${idPrefix}-refresh-token`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  BYO OAuth Refresh Token (Write-Only, AES-256-GCM Encrypted)
                </label>
                <input
                  id={`${idPrefix}-refresh-token`}
                  data-testid="gdrive-oauth-refresh-token-input"
                  type="password"
                  autoComplete="off"
                  value={oauthRefreshToken}
                  onChange={(e) => setOauthRefreshToken(e.target.value)}
                  placeholder={
                    config?.secret_keys_configured.includes('refresh_token')
                      ? '•••••••• (encrypted in keyring — leave blank to keep)'
                      : '1//0g...'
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
                <label
                  htmlFor={`${idPrefix}-access-token`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  Optional Direct Access Token (Short-Lived Override / Testing Only)
                </label>
                <input
                  id={`${idPrefix}-access-token`}
                  data-testid="gdrive-oauth-access-token-input"
                  type="password"
                  autoComplete="off"
                  value={oauthAccessToken}
                  onChange={(e) => setOauthAccessToken(e.target.value)}
                  placeholder="Optional Bearer token if not using refresh token flow"
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="button"
                  data-testid="gdrive-advanced-endpoints-toggle"
                  onClick={() => setShowAdvancedEndpoints((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium underline cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {showAdvancedEndpoints ? (
                    <ChevronDown size={12} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={12} aria-hidden="true" />
                  )}
                  <span>Advanced OAuth/Drive API Base URL Overrides (Proxies / Local Tests)</span>
                </button>
                {showAdvancedEndpoints && (
                  <div className="mt-2 grid gap-2.5 md:grid-cols-3">
                    <div>
                      <label
                        htmlFor={`${idPrefix}-token-url`}
                        className="mb-1 block text-[11px] font-medium"
                      >
                        OAuth Token URL
                      </label>
                      <input
                        id={`${idPrefix}-token-url`}
                        data-testid="gdrive-oauth-token-url-input"
                        type="url"
                        value={oauthTokenUrl}
                        onChange={(e) => setOauthTokenUrl(e.target.value)}
                        placeholder="https://oauth2.googleapis.com/token"
                        className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                        style={{
                          backgroundColor: 'var(--yesson-bg)',
                          borderColor: 'var(--yesson-control-border)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`${idPrefix}-api-url`}
                        className="mb-1 block text-[11px] font-medium"
                      >
                        Drive API Base URL
                      </label>
                      <input
                        id={`${idPrefix}-api-url`}
                        data-testid="gdrive-api-base-url-input"
                        type="url"
                        value={apiBaseUrl}
                        onChange={(e) => setApiBaseUrl(e.target.value)}
                        placeholder="https://www.googleapis.com/drive/v3"
                        className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
                        style={{
                          backgroundColor: 'var(--yesson-bg)',
                          borderColor: 'var(--yesson-control-border)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`${idPrefix}-upload-url`}
                        className="mb-1 block text-[11px] font-medium"
                      >
                        Drive Upload Base URL
                      </label>
                      <input
                        id={`${idPrefix}-upload-url`}
                        data-testid="gdrive-upload-base-url-input"
                        type="url"
                        value={uploadBaseUrl}
                        onChange={(e) => setUploadBaseUrl(e.target.value)}
                        placeholder="https://www.googleapis.com/upload/drive/v3"
                        className="w-full rounded-md border px-2.5 py-1.5 text-xs font-mono"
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
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label
                  htmlFor={`${idPrefix}-s3-endpoint`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  <code className="font-mono">rclone serve s3</code> Endpoint URL
                </label>
                <input
                  id={`${idPrefix}-s3-endpoint`}
                  data-testid="gdrive-rclone-s3-endpoint-input"
                  type="url"
                  value={rcloneS3Endpoint}
                  onChange={(e) => setRcloneS3Endpoint(e.target.value)}
                  placeholder="http://127.0.0.1:8080"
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
                  htmlFor={`${idPrefix}-s3-bucket`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  Bucket / Drive Subfolder Name
                </label>
                <input
                  id={`${idPrefix}-s3-bucket`}
                  data-testid="gdrive-rclone-s3-bucket-input"
                  type="text"
                  value={rcloneS3Bucket}
                  onChange={(e) => setRcloneS3Bucket(e.target.value)}
                  placeholder="yesson-blobs"
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-s3-ak`} className="mb-1 block text-[11px] font-medium">
                  Bridge Access Key ID (<code className="font-mono">--auth-key</code>, Encrypted)
                </label>
                <input
                  id={`${idPrefix}-s3-ak`}
                  data-testid="gdrive-rclone-s3-ak-input"
                  type="password"
                  autoComplete="off"
                  value={rcloneS3AccessKeyId}
                  onChange={(e) => setRcloneS3AccessKeyId(e.target.value)}
                  placeholder={
                    config?.secret_keys_configured.includes('rclone_s3_access_key_id')
                      ? '•••••••• (encrypted in keyring)'
                      : 'Local rclone S3 access key'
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
                <label htmlFor={`${idPrefix}-s3-sk`} className="mb-1 block text-[11px] font-medium">
                  Bridge Secret Access Key (<code className="font-mono">--auth-key</code>,
                  Encrypted)
                </label>
                <input
                  id={`${idPrefix}-s3-sk`}
                  data-testid="gdrive-rclone-s3-sk-input"
                  type="password"
                  autoComplete="off"
                  value={rcloneS3SecretAccessKey}
                  onChange={(e) => setRcloneS3SecretAccessKey(e.target.value)}
                  placeholder={
                    config?.secret_keys_configured.includes('rclone_s3_secret_access_key')
                      ? '•••••••• (encrypted in keyring)'
                      : 'Local rclone S3 secret key'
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

          {/* Tier-3 rclone Encrypted Backups & Obsidian Mirror */}
          <div
            className="rounded-md border p-3.5 space-y-3"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold">
                2. Tier-3 Encrypted <code className="font-mono">rclone</code> Backups &amp; Obsidian
                Mirror
              </h4>
              <span className="inline-flex items-center gap-1 text-[11px]">
                <Lock size={11} aria-hidden="true" />
                Client-side <code className="font-mono">rclone crypt</code> + AES-256-GCM Keyring
              </span>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label
                  htmlFor={`${idPrefix}-remote-name`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  rclone Remote Name
                </label>
                <input
                  id={`${idPrefix}-remote-name`}
                  data-testid="gdrive-rclone-remote-name-input"
                  type="text"
                  value={rcloneRemoteName}
                  onChange={(e) => setRcloneRemoteName(e.target.value)}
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
                  htmlFor={`${idPrefix}-backup-path`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  Encrypted Backups Path on Drive
                </label>
                <input
                  id={`${idPrefix}-backup-path`}
                  data-testid="gdrive-backup-path-input"
                  type="text"
                  value={backupTargetPath}
                  onChange={(e) => setBackupTargetPath(e.target.value)}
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
                  htmlFor={`${idPrefix}-crypt-pw`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  <code className="font-mono">rclone crypt</code> Passphrase (Write-Only)
                </label>
                <input
                  id={`${idPrefix}-crypt-pw`}
                  data-testid="gdrive-crypt-password-input"
                  type="password"
                  autoComplete="off"
                  value={cryptPassword}
                  onChange={(e) => setCryptPassword(e.target.value)}
                  placeholder={
                    config?.secret_keys_configured.includes('crypt_password')
                      ? '•••••••• (encrypted in keyring)'
                      : 'Strong passphrase for backup encryption'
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

            <div className="grid gap-3 md:grid-cols-2 items-end">
              <div className="space-y-1.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="gdrive-crypt-checkbox"
                    checked={encryptWithCrypt}
                    onChange={(e) => setEncryptWithCrypt(e.target.checked)}
                  />
                  <span>
                    Encrypt Drive backup &amp; mirror payloads with{' '}
                    <code className="font-mono">rclone crypt</code>
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="gdrive-obsidian-mirror-checkbox"
                    checked={obsidianMirrorEnabled}
                    onChange={(e) => setObsidianMirrorEnabled(e.target.checked)}
                  />
                  <span>Sync nightly Obsidian-compatible Markdown mirror to Drive</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="gdrive-sync-dr-remote-checkbox"
                    checked={syncDrRemote}
                    onChange={(e) => setSyncDrRemote(e.target.checked)}
                  />
                  <span>Auto-sync this remote into DR & Restore Drill panel</span>
                </label>
              </div>

              <div>
                <label
                  htmlFor={`${idPrefix}-mirror-path`}
                  className="mb-1 block text-[11px] font-medium"
                >
                  Obsidian Mirror Path on Drive
                </label>
                <input
                  id={`${idPrefix}-mirror-path`}
                  data-testid="gdrive-obsidian-mirror-path-input"
                  type="text"
                  disabled={!obsidianMirrorEnabled}
                  value={obsidianMirrorPath}
                  onChange={(e) => setObsidianMirrorPath(e.target.value)}
                  className="w-full rounded-md border px-2.5 py-2 text-xs font-mono disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </div>
          </div>

          {/* Encrypted Secret Inventory + Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <KeyRound size={12} aria-hidden="true" />
              <span style={{ color: 'var(--yesson-text-muted)' }}>Encrypted in Keyring:</span>
              {config && config.secret_keys_configured.length > 0 ? (
                config.secret_keys_configured.map((keyName) => (
                  <span
                    key={keyName}
                    data-testid={`gdrive-secret-badge-${keyName}`}
                    className="rounded-full border px-2 py-0.5 font-mono text-[10px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    {keyName}
                  </span>
                ))
              ) : (
                <span style={{ color: 'var(--yesson-text-muted)' }}>None saved yet</span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                variant="primary"
                data-testid="gdrive-save-btn"
                disabled={!canCallHostAdmin || saving}
              >
                {saving ? 'Encrypting & Saving…' : 'Save Encrypted Config'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="gdrive-test-btn"
                disabled={!canCallHostAdmin || testing}
                onClick={() => void handleTestConnectivity()}
              >
                {testing ? 'Testing Drive & Quota…' : 'Test Live Connectivity & Quota'}
              </Button>
            </div>
          </div>
        </form>
      </section>

      {/* Live Connectivity & Quota Test Result */}
      {lastTest && (
        <section
          data-testid="gdrive-test-result"
          aria-label="Google Drive connectivity and quota result"
          className="rounded-lg border p-4 space-y-3"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: lastTest.ok ? 'var(--yesson-border)' : 'var(--yesson-danger)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {lastTest.ok ? (
                <CheckCircle2 size={16} aria-hidden="true" />
              ) : (
                <AlertTriangle size={16} aria-hidden="true" />
              )}
              <h3 className="text-xs font-semibold">
                Live Connectivity & Quota Probe:{' '}
                <span data-testid="gdrive-test-status">{lastTest.ok ? 'PASS' : 'FAIL'}</span>
              </h3>
            </div>
            <span className="text-[11px] font-mono" style={{ color: 'var(--yesson-text-muted)' }}>
              {lastTest.mode} · {lastTest.latency_ms} ms · Zero CASA Verified
            </span>
          </div>

          <p
            data-testid="gdrive-test-detail"
            className="text-xs"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {lastTest.detail}
          </p>

          <div className="grid gap-2.5 sm:grid-cols-3 text-xs">
            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Connected Account
              </div>
              <div data-testid="gdrive-test-email" className="font-mono text-xs mt-0.5 truncate">
                {lastTest.account_email ?? 'Local rclone bridge'}
              </div>
            </div>

            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Target Folder / Bucket
              </div>
              <div data-testid="gdrive-test-folder" className="font-mono text-xs mt-0.5 truncate">
                {lastTest.folder_name ?? lastTest.folder_id ?? '—'}
              </div>
            </div>

            <div
              className="rounded-md border p-2.5"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                Write Permission
              </div>
              <div className="font-mono text-xs mt-0.5">
                {lastTest.folder_writable === true
                  ? 'Writable (OK)'
                  : lastTest.folder_writable === false
                    ? 'Denied'
                    : 'N/A'}
              </div>
            </div>
          </div>

          {lastTest.quota && (
            <div
              data-testid="gdrive-quota-card"
              className="rounded-md border p-3 space-y-2"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium">Google Drive Storage Quota</span>
                <span data-testid="gdrive-quota-summary" className="font-mono text-[11px]">
                  {formatBytes(lastTest.quota.usage_bytes)} used /{' '}
                  {formatBytes(lastTest.quota.limit_bytes)} total (
                  {formatBytes(lastTest.quota.free_bytes)} free
                  {lastTest.quota.used_percent !== null ? ` · ${lastTest.quota.used_percent}%` : ''}
                  )
                </span>
              </div>
              <div
                className="h-2 w-full overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--yesson-border)' }}
                role="progressbar"
                aria-label="Google Drive storage quota used percentage"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(lastTest.quota.used_percent ?? 0)}
              >
                <div
                  className="h-full w-full origin-left rounded-full transition-transform duration-200"
                  style={{
                    transform: `scaleX(${Math.min(100, Math.max(0, lastTest.quota.used_percent ?? 0)) / 100})`,
                    backgroundColor: 'var(--yesson-accent-bg)',
                  }}
                />
              </div>
              <div
                className="flex flex-wrap gap-4 text-[11px]"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <span>In Drive: {formatBytes(lastTest.quota.usage_in_drive_bytes)}</span>
                <span>In Trash: {formatBytes(lastTest.quota.usage_in_drive_trash_bytes)}</span>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Copy-Ready Production Snippets */}
      <section
        className="rounded-lg border p-4 space-y-3"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <Terminal size={15} aria-hidden="true" />
          <h3 className="text-xs font-semibold">
            3. Copy-Ready Production Configuration & Commands (All Secrets Redacted)
          </h3>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {(
            [
              {
                id: 'env',
                title: 'Yesson .env Tier-2 BlobStore Config',
                text: previewSnippets.env_snippet_redacted,
              },
              {
                id: 'rclone-s3',
                title: 'rclone serve s3 gdrive: Bridge Command',
                text: previewSnippets.rclone_serve_s3_command,
              },
              {
                id: 'rclone-conf',
                title: 'Tier-3 rclone.conf (gdrive + rclone crypt)',
                text: previewSnippets.rclone_crypt_config_redacted,
              },
              {
                id: 'backup-mirror',
                title: 'Nightly Encrypted Backup + Obsidian Mirror Command',
                text: previewSnippets.backup_and_mirror_command,
              },
            ] as const
          ).map((block) => (
            <div
              key={block.id}
              className="rounded-md border p-3 space-y-2"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold">{block.title}</span>
                <button
                  type="button"
                  data-testid={`gdrive-copy-${block.id}`}
                  onClick={() => void copySnippet(block.title, block.text)}
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-control-border)',
                    color: 'var(--yesson-text)',
                  }}
                >
                  <Copy size={11} aria-hidden="true" />
                  <span>Copy</span>
                </button>
              </div>
              <pre
                tabIndex={0}
                data-testid={`gdrive-snippet-${block.id}`}
                className="overflow-x-auto rounded border p-2 text-[11px] font-mono leading-relaxed"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                {block.text}
              </pre>
            </div>
          ))}
        </div>

        <div
          className="rounded-md border p-3 space-y-1.5"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold">
              SHA-256 Verified Migration (<code className="font-mono">local-fs</code> → Google
              Drive)
            </span>
            <button
              type="button"
              data-testid="gdrive-copy-migrate"
              onClick={() =>
                void copySnippet('migration command', previewSnippets.storage_migrate_command)
              }
              className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
            >
              <Copy size={11} aria-hidden="true" />
              <span>Copy</span>
            </button>
          </div>
          <pre
            tabIndex={0}
            data-testid="gdrive-snippet-migrate"
            className="overflow-x-auto rounded border p-2 text-[11px] font-mono"
            style={{
              backgroundColor: 'var(--yesson-bg)',
              borderColor: 'var(--yesson-border)',
            }}
          >
            {previewSnippets.storage_migrate_command}
          </pre>
        </div>
      </section>
    </div>
  );
}
