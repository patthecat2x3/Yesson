import {
  AcceptGuestInviteRequestSchema,
  AddTeamspaceMemberRequestSchema,
  AddWorkspaceGroupMemberRequestSchema,
  AddWorkspaceMemberRequestSchema,
  AuthSessionResponseSchema,
  CreateGuestInviteRequestSchema,
  CreateWorkspaceGroupRequestSchema,
  DeletePasskeyResponseSchema,
  GoogleOidcSignInRequestSchema,
  GuestInviteListResponseSchema,
  GuestInviteSchema,
  InviteWorkspaceMemberRequestSchema,
  ListSessionsResponseSchema,
  MfaStatusResponseSchema,
  PERMISSION_ACTION_MIN_RANK,
  PasskeyAuthVerifyRequestSchema,
  PasskeyAuthVerifyResponseSchema,
  PasskeyChallengeOptionsResponseSchema,
  PasskeyListResponseSchema,
  PasskeyRegisterVerifyRequestSchema,
  PasskeySummarySchema,
  PasswordResetConfirmRequestSchema,
  PasswordResetRequestSchema,
  RecoveryCodesResponseSchema,
  RecoveryCodeVerifyRequestSchema,
  RecoveryCodeVerifyResponseSchema,
  RevokeAllSessionsRequestSchema,
  RevokeAllSessionsResponseSchema,
  RevokeSessionResponseSchema,
  SignInEmailRequestSchema,
  SignUpEmailRequestSchema,
  TeamspaceMemberDetailSchema,
  TotpCodeRequestSchema,
  TotpDisableResponseSchema,
  TotpEnrollResponseSchema,
  TotpVerifyResponseSchema,
  UpdateCurrentUserProfileRequestSchema,
  UpdateTeamspaceMemberRoleRequestSchema,
  UpdateWorkspaceGroupRequestSchema,
  UpdateWorkspaceMemberRequestSchema,
  UserSchema,
  WorkspaceGroupListResponseSchema,
  WorkspaceGroupMemberListResponseSchema,
  WorkspaceGroupMemberSchema,
  WorkspaceGroupSchema,
  WorkspaceMemberListResponseSchema,
  WorkspaceMemberSchema,
  uuidV7Schema,
} from '@yesson/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../blocks/errors.js';
import { resolveRequestActorId } from '../permissions/request-context.js';
import type { PermissionsService } from '../permissions/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { RateLimitService } from '../security/rate-limit-service.js';
import { type AuthAdapter, isNativeTauriOrigin } from './auth-adapter.js';
import type { MfaService } from './mfa-service.js';
import type { IdentityService } from './service.js';
import { parseOrThrow } from '../../lib/helpers.js';

export function fastifyHeadersToWebHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

function applySetCookieHeaders(reply: FastifyReply, cookies: string[]): void {
  if (cookies.length === 0) return;
  reply.header('set-cookie', cookies.length === 1 ? cookies[0]! : cookies);
}

function requireAuthenticatedSession(request: FastifyRequest) {
  if (!request.authSession) {
    throw new HttpError(401, 'unauthorized', 'Authentication required');
  }
  return request.authSession;
}

function isAllowlistedNativeOriginRequest(
  request: FastifyRequest,
  allowNativeClients: boolean,
): boolean {
  if (!allowNativeClients) return false;
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
  return isNativeTauriOrigin(origin);
}

async function resolveNativeSessionTokenForRequest(
  request: FastifyRequest,
  authAdapter: AuthAdapter,
  sessionId: string,
  allowNativeClients: boolean,
): Promise<string | undefined> {
  if (!isAllowlistedNativeOriginRequest(request, allowNativeClients)) {
    return undefined;
  }
  const fromAdapter = await authAdapter.getSessionTokenById?.(sessionId);
  if (fromAdapter) {
    return fromAdapter;
  }
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.trim().toLowerCase().startsWith('bearer ')) {
    const raw = authHeader.trim().slice(7).trim();
    if (raw.length > 0) return raw;
  }
  return undefined;
}

