import crypto from 'node:crypto';
import {
  type ConnectPageIntegrationRequest,
  type CreateIntegrationRequest,
  type CreateIntegrationResponse,
  DEFAULT_INTEGRATION_CAPABILITIES,
  DEFAULT_OAUTH_READ_ONLY_CAPABILITIES,
  type IntegrationApp,
  type IntegrationCapabilities,
  IntegrationCapabilitiesSchema,
  type IntegrationTokenSummary,
  type OAuthClientSummary,
  type OAuthGrant,
  type PageConnection,
  type PermissionLevel,
  type RotateIntegrationSecretResponse,
  type UpdateIntegrationRequest,
  capabilitiesToScopes,
  createUuidV7,
  scopesToCapabilities,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type {
  Database,
  IntegrationAppRow,
  IntegrationTokenRow,
  OAuthClientRow,
  OAuthGrantRow,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function generateOpaqueToken(prefix: string): string {
  const bytes = crypto.randomBytes(32).toString('base64url');
  return `${prefix}${bytes}`;
}

export function hashSecret(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function verifySecretHash(raw: string, expectedHash: string): boolean {
  const actual = hashSecret(raw);
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expectedHash, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCapabilities(raw: unknown): IntegrationCapabilities {
  const parsed = IntegrationCapabilitiesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : { ...DEFAULT_INTEGRATION_CAPABILITIES };
}

export function defaultPermissionLevelForCapabilities(
  cap: IntegrationCapabilities,
): PermissionLevel {
  if (cap.insert_content || cap.update_content) return 'can_edit';
  if (cap.insert_comments) return 'can_comment';
  return 'can_view';
}

function serializeTokenSummary(row: IntegrationTokenRow): IntegrationTokenSummary {
  return {
    id: row.id,
    token_type: row.token_type,
    token_prefix: row.token_prefix,
    scopes: parseJsonArray<string>(row.scopes),
    expires_at: toNullableIso(row.expires_at),
    revoked_at: toNullableIso(row.revoked_at),
    last_used_at: toNullableIso(row.last_used_at),
    created_at: toIso(row.created_at),
  };
}

function serializeOAuthClient(row: OAuthClientRow): OAuthClientSummary {
  return {
    id: row.id,
    client_id: row.client_id,
    client_secret_prefix: row.client_secret_prefix,
    redirect_uris: parseJsonArray<string>(row.redirect_uris),
    require_pkce: row.require_pkce,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeOAuthGrant(row: OAuthGrantRow): OAuthGrant {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    oauth_client_id: row.oauth_client_id,
    integration_app_id: row.integration_app_id,
    authorized_by_user_id: row.authorized_by_user_id,
    scopes: parseJsonArray<string>(row.scopes),
    selected_page_ids: parseJsonArray<string>(row.selected_page_ids),
    revoked_at: toNullableIso(row.revoked_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export interface ResolvedIntegrationAuth {
  workspaceId: string;
  integrationAppId: string;
  integrationName: string;
  botUserId: string;
  tokenId: string;
  tokenType: 'internal_secret' | 'oauth_access' | 'oauth_refresh';
  oauthGrantId: string | null;
  scopes: string[];
  capabilities: IntegrationCapabilities;
}

export class IntegrationsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissionsService: PermissionsService,
  ) {}

  private async hydrateIntegrations(
    workspaceId: string,
    apps: readonly IntegrationAppRow[],
  ): Promise<IntegrationApp[]> {
    if (apps.length === 0) return [];
    const appIds = apps.map((a) => a.id);

    const [clients, tokens, grants] = await Promise.all([
      this.db
        .selectFrom('oauth_client')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('integration_app_id', 'in', appIds)
        .execute(),
      this.db
        .selectFrom('integration_token')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('integration_app_id', 'in', appIds)
        .where('revoked_at', 'is', null)
        .orderBy('created_at', 'desc')
        .execute(),
      this.db
        .selectFrom('oauth_grant')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('integration_app_id', 'in', appIds)
        .where('revoked_at', 'is', null)
        .orderBy('created_at', 'desc')
        .execute(),
    ]);

    const clientByApp = new Map<string, OAuthClientRow>();
    for (const c of clients) clientByApp.set(c.integration_app_id, c);

    const tokensByApp = new Map<string, IntegrationTokenRow[]>();
    for (const t of tokens) {
      const list = tokensByApp.get(t.integration_app_id) ?? [];
      list.push(t);
      tokensByApp.set(t.integration_app_id, list);
    }

    const grantsByApp = new Map<string, OAuthGrantRow[]>();
    for (const g of grants) {
      const list = grantsByApp.get(g.integration_app_id) ?? [];
      list.push(g);
      grantsByApp.set(g.integration_app_id, list);
    }

    return apps.map((app) => {
      const client = clientByApp.get(app.id);
      const appTokens = tokensByApp.get(app.id) ?? [];
      const appGrants = grantsByApp.get(app.id) ?? [];
      return {
        id: app.id,
        workspace_id: app.workspace_id,
        bot_user_id: app.bot_user_id,
        name: app.name,
        description: app.description,
        icon_url: app.icon_url,
        kind: app.kind,
        capabilities: parseCapabilities(app.capabilities),
        is_active: app.is_active,
        created_by: app.created_by,
        created_at: toIso(app.created_at),
        updated_at: toIso(app.updated_at),
        oauth_client: client ? serializeOAuthClient(client) : null,
        active_tokens: appTokens.map(serializeTokenSummary),
        active_grants: appGrants.map(serializeOAuthGrant),
      };
    });
  }

  async listIntegrations(workspaceId: string): Promise<IntegrationApp[]> {
    const apps = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'desc')
      .execute();
    return this.hydrateIntegrations(workspaceId, apps);
  }

  async getIntegration(workspaceId: string, appId: string): Promise<IntegrationApp> {
    const app = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', appId)
      .executeTakeFirst();
    if (!app) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }
    const [hydrated] = await this.hydrateIntegrations(workspaceId, [app]);
    return hydrated!;
  }

  async createIntegration(
    input: CreateIntegrationRequest,
    actorId: string | null = null,
  ): Promise<CreateIntegrationResponse> {
    const appId = createUuidV7();
    const botUserId = createUuidV7();
    const now = new Date();
    const effectiveActor = actorId ?? input.actor_id ?? null;
    // External Web-AI OAuth 2.1 apps default to read-only scopes unless write capabilities are explicitly opted in.
    const defaultCaps =
      input.kind === 'public_oauth'
        ? DEFAULT_OAUTH_READ_ONLY_CAPABILITIES
        : DEFAULT_INTEGRATION_CAPABILITIES;
    const capabilities =
      input.capabilities !== undefined ? parseCapabilities(input.capabilities) : { ...defaultCaps };
    const scopes = capabilitiesToScopes(capabilities);

    let plainSecret: string | null = null;
    let plainClientSecret: string | null = null;

    await this.db.transaction().execute(async (trx) => {
      // Ensure workspace exists
      const ws = await trx
        .selectFrom('workspace')
        .select('id')
        .where('id', '=', input.workspace_id)
        .executeTakeFirst();
      if (!ws) {
        throw new HttpError(404, 'not_found', `Workspace ${input.workspace_id} not found`);
      }

      // Dedicated bot user (NEVER added to workspace_member)
      await trx
        .insertInto('user')
        .values({
          id: botUserId,
          email: `bot-${appId}@integrations.yesson.local`,
          email_verified: true,
          name: input.name,
          avatar_url: input.icon_url ?? null,
          is_bot: true,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await trx
        .insertInto('integration_app')
        .values({
          id: appId,
          workspace_id: input.workspace_id,
          bot_user_id: botUserId,
          name: input.name,
          description: input.description ?? '',
          icon_url: input.icon_url ?? null,
          kind: input.kind,
          capabilities: JSON.stringify(capabilities),
          is_active: true,
          created_by: effectiveActor,
          created_at: now,
          updated_at: now,
        })
        .execute();

      if (input.kind === 'internal') {
        plainSecret = generateOpaqueToken('ysn_sec_');
        const tokenId = createUuidV7();
        await trx
          .insertInto('integration_token')
          .values({
            id: tokenId,
            workspace_id: input.workspace_id,
            integration_app_id: appId,
            oauth_grant_id: null,
            token_type: 'internal_secret',
            token_prefix: plainSecret.slice(0, 14),
            token_hash: hashSecret(plainSecret),
            scopes: JSON.stringify(scopes),
            expires_at: null,
            revoked_at: null,
            last_used_at: null,
            created_by: effectiveActor,
            created_at: now,
          })
          .execute();

        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: input.workspace_id,
            event_type: 'integration_token.created',
            actor_id: effectiveActor,
            payload: JSON.stringify({
              token_id: tokenId,
              integration_app_id: appId,
              token_type: 'internal_secret',
              name: input.name,
            }),
            created_at: now,
          })
          .execute();
      } else {
        const clientId = `ysn_cid_${crypto.randomBytes(16).toString('hex')}`;
        plainClientSecret = generateOpaqueToken('ysn_ocs_');
        await trx
          .insertInto('oauth_client')
          .values({
            id: createUuidV7(),
            workspace_id: input.workspace_id,
            integration_app_id: appId,
            client_id: clientId,
            client_secret_hash: hashSecret(plainClientSecret),
            client_secret_prefix: plainClientSecret.slice(0, 14),
            redirect_uris: JSON.stringify(input.redirect_uris),
            require_pkce: true,
            created_at: now,
            updated_at: now,
          })
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'integration.created',
          actor_id: effectiveActor,
          payload: JSON.stringify({
            integration_app_id: appId,
            bot_user_id: botUserId,
            kind: input.kind,
            name: input.name,
          }),
          created_at: now,
        })
        .execute();
    });

    const integration = await this.getIntegration(input.workspace_id, appId);
    return {
      integration,
      secret: plainSecret,
      client_secret: plainClientSecret,
    };
  }

  async updateIntegration(
    appId: string,
    input: UpdateIntegrationRequest,
    actorId: string | null = null,
  ): Promise<IntegrationApp> {
    const existing = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', appId)
      .executeTakeFirst();
    if (!existing) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }

    const now = new Date();
    const effectiveActor = actorId ?? input.actor_id ?? null;

    await this.db.transaction().execute(async (trx) => {
      const nextCaps = input.capabilities
        ? parseCapabilities(input.capabilities)
        : parseCapabilities(existing.capabilities);

      await trx
        .updateTable('integration_app')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.icon_url !== undefined ? { icon_url: input.icon_url } : {}),
          ...(input.capabilities !== undefined ? { capabilities: JSON.stringify(nextCaps) } : {}),
          ...(input.is_active !== undefined ? { is_active: input.is_active } : {}),
          updated_at: now,
        })
        .where('workspace_id', '=', input.workspace_id)
        .where('id', '=', appId)
        .execute();

      if (input.name !== undefined || input.icon_url !== undefined) {
        await trx
          .updateTable('user')
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.icon_url !== undefined ? { avatar_url: input.icon_url } : {}),
            updated_at: now,
          })
          .where('id', '=', existing.bot_user_id)
          .execute();
      }

      if (input.capabilities !== undefined && existing.kind === 'internal') {
        const scopes = capabilitiesToScopes(nextCaps);
        await trx
          .updateTable('integration_token')
          .set({ scopes: JSON.stringify(scopes) })
          .where('workspace_id', '=', input.workspace_id)
          .where('integration_app_id', '=', appId)
          .where('token_type', '=', 'internal_secret')
          .where('revoked_at', 'is', null)
          .execute();
      }

      if (input.redirect_uris !== undefined && existing.kind === 'public_oauth') {
        await trx
          .updateTable('oauth_client')
          .set({
            redirect_uris: JSON.stringify(input.redirect_uris),
            updated_at: now,
          })
          .where('workspace_id', '=', input.workspace_id)
          .where('integration_app_id', '=', appId)
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'integration.updated',
          actor_id: effectiveActor,
          payload: JSON.stringify({ integration_app_id: appId }),
          created_at: now,
        })
        .execute();
    });

    return this.getIntegration(input.workspace_id, appId);
  }

  async deleteIntegration(
    workspaceId: string,
    appId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', appId)
      .executeTakeFirst();
    if (!existing) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }

    const now = new Date();
    await this.db.transaction().execute(async (trx) => {
      // Remove all page/database permission_rule grants for this bot user
      await trx
        .deleteFrom('permission_rule')
        .where('workspace_id', '=', workspaceId)
        .where('subject_type', '=', 'user')
        .where('subject_id', '=', existing.bot_user_id)
        .execute();

      // Cascades to integration_token, oauth_client, oauth_grant, oauth_auth_code
      await trx
        .deleteFrom('integration_app')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', appId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'integration.deleted',
          actor_id: actorId,
          payload: JSON.stringify({
            integration_app_id: appId,
            bot_user_id: existing.bot_user_id,
          }),
          created_at: now,
        })
        .execute();
    });

    return { deleted: true, id: appId };
  }

  async rotateSecret(
    workspaceId: string,
    appId: string,
    actorId: string | null = null,
  ): Promise<RotateIntegrationSecretResponse> {
    const existing = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', appId)
      .executeTakeFirst();
    if (!existing) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }

    const now = new Date();
    if (existing.kind === 'internal') {
      const capabilities = parseCapabilities(existing.capabilities);
      const scopes = capabilitiesToScopes(capabilities);
      const plainSecret = generateOpaqueToken('ysn_sec_');

      const inserted = await this.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('integration_token')
          .set({ revoked_at: now })
          .where('workspace_id', '=', workspaceId)
          .where('integration_app_id', '=', appId)
          .where('token_type', '=', 'internal_secret')
          .where('revoked_at', 'is', null)
          .execute();

        const createdToken = await trx
          .insertInto('integration_token')
          .values({
            id: createUuidV7(),
            workspace_id: workspaceId,
            integration_app_id: appId,
            oauth_grant_id: null,
            token_type: 'internal_secret',
            token_prefix: plainSecret.slice(0, 14),
            token_hash: hashSecret(plainSecret),
            scopes: JSON.stringify(scopes),
            expires_at: null,
            revoked_at: null,
            last_used_at: null,
            created_by: actorId,
            created_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: workspaceId,
            event_type: 'integration_token.rotated',
            actor_id: actorId,
            payload: JSON.stringify({
              token_id: createdToken.id,
              integration_app_id: appId,
              name: existing.name,
            }),
            created_at: now,
          })
          .execute();

        return createdToken;
      });

      return {
        integration_app_id: appId,
        secret: plainSecret,
        token: serializeTokenSummary(inserted),
      };
    }

    // public_oauth: rotate client_secret
    const plainClientSecret = generateOpaqueToken('ysn_ocs_');
    const prefix = plainClientSecret.slice(0, 14);
    await this.db
      .updateTable('oauth_client')
      .set({
        client_secret_hash: hashSecret(plainClientSecret),
        client_secret_prefix: prefix,
        updated_at: now,
      })
      .where('workspace_id', '=', workspaceId)
      .where('integration_app_id', '=', appId)
      .execute();

    return {
      integration_app_id: appId,
      secret: plainClientSecret,
      client_secret_prefix: prefix,
    };
  }

  async revokeGrant(workspaceId: string, grantId: string): Promise<{ revoked: true; id: string }> {
    const now = new Date();
    const updated = await this.db.transaction().execute(async (trx) => {
      const grant = await trx
        .updateTable('oauth_grant')
        .set({ revoked_at: now, updated_at: now })
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', grantId)
        .returningAll()
        .executeTakeFirst();

      if (!grant) {
        throw new HttpError(404, 'not_found', `OAuth grant ${grantId} not found`);
      }

      await trx
        .updateTable('integration_token')
        .set({ revoked_at: now })
        .where('workspace_id', '=', workspaceId)
        .where('oauth_grant_id', '=', grantId)
        .where('revoked_at', 'is', null)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'integration_token.revoked',
          actor_id: null,
          payload: JSON.stringify({
            grant_id: grantId,
            integration_app_id: grant.integration_app_id,
          }),
          created_at: now,
        })
        .execute();

      return grant;
    });

    return { revoked: true, id: updated.id };
  }

  // ---------------------------------------------------------------------------
  // Page / Database Connections (Backed Directly by `permission_rule`)
  // ---------------------------------------------------------------------------

  async listPageConnections(
    workspaceId: string,
    pageId: string,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<PageConnection[]> {
    if (enforceAcl) {
      await this.permissionsService.assertCan(workspaceId, pageId, actorId, 'read');
    }

    const rows = await this.db
      .selectFrom('permission_rule as pr')
      .innerJoin('integration_app as app', (join) =>
        join
          .onRef('app.bot_user_id', '=', 'pr.subject_id')
          .onRef('app.workspace_id', '=', 'pr.workspace_id'),
      )
      .select([
        'app.id as integration_app_id',
        'app.bot_user_id',
        'app.name',
        'app.icon_url',
        'app.kind',
        'pr.id as permission_rule_id',
        'pr.level',
        'pr.created_at as connected_at',
      ])
      .where('pr.workspace_id', '=', workspaceId)
      .where('pr.block_id', '=', pageId)
      .where('pr.subject_type', '=', 'user')
      .orderBy('pr.created_at', 'asc')
      .execute();

    return rows.map((r) => ({
      integration_app_id: r.integration_app_id,
      bot_user_id: r.bot_user_id,
      name: r.name,
      icon_url: r.icon_url,
      kind: r.kind,
      permission_rule_id: r.permission_rule_id,
      level: r.level,
      connected_at: toIso(r.connected_at),
    }));
  }

  async connectIntegrationToPage(
    pageId: string,
    input: ConnectPageIntegrationRequest,
    actorId: string | null = null,
  ): Promise<PageConnection[]> {
    const app = await this.db
      .selectFrom('integration_app')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', input.integration_app_id)
      .executeTakeFirst();

    if (!app) {
      throw new HttpError(404, 'not_found', `Integration ${input.integration_app_id} not found`);
    }

    const capabilities = parseCapabilities(app.capabilities);
    const level: PermissionLevel =
      input.level ?? defaultPermissionLevelForCapabilities(capabilities);
    const effectiveActor = actorId ?? input.actor_id ?? null;

    await this.permissionsService.upsertRule(
      {
        workspace_id: input.workspace_id,
        block_id: pageId,
        subject_type: 'user',
        subject_id: app.bot_user_id,
        level,
      },
      effectiveActor,
    );

    return this.listPageConnections(input.workspace_id, pageId, effectiveActor, false);
  }

  async disconnectIntegrationFromPage(
    workspaceId: string,
    pageId: string,
    appId: string,
    actorId: string | null = null,
  ): Promise<{ disconnected: true }> {
    const app = await this.db
      .selectFrom('integration_app')
      .select(['id', 'bot_user_id'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', appId)
      .executeTakeFirst();

    if (!app) {
      throw new HttpError(404, 'not_found', `Integration ${appId} not found`);
    }

    if (actorId) {
      await this.permissionsService.assertCan(workspaceId, pageId, actorId, 'share');
    }

    await this.db
      .deleteFrom('permission_rule')
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', pageId)
      .where('subject_type', '=', 'user')
      .where('subject_id', '=', app.bot_user_id)
      .execute();

    return { disconnected: true };
  }

  // ---------------------------------------------------------------------------
  // Bearer Token Verification (Consumed by `/v1/*` Public API)
  // ---------------------------------------------------------------------------

  async resolveBearerToken(rawToken: string): Promise<ResolvedIntegrationAuth | null> {
    const trimmed = rawToken.trim();
    if (!trimmed) return null;

    const digest = hashSecret(trimmed);
    const row = await this.db
      .selectFrom('integration_token as t')
      .innerJoin('integration_app as app', 'app.id', 't.integration_app_id')
      .leftJoin('oauth_grant as g', 'g.id', 't.oauth_grant_id')
      .select([
        't.id as token_id',
        't.workspace_id',
        't.integration_app_id',
        't.oauth_grant_id',
        't.token_type',
        't.scopes as token_scopes',
        't.expires_at',
        't.revoked_at as token_revoked_at',
        'app.name as integration_name',
        'app.bot_user_id',
        'app.capabilities as app_capabilities',
        'app.is_active as app_is_active',
        'g.revoked_at as grant_revoked_at',
      ])
      .where('t.token_hash', '=', digest)
      .executeTakeFirst();

    if (!row) return null;
    if (row.token_type === 'oauth_refresh') return null; // Refresh tokens cannot call /v1/*
    if (row.token_revoked_at !== null) return null;
    if (!row.app_is_active) return null;
    if (row.oauth_grant_id && row.grant_revoked_at !== null) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;

    const appCaps = parseCapabilities(row.app_capabilities);
    const tokenScopes = parseJsonArray<string>(row.token_scopes);
    const capabilities =
      row.token_type === 'internal_secret' ? appCaps : scopesToCapabilities(tokenScopes, appCaps);

    // Update last_used_at asynchronously (non-blocking)
    void this.db
      .updateTable('integration_token')
      .set({ last_used_at: new Date() })
      .where('id', '=', row.token_id)
      .execute()
      .catch(() => {});

    return {
      workspaceId: row.workspace_id,
      integrationAppId: row.integration_app_id,
      integrationName: row.integration_name,
      botUserId: row.bot_user_id,
      tokenId: row.token_id,
      tokenType: row.token_type,
      oauthGrantId: row.oauth_grant_id,
      scopes: tokenScopes.length > 0 ? tokenScopes : capabilitiesToScopes(capabilities),
      capabilities,
    };
  }
}
