import type {
  MfaStatusResponse,
  PasskeySummary,
  SessionSummary,
  TotpEnrollResponse,
  User,
} from '@yesson/contracts';
import { Button } from '@yesson/ui';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Fingerprint,
  KeyRound,
  Laptop,
  LogOut,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
  AuthApiError,
  deletePasskey,
  disableTotp,
  downloadRecoveryCodesFile,
  enrollTotp,
  formatSessionUserAgent,
  getMfaStatus,
  isWebAuthnSupported,
  listPasskeys,
  listSessions,
  regenerateRecoveryCodes,
  registerPasskey,
  revokeAllSessions,
  revokeSession,
  verifyTotp,
} from '../../lib/auth';
import { formatDateTime } from '../../lib/i18n/formatters';
import { useI18n } from '../../lib/i18n/I18nProvider';
import type { FormatPreferences, Translate } from '../../lib/i18n/types';
import { renderQrSvg } from '../../lib/qr-svg';

export interface AccountSecuritySectionProps {
  authenticatedUser: User | null;
  serverOnline: boolean;
  onSessionRevoked?: (() => void) | undefined;
  onRequestSignIn?: (() => void) | undefined;
}

function formatDateTimeOrNever(
  iso: string | null | undefined,
  formatPrefs: FormatPreferences,
  t: Translate,
): string {
  return iso ? formatDateTime(iso, formatPrefs) : t('auth.never');
}