export function registerIdentityRoutes(
  app: FastifyInstance,
  identityService: IdentityService,
  authAdapter: AuthAdapter,
  permissionsService?: PermissionsService,
  securityPolicyService?: SecurityPolicyService,
  mfaService?: MfaService,
  rateLimitService?: RateLimitService,
  options: { allowNativeClients?: boolean } = {},
): void {
  const allowNativeClients = options.allowNativeClients !== false;
  // ---------------------------------------------------------------------------
  // Authentication (Better Auth behind AuthAdapter)
  // ---------------------------------------------------------------------------

  app.post('/api/auth/sign-up/email', async (request, reply) => {
    const body = parseOrThrow(SignUpEmailRequestSchema, request.body);
    const result = await authAdapter.signUpEmail(body);
    if (securityPolicyService && result.user.email_verified === true) {
      await securityPolicyService.applyDomainAutoJoin(result.user.id, result.user.email, {
        emailVerified: true,
      });
    }
    applySetCookieHeaders(reply, result.setCookieHeaders);
    const nativeToken =
      isAllowlistedNativeOriginRequest(request, allowNativeClients) && result.token
        ? result.token
        : undefined;
    return reply.status(201).send(
      AuthSessionResponseSchema.parse({
        user: result.user,
        session: result.session,
        ...(nativeToken ? { token: nativeToken } : {}),
      }),
    );
  });

  app.post('/api/auth/sign-in/email', async (request, reply) => {
    const body = parseOrThrow(SignInEmailRequestSchema, request.body);
    const ipAddress = request.ip || null;
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null;

    // Progressive brute-force account lockout check BEFORE verifying credentials
    if (rateLimitService) {
      const lock = await rateLimitService.checkLockout('login', body.email);
      if (lock.locked) {
        reply.header('Retry-After', String(lock.retryAfterSeconds));
        await identityService
          .recordAuthSecurityAudit('auth.account_locked', {
            email: body.email,
            ipAddress,
            userAgent,
            failureCount: lock.failures,
            lockoutSeconds: lock.retryAfterSeconds,
            lockoutCount: lock.lockoutCount,
            reason: 'brute_force_lockout_active',
          })
          .catch(() => {});
        throw new HttpError(
          429,
          'rate_limited',
          `Account temporarily locked due to repeated failed sign-in attempts. Retry after ${lock.retryAfterSeconds} second(s).`,
          {
            surface: 'auth',
            reason: 'account_locked',
            retry_after_seconds: lock.retryAfterSeconds,
            lockout_count: lock.lockoutCount,
          },
        );
      }
    }

    if (securityPolicyService) {
      await securityPolicyService.assertEmailPasswordSignInAllowed(body.email, {
        ...(body.workspace_id ? { workspaceId: body.workspace_id } : {}),
        ...(body.break_glass !== undefined ? { breakGlass: body.break_glass } : {}),
      });
    }

    let result;
    try {
      result = await authAdapter.signInEmail(body);
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 401 && rateLimitService) {
        const failure = await rateLimitService.recordAuthFailure('login', body.email);
        await identityService
          .recordAuthSecurityAudit(
            failure.newlyLocked ? 'auth.account_locked' : 'auth.login_failed',
            {
              email: body.email,
              ipAddress,
              userAgent,
              failureCount: failure.failures,
              ...(failure.locked ? { lockoutSeconds: failure.retryAfterSeconds } : {}),
              lockoutCount: failure.lockoutCount,
              reason: failure.newlyLocked ? 'brute_force_lockout_triggered' : 'invalid_credentials',
            },
          )
          .catch(() => {});
        if (failure.locked) {
          reply.header('Retry-After', String(failure.retryAfterSeconds));
          throw new HttpError(
            429,
            'rate_limited',
            `Account temporarily locked due to repeated failed sign-in attempts. Retry after ${failure.retryAfterSeconds} second(s).`,
            {
              surface: 'auth',
              reason: 'account_locked',
              retry_after_seconds: failure.retryAfterSeconds,
              lockout_count: failure.lockoutCount,
            },
          );
        }
      }
      throw err;
    }

    if (rateLimitService) {
      await rateLimitService.clearAuthFailures('login', body.email);
    }

    await identityService.recordEmailLoginAudit(result.user.id, result.user.email, {
      ipAddress,
      userAgent,
      breakGlass: Boolean(body.break_glass),
    });
    applySetCookieHeaders(reply, result.setCookieHeaders);
    const nativeToken =
      isAllowlistedNativeOriginRequest(request, allowNativeClients) && result.token
        ? result.token
        : undefined;
    return reply.status(200).send(
      AuthSessionResponseSchema.parse({
        user: result.user,
        session: result.session,
        ...(nativeToken ? { token: nativeToken } : {}),
      }),
    );
  });

  app.post('/api/auth/sign-out', async (request, reply) => {
    const headers = fastifyHeadersToWebHeaders(request);
    const result = await authAdapter.signOut(headers);
    applySetCookieHeaders(reply, result.setCookieHeaders);
    return reply.status(200).send({ ok: true });
  });

  app.get('/api/auth/session', async (request, reply) => {
    const headers = fastifyHeadersToWebHeaders(request);
    const session = await authAdapter.getSession(headers);
    if (!session) {
      return reply.status(200).send({ user: null, session: null });
    }
    return reply.status(200).send(AuthSessionResponseSchema.parse(session));
  });

  app.post('/api/auth/password-reset/request', async (request, reply) => {
    const body = parseOrThrow(PasswordResetRequestSchema, request.body);
    const result = await authAdapter.requestPasswordReset(body);
    return reply.status(200).send({ ok: result.ok });
  });

  app.post('/api/auth/password-reset/confirm', async (request, reply) => {
    const body = parseOrThrow(PasswordResetConfirmRequestSchema, request.body);
    const result = await authAdapter.resetPassword(body);
    return reply.status(200).send(result);
  });

  app.post('/api/auth/oauth/google', async (request, reply) => {
    const body = parseOrThrow(GoogleOidcSignInRequestSchema, request.body ?? {});
    const result = await authAdapter.getGoogleOidcSignInUrl(body);
    applySetCookieHeaders(reply, result.setCookieHeaders);
    return reply.status(200).send({ url: result.url });
  });

  // Better Auth raw passthrough for OIDC callback (/api/auth/callback/google, etc.)
  app.all('/api/auth/callback/*', async (request, reply) => {
    const protocol = request.protocol || 'http';
    const host = request.headers.host || 'localhost';
    const fullUrl = `${protocol}://${host}${request.url}`;
    const headers = fastifyHeadersToWebHeaders(request);
    const webRequest = new Request(fullUrl, {
      method: request.method,
      headers,
      ...(request.method !== 'GET' && request.method !== 'HEAD' && request.body !== undefined
        ? { body: typeof request.body === 'string' ? request.body : JSON.stringify(request.body) }
        : {}),
    });
    const webResponse = await authAdapter.handleRawRequest(webRequest);
    webResponse.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'set-cookie') {
        reply.header(key, value);
      }
    });
    const getSetCookie = (webResponse.headers as Headers & { getSetCookie?: () => string[] })
      .getSetCookie;
    if (typeof getSetCookie === 'function') {
      applySetCookieHeaders(reply, getSetCookie.call(webResponse.headers));
    }
    const text = await webResponse.text();
    return reply.status(webResponse.status).send(text);
  });

  // ---------------------------------------------------------------------------
  // Active Session Management & MFA (TOTP + Recovery Codes + Passkeys) — P-M13-02
  // ---------------------------------------------------------------------------

  if (mfaService) {
    app.get('/api/auth/sessions', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const results = await mfaService.listUserSessions(
        authSession.user.id,
        authSession.session.id,
      );
      return reply.status(200).send(ListSessionsResponseSchema.parse({ object: 'list', results }));
    });

    app.post('/api/auth/sessions/:id/revoke', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const sessionId = String((request.params as Record<string, unknown>)['id'] ?? '').trim();
      if (!sessionId) {
        throw new HttpError(400, 'validation_error', 'Session id is required');
      }
      const result = await mfaService.revokeSession(authSession.user.id, sessionId);
      return reply.status(200).send(RevokeSessionResponseSchema.parse(result));
    });

    app.post('/api/auth/sessions/revoke-all', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(RevokeAllSessionsRequestSchema, request.body ?? {});
      const result = await mfaService.revokeAllSessions(
        authSession.user.id,
        authSession.session.id,
        body.except_current,
      );
      return reply.status(200).send(RevokeAllSessionsResponseSchema.parse(result));
    });

    app.get('/api/auth/mfa/status', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const status = await mfaService.getStatus(authSession.user.id, authSession.session.id);
      return reply.status(200).send(MfaStatusResponseSchema.parse(status));
    });

    app.post('/api/auth/mfa/totp/enroll', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const result = await mfaService.enrollTotp(authSession.user.id, authSession.user.email);
      return reply.status(201).send(TotpEnrollResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/totp/verify', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(TotpCodeRequestSchema, request.body);
      const ipAddress = request.ip || null;
      const userAgent =
        typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null;

      if (rateLimitService) {
        const lock = await rateLimitService.checkLockout('mfa', authSession.user.id);
        if (lock.locked) {
          reply.header('Retry-After', String(lock.retryAfterSeconds));
          await identityService
            .recordAuthSecurityAudit('auth.mfa_locked', {
              userId: authSession.user.id,
              email: authSession.user.email,
              ipAddress,
              userAgent,
              failureCount: lock.failures,
              lockoutSeconds: lock.retryAfterSeconds,
              lockoutCount: lock.lockoutCount,
              reason: 'mfa_lockout_active',
            })
            .catch(() => {});
          throw new HttpError(
            429,
            'rate_limited',
            `MFA verification temporarily locked. Retry after ${lock.retryAfterSeconds} second(s).`,
            {
              surface: 'auth',
              reason: 'mfa_locked',
              retry_after_seconds: lock.retryAfterSeconds,
              lockout_count: lock.lockoutCount,
            },
          );
        }
      }

      try {
        const result = await mfaService.verifyTotp(
          authSession.user.id,
          body.code,
          authSession.session.id,
        );
        if (rateLimitService) {
          await rateLimitService.clearAuthFailures('mfa', authSession.user.id);
        }
        const nativeToken = await resolveNativeSessionTokenForRequest(
          request,
          authAdapter,
          authSession.session.id,
          allowNativeClients,
        );
        return reply.status(200).send(
          TotpVerifyResponseSchema.parse({
            ...result,
            ...(nativeToken ? { token: nativeToken } : {}),
          }),
        );
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 401 && rateLimitService) {
          const failure = await rateLimitService.recordAuthFailure('mfa', authSession.user.id);
          await identityService
            .recordAuthSecurityAudit(failure.newlyLocked ? 'auth.mfa_locked' : 'auth.mfa_failed', {
              userId: authSession.user.id,
              email: authSession.user.email,
              ipAddress,
              userAgent,
              failureCount: failure.failures,
              ...(failure.locked ? { lockoutSeconds: failure.retryAfterSeconds } : {}),
              lockoutCount: failure.lockoutCount,
              reason: failure.newlyLocked ? 'mfa_lockout_triggered' : 'invalid_totp_code',
            })
            .catch(() => {});
          if (failure.locked) {
            reply.header('Retry-After', String(failure.retryAfterSeconds));
            throw new HttpError(
              429,
              'rate_limited',
              `MFA verification temporarily locked. Retry after ${failure.retryAfterSeconds} second(s).`,
              {
                surface: 'auth',
                reason: 'mfa_locked',
                retry_after_seconds: failure.retryAfterSeconds,
                lockout_count: failure.lockoutCount,
              },
            );
          }
        }
        throw err;
      }
    });

    app.post('/api/auth/mfa/totp/disable', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(TotpCodeRequestSchema, request.body);
      const result = await mfaService.disableTotp(authSession.user.id, body.code);
      return reply.status(200).send(TotpDisableResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/recovery-codes/regenerate', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(TotpCodeRequestSchema, request.body);
      const result = await mfaService.regenerateRecoveryCodes(authSession.user.id, body.code);
      return reply.status(200).send(RecoveryCodesResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/recovery-codes/verify', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(RecoveryCodeVerifyRequestSchema, request.body);
      const ipAddress = request.ip || null;
      const userAgent =
        typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null;

      if (rateLimitService) {
        const lock = await rateLimitService.checkLockout('mfa', authSession.user.id);
        if (lock.locked) {
          reply.header('Retry-After', String(lock.retryAfterSeconds));
          throw new HttpError(
            429,
            'rate_limited',
            `MFA verification temporarily locked. Retry after ${lock.retryAfterSeconds} second(s).`,
            {
              surface: 'auth',
              reason: 'mfa_locked',
              retry_after_seconds: lock.retryAfterSeconds,
              lockout_count: lock.lockoutCount,
            },
          );
        }
      }

      try {
        const result = await mfaService.verifyRecoveryCode(
          authSession.user.id,
          body.code,
          authSession.session.id,
        );
        if (rateLimitService) {
          await rateLimitService.clearAuthFailures('mfa', authSession.user.id);
        }
        const nativeToken = await resolveNativeSessionTokenForRequest(
          request,
          authAdapter,
          authSession.session.id,
          allowNativeClients,
        );
        return reply.status(200).send(
          RecoveryCodeVerifyResponseSchema.parse({
            ...result,
            ...(nativeToken ? { token: nativeToken } : {}),
          }),
        );
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 401 && rateLimitService) {
          const failure = await rateLimitService.recordAuthFailure('mfa', authSession.user.id);
          await identityService
            .recordAuthSecurityAudit(failure.newlyLocked ? 'auth.mfa_locked' : 'auth.mfa_failed', {
              userId: authSession.user.id,
              email: authSession.user.email,
              ipAddress,
              userAgent,
              failureCount: failure.failures,
              ...(failure.locked ? { lockoutSeconds: failure.retryAfterSeconds } : {}),
              lockoutCount: failure.lockoutCount,
              reason: failure.newlyLocked ? 'mfa_lockout_triggered' : 'invalid_recovery_code',
            })
            .catch(() => {});
          if (failure.locked) {
            reply.header('Retry-After', String(failure.retryAfterSeconds));
            throw new HttpError(
              429,
              'rate_limited',
              `MFA verification temporarily locked. Retry after ${failure.retryAfterSeconds} second(s).`,
              {
                surface: 'auth',
                reason: 'mfa_locked',
                retry_after_seconds: failure.retryAfterSeconds,
                lockout_count: failure.lockoutCount,
              },
            );
          }
        }
        throw err;
      }
    });

    app.post('/api/auth/mfa/passkeys/register/options', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const result = await mfaService.startPasskeyRegistration(
        authSession.user.id,
        authSession.user.email,
        authSession.user.name,
      );
      return reply.status(200).send(PasskeyChallengeOptionsResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/passkeys/register/verify', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(PasskeyRegisterVerifyRequestSchema, request.body);
      const created = await mfaService.finishPasskeyRegistration({
        userId: authSession.user.id,
        challengeId: body.challenge_id,
        response: body.response,
        label: body.label,
        sessionId: authSession.session.id,
      });
      return reply.status(201).send(PasskeySummarySchema.parse(created));
    });

    app.get('/api/auth/mfa/passkeys', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const results = await mfaService.listPasskeys(authSession.user.id);
      return reply.status(200).send(PasskeyListResponseSchema.parse({ object: 'list', results }));
    });

    app.delete('/api/auth/mfa/passkeys/:id', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const passkeyId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['id'],
      );
      const result = await mfaService.deletePasskey(authSession.user.id, passkeyId);
      return reply.status(200).send(DeletePasskeyResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/passkeys/authenticate/options', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const result = await mfaService.startPasskeyAuthentication(authSession.user.id);
      return reply.status(200).send(PasskeyChallengeOptionsResponseSchema.parse(result));
    });

    app.post('/api/auth/mfa/passkeys/authenticate/verify', async (request, reply) => {
      const authSession = requireAuthenticatedSession(request);
      const body = parseOrThrow(PasskeyAuthVerifyRequestSchema, request.body);
      const result = await mfaService.finishPasskeyAuthentication({
        userId: authSession.user.id,
        challengeId: body.challenge_id,
        response: body.response,
        sessionId: authSession.session.id,
      });
      const nativeToken = await resolveNativeSessionTokenForRequest(
        request,
        authAdapter,
        authSession.session.id,
        allowNativeClients,
      );
      return reply.status(200).send(
        PasskeyAuthVerifyResponseSchema.parse({
          ...result,
          ...(nativeToken ? { token: nativeToken } : {}),
        }),
      );
    });
  }

  // ---------------------------------------------------------------------------
  // Users (Strictly scoped to self or active non-guest co-members — BUG-030)
  // ---------------------------------------------------------------------------

  app.get('/api/users/:userId', async (request, reply) => {
    const userId = parseOrThrow(
      uuidV7Schema,
      (request.params as Record<string, unknown>)['userId'],
    );
    const actorId = resolveRequestActorId(
      request,
      (request.query as Record<string, unknown>)?.['actor_id'],
    );
    const user = await identityService.getUserForActor(userId, actorId);
    return reply.status(200).send(UserSchema.parse(user));
  });

  for (const path of ['/api/users/me', '/internal/users/me'] as const) {
    app.patch(path, async (request, reply) => {
      const actorId = resolveRequestActorId(request);
      if (!actorId) {
        throw new HttpError(401, 'unauthorized', 'Authentication required');
      }
      const body = parseOrThrow(UpdateCurrentUserProfileRequestSchema, request.body);
      const updated = await identityService.updateUser(actorId, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.avatar_url !== undefined ? { avatar_url: body.avatar_url } : {}),
      });
      return reply.status(200).send(UserSchema.parse(updated));
    });
  }

  // ---------------------------------------------------------------------------
  // Workspace Members (Unlimited members & guests per R1; Admin/Member ACLs — BUG-030)
  // ---------------------------------------------------------------------------

  const memberPrefixes = ['/api/workspaces', '/internal/workspaces'] as const;

  for (const prefix of memberPrefixes) {
    app.get(`${prefix}/:workspaceId/members`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
        allowGuest: false,
      });
      const results = await identityService.listMembers(workspaceId);
      return reply
        .status(200)
        .send(WorkspaceMemberListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/members`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const rawBody = (request.body as Record<string, unknown> | null) ?? {};
      if (rawBody['user_id'] === undefined && rawBody['email'] !== undefined) {
        const invite = parseOrThrow(InviteWorkspaceMemberRequestSchema, {
          ...rawBody,
          workspace_id: workspaceId,
        });
        const inviterId = resolveRequestActorId(request, rawBody['actor_id']);
        await identityService.assertWorkspaceAdminAccess(workspaceId, inviterId);
        const invited = await identityService.addMemberByEmail(invite, inviterId);
        return reply.status(201).send(WorkspaceMemberSchema.parse(invited));
      }
      const body = parseOrThrow(AddWorkspaceMemberRequestSchema, {
        ...rawBody,
        workspace_id: workspaceId,
      });
      const actorId = resolveRequestActorId(request, body.actor_id);
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const created = await identityService.addMember({ ...body, actor_id: actorId }, actorId);
      return reply.status(201).send(WorkspaceMemberSchema.parse(created));
    });

    app.patch(`${prefix}/:workspaceId/members/:userId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const userId = parseOrThrow(uuidV7Schema, params['userId']);
      const body = parseOrThrow(UpdateWorkspaceMemberRequestSchema, {
        ...((request.body as Record<string, unknown>) ?? {}),
        workspace_id: workspaceId,
      });
      const actorId = resolveRequestActorId(request, body.actor_id);
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const updated = await identityService.updateMemberRole(
        userId,
        { ...body, actor_id: actorId },
        actorId,
      );
      return reply.status(200).send(WorkspaceMemberSchema.parse(updated));
    });

    app.delete(`${prefix}/:workspaceId/members/:userId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const userId = parseOrThrow(uuidV7Schema, params['userId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const result = await identityService.removeMember(workspaceId, userId, actorId);
      return reply.status(200).send(result);
    });

    // Groups
    app.get(`${prefix}/:workspaceId/groups`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
        allowGuest: false,
      });
      const results = await identityService.listGroups(workspaceId);
      return reply
        .status(200)
        .send(WorkspaceGroupListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/groups`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(CreateWorkspaceGroupRequestSchema, {
        ...((request.body as Record<string, unknown>) ?? {}),
        workspace_id: workspaceId,
      });
      const actorId = resolveRequestActorId(request, body.actor_id);
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const created = await identityService.createGroup({ ...body, actor_id: actorId });
      return reply.status(201).send(WorkspaceGroupSchema.parse(created));
    });

    app.patch(`${prefix}/:workspaceId/groups/:groupId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const groupId = parseOrThrow(uuidV7Schema, params['groupId']);
      const body = parseOrThrow(UpdateWorkspaceGroupRequestSchema, {
        ...((request.body as Record<string, unknown>) ?? {}),
        workspace_id: workspaceId,
      });
      const actorId = resolveRequestActorId(
        request,
        (request.body as Record<string, unknown> | undefined)?.['actor_id'],
      );
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const updated = await identityService.updateGroup(groupId, body);
      return reply.status(200).send(WorkspaceGroupSchema.parse(updated));
    });

    app.delete(`${prefix}/:workspaceId/groups/:groupId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const groupId = parseOrThrow(uuidV7Schema, params['groupId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const result = await identityService.deleteGroup(workspaceId, groupId);
      return reply.status(200).send(result);
    });

    app.get(`${prefix}/:workspaceId/groups/:groupId/members`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const groupId = parseOrThrow(uuidV7Schema, params['groupId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
        allowGuest: false,
      });
      const results = await identityService.listGroupMembers(workspaceId, groupId);
      return reply
        .status(200)
        .send(WorkspaceGroupMemberListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/groups/:groupId/members`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const groupId = parseOrThrow(uuidV7Schema, params['groupId']);
      const body = parseOrThrow(AddWorkspaceGroupMemberRequestSchema, {
        ...((request.body as Record<string, unknown>) ?? {}),
        workspace_id: workspaceId,
      });
      const actorId = resolveRequestActorId(request, body.actor_id);
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const created = await identityService.addGroupMember(groupId, {
        ...body,
        actor_id: actorId,
      });
      return reply.status(201).send(WorkspaceGroupMemberSchema.parse(created));
    });

    app.delete(`${prefix}/:workspaceId/groups/:groupId/members/:userId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const groupId = parseOrThrow(uuidV7Schema, params['groupId']);
      const userId = parseOrThrow(uuidV7Schema, params['userId']);
      const actorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      await identityService.assertWorkspaceAdminAccess(workspaceId, actorId);
      const result = await identityService.removeGroupMember(workspaceId, groupId, userId);
      return reply.status(200).send(result);
    });

    // Guest Invites (Unlimited guests per R1)
    app.get(`${prefix}/:workspaceId/guest-invites`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const query = request.query as Record<string, unknown>;
      const blockId =
        typeof query['block_id'] === 'string' && query['block_id'].length > 0
          ? parseOrThrow(uuidV7Schema, query['block_id'])
          : undefined;
      const allInvites = await identityService.listGuestInvites(workspaceId, blockId);
      // Zero-leak: invite emails and acceptance tokens are only visible to actors who can
      // `share` the invited block (Full access). Everyone else sees an empty list.
      const listActorId = resolveRequestActorId(request, query['actor_id']);
      let results = allInvites;
      if (permissionsService && allInvites.length > 0) {
        const uniqueBlockIds = Array.from(new Set(allInvites.map((inv) => inv.block_id)));
        const shareableBlockIds = await permissionsService.getReadableBlockIds(
          workspaceId,
          listActorId,
          uniqueBlockIds,
          PERMISSION_ACTION_MIN_RANK.share,
        );
        results = allInvites.filter((inv) => shareableBlockIds.has(inv.block_id));
      }
      return reply
        .status(200)
        .send(GuestInviteListResponseSchema.parse({ object: 'list', results }));
    });

    app.post(`${prefix}/:workspaceId/guest-invites`, async (request, reply) => {
      const workspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['workspaceId'],
      );
      const body = parseOrThrow(CreateGuestInviteRequestSchema, {
        ...((request.body as Record<string, unknown>) ?? {}),
        workspace_id: workspaceId,
      });
      const effectiveActorId = resolveRequestActorId(request, body.actor_id);
      if (permissionsService) {
        await permissionsService.assertCan(workspaceId, body.block_id, effectiveActorId, 'share');
      }
      if (securityPolicyService) {
        await securityPolicyService.assertGuestInvitesAllowed(workspaceId, body.block_id);
      }
      const created = await identityService.createGuestInvite({
        ...body,
        actor_id: effectiveActorId,
      });
      return reply.status(201).send(GuestInviteSchema.parse(created));
    });

    app.delete(`${prefix}/:workspaceId/guest-invites/:inviteId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, params['workspaceId']);
      const inviteId = parseOrThrow(uuidV7Schema, params['inviteId']);
      const revokeActorId = resolveRequestActorId(
        request,
        (request.query as Record<string, unknown>)?.['actor_id'],
      );
      if (permissionsService) {
        const existingInvite = await identityService.getGuestInvite(workspaceId, inviteId);
        if (!existingInvite) {
          throw new HttpError(404, 'not_found', `Guest invite ${inviteId} not found`);
        }
        await permissionsService.assertCan(
          workspaceId,
          existingInvite.block_id,
          revokeActorId,
          'share',
        );
      }
      const revoked = await identityService.revokeGuestInvite(workspaceId, inviteId, revokeActorId);
      return reply.status(200).send(GuestInviteSchema.parse(revoked));
    });
  }

  // Accept Guest Invite
  for (const path of ['/api/guest-invites/accept', '/internal/guest-invites/accept'] as const) {
    app.post(path, async (request, reply) => {
      const body = parseOrThrow(AcceptGuestInviteRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.user_id);
      const result = await identityService.acceptGuestInvite(body, actorId);
      return reply.status(200).send({
        invite: GuestInviteSchema.parse(result.invite),
        member: WorkspaceMemberSchema.parse(result.member),
      });
    });
  }

  // Teamspace Members
  for (const prefix of ['/api/teamspaces', '/internal/teamspaces'] as const) {
    app.get(`${prefix}/:teamspaceId/members`, async (request, reply) => {
      const teamspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['teamspaceId'],
      );
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const results = await identityService.listTeamspaceMembers(workspaceId, teamspaceId, actorId);
      return reply.status(200).send({
        object: 'list',
        results: results.map((r) => TeamspaceMemberDetailSchema.parse(r)),
      });
    });

    app.post(`${prefix}/:teamspaceId/members`, async (request, reply) => {
      const teamspaceId = parseOrThrow(
        uuidV7Schema,
        (request.params as Record<string, unknown>)['teamspaceId'],
      );
      const body = parseOrThrow(AddTeamspaceMemberRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const created = await identityService.addTeamspaceMember(teamspaceId, body, actorId);
      return reply.status(201).send(TeamspaceMemberDetailSchema.parse(created));
    });

    app.patch(`${prefix}/:teamspaceId/members/:userId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const teamspaceId = parseOrThrow(uuidV7Schema, params['teamspaceId']);
      const userId = parseOrThrow(uuidV7Schema, params['userId']);
      const body = parseOrThrow(UpdateTeamspaceMemberRoleRequestSchema, request.body);
      const actorId = resolveRequestActorId(request, body.actor_id);
      const updated = await identityService.updateTeamspaceMemberRole(
        body.workspace_id,
        teamspaceId,
        userId,
        body.role,
        actorId,
      );
      return reply.status(200).send(TeamspaceMemberDetailSchema.parse(updated));
    });

    app.delete(`${prefix}/:teamspaceId/members/:userId`, async (request, reply) => {
      const params = request.params as Record<string, unknown>;
      const teamspaceId = parseOrThrow(uuidV7Schema, params['teamspaceId']);
      const userId = parseOrThrow(uuidV7Schema, params['userId']);
      const query = request.query as Record<string, unknown>;
      const workspaceId = parseOrThrow(uuidV7Schema, query['workspace_id']);
      const actorId = resolveRequestActorId(request, query['actor_id']);
      const result = await identityService.removeTeamspaceMember(
        workspaceId,
        teamspaceId,
        userId,
        actorId,
      );
      return reply.status(200).send(result);
    });
  }
}
