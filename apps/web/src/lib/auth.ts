import type {
  AuthSessionResponse,
  BootstrapStatusResponse,
  DeletePasskeyResponse,
  GoogleOidcSignInRequest,
  InstanceBootstrapRequest,
  InstanceBootstrapResponse,
  ListSessionsResponse,
  MfaStatusResponse,
  PasskeyAuthVerifyResponse,
  PasskeyChallengeOptionsResponse,
  PasskeyListResponse,
  PasskeySummary,
  PasswordResetConfirmRequest,
  PasswordResetRequest,
  RecoveryCodesResponse,
  RecoveryCodeVerifyResponse,
  RevokeAllSessionsResponse,
  RevokeSessionResponse,
  SessionSummary,
  SignInEmailRequest,
  SignUpEmailRequest,
  TotpDisableResponse,
  TotpEnrollResponse,
  TotpVerifyResponse,
} from '@yesson/contracts';
import { apiFetch } from './api-fetch';
import {
  clearNativeSessionToken,
  getApiBaseUrl,
  getServerRootUrl,
  setNativeSessionToken,
} from './server-config';

function captureNativeToken(payload: { token?: string | undefined } | null | undefined): void {
  if (typeof payload?.token === 'string' && payload.token.trim().length > 0) {
    setNativeSessionToken(payload.token);
  }
}

export class AuthApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    message: string,
    status: number,
    code = 'request_error',
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code = 'request_error';
    let details: Record<string, unknown> | undefined;
    try {
      const data = (await res.json()) as {
        message?: string;
        code?: string;
        details?: Record<string, unknown>;
      };
      if (typeof data.message === 'string' && data.message.trim().length > 0) {
        message = data.message;
      }
      if (typeof data.code === 'string' && data.code.trim().length > 0) {
        code = data.code;
      }
      if (data.details && typeof data.details === 'object') {
        details = data.details;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new AuthApiError(message, res.status, code, details);
  }
  return (await res.json()) as T;
}

async function authFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  const res = await apiFetch(url, {
    credentials: 'include',
    ...init,
    headers,
  });
  return parseJsonOrThrow<T>(res);
}

// ---------------------------------------------------------------------------
// Instance First-Admin Bootstrap
// ---------------------------------------------------------------------------

export async function getBootstrapStatus(): Promise<BootstrapStatusResponse> {
  return authFetch<BootstrapStatusResponse>(`${getApiBaseUrl()}/auth/bootstrap/status`, {
    method: 'GET',
  });
}

