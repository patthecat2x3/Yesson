import crypto from 'node:crypto';
import {
  type AuthSessionResponse,
  type GoogleOidcSignInRequest,
  type PasswordResetConfirmRequest,
  type PasswordResetRequest,
  type SignInEmailRequest,
  type SignUpEmailRequest,
  type User,
  createUuidV7,
} from '@yesson/contracts';
import { betterAuth } from 'better-auth';
import { makeSignature } from 'better-auth/crypto';
import { bearer } from 'better-auth/plugins';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { toIso } from '../../lib/helpers.js';

const DEFAULT_IDLE_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_ABSOLUTE_TTL_SECONDS = 30 * 24 * 60 * 60;
const SLIDING_ACTIVITY_DEBOUNCE_MS = 60_000;

export interface AuthResetEmailPayload {
  email: string;
  url: string;
  token: string;
}

export interface AuthSignInResult {
  user: User;
  session: AuthSessionResponse['session'];
  token?: string;
  setCookieHeaders: string[];
}

export interface AuthSignOutResult {
  ok: true;
  setCookieHeaders: string[];
}

export interface AuthPasswordResetResult {
  ok: true;
  token?: string;
}

export interface AuthOidcStartResult {
  url: string;
  setCookieHeaders: string[];
}

/**
 * Provider-agnostic authentication adapter interface (`MS-04` / `R2`).
 * Wraps Better Auth behind a swappable boundary supporting email/password,
 * session cookies, password reset, and Google OIDC sign-in.
 */
