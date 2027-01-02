import type {
  AuthSessionResponse,
  BootstrapStatusResponse,
  InstanceBootstrapResponse,
  MfaStatusResponse,
  User,
} from '@yesson/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clearCachedCsrfTokens, setLocalOnlyApiMode } from '../lib/api-fetch';
import {
  getAuthSession,
  getBootstrapStatus,
  getMfaStatus,
  probeServerRequiresAuth,
  signOut as apiSignOut,
} from '../lib/auth';
import { ensureNativeConfigHydrated, isNativeTauriApp } from '../lib/desktop-bridge';
import {
  clearNativeSessionToken,
  getConfiguredServerOrigin,
  getExplicitLocalOnlyOptIn,
  isExplicitStartupPickerRequested,
  setConfiguredServerOrigin,
  setExplicitLocalOnlyOptIn,
} from '../lib/server-config';
import {
  isExplicitLocalModeRequested,
  probeServerHealthDetailed,
  writeStoredActiveWorkspaceId,
} from '../lib/workspace-adapter';
import type { WorkspacePerson } from '../types/inbox';

export type AuthGateState =
  | 'checking'
  | 'startup_picker'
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
  /** When true, unreachable/unconfigured boot renders StartupModePicker instead of silent local_offline. */
  requireStartupModeChoice?: boolean;
  /** True when the user explicitly opted into Local-Only mode on this device. */
  explicitLocalOnlyOptIn?: boolean;
  /** True when the user explicitly opened the Startup Mode Picker (e.g. Connect button or ?startup=picker). */
  explicitStartupPickerRequested?: boolean;
}

/**
 * Pure state resolver mapping server/session/MFA/bootstrap probes to the exact UI gate.
 */
