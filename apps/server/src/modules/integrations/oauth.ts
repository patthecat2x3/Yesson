import crypto from 'node:crypto';
import {
  OAUTH_READ_ONLY_DEFAULT_SCOPES,
  type OAuthAuthorizeRequest,
  type OAuthAuthorizeResponse,
  type OAuthRevokeRequest,
  type OAuthTokenRequest,
  type OAuthTokenResponse,
  capabilitiesToScopes,
  createUuidV7,
  scopesToCapabilities,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, OAuthClientRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';
import {
  defaultPermissionLevelForCapabilities,
  generateOpaqueToken,
  hashSecret,
  parseCapabilities,
  verifySecretHash,
} from './service.js';

const AUTH_CODE_TTL_SECONDS = 600; // 10 minutes
const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600; // 30 days

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

function computePkceS256Challenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

function verifyPkceS256(verifier: string, expectedChallenge: string): boolean {
  const computed = computePkceS256Challenge(verifier);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(expectedChallenge, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractBasicClientCredentials(
  authHeader: string | undefined,
): { clientId: string; clientSecret: string } | null {
  if (!authHeader || !authHeader.startsWith('Basic ')) return null;
  try {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const colonIdx = decoded.indexOf(':');
    if (colonIdx <= 0) return null;
    const clientId = decoded.slice(0, colonIdx);
    const clientSecret = decoded.slice(colonIdx + 1);
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

export class OAuthService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
  ) {}

  private async authenticateClient(
    clientId: string | undefined,
    clientSecret: string | undefined,
  ): Promise<OAuthClientRow> {
    if (!clientId || !clientSecret) {
      throw new HttpError(401, 'unauthorized', 'invalid_client: Client authentication failed');
    }

    const client = await this.db
      .selectFrom('oauth_client')
      .selectAll()
      .where('client_id', '=', clientId)
      .executeTakeFirst();

    if (!client || !verifySecretHash(clientSecret, client.client_secret_hash)) {
      throw new HttpError(
        401,
        'unauthorized',
        'invalid_client: Invalid client_id or client_secret',
      );
    }

    return client;
  }

  /**
   * OAuth 2.1 + PKCE (S256) Authorization Consent endpoint.
   * Issues a single-use authorization code bound to `code_challenge` and `redirect_uri`.
   */
  async authorize(
    input: OAuthAuthorizeRequest,
    actorId: string | null,
  ): Promise<OAuthAuthorizeResponse> {
    const effectiveActorId = actorId ?? input.actor_id ?? null;
    if (!effectiveActorId) {
      throw new HttpError(
        401,
        'unauthorized',
        'An authenticated workspace user is required to approve OAuth consent',
      );
    }

    const client = await this.db
      .selectFrom('oauth_client')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('client_id', '=', input.client_id)
      .executeTakeFirst();

    if (!client) {
      throw new HttpError(
        400,
        'validation_error',
        `invalid_client: Unknown OAuth client "${input.client_id}"`,
      );
    }

    const allowedUris = parseJsonStringArray(client.redirect_uris);
    if (!allowedUris.includes(input.redirect_uri)) {
      throw new HttpError(
        400,
        'validation_error',
        'invalid_request: redirect_uri does not exactly match any registered redirect URI',
      );
    }

    const app = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('id', '=', client.integration_app_id)
      .executeTakeFirst();

    if (!app || !app.is_active) {
      throw new HttpError(
        400,
        'validation_error',
        'invalid_client: Integration app is inactive or missing',
      );
    }

    // Verify user has `share` permission on every selected page
    for (const pageId of input.selected_page_ids) {
      await this.permissionsService.assertCan(
        input.workspace_id,
        pageId,
        effectiveActorId,
        'share',
      );
    }

    const appScopes = capabilitiesToScopes(parseCapabilities(app.capabilities));
    const readOnlyScopeSet = new Set<string>(OAUTH_READ_ONLY_DEFAULT_SCOPES);
    const defaultReadOnlyScopes = appScopes.filter((s) => readOnlyScopeSet.has(s));

    let effectiveScopes: string[];
    if (input.scope && input.scope.trim().length > 0) {
      const requestedScopes = input.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const grantedScopes = requestedScopes.filter((s) => (appScopes as string[]).includes(s));
      if (grantedScopes.length === 0) {
        throw new HttpError(
          400,
          'validation_error',
          'invalid_scope: None of the requested scopes are enabled for this OAuth app',
        );
      }
      effectiveScopes = grantedScopes;
    } else {
      // OAuth 2.1 read-only default (MS-20): omit write scopes unless explicitly requested via `scope`
      effectiveScopes = defaultReadOnlyScopes.length > 0 ? defaultReadOnlyScopes : appScopes;
    }

    const plainCode = generateOpaqueToken('ysn_code_');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + AUTH_CODE_TTL_SECONDS * 1000);

    await this.db
      .insertInto('oauth_auth_code')
      .values({
        id: createUuidV7(),
        workspace_id: input.workspace_id,
        oauth_client_id: client.id,
        authorized_by_user_id: effectiveActorId,
        code_hash: hashSecret(plainCode),
        redirect_uri: input.redirect_uri,
        code_challenge: input.code_challenge,
        code_challenge_method: 'S256',
        scopes: JSON.stringify(effectiveScopes),
        selected_page_ids: JSON.stringify(input.selected_page_ids),
        expires_at: expiresAt,
        consumed_at: null,
        issued_grant_id: null,
        created_at: now,
      })
      .execute();

    return {
      code: plainCode,
      state: input.state ?? null,
      redirect_uri: input.redirect_uri,
      expires_in: AUTH_CODE_TTL_SECONDS,
    };
  }

  /**
   * OAuth 2.1 Token Endpoint supporting `authorization_code` (with mandatory PKCE S256)
   * and `refresh_token` rotation.
   */
  async exchangeToken(
    input: OAuthTokenRequest,
    authHeader: string | undefined,
    requestId: string,
  ): Promise<OAuthTokenResponse> {
    const basic = extractBasicClientCredentials(authHeader);
    const clientId = basic?.clientId ?? input.client_id;
    const clientSecret = basic?.clientSecret ?? input.client_secret;
    const client = await this.authenticateClient(clientId, clientSecret);

    if (input.grant_type === 'authorization_code') {
      return this.exchangeAuthorizationCode(client, input, requestId);
    }
    return this.exchangeRefreshToken(client, input, requestId);
  }

  private async exchangeAuthorizationCode(
    client: OAuthClientRow,
    input: Extract<OAuthTokenRequest, { grant_type: 'authorization_code' }>,
    requestId: string,
  ): Promise<OAuthTokenResponse> {
    const codeRow = await this.db
      .selectFrom('oauth_auth_code')
      .selectAll()
      .where('code_hash', '=', hashSecret(input.code))
      .executeTakeFirst();

    if (!codeRow || codeRow.oauth_client_id !== client.id) {
      throw new HttpError(400, 'validation_error', 'invalid_grant: Invalid authorization code');
    }

    // RFC 9700: Authorization code replay MUST revoke all tokens previously issued from it
    if (codeRow.consumed_at !== null) {
      if (codeRow.issued_grant_id) {
        const now = new Date();
        await this.db.transaction().execute(async (trx) => {
          await trx
            .updateTable('oauth_grant')
            .set({ revoked_at: now, updated_at: now })
            .where('id', '=', codeRow.issued_grant_id!)
            .execute();
          await trx
            .updateTable('integration_token')
            .set({ revoked_at: now })
            .where('oauth_grant_id', '=', codeRow.issued_grant_id!)
            .where('revoked_at', 'is', null)
            .execute();
        });
      }
      throw new HttpError(
        400,
        'validation_error',
        'invalid_grant: Authorization code has already been consumed; associated grant has been revoked',
      );
    }

    if (new Date(codeRow.expires_at).getTime() <= Date.now()) {
      throw new HttpError(400, 'validation_error', 'invalid_grant: Authorization code has expired');
    }

    if (codeRow.redirect_uri !== input.redirect_uri) {
      throw new HttpError(400, 'validation_error', 'invalid_grant: redirect_uri mismatch');
    }

    if (!verifyPkceS256(input.code_verifier, codeRow.code_challenge)) {
      throw new HttpError(
        400,
        'validation_error',
        'invalid_grant: PKCE code_verifier verification failed',
      );
    }

    const app = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('id', '=', client.integration_app_id)
      .executeTakeFirstOrThrow();

    const workspace = await this.db
      .selectFrom('workspace')
      .selectAll()
      .where('id', '=', codeRow.workspace_id)
      .executeTakeFirstOrThrow();

    const ownerUser = await this.db
      .selectFrom('user')
      .selectAll()
      .where('id', '=', codeRow.authorized_by_user_id)
      .executeTakeFirstOrThrow();

    const scopes = parseJsonStringArray(codeRow.scopes);
    const selectedPageIds = parseJsonStringArray(codeRow.selected_page_ids);
    const caps = scopesToCapabilities(scopes, parseCapabilities(app.capabilities));
    const now = new Date();
    const grantId = createUuidV7();
    const accessToken = generateOpaqueToken('ysn_oat_');
    const refreshToken = generateOpaqueToken('ysn_ort_');

    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('oauth_grant')
        .values({
          id: grantId,
          workspace_id: codeRow.workspace_id,
          oauth_client_id: client.id,
          integration_app_id: app.id,
          authorized_by_user_id: codeRow.authorized_by_user_id,
          scopes: JSON.stringify(scopes),
          selected_page_ids: JSON.stringify(selectedPageIds),
          revoked_at: null,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await trx
        .updateTable('oauth_auth_code')
        .set({ consumed_at: now, issued_grant_id: grantId })
        .where('id', '=', codeRow.id)
        .execute();

      await trx
        .insertInto('integration_token')
        .values([
          {
            id: createUuidV7(),
            workspace_id: codeRow.workspace_id,
            integration_app_id: app.id,
            oauth_grant_id: grantId,
            token_type: 'oauth_access',
            token_prefix: accessToken.slice(0, 14),
            token_hash: hashSecret(accessToken),
            scopes: JSON.stringify(scopes),
            expires_at: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
            revoked_at: null,
            last_used_at: null,
            created_by: codeRow.authorized_by_user_id,
            created_at: now,
          },
          {
            id: createUuidV7(),
            workspace_id: codeRow.workspace_id,
            integration_app_id: app.id,
            oauth_grant_id: grantId,
            token_type: 'oauth_refresh',
            token_prefix: refreshToken.slice(0, 14),
            token_hash: hashSecret(refreshToken),
            scopes: JSON.stringify(scopes),
            expires_at: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
            revoked_at: null,
            last_used_at: null,
            created_by: codeRow.authorized_by_user_id,
            created_at: now,
          },
        ])
        .execute();
    });

    // Grant page-level connections via the existing `permission_rule` engine
    const defaultLevel = defaultPermissionLevelForCapabilities(caps);
    for (const pageId of selectedPageIds) {
      await this.permissionsService.upsertRule(
        {
          workspace_id: codeRow.workspace_id,
          block_id: pageId,
          subject_type: 'user',
          subject_id: app.bot_user_id,
          level: defaultLevel,
        },
        codeRow.authorized_by_user_id,
      );
    }

    return {
      access_token: accessToken,
      token_type: 'bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      bot_id: app.bot_user_id,
      workspace_id: workspace.id,
      workspace_name: workspace.name,
      workspace_icon: null,
      owner: {
        type: 'user',
        user: {
          object: 'user',
          id: ownerUser.id,
          name: ownerUser.name,
          avatar_url: ownerUser.avatar_url,
          type: 'person',
          person: caps.read_user_info === 'with_email' ? { email: ownerUser.email } : {},
        },
      },
      duplicated_template_id: null,
      request_id: requestId,
    };
  }

  private async exchangeRefreshToken(
    client: OAuthClientRow,
    input: Extract<OAuthTokenRequest, { grant_type: 'refresh_token' }>,
    requestId: string,
  ): Promise<OAuthTokenResponse> {
    const tokenRow = await this.db
      .selectFrom('integration_token')
      .selectAll()
      .where('token_hash', '=', hashSecret(input.refresh_token))
      .where('token_type', '=', 'oauth_refresh')
      .executeTakeFirst();

    if (
      !tokenRow ||
      tokenRow.integration_app_id !== client.integration_app_id ||
      tokenRow.revoked_at !== null ||
      !tokenRow.oauth_grant_id ||
      (tokenRow.expires_at && new Date(tokenRow.expires_at).getTime() <= Date.now())
    ) {
      throw new HttpError(
        400,
        'validation_error',
        'invalid_grant: Invalid or expired refresh token',
      );
    }

    const grant = await this.db
      .selectFrom('oauth_grant')
      .selectAll()
      .where('id', '=', tokenRow.oauth_grant_id)
      .executeTakeFirst();

    if (!grant || grant.revoked_at !== null) {
      throw new HttpError(
        400,
        'validation_error',
        'invalid_grant: Associated OAuth grant has been revoked',
      );
    }

    const [app, workspace, ownerUser] = await Promise.all([
      this.db
        .selectFrom('integration_app')
        .selectAll()
        .where('id', '=', grant.integration_app_id)
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('workspace')
        .selectAll()
        .where('id', '=', grant.workspace_id)
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('user')
        .selectAll()
        .where('id', '=', grant.authorized_by_user_id)
        .executeTakeFirstOrThrow(),
    ]);

    const scopes = parseJsonStringArray(grant.scopes);
    const caps = scopesToCapabilities(scopes, parseCapabilities(app.capabilities));
    const now = new Date();
    const newAccessToken = generateOpaqueToken('ysn_oat_');
    const newRefreshToken = generateOpaqueToken('ysn_ort_');

    await this.db.transaction().execute(async (trx) => {
      // Rotate: revoke previous refresh token
      await trx
        .updateTable('integration_token')
        .set({ revoked_at: now })
        .where('id', '=', tokenRow.id)
        .execute();

      await trx
        .insertInto('integration_token')
        .values([
          {
            id: createUuidV7(),
            workspace_id: grant.workspace_id,
            integration_app_id: app.id,
            oauth_grant_id: grant.id,
            token_type: 'oauth_access',
            token_prefix: newAccessToken.slice(0, 14),
            token_hash: hashSecret(newAccessToken),
            scopes: JSON.stringify(scopes),
            expires_at: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
            revoked_at: null,
            last_used_at: null,
            created_by: grant.authorized_by_user_id,
            created_at: now,
          },
          {
            id: createUuidV7(),
            workspace_id: grant.workspace_id,
            integration_app_id: app.id,
            oauth_grant_id: grant.id,
            token_type: 'oauth_refresh',
            token_prefix: newRefreshToken.slice(0, 14),
            token_hash: hashSecret(newRefreshToken),
            scopes: JSON.stringify(scopes),
            expires_at: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
            revoked_at: null,
            last_used_at: null,
            created_by: grant.authorized_by_user_id,
            created_at: now,
          },
        ])
        .execute();
    });

    return {
      access_token: newAccessToken,
      token_type: 'bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: newRefreshToken,
      bot_id: app.bot_user_id,
      workspace_id: workspace.id,
      workspace_name: workspace.name,
      workspace_icon: null,
      owner: {
        type: 'user',
        user: {
          object: 'user',
          id: ownerUser.id,
          name: ownerUser.name,
          avatar_url: ownerUser.avatar_url,
          type: 'person',
          person: caps.read_user_info === 'with_email' ? { email: ownerUser.email } : {},
        },
      },
      duplicated_template_id: null,
      request_id: requestId,
    };
  }

  async revokeToken(
    input: OAuthRevokeRequest,
    authHeader: string | undefined,
  ): Promise<{ revoked: true }> {
    const basic = extractBasicClientCredentials(authHeader);
    const clientId = basic?.clientId ?? input.client_id;
    const clientSecret = basic?.clientSecret ?? input.client_secret;
    const client = await this.authenticateClient(clientId, clientSecret);

    const tokenRow = await this.db
      .selectFrom('integration_token')
      .selectAll()
      .where('token_hash', '=', hashSecret(input.token))
      .where('integration_app_id', '=', client.integration_app_id)
      .executeTakeFirst();

    if (!tokenRow) {
      return { revoked: true };
    }

    const now = new Date();
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('integration_token')
        .set({ revoked_at: now })
        .where('id', '=', tokenRow.id)
        .execute();

      if (tokenRow.token_type === 'oauth_refresh' && tokenRow.oauth_grant_id) {
        await trx
          .updateTable('oauth_grant')
          .set({ revoked_at: now, updated_at: now })
          .where('id', '=', tokenRow.oauth_grant_id)
          .execute();
        await trx
          .updateTable('integration_token')
          .set({ revoked_at: now })
          .where('oauth_grant_id', '=', tokenRow.oauth_grant_id)
          .where('revoked_at', 'is', null)
          .execute();
      }
    });

    return { revoked: true };
  }
}
