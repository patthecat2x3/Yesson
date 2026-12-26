import type {
  AuthSessionResponse,
  BootstrapStatusResponse,
  InstanceBootstrapResponse,
  MfaStatusResponse,
  User,
} from '@yesson/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAuthSession,
  getBootstrapStatus,
  getMfaStatus,
  probeServerRequiresAuth,
  signOut as apiSignOut,
} from '../lib/auth';
import {
  isExplicitLocalModeRequested,
  probeServerHealth,
  writeStoredActiveWorkspaceId,
} from '../lib/workspace-adapter';
import type { WorkspacePerson } from '../types/inbox';

export type AuthGateState =
  | 'checking'
  | 'local_offline'
  | 'bootstrap_required'
  | 'auth_required'
  | 'mfa_challenge'
  | 'authenticated'
  | 'anonymous_open';

export interface AuthGateDecisionInput {
  serverOnline: boolean;
  session: AuthSessionResponse | null;
  mfaStatus: MfaStatusResponse | null;
  bootstrapStatus: BootstrapStatusResponse | null;
  serverRequiresAuth: boolean;
  explicitAuthRouteRequested: boolean;
}

/**
 * Pure state resolver mapping server/session/MFA/bootstrap probes to the exact UI gate.
 */
export function resolveAuthGateState(input: AuthGateDecisionInput): AuthGateState {
  if (!input.serverOnline) {
    return 'local_offline';
  }

  if (input.session) {
    if (input.mfaStatus && input.mfaStatus.mfa_enrolled && !input.mfaStatus.session_mfa_verified) {
      return 'mfa_challenge';
    }
    return 'authenticated';
  }

  if (input.explicitAuthRouteRequested) {
    if (input.bootstrapStatus?.needs_bootstrap) {
      return 'bootstrap_required';
    }
    return 'auth_required';
  }

  if (input.serverRequiresAuth) {
    if (input.bootstrapStatus?.needs_bootstrap) {
      return 'bootstrap_required';
    }
    return 'auth_required';
  }

  return 'anonymous_open';
}

export function authUserToWorkspacePerson(user: User): WorkspacePerson {
  const localPart = user.email.split('@')[0] ?? user.name;
  const handle =
    localPart
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '')
      .slice(0, 32) || 'member';
  const initials = user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');

  return {
    id: user.id,
    name: user.name,
    handle,
    avatar: initials || '👤',
  };
}

function readAuthQueryIntent(): {
  explicitAuthRequested: boolean;
  initialResetToken: string | null;
} {
  if (typeof window === 'undefined') {
    return { explicitAuthRequested: false, initialResetToken: null };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get('auth');
    const resetToken =
      params.get('reset_token') ?? (authParam === 'reset' ? params.get('token') : null);
    const explicitAuthRequested =
      authParam === 'signin' ||
      authParam === 'signup' ||
      authParam === 'sso' ||
      authParam === 'reset' ||
      Boolean(resetToken);
    return {
      explicitAuthRequested,
      initialResetToken: resetToken && resetToken.trim().length > 0 ? resetToken.trim() : null,
    };
  } catch {
    return { explicitAuthRequested: false, initialResetToken: null };
  }
}

export interface UseAuthSessionOptions {
  onAuthenticatedUser?: (person: WorkspacePerson) => void;
  onAuthUnlocked?: (options?: { workspaceId?: string }) => void;
  onSignedOut?: () => void;
}