export function AccountSecuritySection({
  authenticatedUser,
  serverOnline,
  onSessionRevoked,
  onRequestSignIn,
}: AccountSecuritySectionProps) {
  const { formatPrefs, t, tSource } = useI18n();
  const idPrefix = useId();
  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeySummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // TOTP enrollment / management state
  const [pendingTotp, setPendingTotp] = useState<TotpEnrollResponse | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState('');
  const [revealedRecoveryCodes, setRevealedRecoveryCodes] = useState<string[] | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  const [disablePromptOpen, setDisablePromptOpen] = useState(false);
  const [disableCode, setDisableCode] = useState('');
  const [regenPromptOpen, setRegenPromptOpen] = useState(false);
  const [regenCode, setRegenCode] = useState('');

  // Passkey registration state
  const [passkeyLabel, setPasskeyLabel] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const webauthnSupported = isWebAuthnSupported();

  const qrSvgMarkup = useMemo(
    () =>
      pendingTotp
        ? renderQrSvg(pendingTotp.otpauth_uri, {
            pixelSize: 168,
            label: t('auth.totpAuthenticatorSetupQrCode'),
          })
        : null,
    [pendingTotp, t],
  );

  const refresh = useCallback(async () => {
    if (!authenticatedUser) return;
    setLoading(true);
    setError(null);
    try {
      const [status, keys, activeSessions] = await Promise.all([
        getMfaStatus(),
        listPasskeys(),
        listSessions(),
      ]);
      setMfaStatus(status);
      setPasskeys(keys);
      setSessions(activeSessions);
    } catch (err) {
      if (err instanceof AuthApiError && err.status === 401) {
        onSessionRevoked?.();
        return;
      }
      setError(err instanceof Error ? err.message : t('auth.failedToLoadAccountSecurityDetails'));
    } finally {
      setLoading(false);
    }
  }, [authenticatedUser, onSessionRevoked, t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!authenticatedUser) {
    return (
      <section
        data-testid="account-security-section"
        className="rounded-lg border p-4 space-y-2.5"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex items-center gap-2 font-medium">
          <Shield size={14} aria-hidden="true" />
          <span>{t('auth.accountSecurityAndSessions')}</span>
        </div>
        <p style={{ color: 'var(--yesson-text-muted)' }}>
          {serverOnline
            ? t('auth.signInToManageAuthenticatorApp')
            : t('auth.authenticatorAppVerificationPasskeysAndActive')}
        </p>
        {serverOnline && onRequestSignIn && (
          <Button
            type="button"
            size="sm"
            variant="primary"
            data-testid="account-security-signin-btn"
            onClick={onRequestSignIn}
          >
            {t('auth.signIn')}
          </Button>
        )}
      </section>
    );
  }

  const handleStartTotpEnroll = async () => {
    setError(null);
    setNotice(null);
    setBusyAction('totp-enroll');
    try {
      const enrolled = await enrollTotp();
      setPendingTotp(enrolled);
      setTotpVerifyCode('');
      setRevealedRecoveryCodes(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotStartAuthenticatorSetup'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyTotpEnroll = async () => {
    if (!totpVerifyCode.trim()) {
      setError(t('auth.enterThe6DigitCodeFrom'));
      return;
    }
    setError(null);
    setNotice(null);
    setBusyAction('totp-verify');
    try {
      const result = await verifyTotp(totpVerifyCode);
      setPendingTotp(null);
      setTotpVerifyCode('');
      if (result.recovery_codes && result.recovery_codes.length > 0) {
        setRevealedRecoveryCodes(result.recovery_codes);
      }
      setNotice(t('auth.authenticatorAppEnabledSaveYourSingle'));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.invalidVerificationCode'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisableTotp = async () => {
    if (!disableCode.trim()) {
      setError(t('auth.enterAValid6DigitTotp'));
      return;
    }
    setError(null);
    setNotice(null);
    setBusyAction('totp-disable');
    try {
      await disableTotp(disableCode);
      setDisablePromptOpen(false);
      setDisableCode('');
      setRevealedRecoveryCodes(null);
      setNotice(t('auth.authenticatorAppDisabled'));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotDisableAuthenticatorApp'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerateRecoveryCodes = async () => {
    if (!regenCode.trim()) {
      setError(t('auth.enterYourCurrent6DigitAuthenticator'));
      return;
    }
    setError(null);
    setNotice(null);
    setBusyAction('totp-regen');
    try {
      const res = await regenerateRecoveryCodes(regenCode);
      setRegenPromptOpen(false);
      setRegenCode('');
      setRevealedRecoveryCodes(res.recovery_codes);
      setNotice(t('auth.generated10FreshRecoveryCodesPrevious'));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotRegenerateRecoveryCodes'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterPasskey = async () => {
    setError(null);
    setNotice(null);
    setBusyAction('passkey-register');
    try {
      const created = await registerPasskey(passkeyLabel.trim() || t('auth.passkey'));
      setPasskeyLabel('');
      setPasskeys((prev) => [created, ...prev]);
      setNotice(t('auth.registeredPasskeyLabel', { label: created.label }));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.passkeyRegistrationFailed'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeletePasskey = async (passkey: PasskeySummary) => {
    setError(null);
    setNotice(null);
    setBusyAction(`passkey-del-${passkey.id}`);
    try {
      await deletePasskey(passkey.id);
      setPasskeys((prev) => prev.filter((item) => item.id !== passkey.id));
      setNotice(t('auth.removedPasskeyLabel', { label: passkey.label }));
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotRemovePasskey'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeSession = async (session: SessionSummary) => {
    setError(null);
    setNotice(null);
    setBusyAction(`session-revoke-${session.id}`);
    try {
      await revokeSession(session.id);
      if (session.is_current) {
        onSessionRevoked?.();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      setNotice(t('auth.sessionRevoked'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotRevokeSession'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeAllSessions = async (exceptCurrent: boolean) => {
    setError(null);
    setNotice(null);
    setBusyAction(exceptCurrent ? 'sessions-revoke-others' : 'sessions-revoke-all');
    try {
      const res = await revokeAllSessions(exceptCurrent);
      if (!exceptCurrent) {
        onSessionRevoked?.();
        return;
      }
      setNotice(
        res.revoked_count === 0
          ? t('auth.noOtherActiveDeviceSessionsTo')
          : t('auth.count', { count: res.revoked_count }),
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotRevokeSessions'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopySecret = () => {
    if (!pendingTotp) return;
    void navigator.clipboard?.writeText(pendingTotp.secret).catch(() => {});
    setCopiedSecret(true);
    window.setTimeout(() => setCopiedSecret(false), 1600);
  };

  const handleCopyRecoveryCodes = () => {
    if (!revealedRecoveryCodes) return;
    void navigator.clipboard?.writeText(revealedRecoveryCodes.join('\n')).catch(() => {});
    setCopiedCodes(true);
    window.setTimeout(() => setCopiedCodes(false), 1600);
  };

  return (
    <section data-testid="account-security-section" className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium">{t('auth.accountSecurity')}</h3>
          <p className="mt-0.5" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('auth.signedInAs')} <span className="font-medium">{authenticatedUser.email}</span>
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-testid="account-security-refresh-btn"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          data-testid="account-security-error"
          className="flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--yesson-danger)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-danger)',
          }}
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{tSource(error)}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          data-testid="account-security-notice"
          className="flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--yesson-border-strong)',
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-text)',
          }}
        >
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. Two-Step Verification (TOTP Authenticator + Recovery Codes) */}
      <div
        data-testid="totp-security-card"
        className="rounded-lg border p-4 space-y-3.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-medium">
              <ShieldCheck size={14} aria-hidden="true" />
              <span>{t('auth.authenticatorAppTotp')}</span>
              <span
                data-testid="totp-status-badge"
                className="rounded-full border px-2 py-0.5 text-[10px] font-medium"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: mfaStatus?.totp_enabled
                    ? 'var(--yesson-accent)'
                    : 'var(--yesson-text-muted)',
                }}
              >
                {mfaStatus?.totp_enabled ? t('auth.enabled') : t('auth.notEnabled')}
              </span>
            </div>
            <p style={{ color: 'var(--yesson-text-muted)' }}>
              {t('auth.requireA6DigitRfc6238')}
              {mfaStatus?.totp_enabled && (
                <>
                  {' '}
                  <span data-testid="recovery-codes-remaining-count">
                    {mfaStatus.recovery_codes_remaining}
                  </span>{' '}
                  {t('auth.recoveryCodesRemaining')}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!mfaStatus?.totp_enabled && !pendingTotp && (
              <Button
                type="button"
                size="sm"
                variant="primary"
                data-testid="totp-enroll-btn"
                disabled={busyAction === 'totp-enroll'}
                onClick={() => void handleStartTotpEnroll()}
              >
                <KeyRound size={12} aria-hidden="true" />
                <span>{t('auth.setUpAuthenticator')}</span>
              </Button>
            )}
            {mfaStatus?.totp_enabled && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  data-testid="totp-regenerate-codes-btn"
                  onClick={() => {
                    setDisablePromptOpen(false);
                    setRegenPromptOpen((v) => !v);
                  }}
                >
                  {t('auth.regenerateRecoveryCodes')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid="totp-disable-btn"
                  onClick={() => {
                    setRegenPromptOpen(false);
                    setDisablePromptOpen((v) => !v);
                  }}
                >
                  {t('auth.disableTotp')}
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Pending TOTP Enrollment Flow */}
        {pendingTotp && (
          <div
            data-testid="totp-enroll-panel"
            className="rounded-lg border p-3.5 space-y-3"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-col sm:flex-row items-start gap-4">
              {qrSvgMarkup && (
                <div
                  data-testid="totp-qr-svg"
                  className="shrink-0 rounded-lg border p-2"
                  style={{ borderColor: 'var(--yesson-border)', backgroundColor: '#ffffff' }}
                  // Safe: generated locally by deterministic qr-svg.ts with escaped attributes
                  dangerouslySetInnerHTML={{ __html: qrSvgMarkup }}
                />
              )}
              <div className="min-w-0 flex-1 space-y-2.5">
                <p className="font-medium">{t('auth.scanQrCodeOrEnterManual')}</p>
                <p style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('auth.scanThisQrCodeWithYour')}
                </p>
                <div className="flex items-center gap-1.5">
                  <code
                    data-testid="totp-manual-secret"
                    className="flex-1 truncate rounded border px-2 py-1 font-mono text-[11px]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg)',
                    }}
                  >
                    {pendingTotp.secret}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="totp-copy-secret-btn"
                    onClick={handleCopySecret}
                  >
                    {copiedSecret ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedSecret ? t('common.copied') : t('common.copy')}</span>
                  </Button>
                </div>

                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <div className="space-y-1 flex-1 min-w-[140px]">
                    <label
                      htmlFor={`${idPrefix}-totp-code`}
                      className="block text-[11px] font-medium"
                    >
                      {t('auth.verificationCode')}
                    </label>
                    <input
                      id={`${idPrefix}-totp-code`}
                      data-testid="totp-enroll-code-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={12}
                      value={totpVerifyCode}
                      onChange={(e) => setTotpVerifyCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-md border px-2.5 py-1.5 font-mono text-xs tracking-widest outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    data-testid="totp-enroll-verify-btn"
                    disabled={busyAction === 'totp-verify'}
                    onClick={() => void handleVerifyTotpEnroll()}
                  >
                    {busyAction === 'totp-verify' ? t('auth.verifying') : t('auth.verifyAndEnable')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setPendingTotp(null);
                      setTotpVerifyCode('');
                    }}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Regenerate Recovery Codes Prompt */}
        {regenPromptOpen && (
          <div
            data-testid="totp-regen-panel"
            className="rounded-lg border p-3 space-y-2.5"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <label htmlFor={`${idPrefix}-regen-code`} className="block text-[11px] font-medium">
              {t('auth.enterCurrent6DigitAuthenticatorCode')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={`${idPrefix}-regen-code`}
                data-testid="totp-regen-code-input"
                type="text"
                inputMode="numeric"
                value={regenCode}
                onChange={(e) => setRegenCode(e.target.value)}
                placeholder="123456"
                className="w-40 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                style={{
                  borderColor: 'var(--yesson-control-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="primary"
                data-testid="totp-regen-confirm-btn"
                disabled={busyAction === 'totp-regen'}
                onClick={() => void handleRegenerateRecoveryCodes()}
              >
                {t('auth.generateNewCodes')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRegenPromptOpen(false)}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}

        {/* Disable TOTP Prompt */}
        {disablePromptOpen && (
          <div
            data-testid="totp-disable-panel"
            className="rounded-lg border p-3 space-y-2.5"
            style={{
              borderColor: 'var(--yesson-danger)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <label htmlFor={`${idPrefix}-disable-code`} className="block text-[11px] font-medium">
              {t('auth.confirmWithA6DigitTotp')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id={`${idPrefix}-disable-code`}
                data-testid="totp-disable-code-input"
                type="text"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder={t('auth.123456OrXxxxXxxx')}
                className="w-48 rounded-md border px-2.5 py-1.5 font-mono text-xs outline-none"
                style={{
                  borderColor: 'var(--yesson-control-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="destructive"
                data-testid="totp-disable-confirm-btn"
                disabled={busyAction === 'totp-disable'}
                onClick={() => void handleDisableTotp()}
              >
                {t('auth.confirmDisable')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setDisablePromptOpen(false)}
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        )}

        {/* Single-Use Recovery Codes Display + Download */}
        {revealedRecoveryCodes && revealedRecoveryCodes.length > 0 && (
          <div
            data-testid="recovery-codes-panel"
            className="rounded-lg border p-3.5 space-y-3"
            style={{
              borderColor: 'var(--yesson-border-strong)',
              backgroundColor: 'var(--yesson-bg-subtle)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-medium">{t('auth.singleUseRecoveryCodesSaveNow')}</div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  data-testid="recovery-codes-copy-btn"
                  onClick={handleCopyRecoveryCodes}
                >
                  {copiedCodes ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedCodes ? t('common.copied') : t('auth.copyAll')}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  data-testid="recovery-codes-download-btn"
                  onClick={() =>
                    downloadRecoveryCodesFile(revealedRecoveryCodes, authenticatedUser.email)
                  }
                >
                  <Download size={12} aria-hidden="true" />
                  <span>{t('auth.downloadTxt')}</span>
                </Button>
              </div>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('auth.eachCodeCanBeUsedOnce')}
            </p>
            <div
              data-testid="recovery-codes-list"
              className="grid grid-cols-2 sm:grid-cols-3 gap-2"
            >
              {revealedRecoveryCodes.map((code) => (
                <code
                  key={code}
                  data-testid="recovery-code-item"
                  className="rounded border px-2 py-1 text-center font-mono text-[11px]"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                >
                  {code}
                </code>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. Passkeys (WebAuthn) */}
      <div
        data-testid="passkeys-security-card"
        className="rounded-lg border p-4 space-y-3.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 font-medium">
            <Fingerprint size={14} aria-hidden="true" />
            <span>{t('auth.passkeys')}</span>
            <span
              className="rounded-full border px-2 py-0.5 text-[10px]"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              {passkeys.length}
            </span>
          </div>
          <p style={{ color: 'var(--yesson-text-muted)' }}>
            {t('auth.registerHardwareSecurityKeysOrPlatform')}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[180px] space-y-1">
            <label htmlFor={`${idPrefix}-passkey-label`} className="block text-[11px] font-medium">
              {t('auth.passkeyLabel')}
            </label>
            <input
              id={`${idPrefix}-passkey-label`}
              data-testid="passkey-label-input"
              type="text"
              maxLength={120}
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder={t('auth.workLaptopYubiKey')}
              className="w-full rounded-md border px-2.5 py-1.5 text-xs outline-none"
              style={{
                borderColor: 'var(--yesson-control-border)',
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            data-testid="passkey-register-btn"
            disabled={!webauthnSupported || busyAction === 'passkey-register'}
            onClick={() => void handleRegisterPasskey()}
          >
            <Fingerprint size={12} aria-hidden="true" />
            <span>
              {busyAction === 'passkey-register'
                ? t('auth.waitingForDevice')
                : t('auth.registerPasskey')}
            </span>
          </Button>
        </div>

        {!webauthnSupported && (
          <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
            {t('auth.webAuthnIsNotAvailableInThis')}
          </p>
        )}

        {passkeys.length === 0 ? (
          <p
            data-testid="passkeys-empty-state"
            className="text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('auth.noPasskeysRegisteredYet')}
          </p>
        ) : (
          <div className="space-y-1.5" data-testid="passkeys-list">
            {passkeys.map((pk) => (
              <div
                key={pk.id}
                data-testid={`passkey-item-${pk.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium truncate">{pk.label}</div>
                  <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {t('auth.deviceTypeValueAddedCreatedAt', {
                      device_type: pk.device_type,
                      value: pk.backed_up ? t('auth.synced') : t('auth.deviceBound'),
                      created_at: formatDateTimeOrNever(pk.created_at, formatPrefs, t),
                      value2: pk.last_used_at
                        ? t('auth.lastUsedLastUsedAt', {
                            last_used_at: formatDateTimeOrNever(pk.last_used_at, formatPrefs, t),
                          })
                        : '',
                    })}
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid={`passkey-delete-${pk.id}`}
                  disabled={busyAction === `passkey-del-${pk.id}`}
                  onClick={() => void handleDeletePasskey(pk)}
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>{t('common.remove')}</span>
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. Active Device Sessions */}
      <div
        data-testid="active-sessions-card"
        className="rounded-lg border p-4 space-y-3.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-medium">
              <Laptop size={14} aria-hidden="true" />
              <span>{t('auth.activeDeviceSessions')}</span>
              <span
                data-testid="active-sessions-count"
                className="rounded-full border px-2 py-0.5 text-[10px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {sessions.length}
              </span>
            </div>
            <p style={{ color: 'var(--yesson-text-muted)' }}>
              {t('auth.inspectAndImmediatelyRevokeSignedIn')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="sessions-revoke-others-btn"
              disabled={busyAction === 'sessions-revoke-others' || sessions.length <= 1}
              onClick={() => void handleRevokeAllSessions(true)}
            >
              {t('auth.signOutOtherDevices')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              data-testid="sessions-revoke-all-btn"
              disabled={busyAction === 'sessions-revoke-all' || sessions.length === 0}
              onClick={() => void handleRevokeAllSessions(false)}
            >
              <LogOut size={12} aria-hidden="true" />
              <span>{t('auth.signOutAll')}</span>
            </Button>
          </div>
        </div>

        <div className="space-y-1.5" data-testid="active-sessions-list">
          {sessions.map((sess) => (
            <div
              key={sess.id}
              data-testid={`session-item-${sess.id}`}
              data-session-current={sess.is_current ? 'true' : 'false'}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
              }}
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                  <span>{formatSessionUserAgent(sess.user_agent)}</span>
                  {sess.is_current && (
                    <span
                      data-testid="session-current-badge"
                      className="rounded-full border px-1.5 py-0.5 text-[10px]"
                      style={{
                        borderColor: 'var(--yesson-border-strong)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-accent)',
                      }}
                    >
                      {t('auth.currentDevice')}
                    </span>
                  )}
                  {sess.mfa_verified_at && (
                    <span
                      className="rounded-full border px-1.5 py-0.5 text-[10px]"
                      style={{
                        borderColor: 'var(--yesson-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text-muted)',
                      }}
                    >
                      {t('auth.mfaVerified')}
                    </span>
                  )}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                  {t('auth.valueLastActiveLastActivityAt', {
                    value: sess.ip_address ? `IP ${sess.ip_address} · ` : '',
                    last_activity_at: formatDateTimeOrNever(sess.last_activity_at, formatPrefs, t),
                    expires_at: formatDateTimeOrNever(sess.expires_at, formatPrefs, t),
                  })}
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant={sess.is_current ? 'destructive' : 'secondary'}
                data-testid={`session-revoke-${sess.id}`}
                disabled={busyAction === `session-revoke-${sess.id}`}
                onClick={() => void handleRevokeSession(sess)}
              >
                {sess.is_current ? t('auth.signOut') : t('common.revoke')}
              </Button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