export interface AuthAdapter {
  readonly provider: string;
  signUpEmail(input: SignUpEmailRequest): Promise<AuthSignInResult>;
  signInEmail(input: SignInEmailRequest): Promise<AuthSignInResult>;
  signOut(headers: Headers): Promise<AuthSignOutResult>;
  getSession(headers: Headers): Promise<AuthSessionResponse | null>;
  requestPasswordReset(input: PasswordResetRequest): Promise<AuthPasswordResetResult>;
  resetPassword(input: PasswordResetConfirmRequest): Promise<{ ok: true }>;
  getGoogleOidcSignInUrl(input?: GoogleOidcSignInRequest): Promise<AuthOidcStartResult>;
  createSessionForUser(
    userId: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<AuthSignInResult>;
  getSessionTokenById?(sessionId: string): Promise<string | null>;
  revokeAllSessionsForUser(userId: string): Promise<void>;
  handleRawRequest(request: Request): Promise<Response>;
}

export interface BetterAuthAdapterOptions {
  db: Kysely<Database>;
  secret: string;
  baseUrl: string;
  nodeEnv?: string;
  trustedOrigins?: string[];
  allowNativeClients?: boolean;
  sessionIdleTtlSeconds?: number;
  sessionAbsoluteTtlSeconds?: number;
  googleClientId?: string;
  googleClientSecret?: string;
  onSendResetPassword?: (payload: AuthResetEmailPayload) => void | Promise<void>;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function extractSetCookies(headers: Headers): string[] {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') {
    return getSetCookie.call(headers);
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

function normalizeUser(raw: {
  id: string;
  email: string;
  emailVerified?: boolean | undefined;
  name: string;
  image?: string | null | undefined;
  createdAt: Date | string;
  updatedAt: Date | string;
}): User {
  return {
    id: raw.id,
    email: raw.email,
    email_verified: Boolean(raw.emailVerified),
    name: raw.name,
    avatar_url: raw.image ?? null,
    created_at: toIso(raw.createdAt),
    updated_at: toIso(raw.updatedAt),
  };
}

export const NATIVE_TAURI_ORIGINS = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
] as const;

export function isNativeTauriOrigin(rawOrigin: string | undefined): boolean {
  if (!rawOrigin) return false;
  let normalized = rawOrigin.trim().toLowerCase();
  let end = normalized.length;
  while (end > 0 && normalized.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  normalized = end === normalized.length ? normalized : normalized.slice(0, end);
  return (NATIVE_TAURI_ORIGINS as readonly string[]).includes(normalized);
}

function extractSignedSessionToken(
  headers: Headers,
  fallbackRawToken?: string | null,
): string | undefined {
  const fromHeader = headers.get('set-auth-token')?.trim();
  if (fromHeader && fromHeader.length > 0) {
    return fromHeader;
  }
  const fallback = fallbackRawToken?.trim();
  return fallback && fallback.length > 0 ? fallback : undefined;
}

export function buildTrustedOrigins(params: {
  baseUrl: string;
  nodeEnv: string;
  extraOrigins?: string[];
  allowNativeClients?: boolean;
}): string[] {
  const allowNative = params.allowNativeClients !== false;
  const origins = [
    params.baseUrl,
    ...(allowNative ? NATIVE_TAURI_ORIGINS : []),
    ...(params.extraOrigins ?? []),
  ];

  // Dev Vite origins are NEVER trusted in production (`P-M13-02`).
  if (params.nodeEnv !== 'production') {
    origins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }

  return Array.from(new Set(origins.filter((origin) => origin.trim().length > 0)));
}

export class BetterAuthAdapter implements AuthAdapter {
  readonly provider = 'better-auth';
  readonly trustedOrigins: readonly string[];
  readonly useSecureCookies: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private readonly auth: ReturnType<typeof betterAuth<any>>;
  private readonly db: Kysely<Database>;
  private readonly secret: string;
  private readonly sessionIdleTtlSeconds: number;
  private readonly sessionAbsoluteTtlSeconds: number;
  private readonly lastResetTokens = new Map<string, string>();
  private readonly googleConfigured: boolean;

  constructor(options: BetterAuthAdapterOptions) {
    this.db = options.db;
    this.secret = options.secret;
    this.sessionIdleTtlSeconds = options.sessionIdleTtlSeconds ?? DEFAULT_IDLE_TTL_SECONDS;
    this.sessionAbsoluteTtlSeconds =
      options.sessionAbsoluteTtlSeconds ?? DEFAULT_ABSOLUTE_TTL_SECONDS;
    this.googleConfigured = Boolean(options.googleClientId && options.googleClientSecret);

    const nodeEnv = options.nodeEnv ?? process.env['NODE_ENV'] ?? 'development';
    this.useSecureCookies = options.baseUrl.trim().toLowerCase().startsWith('https://');
    this.trustedOrigins = Object.freeze(
      buildTrustedOrigins({
        baseUrl: options.baseUrl,
        nodeEnv,
        ...(options.allowNativeClients !== undefined
          ? { allowNativeClients: options.allowNativeClients }
          : {}),
        ...(options.trustedOrigins ? { extraOrigins: options.trustedOrigins } : {}),
      }),
    );

    const socialProviders =
      options.googleClientId && options.googleClientSecret
        ? {
            google: {
              clientId: options.googleClientId,
              clientSecret: options.googleClientSecret,
            },
          }
        : undefined;

    this.auth = betterAuth({
      database: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        db: options.db as unknown as Kysely<any>,
        type: 'postgres',
      },
      secret: options.secret,
      baseURL: options.baseUrl,
      basePath: '/api/auth',
      trustedOrigins: [...this.trustedOrigins],
      plugins: [bearer()],
      user: {
        modelName: 'user',
        fields: {
          emailVerified: 'email_verified',
          image: 'avatar_url',
          createdAt: 'created_at',
          updatedAt: 'updated_at',
        },
      },
      session: {
        modelName: 'auth_session',
        expiresIn: Math.min(this.sessionIdleTtlSeconds, this.sessionAbsoluteTtlSeconds),
        fields: {
          userId: 'user_id',
          expiresAt: 'expires_at',
          ipAddress: 'ip_address',
          userAgent: 'user_agent',
          createdAt: 'created_at',
          updatedAt: 'updated_at',
        },
      },
      account: {
        modelName: 'auth_account',
        fields: {
          userId: 'user_id',
          accountId: 'account_id',
          providerId: 'provider_id',
          accessToken: 'access_token',
          refreshToken: 'refresh_token',
          idToken: 'id_token',
          accessTokenExpiresAt: 'access_token_expires_at',
          refreshTokenExpiresAt: 'refresh_token_expires_at',
          createdAt: 'created_at',
          updatedAt: 'updated_at',
        },
      },
      verification: {
        modelName: 'auth_verification',
        fields: {
          expiresAt: 'expires_at',
          createdAt: 'created_at',
          updatedAt: 'updated_at',
        },
      },
      advanced: {
        useSecureCookies: this.useSecureCookies,
        database: {
          generateId: () => createUuidV7(),
        },
      },
      emailAndPassword: {
        enabled: true,
        autoSignIn: true,
        sendResetPassword: async (data: {
          user: { email: string };
          url: string;
          token: string;
        }) => {
          this.lastResetTokens.set(data.user.email.toLowerCase(), data.token);
          if (options.onSendResetPassword) {
            await options.onSendResetPassword({
              email: data.user.email,
              url: data.url,
              token: data.token,
            });
          }
        },
      },
      ...(socialProviders ? { socialProviders } : {}),
    });
  }

  private async syncNewSessionTtls(sessionId: string): Promise<void> {
    const now = new Date();
    const absoluteExpiresAt = new Date(now.getTime() + this.sessionAbsoluteTtlSeconds * 1000);
    const effectiveExpiresAt = new Date(
      Math.min(now.getTime() + this.sessionIdleTtlSeconds * 1000, absoluteExpiresAt.getTime()),
    );
    await this.db
      .updateTable('auth_session')
      .set({
        last_activity_at: now,
        absolute_expires_at: absoluteExpiresAt,
        expires_at: effectiveExpiresAt,
        updated_at: now,
      })
      .where('id', '=', sessionId)
      .execute();
  }

  async signUpEmail(input: SignUpEmailRequest): Promise<AuthSignInResult> {
    try {
      const response = await this.auth.api.signUpEmail({
        body: {
          email: input.email.toLowerCase(),
          password: input.password,
          name: input.name,
          ...(input.avatar_url ? { image: input.avatar_url } : {}),
        },
        returnHeaders: true,
      });

      const setCookieHeaders = extractSetCookies(response.headers);
      const user = normalizeUser(response.response.user);
      const sessionHeaders = new Headers();
      if (setCookieHeaders.length > 0) {
        sessionHeaders.set(
          'cookie',
          setCookieHeaders
            .map((c) => c.split(';')[0] ?? '')
            .filter(Boolean)
            .join('; '),
        );
      }
      let sessionInfo = await this.getSession(sessionHeaders);
      if (sessionInfo?.session.id) {
        await this.syncNewSessionTtls(sessionInfo.session.id);
        sessionInfo = await this.getSession(sessionHeaders);
      }
      const session: AuthSessionResponse['session'] = sessionInfo?.session ?? {
        id: response.response.token ?? createUuidV7(),
        user_id: user.id,
        expires_at: new Date(
          Date.now() + Math.min(this.sessionIdleTtlSeconds, this.sessionAbsoluteTtlSeconds) * 1000,
        ).toISOString(),
      };

      const signedToken = extractSignedSessionToken(response.headers, response.response.token);
      return {
        user,
        session,
        ...(signedToken ? { token: signedToken } : {}),
        setCookieHeaders,
      };
    } catch (err) {
      const statusCode =
        typeof (err as { statusCode?: unknown }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      const msg = err instanceof Error ? err.message : 'Sign up failed';
      if (statusCode === 422 || msg.toLowerCase().includes('exist')) {
        throw new HttpError(409, 'conflict', msg);
      }
      throw new HttpError(
        statusCode >= 400 && statusCode < 500 ? statusCode : 400,
        'validation_error',
        msg,
      );
    }
  }

  async signInEmail(input: SignInEmailRequest): Promise<AuthSignInResult> {
    try {
      const response = await this.auth.api.signInEmail({
        body: {
          email: input.email.toLowerCase(),
          password: input.password,
        },
        returnHeaders: true,
      });

      const setCookieHeaders = extractSetCookies(response.headers);
      const user = normalizeUser(response.response.user);
      const sessionHeaders = new Headers();
      if (setCookieHeaders.length > 0) {
        sessionHeaders.set(
          'cookie',
          setCookieHeaders
            .map((c) => c.split(';')[0] ?? '')
            .filter(Boolean)
            .join('; '),
        );
      }
      let sessionInfo = await this.getSession(sessionHeaders);
      if (sessionInfo?.session.id) {
        await this.syncNewSessionTtls(sessionInfo.session.id);
        sessionInfo = await this.getSession(sessionHeaders);
      }
      const session: AuthSessionResponse['session'] = sessionInfo?.session ?? {
        id: response.response.token ?? createUuidV7(),
        user_id: user.id,
        expires_at: new Date(
          Date.now() + Math.min(this.sessionIdleTtlSeconds, this.sessionAbsoluteTtlSeconds) * 1000,
        ).toISOString(),
      };

      const signedToken = extractSignedSessionToken(response.headers, response.response.token);
      return {
        user,
        session,
        ...(signedToken ? { token: signedToken } : {}),
        setCookieHeaders,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid email or password';
      throw new HttpError(401, 'unauthorized', msg);
    }
  }

  async signOut(headers: Headers): Promise<AuthSignOutResult> {
    try {
      const response = await this.auth.api.signOut({
        headers,
        returnHeaders: true,
      });
      return {
        ok: true,
        setCookieHeaders: extractSetCookies(response.headers),
      };
    } catch {
      return { ok: true, setCookieHeaders: [] };
    }
  }

  async getSession(headers: Headers): Promise<AuthSessionResponse | null> {
    try {
      const result = await this.auth.api.getSession({ headers });
      if (!result || !result.user || !result.session) {
        return null;
      }

      const row = await this.db
        .selectFrom('auth_session')
        .select(['id', 'expires_at', 'last_activity_at', 'absolute_expires_at', 'mfa_verified_at'])
        .where('id', '=', result.session.id)
        .executeTakeFirst();

      if (!row) {
        return null;
      }

      const now = new Date();
      const nowMs = now.getTime();
      const lastActivity = toDate(row.last_activity_at);
      const absoluteExpires = toDate(row.absolute_expires_at);
      const idleExpired = nowMs - lastActivity.getTime() > this.sessionIdleTtlSeconds * 1000;
      const absoluteExpired = nowMs > absoluteExpires.getTime();

      if (idleExpired || absoluteExpired) {
        await this.db.deleteFrom('auth_session').where('id', '=', row.id).execute();
        return null;
      }

      let effectiveLastActivity = lastActivity;
      let effectiveExpiresAt = toDate(row.expires_at);

      if (nowMs - lastActivity.getTime() >= SLIDING_ACTIVITY_DEBOUNCE_MS) {
        effectiveLastActivity = now;
        effectiveExpiresAt = new Date(
          Math.min(nowMs + this.sessionIdleTtlSeconds * 1000, absoluteExpires.getTime()),
        );
        await this.db
          .updateTable('auth_session')
          .set({
            last_activity_at: effectiveLastActivity,
            expires_at: effectiveExpiresAt,
            updated_at: now,
          })
          .where('id', '=', row.id)
          .execute();
      }

      return {
        user: normalizeUser(result.user),
        session: {
          id: result.session.id,
          user_id: result.session.userId,
          expires_at: effectiveExpiresAt.toISOString(),
          last_activity_at: effectiveLastActivity.toISOString(),
          absolute_expires_at: absoluteExpires.toISOString(),
          mfa_verified_at: row.mfa_verified_at ? toIso(row.mfa_verified_at) : null,
        },
      };
    } catch {
      return null;
    }
  }

  async requestPasswordReset(input: PasswordResetRequest): Promise<AuthPasswordResetResult> {
    const email = input.email.toLowerCase();
    this.lastResetTokens.delete(email);
    try {
      await this.auth.api.requestPasswordReset({
        body: {
          email,
          ...(input.redirect_to ? { redirectTo: input.redirect_to } : {}),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Password reset request failed';
      throw new HttpError(400, 'validation_error', msg);
    }
    const token = this.lastResetTokens.get(email);
    return {
      ok: true,
      ...(token ? { token } : {}),
    };
  }

  async resetPassword(input: PasswordResetConfirmRequest): Promise<{ ok: true }> {
    try {
      await this.auth.api.resetPassword({
        body: {
          token: input.token,
          newPassword: input.new_password,
        },
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid or expired reset token';
      throw new HttpError(400, 'validation_error', msg);
    }
  }

  async getGoogleOidcSignInUrl(input: GoogleOidcSignInRequest = {}): Promise<AuthOidcStartResult> {
    if (!this.googleConfigured) {
      throw new HttpError(
        503,
        'service_unavailable',
        'Google OIDC is not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)',
      );
    }
    try {
      const response = await this.auth.api.signInSocial({
        body: {
          provider: 'google',
          ...(input.callback_url ? { callbackURL: input.callback_url } : {}),
          ...(input.error_callback_url ? { errorCallbackURL: input.error_callback_url } : {}),
          disableRedirect: true,
        },
        returnHeaders: true,
      });
      const url = (response.response as { url?: string }).url;
      if (!url) {
        throw new Error('Better Auth did not return a Google OIDC authorization URL');
      }
      return {
        url,
        setCookieHeaders: extractSetCookies(response.headers),
      };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const msg = err instanceof Error ? err.message : 'Google OIDC initialization failed';
      throw new HttpError(400, 'validation_error', msg);
    }
  }

  async createSessionForUser(
    userId: string,
    meta: { ipAddress?: string | null; userAgent?: string | null } = {},
  ): Promise<AuthSignInResult> {
    const userRow = await this.db
      .selectFrom('user')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirst();

    if (!userRow) {
      throw new HttpError(404, 'not_found', `User ${userId} not found`);
    }

    const sessionId = createUuidV7();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const now = new Date();
    const ttlSeconds = Math.min(this.sessionIdleTtlSeconds, this.sessionAbsoluteTtlSeconds);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const absoluteExpiresAt = new Date(now.getTime() + this.sessionAbsoluteTtlSeconds * 1000);

    await this.db
      .insertInto('auth_session')
      .values({
        id: sessionId,
        user_id: userId,
        token: rawToken,
        expires_at: expiresAt,
        last_activity_at: now,
        absolute_expires_at: absoluteExpiresAt,
        mfa_verified_at: null,
        ip_address: meta.ipAddress ?? null,
        user_agent: meta.userAgent ?? null,
        created_at: now,
        updated_at: now,
      })
      .execute();

    const signature = await makeSignature(rawToken, this.secret);
    const signedBearerToken = `${rawToken}.${signature}`;
    const signedCookieValue = encodeURIComponent(signedBearerToken);
    const cookieName = this.useSecureCookies
      ? '__Secure-better-auth.session_token'
      : 'better-auth.session_token';
    const secureFlag = this.useSecureCookies ? '; Secure' : '';
    const setCookieHeader = `${cookieName}=${signedCookieValue}; Max-Age=${ttlSeconds}; Path=/; HttpOnly; SameSite=Lax${secureFlag}`;

    return {
      user: {
        id: userRow.id,
        email: userRow.email,
        email_verified: userRow.email_verified,
        name: userRow.name,
        avatar_url: userRow.avatar_url,
        created_at: toIso(userRow.created_at),
        updated_at: toIso(userRow.updated_at),
      },
      session: {
        id: sessionId,
        user_id: userId,
        expires_at: expiresAt.toISOString(),
        last_activity_at: now.toISOString(),
        absolute_expires_at: absoluteExpiresAt.toISOString(),
        mfa_verified_at: null,
      },
      token: signedBearerToken,
      setCookieHeaders: [setCookieHeader],
    };
  }

  async getSessionTokenById(sessionId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('auth_session')
      .select(['token'])
      .where('id', '=', sessionId)
      .executeTakeFirst();
    if (!row?.token) {
      return null;
    }
    const signature = await makeSignature(row.token, this.secret);
    return `${row.token}.${signature}`;
  }

  async revokeAllSessionsForUser(userId: string): Promise<void> {
    await this.db.deleteFrom('auth_session').where('user_id', '=', userId).execute();
  }

  async handleRawRequest(request: Request): Promise<Response> {
    return this.auth.handler(request);
  }
}
