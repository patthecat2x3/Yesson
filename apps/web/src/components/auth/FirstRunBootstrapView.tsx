import type { BootstrapStatusResponse, InstanceBootstrapResponse } from '@yesson/contracts';
import { Button } from '@yesson/ui';
import { AlertCircle, KeyRound, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import { AuthApiError, bootstrapFirstInstanceAdmin } from '../../lib/auth';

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
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!workspaceName.trim()) {
      setError('Enter an initial workspace name.');
      return;
    }
    if (tokenRequired && !bootstrapToken.trim()) {
      setError('Enter the server bootstrap token to unlock first-run setup.');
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
        setError(
          'This instance has already been initialized. First-admin setup is permanently locked.',
        );
      } else {
        setError(err instanceof Error ? err.message : 'Failed to initialize instance.');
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
              <span>Hosting Portal</span>
            </button>
          )}
          <button
            type="button"
            data-testid="bootstrap-theme-toggle"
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
              <span>One-time instance setup</span>
            </div>
            <h1 className="text-xl font-semibold tracking-tight">Create instance owner</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
              Set up the initial owner account and first workspace for this Yesson server. Once
              completed, first-run bootstrap permanently locks.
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
                <p>{error}</p>
                {alreadyLocked && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    data-testid="bootstrap-go-to-signin-btn"
                    onClick={onAlreadyBootstrapped}
                  >
                    Go to Sign In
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
                Full name
              </label>
              <input
                id={`${idPrefix}-name`}
                data-testid="bootstrap-name-input"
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
                htmlFor={`${idPrefix}-email`}
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                Owner email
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
                  Password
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
                  placeholder="Min. 8 characters"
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
                  Confirm password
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
                  placeholder="Re-enter password"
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
                Initial workspace name
              </label>
              <input
                id={`${idPrefix}-ws-name`}
                data-testid="bootstrap-workspace-name-input"
                type="text"
                required
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                placeholder="Acme Workspace"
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
                Workspace slug <span style={{ color: 'var(--yesson-text-muted)' }}>(optional)</span>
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
                  <span>Bootstrap token</span>
                </label>
                <input
                  id={`${idPrefix}-token`}
                  data-testid="bootstrap-token-input"
                  type="password"
                  required
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  placeholder="Enter BOOTSTRAP_TOKEN from server config"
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
                {submitting ? 'Creating owner & workspace...' : 'Create owner & workspace'}
              </span>
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
