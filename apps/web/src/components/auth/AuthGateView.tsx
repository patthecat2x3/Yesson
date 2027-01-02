import type {
  AuthSessionResponse,
  MfaStatusResponse,
  SsoDiscoverResponse,
  User,
} from '@yesson/contracts';
import { Button, Switch } from '@yesson/ui';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import {
  AuthApiError,
  authenticateWithPasskey,
  confirmPasswordReset,
  isWebAuthnSupported,
  requestPasswordReset,
  signInEmail,
  signUpEmail,
  verifyRecoveryCode,
  verifyTotp,
} from '../../lib/auth';
import { useI18n } from '../../lib/i18n/I18nProvider';
import { discoverSso, initiateSso } from '../../lib/security';

export type AuthGateMode = 'sign_in' | 'sign_up' | 'forgot_password' | 'reset_password' | 'sso';
export type MfaMethodTab = 'totp' | 'recovery' | 'passkey';

export interface AuthGateViewProps {
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenHostingPortal?: () => void;
  mfaRequired?: boolean;
  mfaStatus?: MfaStatusResponse | null;
  pendingUser?: User | null;
  initialResetToken?: string | null;
  onAuthSessionEstablished: (session: AuthSessionResponse) => Promise<void> | void;
  onMfaVerified: () => Promise<void> | void;
  onSignOut: () => Promise<void> | void;
}

