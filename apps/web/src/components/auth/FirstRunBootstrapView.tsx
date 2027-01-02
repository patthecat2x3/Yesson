import type { BootstrapStatusResponse, InstanceBootstrapResponse } from '@yesson/contracts';
import { Button } from '@yesson/ui';
import { AlertCircle, KeyRound, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { AuthApiError, bootstrapFirstInstanceAdmin } from '../../lib/auth';
import { useI18n } from '../../lib/i18n/I18nProvider';

export interface FirstRunBootstrapViewProps {
  bootstrapStatus: BootstrapStatusResponse | null;
  resolvedTheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenHostingPortal?: () => void;
  onBootstrapComplete: (result: InstanceBootstrapResponse) => void;
  onAlreadyBootstrapped: () => void;
}

function previewSlug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-')
      .slice(0, 64) || 'my-workspace'
  );
}

export function FirstRunBootstrapView({
  bootstrapStatus,
  resolvedTheme,
  onToggleTheme,
  onOpenHostingPortal,
  onBootstrapComplete,
  onAlreadyBootstrapped,
}: FirstRunBootstrapViewProps) {
  const { t, tSource } = useI18n();
  const idPrefix = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('My Workspace');
  const [workspaceSlug, setWorkspaceSlug] = useState('');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyLocked, setAlreadyLocked] = useState(false);

  const tokenRequired = Boolean(bootstrapStatus?.bootstrap_token_required);
  const computedSlug = workspaceSlug.trim() || previewSlug(workspaceName);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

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
    if (password !== confirmPassword) {
      setError(t('auth.passwordsDoNotMatch'));
      return;
    }
    if (!workspaceName.trim()) {
      setError(t('auth.enterAnInitialWorkspaceName'));
      return;
    }
    if (tokenRequired && !bootstrapToken.trim()) {
      setError(t('auth.enterTheServerBootstrapTokenTo'));
      return;
    }

    setSubmitting(true);
    try {
      const result = await bootstrapFirstInstanceAdmin({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        workspace_name: workspaceName.trim(),
        ...(workspaceSlug.trim() ? { workspace_slug: workspaceSlug.trim().toLowerCase() } : {}),
        ...(bootstrapToken.trim() ? { bootstrap_token: bootstrapToken.trim() } : {}),
      });
      onBootstrapComplete(result);
    } catch (err) {
      if (err instanceof AuthApiError && err.status === 409) {
        setAlreadyLocked(true);
        setError(t('auth.thisInstanceHasAlreadyBeenInitialized'));
      } else {
        setError(err instanceof Error ? err.message : t('auth.failedToInitializeInstance'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="first-run-bootstrap-view"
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
              data-testid="bootstrap-hosting-portal-btn"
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
            data-testid="bootstrap-theme-toggle"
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
          className="w-full max-w-[440px] rounded-xl border p-6 sm:p-7 space-y-5"
          style={{
            backgroundColor: 'var(--yesson-bg-elevated)',
            borderColor: 'var(--yesson-border)',
            boxShadow: 'var(--yesson-shadow-modal)',
          }}
        >
          <div className="space-y-1.5">
            <div
              className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <ShieldCheck size={12} aria-hidden="true" />
              <span>{t('auth.oneTimeInstanceSetup')}</span>
            </div>
            <h1 className="text-xl font-semibold tracking-tight">
              {t('auth.createInstanceOwner')}
            </h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
              {t('auth.setUpTheInitialOwnerAccount')}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              data-testid="bootstrap-error"
              className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs"
              style={{
                borderColor: 'var(--yesson-danger)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-danger)',
              }}
            >
              <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-2">
                <p>{tSource(error)}</p>
                {alreadyLocked && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="bootstrap-go-to-signin-btn"
                    onClick={onAlreadyBootstrapped}
                  >
                    {t('auth.goToSignIn')}
                  </Button>
                )}
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5" noValidate>
            <div className="space-y-1">
              <label
                htmlFor={`${idPrefix}-name`}
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                {t('auth.fullName')}
              </label>
              <input
                id={`${idPrefix}-name`}
                data-testid="bootstrap-name-input"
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
                htmlFor={`${idPrefix}-email`}
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                {t('auth.ownerEmail')}
              </label>
              <input
                id={`${idPrefix}-email`}
                data-testid="bootstrap-email-input"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@example.com"
                className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                style={{
                  borderColor: 'var(--yesson-control-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-password`}
                  className="block text-xs font-medium"
                  style={{ color: 'var(--yesson-text)' }}
                >
                  {t('auth.password')}
                </label>
                <input
                  id={`${idPrefix}-password`}
                  data-testid="bootstrap-password-input"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('auth.min8Characters')}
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
                  htmlFor={`${idPrefix}-confirm-password`}
                  className="block text-xs font-medium"
                  style={{ color: 'var(--yesson-text)' }}
                >
                  {t('auth.confirmPassword')}
                </label>
                <input
                  id={`${idPrefix}-confirm-password`}
                  data-testid="bootstrap-confirm-password-input"
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t('auth.reEnterPassword')}
                  className="w-full rounded-md border px-3 py-2 text-sm outline-none"
                  style={{
                    borderColor: 'var(--yesson-control-border)',
                    backgroundColor: 'var(--yesson-bg)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor={`${idPrefix}-ws-name`}
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                {t('auth.initialWorkspaceName')}
              </label>
              <input
                id={`${idPrefix}-ws-name`}
                data-testid="bootstrap-workspace-name-input"
                type="text"
                required
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder={t('auth.acmeWorkspace')}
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
                htmlFor={`${idPrefix}-ws-slug`}
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                {t('auth.workspaceSlug')}{' '}
                <span style={{ color: 'var(--yesson-text-muted)' }}>{t('common.optional')}</span>
              </label>
              <input
                id={`${idPrefix}-ws-slug`}
                data-testid="bootstrap-workspace-slug-input"
                type="text"
                value={workspaceSlug}
                onChange={(e) => setWorkspaceSlug(e.target.value)}
                placeholder={computedSlug}
                className="w-full rounded-md border px-3 py-2 font-mono text-xs outline-none"
                style={{
                  borderColor: 'var(--yesson-control-border)',
                  backgroundColor: 'var(--yesson-bg)',
                  color: 'var(--yesson-text)',
                }}
              />
            </div>

            {tokenRequired && (
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-token`}
                  className="flex items-center gap-1 text-xs font-medium"
                  style={{ color: 'var(--yesson-text)' }}
                >
                  <KeyRound size={12} aria-hidden="true" />
                  <span>{t('auth.bootstrapToken')}</span>
                </label>
                <input
                  id={`${idPrefix}-token`}
                  data-testid="bootstrap-token-input"
                  type="password"
                  required
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  placeholder={t('auth.enterBootstrapTokenFromServerConfig')}
                  className="w-full rounded-md border px-3 py-2 font-mono text-xs outline-none"
                  style={{
                    borderColor: 'var(--yesson-control-border)',
                    backgroundColor: 'var(--yesson-bg)',
                    color: 'var(--yesson-text)',
                  }}
                />
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="md"
              data-testid="bootstrap-submit-btn"
              disabled={submitting || alreadyLocked}
              className="w-full justify-center"
            >
              <Lock size={14} aria-hidden="true" />
              <span>
                {submitting
                  ? t('auth.creatingOwnerAndWorkspace')
                  : t('auth.createOwnerAndWorkspace')}
              </span>
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