export function useAuthSession(options: UseAuthSessionOptions = {}) {
  const initialIntent = readAuthQueryIntent();
  const [gate, setGate] = useState<AuthGateState>(() =>
    isExplicitLocalModeRequested() ? 'local_offline' : 'checking',
  );
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatusResponse | null>(null);
  const [serverOnline, setServerOnline] = useState(false);
  const [serverRequiresAuth, setServerRequiresAuth] = useState(false);
  const [initialResetToken, setInitialResetToken] = useState<string | null>(
    initialIntent.initialResetToken,
  );
  const [explicitAuthRequested, setExplicitAuthRequested] = useState<boolean>(
    initialIntent.explicitAuthRequested,
  );

  const probeEpochRef = useRef(0);
  const onAuthenticatedUserRef = useRef(options.onAuthenticatedUser);
  onAuthenticatedUserRef.current = options.onAuthenticatedUser;
  const onAuthUnlockedRef = useRef(options.onAuthUnlocked);
  onAuthUnlockedRef.current = options.onAuthUnlocked;
  const onSignedOutRef = useRef(options.onSignedOut);
  onSignedOutRef.current = options.onSignedOut;

  const refreshAuthSession = useCallback(
    async (opts?: { forceAuthPrompt?: boolean; notifyUnlocked?: boolean }) => {
      const epoch = ++probeEpochRef.current;
      const forcePrompt = opts?.forceAuthPrompt ?? explicitAuthRequested;

      if (isExplicitLocalModeRequested()) {
        setServerOnline(false);
        setSession(null);
        setMfaStatus(null);
        setGate('local_offline');
        return;
      }

      const online = await probeServerHealth(1200);
      if (epoch !== probeEpochRef.current) return;
      setServerOnline(online);

      if (!online) {
        setSession(null);
        setMfaStatus(null);
        setGate('local_offline');
        return;
      }

      const [bootStatus, currentSession] = await Promise.all([
        getBootstrapStatus().catch(() => null),
        getAuthSession().catch(() => null),
      ]);
      if (epoch !== probeEpochRef.current) return;

      setBootstrapStatus(bootStatus);
      setSession(currentSession);

      let currentMfa: MfaStatusResponse | null = null;
      let requiresAuth = false;

      if (currentSession) {
        currentMfa = await getMfaStatus().catch(() => null);
        if (epoch !== probeEpochRef.current) return;
        setMfaStatus(currentMfa);
      } else {
        setMfaStatus(null);
        requiresAuth = await probeServerRequiresAuth();
        if (epoch !== probeEpochRef.current) return;
        setServerRequiresAuth(requiresAuth);
      }

      const nextGate = resolveAuthGateState({
        serverOnline: online,
        session: currentSession,
        mfaStatus: currentMfa,
        bootstrapStatus: bootStatus,
        serverRequiresAuth: requiresAuth,
        explicitAuthRouteRequested: forcePrompt,
      });

      setGate(nextGate);

      if (currentSession && nextGate === 'authenticated') {
        onAuthenticatedUserRef.current?.(authUserToWorkspacePerson(currentSession.user));
        if (opts?.notifyUnlocked) {
          onAuthUnlockedRef.current?.();
        }
      }
    },
    [explicitAuthRequested],
  );

  useEffect(() => {
    void refreshAuthSession();
    return () => {
      probeEpochRef.current += 1;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBootstrapComplete = useCallback((result: InstanceBootstrapResponse) => {
    const nextSession: AuthSessionResponse = {
      user: result.user,
      session: result.session,
    };
    writeStoredActiveWorkspaceId(result.workspace.id);
    setSession(nextSession);
    setBootstrapStatus({
      bootstrapped: true,
      needs_bootstrap: false,
      bootstrap_token_required: false,
    });
    setMfaStatus({
      totp_enabled: false,
      totp_pending: false,
      passkey_count: 0,
      recovery_codes_remaining: 0,
      mfa_enrolled: false,
      session_mfa_verified: false,
      session_mfa_verified_at: null,
    });
    setExplicitAuthRequested(false);
    setGate('authenticated');
    onAuthenticatedUserRef.current?.(authUserToWorkspacePerson(result.user));
    onAuthUnlockedRef.current?.({ workspaceId: result.workspace.id });
  }, []);

  const handleAlreadyBootstrapped = useCallback(() => {
    setBootstrapStatus((prev) => ({
      bootstrapped: true,
      needs_bootstrap: false,
      bootstrap_token_required: prev?.bootstrap_token_required ?? false,
    }));
    setGate('auth_required');
  }, []);

  const handleAuthSessionEstablished = useCallback(async (nextSession: AuthSessionResponse) => {
    setSession(nextSession);
    setExplicitAuthRequested(false);
    setInitialResetToken(null);
    const mfa = await getMfaStatus().catch(() => null);
    setMfaStatus(mfa);
    if (mfa && mfa.mfa_enrolled && !mfa.session_mfa_verified) {
      setGate('mfa_challenge');
      return;
    }
    setGate('authenticated');
    onAuthenticatedUserRef.current?.(authUserToWorkspacePerson(nextSession.user));
    onAuthUnlockedRef.current?.();
  }, []);

  const handleMfaVerified = useCallback(async () => {
    const mfa = await getMfaStatus().catch(() => null);
    if (mfa) {
      setMfaStatus(mfa);
    } else {
      setMfaStatus((prev) =>
        prev
          ? {
              ...prev,
              session_mfa_verified: true,
              session_mfa_verified_at: new Date().toISOString(),
            }
          : prev,
      );
    }
    setGate('authenticated');
    if (session?.user) {
      onAuthenticatedUserRef.current?.(authUserToWorkspacePerson(session.user));
    }
    onAuthUnlockedRef.current?.();
  }, [session]);

  const handleSignOut = useCallback(async () => {
    try {
      await apiSignOut();
    } catch {
      // Clear client state even if server session was already invalidated
    }
    setSession(null);
    setMfaStatus(null);
    if (serverOnline) {
      setExplicitAuthRequested(false);
      setGate(bootstrapStatus?.needs_bootstrap ? 'bootstrap_required' : 'auth_required');
    } else {
      setGate('local_offline');
    }
    onSignedOutRef.current?.();
  }, [bootstrapStatus?.needs_bootstrap, serverOnline]);

  const handleSessionInvalidated = useCallback(() => {
    setSession(null);
    setMfaStatus(null);
    if (serverOnline) {
      setGate('auth_required');
    } else {
      setGate('local_offline');
    }
    onSignedOutRef.current?.();
  }, [serverOnline]);

  const openSignInPrompt = useCallback(() => {
    setExplicitAuthRequested(true);
    setGate(bootstrapStatus?.needs_bootstrap ? 'bootstrap_required' : 'auth_required');
  }, [bootstrapStatus?.needs_bootstrap]);

  const canHydrateWorkspace =
    gate === 'local_offline' || gate === 'authenticated' || gate === 'anonymous_open';

  return {
    gate,
    session,
    authenticatedUser: session?.user ?? null,
    mfaStatus,
    bootstrapStatus,
    serverOnline,
    serverRequiresAuth,
    initialResetToken,
    canHydrateWorkspace,
    refreshAuthSession,
    handleBootstrapComplete,
    handleAlreadyBootstrapped,
    handleAuthSessionEstablished,
    handleMfaVerified,
    handleSignOut,
    handleSessionInvalidated,
    openSignInPrompt,
  };
}

export type AuthSessionController = ReturnType<typeof useAuthSession>;