export function AuthGateView({
  resolvedTheme,
  onToggleTheme,
  onOpenHostingPortal,
  mfaRequired = false,
  mfaStatus = null,
  pendingUser = null,
  initialResetToken = null,
  onAuthSessionEstablished,
  onMfaVerified,
  onSignOut,
}: AuthGateViewProps) {
  const { t, tSource } = useI18n();
  const idPrefix = useId();
  const [mode, setMode] = useState<AuthGateMode>(() =>
    initialResetToken ? 'reset_password' : 'sign_in',
  );

  // Sign-in / Sign-up fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [breakGlass, setBreakGlass] = useState(false);
  const [showBreakGlassOption, setShowBreakGlassOption] = useState(false);

  // Password reset fields
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [resetRequested, setResetRequested] = useState(false);

  // SSO discovery fields
  const [ssoEmail, setSsoEmail] = useState('');
  const [ssoResult, setSsoResult] = useState<SsoDiscoverResponse | null>(null);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [initiatingProviderId, setInitiatingProviderId] = useState<string | null>(null);

  // MFA challenge fields
  const defaultMfaTab: MfaMethodTab =
    mfaStatus && !mfaStatus.totp_enabled && mfaStatus.passkey_count > 0 ? 'passkey' : 'totp';
  const [mfaTab, setMfaTab] = useState<MfaMethodTab>(defaultMfaTab);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

  // Shared UI status
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const webauthnAvailable = isWebAuthnSupported();

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
  };

  const handleSignInSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!email.trim() || !password) {
      setError(t('auth.enterYourEmailAddressAndPassword'));
      return;
    }
    setSubmitting(true);
    try {
      const session = await signInEmail({
        email: email.trim().toLowerCase(),
        password,
        ...(breakGlass ? { break_glass: true } : {}),
      });
      await onAuthSessionEstablished(session);
    } catch (err) {
      if (
        err instanceof AuthApiError &&
        err.status === 403 &&
        err.details?.['reason'] === 'sso_required'
      ) {
        setError(err.message);
        if (err.details?.['owner_break_glass_available'] === true) {
          setShowBreakGlassOption(true);
        }
        setSsoEmail(email.trim().toLowerCase());
        void discoverSso({ email: email.trim().toLowerCase() })
          .then((res) => setSsoResult(res))
          .catch(() => {});
      } else {
        setError(err instanceof Error ? err.message : t('auth.signInFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!name.trim()) {
      setError(t('auth.enterYourFullName'));
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError(t('auth.enterAValidEmailAddress'));
      return;
    }
    if (password.length < 8) {
      setError(t('auth.passwordMustBeAtLeast8'));
      return;
    }
    setSubmitting(true);
    try {
      const session = await signUpEmail({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
      });
      await onAuthSessionEstablished(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.couldNotCreateAccount'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!resetEmail.trim() || !resetEmail.includes('@')) {
      setError(t('auth.enterAValidAccountEmailAddress'));
      return;
    }
    setSubmitting(true);
    try {
      const redirectTo =
        typeof window !== 'undefined' ? `${window.location.origin}/?auth=reset` : undefined;
      await requestPasswordReset({
        email: resetEmail.trim().toLowerCase(),
        ...(redirectTo ? { redirect_to: redirectTo } : {}),
      });
      setResetRequested(true);
      setNotice(t('auth.ifAnAccountExistsForThat'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.passwordResetRequestFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!resetToken.trim()) {
      setError(t('auth.enterThePasswordResetToken'));
      return;
    }
    if (newPassword.length < 8) {
      setError(t('auth.newPasswordMustBeAtLeast'));
      return;
    }
    setSubmitting(true);
    try {
      await confirmPasswordReset({
        token: resetToken.trim(),
        new_password: newPassword,
      });
      setNotice(t('auth.passwordUpdatedSignInWithYour'));
      setResetToken('');
      setNewPassword('');
      setMode('sign_in');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.invalidOrExpiredResetToken'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSsoDiscoverSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const normalized = ssoEmail.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) {
      setError(t('auth.enterYourWorkEmailAddressTo'));
      return;
    }
    setSsoBusy(true);
    try {
      const res = await discoverSso({ email: normalized });
      setSsoResult(res);
      if (res.sso_enforced && res.owner_break_glass_enabled) {
        setShowBreakGlassOption(true);
      }
      if (res.providers.length === 0) {
        setNotice(t('auth.noSaml20OrOidc'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.ssoDiscoveryFailed'));
    } finally {
      setSsoBusy(false);
    }
  };

  const handleInitiateSsoProvider = async (providerId: string) => {
    clearFeedback();
    setInitiatingProviderId(providerId);
    try {
      const redirectTo =
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}`
          : undefined;
      const res = await initiateSso(providerId, redirectTo);
      if (typeof window !== 'undefined') {
        window.location.assign(res.redirect_url);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.failedToInitiateSsoSignIn'));
      setInitiatingProviderId(null);
    }
  };

  const handleMfaTotpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!totpCode.trim()) {
      setError(t('auth.enterThe6DigitCodeFrom'));
      return;
    }
    setSubmitting(true);
    try {
      await verifyTotp(totpCode);
      setTotpCode('');
      await onMfaVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.invalidVerificationCode'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaRecoverySubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!recoveryCode.trim()) {
      setError(t('auth.enterOneOfYourSingleUse'));
      return;
    }
    setSubmitting(true);
    try {
      await verifyRecoveryCode(recoveryCode);
      setRecoveryCode('');
      await onMfaVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.invalidOrAlreadyUsedRecoveryCode'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaPasskeyVerify = async () => {
    clearFeedback();
    setSubmitting(true);
    try {
      await authenticateWithPasskey();
      await onMfaVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.passkeyVerificationFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="auth-gate-view"
      data-auth-step={mfaRequired ? 'mfa' : mode}
      data-theme={resolvedTheme}
      className="flex min-h-screen w-screen flex-col overflow-y-auto"
      style={{
        backgroundColor: 'var(--yesson-bg)',
        color: 'var(--yesson-text)',
      }}
    >
      <header className="flex items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-md border text-xs font-bold leading-none"
            style={{
              backgroundColor: 'var(--yesson-bg-active)',
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text)',
            }}
            aria-hidden="true"
          >
            Y
          </span>
          <span>Yesson</span>
        </div>
        <div className="flex items-center gap-2">
          {onOpenHostingPortal && (
            <button
              type="button"
              data-testid="auth-hosting-portal-btn"
              className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs yesson-hover cursor-pointer"
              style={{
                borderColor: 'var(--yesson-control-border)',
                color: 'var(--yesson-text)',
              }}
              onClick={onOpenHostingPortal}
            >
              <ShieldCheck size={14} aria-hidden="true" />
              <span>{t('nav.hostingPortal')}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="auth-theme-toggle"
            aria-label={
              resolvedTheme === 'dark'
                ? t('common.switchToLightTheme')
                : t('common.switchToDarkTheme')
            }
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-control-border)',
              color: 'var(--yesson-text)',
            }}
            onClick={onToggleTheme}
          >
            {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            <span>{resolvedTheme === 'dark' ? t('common.light') : t('common.dark')}</span>
          </button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-6">
        <div
          className="w-full max-w-[420px] rounded-xl border p-6 sm:p-7 space-y-5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            boxShadow: 'var(--yesson-shadow-modal)',
          }}
        >
          {mfaRequired ? (
            <div data-testid="auth-mfa-challenge" className="space-y-4">
              <div className="space-y-1">
                <div
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                    color: 'var(--yesson-text-muted)',
                  }}
                >
                  <ShieldCheck size={12} aria-hidden="true" />
                  <span>{t('auth.twoStepVerification')}</span>
                </div>
                <h1 className="text-xl font-semibold tracking-tight">
                  {t('auth.verifyYourIdentity')}
                </h1>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {pendingUser?.email
                    ? t('auth.completeSecondFactorVerificationForEmail', {
                        email: pendingUser.email,
                      })
                    : t('auth.completeSecondFactorVerificationToUnlock')}
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  data-testid="auth-mfa-error"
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

              <div
                role="tablist"
                aria-label={t('auth.verificationMethod')}
                className="grid grid-cols-3 gap-1 rounded-lg border p-1 text-xs"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mfaTab === 'totp'}
                  data-testid="mfa-tab-totp"
                  className={`rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                    mfaTab === 'totp' ? '' : 'yesson-hover'
                  }`}
                  style={
                    mfaTab === 'totp'
                      ? {
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }
                      : { color: 'var(--yesson-text-muted)' }
                  }
                  onClick={() => {
                    clearFeedback();
                    setMfaTab('totp');
                  }}
                >
                  {t('auth.authenticator')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mfaTab === 'recovery'}
                  data-testid="mfa-tab-recovery"
                  className={`rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                    mfaTab === 'recovery' ? '' : 'yesson-hover'
                  }`}
                  style={
                    mfaTab === 'recovery'
                      ? {
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }
                      : { color: 'var(--yesson-text-muted)' }
                  }
                  onClick={() => {
                    clearFeedback();
                    setMfaTab('recovery');
                  }}
                >
                  {t('auth.recoveryCode')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mfaTab === 'passkey'}
                  data-testid="mfa-tab-passkey"
                  className={`rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                    mfaTab === 'passkey' ? '' : 'yesson-hover'
                  }`}
                  style={
                    mfaTab === 'passkey'
                      ? {
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }
                      : { color: 'var(--yesson-text-muted)' }
                  }
                  onClick={() => {
                    clearFeedback();
                    setMfaTab('passkey');
                  }}
                >
                  {t('auth.passkey')}
                </button>
              </div>

              {mfaTab === 'totp' && (
                <form onSubmit={(e) => void handleMfaTotpSubmit(e)} className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor={`${idPrefix}-mfa-totp`} className="block text-xs font-medium">
                      {t('auth.6DigitAuthenticatorCode')}
                    </label>
                    <input
                      id={`${idPrefix}-mfa-totp`}
                      data-testid="mfa-totp-code-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={12}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-md border px-3 py-2 font-mono text-base tracking-[0.25em] outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    data-testid="mfa-totp-submit-btn"
                    disabled={submitting}
                    className="w-full justify-center"
                  >
                    {submitting ? t('auth.verifying') : t('auth.verifyAuthenticatorCode')}
                  </Button>
                </form>
              )}

              {mfaTab === 'recovery' && (
                <form onSubmit={(e) => void handleMfaRecoverySubmit(e)} className="space-y-3">
                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-mfa-recovery`}
                      className="block text-xs font-medium"
                    >
                      {t('auth.singleUseRecoveryCode')}
                    </label>
                    <input
                      id={`${idPrefix}-mfa-recovery`}
                      data-testid="mfa-recovery-code-input"
                      type="text"
                      autoComplete="off"
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value)}
                      placeholder="XXXX-XXXX"
                      className="w-full rounded-md border px-3 py-2 font-mono text-sm uppercase tracking-widest outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                    {mfaStatus && (
                      <p className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                        {t('auth.recoveryCodesRemainingUnusedRecoveryCodes', {
                          recovery_codes_remaining: mfaStatus.recovery_codes_remaining,
                        })}
                      </p>
                    )}
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    data-testid="mfa-recovery-submit-btn"
                    disabled={submitting}
                    className="w-full justify-center"
                  >
                    {submitting ? t('auth.verifying') : t('auth.verifyRecoveryCode')}
                  </Button>
                </form>
              )}

              {mfaTab === 'passkey' && (
                <div className="space-y-3">
                  <p
                    className="text-xs leading-relaxed"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {mfaStatus && mfaStatus.passkey_count > 0
                      ? t('auth.useYourRegisteredSecurityKeyOr')
                      : t('auth.noPasskeysAreRegisteredOnThis')}
                  </p>
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    data-testid="mfa-passkey-verify-btn"
                    disabled={
                      submitting ||
                      !webauthnAvailable ||
                      (mfaStatus !== null && mfaStatus.passkey_count === 0)
                    }
                    className="w-full justify-center"
                    onClick={() => void handleMfaPasskeyVerify()}
                  >
                    <Fingerprint size={15} aria-hidden="true" />
                    <span>
                      {submitting ? t('auth.waitingForPasskey') : t('auth.verifyWithPasskey')}
                    </span>
                  </Button>
                </div>
              )}

              <div
                className="border-t pt-3 flex items-center justify-between"
                style={{ borderColor: 'var(--yesson-border)' }}
              >
                <button
                  type="button"
                  data-testid="mfa-sign-out-btn"
                  className="inline-flex items-center gap-1.5 text-xs underline-offset-2 hover:underline cursor-pointer"
                  style={{ color: 'var(--yesson-text-muted)' }}
                  onClick={() => void onSignOut()}
                >
                  <LogOut size={12} aria-hidden="true" />
                  <span>{t('auth.signOutAndUseAnotherAccount')}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Header & Mode Title */}
              <div className="space-y-1">
                <h1 className="text-xl font-semibold tracking-tight">
                  {mode === 'sign_in' && t('auth.signInToYesson')}
                  {mode === 'sign_up' && t('auth.createYourYessonAccount')}
                  {mode === 'forgot_password' && t('auth.resetYourPassword')}
                  {mode === 'reset_password' && t('auth.chooseANewPassword')}
                  {mode === 'sso' && t('auth.signInWithSso')}
                </h1>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {mode === 'sign_in' && t('auth.enterYourEmailAndPasswordOr')}
                  {mode === 'sign_up' && t('auth.createAnAccountToCollaborateIn')}
                  {mode === 'forgot_password' && t('auth.enterYourAccountEmailToRequest')}
                  {mode === 'reset_password' && t('auth.pasteYourPasswordResetTokenAnd')}
                  {mode === 'sso' && t('auth.enterYourWorkEmailToDiscover')}
                </p>
              </div>

              {/* Primary Mode Switcher (Sign In / Sign Up / SSO) */}
              {(mode === 'sign_in' || mode === 'sign_up' || mode === 'sso') && (
                <div
                  role="tablist"
                  aria-label={t('auth.authenticationMode')}
                  className="grid grid-cols-3 gap-1 rounded-lg border p-1 text-xs"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  {(
                    [
                      ['sign_in', t('auth.signIn'), 'auth-mode-signin'],
                      ['sign_up', t('auth.signUp'), 'auth-mode-signup'],
                      ['sso', 'SSO', 'auth-mode-sso'],
                    ] as const
                  ).map(([tabId, label, testId]) => {
                    const active = mode === tabId;
                    return (
                      <button
                        key={tabId}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-testid={testId}
                        className={`rounded-md px-2 py-1.5 font-medium transition-colors cursor-pointer ${
                          active ? '' : 'yesson-hover'
                        }`}
                        style={
                          active
                            ? { backgroundColor: 'var(--yesson-bg)', color: 'var(--yesson-text)' }
                            : { color: 'var(--yesson-text-muted)' }
                        }
                        onClick={() => {
                          clearFeedback();
                          setMode(tabId);
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  data-testid="auth-error"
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
                  data-testid="auth-notice"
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

              {/* SIGN IN FORM */}
              {mode === 'sign_in' && (
                <form
                  onSubmit={(e) => void handleSignInSubmit(e)}
                  className="space-y-3.5"
                  noValidate
                >
                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-signin-email`}
                      className="block text-xs font-medium"
                    >
                      {t('databases.propertyType.email')}
                    </label>
                    <input
                      id={`${idPrefix}-signin-email`}
                      data-testid="auth-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('auth.nameCompanyCom')}
                      className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor={`${idPrefix}-signin-password`}
                        className="block text-xs font-medium"
                      >
                        {t('auth.password')}
                      </label>
                      <button
                        type="button"
                        data-testid="auth-forgot-password-link"
                        className="text-[11px] underline-offset-2 hover:underline cursor-pointer"
                        style={{ color: 'var(--yesson-accent)' }}
                        onClick={() => {
                          clearFeedback();
                          setResetEmail(email);
                          setResetRequested(false);
                          setMode('forgot_password');
                        }}
                      >
                        {t('auth.forgotPassword')}
                      </button>
                    </div>
                    <input
                      id={`${idPrefix}-signin-password`}
                      data-testid="auth-password-input"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('auth.enterYourPassword')}
                      className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>

                  {/* Owner Break-Glass Toggle */}
                  <div
                    className="rounded-lg border p-2.5 space-y-2"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="auth-break-glass-reveal"
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer"
                        style={{ color: 'var(--yesson-text-muted)' }}
                        onClick={() => setShowBreakGlassOption((v) => !v)}
                      >
                        <ShieldAlert size={12} aria-hidden="true" />
                        <span>{t('auth.workspaceOwnerBreakGlassRecovery')}</span>
                      </button>
                      {showBreakGlassOption && (
                        <Switch
                          data-testid="auth-break-glass-toggle"
                          checked={breakGlass}
                          onCheckedChange={setBreakGlass}
                          aria-label={t('auth.enableOwnerBreakGlassSignIn')}
                        />
                      )}
                    </div>
                    {showBreakGlassOption && (
                      <p
                        className="text-[11px] leading-relaxed"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        {t('auth.allowsAWorkspaceOwnerToSign')}
                      </p>
                    )}
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    data-testid="auth-submit-btn"
                    disabled={submitting}
                    className="w-full justify-center"
                  >
                    {submitting ? t('auth.signingIn') : t('auth.signIn')}
                  </Button>
                </form>
              )}

              {/* SIGN UP FORM */}
              {mode === 'sign_up' && (
                <form
                  onSubmit={(e) => void handleSignUpSubmit(e)}
                  className="space-y-3.5"
                  noValidate
                >
                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-signup-name`}
                      className="block text-xs font-medium"
                    >
                      {t('auth.fullName')}
                    </label>
                    <input
                      id={`${idPrefix}-signup-name`}
                      data-testid="auth-name-input"
                      type="text"
                      autoComplete="name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t('auth.alexMorgan')}
                      className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-signup-email`}
                      className="block text-xs font-medium"
                    >
                      {t('databases.propertyType.email')}
                    </label>
                    <input
                      id={`${idPrefix}-signup-email`}
                      data-testid="auth-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('auth.nameCompanyCom')}
                      className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={`${idPrefix}-signup-password`}
                      className="block text-xs font-medium"
                    >
                      {t('auth.password')}
                    </label>
                    <input
                      id={`${idPrefix}-signup-password`}
                      data-testid="auth-password-input"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('auth.minimum8Characters')}
                      className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                      style={{
                        borderColor: 'var(--yesson-control-border)',
                        backgroundColor: 'var(--yesson-bg)',
                        color: 'var(--yesson-text)',
                      }}
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    data-testid="auth-submit-btn"
                    disabled={submitting}
                    className="w-full justify-center"
                  >
                    {submitting ? t('auth.creatingAccount') : t('auth.createAccount')}
                  </Button>
                </form>
              )}

              {/* SSO DISCOVERY FORM */}
              {mode === 'sso' && (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => void handleSsoDiscoverSubmit(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor={`${idPrefix}-sso-email`}
                        className="block text-xs font-medium"
                      >
                        {t('auth.workEmail')}
                      </label>
                      <input
                        id={`${idPrefix}-sso-email`}
                        data-testid="sso-discover-email-input"
                        type="email"
                        autoComplete="email"
                        required
                        value={ssoEmail}
                        onChange={(e) => setSsoEmail(e.target.value)}
                        placeholder={t('auth.youCompanyCom')}
                        className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                        style={{
                          borderColor: 'var(--yesson-control-border)',
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      data-testid="sso-discover-submit-btn"
                      disabled={ssoBusy}
                      className="w-full justify-center"
                    >
                      <Building2 size={14} aria-hidden="true" />
                      <span>{ssoBusy ? t('auth.discoveringSso') : t('auth.continueWithSso')}</span>
                    </Button>
                  </form>

                  {ssoResult && (
                    <div data-testid="sso-discover-results" className="space-y-2.5">
                      {ssoResult.sso_enforced && (
                        <div
                          data-testid="sso-enforced-banner"
                          className="rounded-lg border px-3 py-2 text-xs"
                          style={{
                            borderColor: 'var(--yesson-border)',
                            backgroundColor: 'var(--yesson-bg-subtle)',
                            color: 'var(--yesson-text-muted)',
                          }}
                        >
                          {t('auth.ssoIsEnforcedForThisWorkspace')}
                        </div>
                      )}

                      {ssoResult.providers.map((provider) => (
                        <Button
                          key={provider.id}
                          type="button"
                          variant="secondary"
                          size="md"
                          data-testid={`sso-provider-btn-${provider.id}`}
                          disabled={initiatingProviderId === provider.id}
                          className="w-full justify-between"
                          onClick={() => void handleInitiateSsoProvider(provider.id)}
                        >
                          <span className="truncate font-medium">
                            {initiatingProviderId === provider.id
                              ? t('auth.redirectingToName', { name: provider.name })
                              : t('auth.continueWithName', { name: provider.name })}
                          </span>
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px] uppercase font-mono"
                            style={{
                              borderColor: 'var(--yesson-border)',
                              color: 'var(--yesson-text-muted)',
                            }}
                          >
                            {provider.protocol}
                          </span>
                        </Button>
                      ))}

                      {ssoResult.sso_enforced && ssoResult.owner_break_glass_enabled && (
                        <button
                          type="button"
                          data-testid="sso-use-break-glass-btn"
                          className="w-full rounded-md border px-3 py-2 text-xs font-medium yesson-hover cursor-pointer"
                          style={{
                            borderColor: 'var(--yesson-control-border)',
                            color: 'var(--yesson-text)',
                          }}
                          onClick={() => {
                            clearFeedback();
                            setEmail(ssoEmail.trim().toLowerCase());
                            setShowBreakGlassOption(true);
                            setBreakGlass(true);
                            setMode('sign_in');
                          }}
                        >
                          {t('auth.useWorkspaceOwnerBreakGlassSign')}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* FORGOT PASSWORD FORM */}
              {mode === 'forgot_password' && (
                <div className="space-y-3.5">
                  <form
                    onSubmit={(e) => void handleRequestResetSubmit(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor={`${idPrefix}-reset-email`}
                        className="block text-xs font-medium"
                      >
                        {t('auth.accountEmail')}
                      </label>
                      <input
                        id={`${idPrefix}-reset-email`}
                        data-testid="forgot-password-email-input"
                        type="email"
                        autoComplete="email"
                        required
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder={t('auth.nameCompanyCom')}
                        className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                        style={{
                          borderColor: 'var(--yesson-control-border)',
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      data-testid="forgot-password-submit-btn"
                      disabled={submitting}
                      className="w-full justify-center"
                    >
                      <Mail size={14} aria-hidden="true" />
                      <span>
                        {submitting ? t('auth.sendingResetLink') : t('auth.sendPasswordResetLink')}
                      </span>
                    </Button>
                  </form>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <button
                      type="button"
                      data-testid="auth-back-to-signin-btn"
                      className="inline-flex items-center gap-1 underline-offset-2 hover:underline cursor-pointer"
                      style={{ color: 'var(--yesson-text-muted)' }}
                      onClick={() => {
                        clearFeedback();
                        setMode('sign_in');
                      }}
                    >
                      <ArrowLeft size={12} aria-hidden="true" />
                      <span>{t('auth.backToSignIn')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="auth-have-reset-token-btn"
                      className="underline-offset-2 hover:underline cursor-pointer"
                      style={{ color: 'var(--yesson-accent)' }}
                      onClick={() => {
                        clearFeedback();
                        setMode('reset_password');
                      }}
                    >
                      {resetRequested ? t('auth.enterResetToken') : t('auth.iHaveAResetToken')}
                    </button>
                  </div>
                </div>
              )}

              {/* CONFIRM PASSWORD RESET FORM */}
              {mode === 'reset_password' && (
                <div className="space-y-3.5">
                  <form
                    onSubmit={(e) => void handleConfirmResetSubmit(e)}
                    className="space-y-3"
                    noValidate
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor={`${idPrefix}-reset-token`}
                        className="block text-xs font-medium"
                      >
                        {t('auth.resetToken')}
                      </label>
                      <input
                        id={`${idPrefix}-reset-token`}
                        data-testid="reset-password-token-input"
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        placeholder={t('auth.pasteTokenFromResetEmail')}
                        className="w-full rounded-md border px-3 py-2 font-mono text-xs outline-none"
                        style={{
                          borderColor: 'var(--yesson-control-border)',
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor={`${idPrefix}-new-password`}
                        className="block text-xs font-medium"
                      >
                        {t('auth.newPassword')}
                      </label>
                      <input
                        id={`${idPrefix}-new-password`}
                        data-testid="reset-password-new-input"
                        type="password"
                        autoComplete="new-password"
                        minLength={8}
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={t('auth.minimum8Characters')}
                        className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                        style={{
                          borderColor: 'var(--yesson-control-border)',
                          backgroundColor: 'var(--yesson-bg)',
                          color: 'var(--yesson-text)',
                        }}
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      data-testid="reset-password-submit-btn"
                      disabled={submitting}
                      className="w-full justify-center"
                    >
                      <KeyRound size={14} aria-hidden="true" />
                      <span>
                        {submitting ? t('auth.updatingPassword') : t('auth.setNewPassword')}
                      </span>
                    </Button>
                  </form>

                  <button
                    type="button"
                    data-testid="auth-back-to-signin-btn"
                    className="inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline cursor-pointer"
                    style={{ color: 'var(--yesson-text-muted)' }}
                    onClick={() => {
                      clearFeedback();
                      setMode('sign_in');
                    }}
                  >
                    <ArrowLeft size={12} aria-hidden="true" />
                    <span>{t('auth.backToSignIn')}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