export async function bootstrapFirstInstanceAdmin(
  input: InstanceBootstrapRequest,
): Promise<InstanceBootstrapResponse> {
  const result = await authFetch<InstanceBootstrapResponse>(`${getApiBaseUrl()}/auth/bootstrap`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  captureNativeToken(result);
  return result;
}

// ---------------------------------------------------------------------------
// Session & Email/Password / Reset / Google OIDC Auth
// ---------------------------------------------------------------------------

export async function getAuthSession(): Promise<AuthSessionResponse | null> {
  const data = await authFetch<{
    user: AuthSessionResponse['user'] | null;
    session: AuthSessionResponse['session'] | null;
  }>(`${getApiBaseUrl()}/auth/session`, { method: 'GET' });
  if (!data.user || !data.session) {
    return null;
  }
  return { user: data.user, session: data.session };
}

/**
 * Probes whether the connected server enforces `REQUIRE_AUTH=true` for unauthenticated callers.
 */
export async function probeServerRequiresAuth(): Promise<boolean> {
  try {
    const res = await apiFetch(`${getServerRootUrl()}/internal/workspaces`, {
      method: 'GET',
      credentials: 'include',
    });
    return res.status === 401;
  } catch {
    return false;
  }
}

export async function signUpEmail(input: SignUpEmailRequest): Promise<AuthSessionResponse> {
  const result = await authFetch<AuthSessionResponse>(`${getApiBaseUrl()}/auth/sign-up/email`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  captureNativeToken(result);
  return result;
}

export async function signInEmail(input: SignInEmailRequest): Promise<AuthSessionResponse> {
  const result = await authFetch<AuthSessionResponse>(`${getApiBaseUrl()}/auth/sign-in/email`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  captureNativeToken(result);
  return result;
}

export async function signOut(): Promise<{ ok: true }> {
  try {
    return await authFetch<{ ok: true }>(`${getApiBaseUrl()}/auth/sign-out`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  } finally {
    clearNativeSessionToken();
  }
}

export async function requestPasswordReset(input: PasswordResetRequest): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>(`${getApiBaseUrl()}/auth/password-reset/request`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function confirmPasswordReset(
  input: PasswordResetConfirmRequest,
): Promise<{ ok: true }> {
  return authFetch<{ ok: true }>(`${getApiBaseUrl()}/auth/password-reset/confirm`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function startGoogleOidc(
  input: GoogleOidcSignInRequest = {},
): Promise<{ url: string }> {
  return authFetch<{ url: string }>(`${getApiBaseUrl()}/auth/oauth/google`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// ---------------------------------------------------------------------------
// MFA: TOTP & Single-Use Recovery Codes
// ---------------------------------------------------------------------------

export async function getMfaStatus(): Promise<MfaStatusResponse> {
  return authFetch<MfaStatusResponse>(`${getApiBaseUrl()}/auth/mfa/status`, {
    method: 'GET',
  });
}

export async function enrollTotp(): Promise<TotpEnrollResponse> {
  return authFetch<TotpEnrollResponse>(`${getApiBaseUrl()}/auth/mfa/totp/enroll`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function verifyTotp(code: string): Promise<TotpVerifyResponse> {
  const result = await authFetch<TotpVerifyResponse>(`${getApiBaseUrl()}/auth/mfa/totp/verify`, {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() }),
  });
  captureNativeToken(result);
  return result;
}

export async function disableTotp(code: string): Promise<TotpDisableResponse> {
  return authFetch<TotpDisableResponse>(`${getApiBaseUrl()}/auth/mfa/totp/disable`, {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() }),
  });
}

export async function regenerateRecoveryCodes(code: string): Promise<RecoveryCodesResponse> {
  return authFetch<RecoveryCodesResponse>(`${getApiBaseUrl()}/auth/mfa/recovery-codes/regenerate`, {
    method: 'POST',
    body: JSON.stringify({ code: code.trim() }),
  });
}

export async function verifyRecoveryCode(code: string): Promise<RecoveryCodeVerifyResponse> {
  const result = await authFetch<RecoveryCodeVerifyResponse>(
    `${getApiBaseUrl()}/auth/mfa/recovery-codes/verify`,
    {
      method: 'POST',
      body: JSON.stringify({ code: code.trim() }),
    },
  );
  captureNativeToken(result);
  return result;
}

// ---------------------------------------------------------------------------
// WebAuthn / Passkeys (Zero-Dep W3C Credential Management API Bridge)
// ---------------------------------------------------------------------------

export function bufferToBase64Url(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials !== 'undefined' &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

function parseCreationOptions(raw: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const pkc = window.PublicKeyCredential as unknown as {
    parseCreationOptionsFromJSON?: (
      json: Record<string, unknown>,
    ) => PublicKeyCredentialCreationOptions;
  };
  if (typeof pkc?.parseCreationOptionsFromJSON === 'function') {
    return pkc.parseCreationOptionsFromJSON(raw);
  }

  const user = (raw['user'] ?? {}) as Record<string, unknown>;
  const excludeCredentials = Array.isArray(raw['excludeCredentials'])
    ? (raw['excludeCredentials'] as Array<Record<string, unknown>>).map((cred) => ({
        type: 'public-key' as const,
        id: base64UrlToUint8Array(String(cred['id'] ?? '')),
        ...(Array.isArray(cred['transports'])
          ? { transports: cred['transports'] as AuthenticatorTransport[] }
          : {}),
      }))
    : undefined;

  return {
    ...(raw as unknown as PublicKeyCredentialCreationOptions),
    challenge: base64UrlToUint8Array(String(raw['challenge'] ?? '')),
    user: {
      ...(user as unknown as PublicKeyCredentialUserEntity),
      id: base64UrlToUint8Array(String(user['id'] ?? '')),
    },
    ...(excludeCredentials ? { excludeCredentials } : {}),
  };
}

function parseRequestOptions(raw: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const pkc = window.PublicKeyCredential as unknown as {
    parseRequestOptionsFromJSON?: (
      json: Record<string, unknown>,
    ) => PublicKeyCredentialRequestOptions;
  };
  if (typeof pkc?.parseRequestOptionsFromJSON === 'function') {
    return pkc.parseRequestOptionsFromJSON(raw);
  }

  const allowCredentials = Array.isArray(raw['allowCredentials'])
    ? (raw['allowCredentials'] as Array<Record<string, unknown>>).map((cred) => ({
        type: 'public-key' as const,
        id: base64UrlToUint8Array(String(cred['id'] ?? '')),
        ...(Array.isArray(cred['transports'])
          ? { transports: cred['transports'] as AuthenticatorTransport[] }
          : {}),
      }))
    : undefined;

  return {
    ...(raw as unknown as PublicKeyCredentialRequestOptions),
    challenge: base64UrlToUint8Array(String(raw['challenge'] ?? '')),
    ...(allowCredentials ? { allowCredentials } : {}),
  };
}

function serializeRegistrationCredential(cred: PublicKeyCredential): Record<string, unknown> {
  const att = cred.response as AuthenticatorAttestationResponse & {
    getTransports?: () => string[];
  };
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    ...(cred.authenticatorAttachment
      ? { authenticatorAttachment: cred.authenticatorAttachment }
      : {}),
    response: {
      clientDataJSON: bufferToBase64Url(att.clientDataJSON),
      attestationObject: bufferToBase64Url(att.attestationObject),
      transports: typeof att.getTransports === 'function' ? att.getTransports() : [],
    },
    clientExtensionResults: cred.getClientExtensionResults(),
  };
}

function serializeAuthenticationCredential(cred: PublicKeyCredential): Record<string, unknown> {
  const assertion = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    ...(cred.authenticatorAttachment
      ? { authenticatorAttachment: cred.authenticatorAttachment }
      : {}),
    response: {
      clientDataJSON: bufferToBase64Url(assertion.clientDataJSON),
      authenticatorData: bufferToBase64Url(assertion.authenticatorData),
      signature: bufferToBase64Url(assertion.signature),
      ...(assertion.userHandle ? { userHandle: bufferToBase64Url(assertion.userHandle) } : {}),
    },
    clientExtensionResults: cred.getClientExtensionResults(),
  };
}

export async function listPasskeys(): Promise<PasskeySummary[]> {
  const data = await authFetch<PasskeyListResponse>(`${getApiBaseUrl()}/auth/mfa/passkeys`, {
    method: 'GET',
  });
  return data.results;
}

export async function registerPasskey(label: string): Promise<PasskeySummary> {
  if (!isWebAuthnSupported()) {
    throw new AuthApiError(
      'Passkeys (WebAuthn) are not supported in this browser or context.',
      400,
      'webauthn_unsupported',
    );
  }
  const { challenge_id, options } = await authFetch<PasskeyChallengeOptionsResponse>(
    `${getApiBaseUrl()}/auth/mfa/passkeys/register/options`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
  const publicKey = parseCreationOptions(options);
  const credential = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new AuthApiError('Passkey registration was cancelled.', 400, 'webauthn_cancelled');
  }

  return authFetch<PasskeySummary>(`${getApiBaseUrl()}/auth/mfa/passkeys/register/verify`, {
    method: 'POST',
    body: JSON.stringify({
      challenge_id,
      label: label.trim() || 'Passkey',
      response: serializeRegistrationCredential(credential),
    }),
  });
}

export async function authenticateWithPasskey(): Promise<PasskeyAuthVerifyResponse> {
  if (!isWebAuthnSupported()) {
    throw new AuthApiError(
      'Passkeys (WebAuthn) are not supported in this browser or context.',
      400,
      'webauthn_unsupported',
    );
  }
  const { challenge_id, options } = await authFetch<PasskeyChallengeOptionsResponse>(
    `${getApiBaseUrl()}/auth/mfa/passkeys/authenticate/options`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
  const publicKey = parseRequestOptions(options);
  const credential = (await navigator.credentials.get({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new AuthApiError('Passkey verification was cancelled.', 400, 'webauthn_cancelled');
  }

  const result = await authFetch<PasskeyAuthVerifyResponse>(
    `${getApiBaseUrl()}/auth/mfa/passkeys/authenticate/verify`,
    {
      method: 'POST',
      body: JSON.stringify({
        challenge_id,
        response: serializeAuthenticationCredential(credential),
      }),
    },
  );
  captureNativeToken(result);
  return result;
}

export async function deletePasskey(passkeyId: string): Promise<DeletePasskeyResponse> {
  return authFetch<DeletePasskeyResponse>(
    `${getApiBaseUrl()}/auth/mfa/passkeys/${encodeURIComponent(passkeyId)}`,
    { method: 'DELETE' },
  );
}

// ---------------------------------------------------------------------------
// Active Device Sessions
// ---------------------------------------------------------------------------

export async function listSessions(): Promise<SessionSummary[]> {
  const data = await authFetch<ListSessionsResponse>(`${getApiBaseUrl()}/auth/sessions`, {
    method: 'GET',
  });
  return data.results;
}

export async function revokeSession(sessionId: string): Promise<RevokeSessionResponse> {
  return authFetch<RevokeSessionResponse>(
    `${getApiBaseUrl()}/auth/sessions/${encodeURIComponent(sessionId)}/revoke`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export async function revokeAllSessions(exceptCurrent = true): Promise<RevokeAllSessionsResponse> {
  return authFetch<RevokeAllSessionsResponse>(`${getApiBaseUrl()}/auth/sessions/revoke-all`, {
    method: 'POST',
    body: JSON.stringify({ except_current: exceptCurrent }),
  });
}

// ---------------------------------------------------------------------------
// Display & Recovery Download Helpers
// ---------------------------------------------------------------------------

export function formatSessionUserAgent(ua: string | null): string {
  if (!ua || ua.trim().length === 0) {
    return 'Unknown device';
  }
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/i.test(ua)
    ? 'Windows'
    : /Macintosh|Mac OS X/i.test(ua)
      ? 'macOS'
      : /iPhone|iPad/i.test(ua)
        ? 'iOS'
        : /Android/i.test(ua)
          ? 'Android'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Desktop';
  return `${browser} on ${os}`;
}

export function formatRecoveryCodesText(codes: readonly string[], accountEmail?: string): string {
  const header = [
    'Yesson Account Recovery Codes',
    ...(accountEmail ? [`Account: ${accountEmail}`] : []),
    `Generated: ${new Date().toISOString()}`,
    'Store these single-use codes in a secure password manager.',
    '',
  ];
  return `${header.join('\n')}${codes.join('\n')}\n`;
}

export function downloadRecoveryCodesFile(codes: readonly string[], accountEmail?: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const content = formatRecoveryCodesText(codes, accountEmail);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yesson-recovery-codes.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