export function resolveAuthGateState(input: AuthGateDecisionInput): AuthGateState {
  if (input.explicitStartupPickerRequested) {
    return 'startup_picker';
  }

  if (!input.serverOnline) {
    if (input.explicitLocalOnlyOptIn) {
      return 'local_offline';
    }
    if (input.requireStartupModeChoice) {
      return 'startup_picker';
    }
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
    avatarUrl: user.avatar_url,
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
  const initialStartupPicker = isExplicitStartupPickerRequested();
  const [gate, setGate] = useState<AuthGateState>(() => {
    if (initialStartupPicker) return 'startup_picker';
    if (isExplicitLocalModeRequested()) return 'local_offline';
    return 'checking';
  });
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatusResponse | null>(null);
  const [serverOnline, setServerOnline] = useState(false);
  const [serverRequiresAuth, setServerRequiresAuth] = useState(false);
  const [localOnlyOptIn, setLocalOnlyOptIn] = useState<boolean>(() => getExplicitLocalOnlyOptIn());
  const [unreachableServerUrl, setUnreachableServerUrl] = useState<string | null>(null);
  const [initialResetToken, setInitialResetToken] = useState<string | null>(
    initialIntent.initialResetToken,
  );
  const [explicitAuthRequested, setExplicitAuthRequested] = useState<boolean>(
    initialIntent.explicitAuthRequested,
  );

  const probeEpochRef = useRef(0);
  const startupPickerForcedRef = useRef(initialStartupPicker);
  const localOnlyOptInRef = useRef(localOnlyOptIn);
  localOnlyOptInRef.current = localOnlyOptIn;
  const onAuthenticatedUserRef = useRef(options.onAuthenticatedUser);
  onAuthenticatedUserRef.current = options.onAuthenticatedUser;
  const onAuthUnlockedRef = useRef(options.onAuthUnlocked);
  onAuthUnlockedRef.current = options.onAuthUnlocked;
  const onSignedOutRef = useRef(options.onSignedOut);
  onSignedOutRef.current = options.onSignedOut;

  const refreshAuthSession = useCallback(
    async (opts?: {
      forceAuthPrompt?: boolean;
      notifyUnlocked?: boolean;
      exitStartupPicker?: boolean;
    }) => {
      const epoch = ++probeEpochRef.current;
      const forcePrompt = opts?.forceAuthPrompt ?? explicitAuthRequested;
      if (opts?.exitStartupPicker) {
        startupPickerForcedRef.current = false;
      }

      // Always hydrate persisted native Tauri server config BEFORE probing `/health` (eliminates boot race)
      let nativeLocalOptIn = false;
      const isNative = isNativeTauriApp();
      if (isNative) {
        const nativeCfg = await ensureNativeConfigHydrated();
        if (epoch !== probeEpochRef.current) return;
        nativeLocalOptIn = Boolean(nativeCfg.onboardingCompleted && !nativeCfg.activeServerUrl);
      }

      if (startupPickerForcedRef.current) {
        setGate('startup_picker');
        return;
      }

      if (isExplicitLocalModeRequested()) {
        setServerOnline(false);
        setUnreachableServerUrl(null);
        setSession(null);
        setMfaStatus(null);
        setLocalOnlyOptIn(true);
        setGate('local_offline');
        return;
      }

      const configuredOrigin = getConfiguredServerOrigin();
      const effectiveLocalOnlyOptIn =
        localOnlyOptInRef.current || getExplicitLocalOnlyOptIn() || nativeLocalOptIn;

      // Native Tauri app with no configured server yet: show Startup Mode Picker (or explicit local-only)
      if (isNative && !configuredOrigin) {
        setServerOnline(false);
        setUnreachableServerUrl(null);
        setSession(null);
        setMfaStatus(null);
        if (effectiveLocalOnlyOptIn) {
          setLocalOnlyOptIn(true);
          setGate('local_offline');
        } else {
          setGate('startup_picker');
        }
        return;
      }

      const healthProbe = await probeServerHealthDetailed(1200);
      if (epoch !== probeEpochRef.current) return;
      setServerOnline(healthProbe.online);

      if (!healthProbe.online) {
        setSession(null);
        setMfaStatus(null);
        setUnreachableServerUrl(configuredOrigin);
        const requireStartupModeChoice =
          isNative ||
          Boolean(configuredOrigin) ||
          Boolean(import.meta.env.PROD) ||
          (!import.meta.env.DEV && !healthProbe.isViteDevOfflineFallback);
        const nextGate = resolveAuthGateState({
          serverOnline: false,
          session: null,
          mfaStatus: null,
          bootstrapStatus: null,
          serverRequiresAuth: false,
          explicitAuthRouteRequested: false,
          requireStartupModeChoice,
          explicitLocalOnlyOptIn: effectiveLocalOnlyOptIn && !configuredOrigin,
        });
        if (nextGate === 'local_offline' && effectiveLocalOnlyOptIn) {
          setLocalOnlyOptIn(true);
        }
        setGate(nextGate);
        return;
      }

      setUnreachableServerUrl(null);
      if (localOnlyOptInRef.current) {
        setLocalOnlyOptIn(false);
        setExplicitLocalOnlyOptIn(false);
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
        serverOnline: healthProbe.online,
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
      } else if (nextGate === 'anonymous_open' && opts?.notifyUnlocked) {
        onAuthUnlockedRef.current?.();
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
    clearNativeSessionToken();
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
    clearNativeSessionToken();
    setSession(null);
    setMfaStatus(null);
    if (serverOnline) {
      setGate('auth_required');
    } else {
      setGate('local_offline');
    }
    onSignedOutRef.current?.();
  }, [serverOnline]);

  /** Applies a saved profile change everywhere the signed-in user is shown. */
  const handleProfileUpdated = useCallback((user: User) => {
    setSession((prev) => (prev && prev.user.id === user.id ? { ...prev, user } : prev));
    onAuthenticatedUserRef.current?.(authUserToWorkspacePerson(user));
  }, []);

  const openSignInPrompt = useCallback(() => {
    setExplicitAuthRequested(true);
    setGate(bootstrapStatus?.needs_bootstrap ? 'bootstrap_required' : 'auth_required');
  }, [bootstrapStatus?.needs_bootstrap]);

  const openStartupModePicker = useCallback(() => {
    setLocalOnlyApiMode(false);
    startupPickerForcedRef.current = true;
    setGate('startup_picker');
  }, []);

  const enterLocalOnlyMode = useCallback(() => {
    startupPickerForcedRef.current = false;
    setExplicitLocalOnlyOptIn(true);
    setLocalOnlyOptIn(true);
    setUnreachableServerUrl(null);
    setServerOnline(false);
    setSession(null);
    setMfaStatus(null);
    setGate('local_offline');
  }, []);

  const connectToServerOrigin = useCallback(
    async (origin: string, wsUrl?: string | null) => {
      setLocalOnlyApiMode(false);
      startupPickerForcedRef.current = false;
      setExplicitLocalOnlyOptIn(false);
      setLocalOnlyOptIn(false);
      clearCachedCsrfTokens();
      setConfiguredServerOrigin(origin, wsUrl ?? null);
      setGate('checking');
      await refreshAuthSession({ notifyUnlocked: true });
    },
    [refreshAuthSession],
  );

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
    localOnlyOptIn,
    unreachableServerUrl,
    initialResetToken,
    canHydrateWorkspace,
    refreshAuthSession,
    handleBootstrapComplete,
    handleAlreadyBootstrapped,
    handleAuthSessionEstablished,
    handleMfaVerified,
    handleSignOut,
    handleSessionInvalidated,
    handleProfileUpdated,
    openSignInPrompt,
    openStartupModePicker,
    enterLocalOnlyMode,
    connectToServerOrigin,
  };
}

export type AuthSessionController = ReturnType<typeof useAuthSession>;
