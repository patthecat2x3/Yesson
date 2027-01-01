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
      setError('Enter your email address and password.');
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
        setError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!name.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (!email.trim() || !email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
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
      setError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!resetEmail.trim() || !resetEmail.includes('@')) {
      setError('Enter a valid account email address.');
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
      setNotice(
        'If an account exists for that email, a password reset link has been sent. You can also paste your reset token below.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!resetToken.trim()) {
      setError('Enter the password reset token.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await confirmPasswordReset({
        token: resetToken.trim(),
        new_password: newPassword,
      });
      setNotice('Password updated. Sign in with your new password.');
      setResetToken('');
      setNewPassword('');
      setMode('sign_in');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired reset token.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSsoDiscoverSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const normalized = ssoEmail.trim().toLowerCase();
    if (!normalized || !normalized.includes('@')) {
      setError('Enter your work email address to look up SSO providers.');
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
        setNotice('No SAML 2.0 or OIDC SSO provider is configured for that email domain.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SSO discovery failed.');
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
      setError(err instanceof Error ? err.message : 'Failed to initiate SSO sign-in.');
      setInitiatingProviderId(null);
    }
  };

  const handleMfaTotpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!totpCode.trim()) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setSubmitting(true);
    try {
      await verifyTotp(totpCode);
      setTotpCode('');
      await onMfaVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaRecoverySubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!recoveryCode.trim()) {
      setError('Enter one of your single-use recovery codes.');
      return;
    }
    setSubmitting(true);
    try {
      await verifyRecoveryCode(recoveryCode);
      setRecoveryCode('');
      await onMfaVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or already-used recovery code.');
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
      setError(err instanceof Error ? err.message : 'Passkey verification failed.');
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
              <span>Hosting Portal</span>
            </button>
          )}
          <button
            type="button"
            data-testid="auth-theme-toggle"
            aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs yesson-hover cursor-pointer"
            style={{
              borderColor: 'var(--yesson-control-border)',
              color: 'var(--yesson-text)',
            }}
            onClick={onToggleTheme}
          >
            {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            <span>{resolvedTheme === 'dark' ? 'Light' : 'Dark'}</span>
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
                  <span>Two-step verification</span>
                </div>
                <h1 className="text-xl font-semibold tracking-tight">Verify your identity</h1>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {pendingUser?.email
                    ? `Complete second-factor verification for ${pendingUser.email} to unlock your workspace.`
                    : 'Complete second-factor verification to unlock your workspace.'}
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
                  <span>{error}</span>
                </div>
              )}

              <div
                role="tablist"
                aria-label="Verification method"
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
                  Authenticator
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
                  Recovery code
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
                  Passkey
                </button>
              </div>

              {mfaTab === 'totp' && (
                <form onSubmit={(e) => void handleMfaTotpSubmit(e)} className="space-y-3">
                  <div className="space-y-1">
                    <label htmlFor={`${idPrefix}-mfa-totp`} className="block text-xs font-medium">
                      6-digit authenticator code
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
                    {submitting ? 'Verifying...' : 'Verify authenticator code'}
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
                      Single-use recovery code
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
                        {mfaStatus.recovery_codes_remaining} unused recovery codes remaining.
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
                    {submitting ? 'Verifying...' : 'Verify recovery code'}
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
                      ? 'Use your registered security key or device biometrics to verify this session.'
                      : 'No passkeys are registered on this account yet. Use your authenticator app or a recovery code.'}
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
                    <span>{submitting ? 'Waiting for passkey...' : 'Verify with passkey'}</span>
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
                  <span>Sign out and use another account</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Header & Mode Title */}
              <div className="space-y-1">
                <h1 className="text-xl font-semibold tracking-tight">
                  {mode === 'sign_in' && 'Sign in to Yesson'}
                  {mode === 'sign_up' && 'Create your Yesson account'}
                  {mode === 'forgot_password' && 'Reset your password'}
                  {mode === 'reset_password' && 'Choose a new password'}
                  {mode === 'sso' && 'Sign in with SSO'}
                </h1>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  {mode === 'sign_in' &&
                    'Enter your email and password, or continue with workspace SSO.'}
                  {mode === 'sign_up' &&
                    'Create an account to collaborate in your self-hosted workspace.'}
                  {mode === 'forgot_password' &&
                    'Enter your account email to request a single-use password reset token.'}
                  {mode === 'reset_password' &&
                    'Paste your password reset token and choose a new password.'}
                  {mode === 'sso' &&
                    'Enter your work email to discover your workspace SAML 2.0 or OIDC provider.'}
                </p>
              </div>

              {/* Primary Mode Switcher (Sign In / Sign Up / SSO) */}
              {(mode === 'sign_in' || mode === 'sign_up' || mode === 'sso') && (
                <div
                  role="tablist"
                  aria-label="Authentication mode"
                  className="grid grid-cols-3 gap-1 rounded-lg border p-1 text-xs"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg-subtle)',
                  }}
                >
                  {(
                    [
                      ['sign_in', 'Sign in', 'auth-mode-signin'],
                      ['sign_up', 'Sign up', 'auth-mode-signup'],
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
                  <span>{error}</span>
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
                      Email
                    </label>
                    <input
                      id={`${idPrefix}-signin-email`}
                      data-testid="auth-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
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
                        Password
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
                        Forgot password?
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
                      placeholder="Enter your password"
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
                        <span>Workspace owner break-glass recovery</span>
                      </button>
                      {showBreakGlassOption && (
                        <Switch
                          data-testid="auth-break-glass-toggle"
                          checked={breakGlass}
                          onCheckedChange={setBreakGlass}
                          aria-label="Enable owner break-glass sign-in"
                        />
                      )}
                    </div>
                    {showBreakGlassOption && (
                      <p
                        className="text-[11px] leading-relaxed"
                        style={{ color: 'var(--yesson-text-muted)' }}
                      >
                        Allows a Workspace Owner to sign in with email and password when SSO is
                        enforced and the identity provider is unavailable. All break-glass logins
                        are recorded in the immutable audit log.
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
                    {submitting ? 'Signing in...' : 'Sign in'}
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
                      Full name
                    </label>
                    <input
                      id={`${idPrefix}-signup-name`}
                      data-testid="auth-name-input"
                      type="text"
                      autoComplete="name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Morgan"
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
                      Email
                    </label>
                    <input
                      id={`${idPrefix}-signup-email`}
                      data-testid="auth-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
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
                      Password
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
                      placeholder="Minimum 8 characters"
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
                    {submitting ? 'Creating account...' : 'Create account'}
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
                        Work email
                      </label>
                      <input
                        id={`${idPrefix}-sso-email`}
                        data-testid="sso-discover-email-input"
                        type="email"
                        autoComplete="email"
                        required
                        value={ssoEmail}
                        onChange={(e) => setSsoEmail(e.target.value)}
                        placeholder="you@company.com"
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
                      <span>{ssoBusy ? 'Discovering SSO...' : 'Continue with SSO'}</span>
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
                          SSO is enforced for this workspace.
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
                              ? `Redirecting to ${provider.name}...`
                              : `Continue with ${provider.name}`}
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
                          Use Workspace Owner break-glass sign-in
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
                        Account email
                      </label>
                      <input
                        id={`${idPrefix}-reset-email`}
                        data-testid="forgot-password-email-input"
                        type="email"
                        autoComplete="email"
                        required
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="name@company.com"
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
                        {submitting ? 'Sending reset link...' : 'Send password reset link'}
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
                      <span>Back to sign in</span>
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
                      {resetRequested ? 'Enter reset token' : 'I have a reset token'}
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
                        Reset token
                      </label>
                      <input
                        id={`${idPrefix}-reset-token`}
                        data-testid="reset-password-token-input"
                        type="text"
                        required
                        value={resetToken}
                        onChange={(e) => setResetToken(e.target.value)}
                        placeholder="Paste token from reset email"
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
                        New password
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
                        placeholder="Minimum 8 characters"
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
                      <span>{submitting ? 'Updating password...' : 'Set new password'}</span>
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
                    <span>Back to sign in</span>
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
