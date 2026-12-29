import crypto from 'node:crypto';
import {
  SCIM_ERROR_URN,
  SCIM_GROUP_SCHEMA_URN,
  SCIM_LIST_RESPONSE_URN,
  SCIM_USER_SCHEMA_URN,
  type CreateScimTokenRequest,
  type CreateScimTokenResponse,
  type ScimGroup,
  type ScimPatchRequest,
  type ScimTokenSummary,
  type ScimUser,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, ScimTokenRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { autoJoinDefaultTeamspaces } from '../teamspaces/default-join.js';
import type { AuthAdapter } from '../identity/auth-adapter.js';
import type { SecurityPolicyService } from './policy-service.js';

export class ScimHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly scimType?: string,
  ) {
    super(message);
    this.name = 'ScimHttpError';
  }

  toScimBody(): {
    schemas: string[];
    detail: string;
    status: string;
    scimType?: string;
  } {
    return {
      schemas: [SCIM_ERROR_URN],
      detail: this.message,
      status: String(this.statusCode),
      ...(this.scimType ? { scimType: this.scimType } : {}),
    };
  }
}

function hashScimToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializeScimToken(row: ScimTokenRow): ScimTokenSummary {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    name: row.name,
    token_prefix: row.token_prefix,
    created_by: row.created_by,
    last_used_at: row.last_used_at ? toIso(row.last_used_at) : null,
    revoked_at: row.revoked_at ? toIso(row.revoked_at) : null,
    created_at: toIso(row.created_at),
  };
}

interface ParsedScimFilter {
  attribute: string;
  operator: 'eq';
  value: string;
}

function parseScimFilter(filter: string | undefined): ParsedScimFilter | null {
  if (!filter || !filter.trim()) return null;
  const match = /^\s*([A-Za-z0-9_.]+)\s+eq\s+(?:"([^"]*)"|'([^']*)')\s*$/i.exec(filter);
  if (!match) {
    throw new ScimHttpError(400, `Unsupported SCIM filter expression: ${filter}`, 'invalidFilter');
  }
  return {
    attribute: match[1]!.toLowerCase(),
    operator: 'eq',
    value: (match[2] ?? match[3] ?? '').trim(),
  };
}

function extractScimUserEmail(input: ScimUser): string {
  const primary = input.emails?.find((e) => e.primary)?.value ?? input.emails?.[0]?.value;
  const candidate = (primary ?? input.userName).trim().toLowerCase();
  if (!candidate.includes('@')) {
    throw new ScimHttpError(
      400,
      'SCIM User requires a valid email address in userName or emails',
      'invalidValue',
    );
  }
  return candidate;
}

function extractScimUserName(input: ScimUser, email: string): string {
  if (input.displayName && input.displayName.trim()) {
    return input.displayName.trim();
  }
  if (input.name?.formatted && input.name.formatted.trim()) {
    return input.name.formatted.trim();
  }
  const combined = [input.name?.givenName, input.name?.familyName]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join(' ')
    .trim();
  return combined || email.split('@')[0] || 'User';
}

function coerceBoolean(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'true') return true;
    if (low === 'false') return false;
  }
  return undefined;
}

function extractMemberIds(val: unknown): string[] {
  if (!val) return [];
  const list = Array.isArray(val) ? val : [val];
  const ids: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && isUuidV7(item)) {
      ids.push(item);
    } else if (
      item &&
      typeof item === 'object' &&
      typeof (item as { value?: unknown }).value === 'string'
    ) {
      const id = (item as { value: string }).value;
      if (isUuidV7(id)) {
        ids.push(id);
      }
    }
  }
  return Array.from(new Set(ids));
}

export class ScimService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly authAdapter: AuthAdapter,
    private readonly policyService: SecurityPolicyService,
    private readonly baseUrl: string,
  ) {}

  private scimBaseUrl(): string {
    return `${this.baseUrl.replace(/\/+$/, '')}/scim/v2`;
  }

  // ---------------------------------------------------------------------------
  // SCIM Bearer Token Management (Workspace Admin)
  // ---------------------------------------------------------------------------

  async listTokens(workspaceId: string): Promise<ScimTokenSummary[]> {
    await this.policyService.assertWorkspaceExists(workspaceId);
    const rows = await this.db
      .selectFrom('scim_token')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map(serializeScimToken);
  }

  async createToken(
    workspaceId: string,
    input: CreateScimTokenRequest,
    actorId: string | null = null,
  ): Promise<CreateScimTokenResponse> {
    await this.policyService.assertWorkspaceExists(workspaceId);
    const rawToken = `scim_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenPrefix = rawToken.slice(0, 12);
    const tokenHash = hashScimToken(rawToken);
    const now = new Date();

    const row = await this.db.transaction().execute(async (trx) => {
      const inserted = await trx
        .insertInto('scim_token')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          name: input.name,
          token_prefix: tokenPrefix,
          token_hash: tokenHash,
          created_by: actorId,
          last_used_at: null,
          revoked_at: null,
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim_token.created',
          actor_id: actorId,
          payload: JSON.stringify({ token_id: inserted.id, name: inserted.name }),
        })
        .execute();

      return inserted;
    });

    return {
      token: serializeScimToken(row),
      bearer_token: rawToken,
    };
  }

  async revokeToken(
    workspaceId: string,
    tokenId: string,
    actorId: string | null = null,
  ): Promise<ScimTokenSummary> {
    const updated = await this.db
      .updateTable('scim_token')
      .set({ revoked_at: new Date() })
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', tokenId)
      .returningAll()
      .executeTakeFirst();

    if (!updated) {
      throw new HttpError(404, 'not_found', `SCIM token ${tokenId} not found`);
    }

    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: 'scim_token.revoked',
        actor_id: actorId,
        payload: JSON.stringify({ token_id: tokenId }),
      })
      .execute();

    return serializeScimToken(updated);
  }

  async authenticateBearer(
    authHeader: string | undefined,
  ): Promise<{ workspaceId: string; tokenId: string }> {
    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      throw new ScimHttpError(401, 'Missing or malformed SCIM Bearer token');
    }
    const rawToken = authHeader.slice(7).trim();
    if (!rawToken) {
      throw new ScimHttpError(401, 'Empty SCIM Bearer token');
    }

    const tokenHash = hashScimToken(rawToken);
    const row = await this.db
      .selectFrom('scim_token')
      .select(['id', 'workspace_id', 'token_hash', 'revoked_at'])
      .where('token_hash', '=', tokenHash)
      .executeTakeFirst();

    if (!row || row.revoked_at !== null) {
      throw new ScimHttpError(401, 'Invalid or revoked SCIM Bearer token');
    }

    const actual = Buffer.from(row.token_hash, 'hex');
    const expected = Buffer.from(tokenHash, 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      throw new ScimHttpError(401, 'Invalid SCIM Bearer token');
    }

    await this.db
      .updateTable('scim_token')
      .set({ last_used_at: new Date() })
      .where('id', '=', row.id)
      .execute();

    return { workspaceId: row.workspace_id, tokenId: row.id };
  }

  // ---------------------------------------------------------------------------
  // SCIM 2.0 Discovery Endpoints (RFC 7643)
  // ---------------------------------------------------------------------------

  getServiceProviderConfig(): Record<string, unknown> {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      documentationUri: `${this.baseUrl.replace(/\/+$/, '')}/docs/api`,
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: 'oauthbearertoken',
          name: 'SCIM Bearer Token',
          description: 'Workspace-scoped SCIM 2.0 Bearer token',
          primary: true,
        },
      ],
      meta: {
        resourceType: 'ServiceProviderConfig',
        location: `${this.scimBaseUrl()}/ServiceProviderConfig`,
      },
    };
  }

  getResourceTypes(): Record<string, unknown> {
    return {
      schemas: [SCIM_LIST_RESPONSE_URN],
      totalResults: 2,
      startIndex: 1,
      itemsPerPage: 2,
      Resources: [
        {
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
          id: 'User',
          name: 'User',
          endpoint: '/Users',
          schema: SCIM_USER_SCHEMA_URN,
          meta: {
            resourceType: 'ResourceType',
            location: `${this.scimBaseUrl()}/ResourceTypes/User`,
          },
        },
        {
          schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'],
          id: 'Group',
          name: 'Group',
          endpoint: '/Groups',
          schema: SCIM_GROUP_SCHEMA_URN,
          meta: {
            resourceType: 'ResourceType',
            location: `${this.scimBaseUrl()}/ResourceTypes/Group`,
          },
        },
      ],
    };
  }

  getSchemas(): Record<string, unknown> {
    return {
      schemas: [SCIM_LIST_RESPONSE_URN],
      totalResults: 2,
      startIndex: 1,
      itemsPerPage: 2,
      Resources: [
        { id: SCIM_USER_SCHEMA_URN, name: 'User', description: 'SCIM 2.0 Core User' },
        { id: SCIM_GROUP_SCHEMA_URN, name: 'Group', description: 'SCIM 2.0 Core Group' },
      ],
    };
  }

  // ---------------------------------------------------------------------------
  // SCIM 2.0 /Users CRUD
  // ---------------------------------------------------------------------------

  private async serializeScimUser(workspaceId: string, userId: string): Promise<ScimUser | null> {
    const row = await this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select([
        'u.id as user_id',
        'u.email',
        'u.name',
        'u.created_at as user_created_at',
        'u.updated_at as user_updated_at',
        'wm.status',
        'wm.external_id',
        'wm.updated_at as member_updated_at',
      ])
      .where('wm.workspace_id', '=', workspaceId)
      .where('wm.user_id', '=', userId)
      .executeTakeFirst();

    if (!row) return null;

    const groups = await this.db
      .selectFrom('workspace_group_member as wgm')
      .innerJoin('workspace_group as wg', 'wg.id', 'wgm.group_id')
      .select(['wg.id', 'wg.name'])
      .where('wgm.workspace_id', '=', workspaceId)
      .where('wgm.user_id', '=', userId)
      .execute();

    const parts = row.name.trim().split(/\s+/);
    const givenName = parts[0] ?? row.name;
    const familyName = parts.length > 1 ? parts.slice(1).join(' ') : '';

    return {
      schemas: [SCIM_USER_SCHEMA_URN],
      id: row.user_id,
      ...(row.external_id ? { externalId: row.external_id } : {}),
      userName: row.email,
      displayName: row.name,
      name: {
        formatted: row.name,
        givenName,
        ...(familyName ? { familyName } : {}),
      },
      emails: [{ value: row.email, type: 'work', primary: true }],
      active: row.status === 'active',
      groups: groups.map((g) => ({
        value: g.id,
        display: g.name,
        $ref: `${this.scimBaseUrl()}/Groups/${g.id}`,
      })),
      meta: {
        resourceType: 'User',
        created: toIso(row.user_created_at),
        lastModified: toIso(row.member_updated_at),
        location: `${this.scimBaseUrl()}/Users/${row.user_id}`,
      },
    };
  }

  async listUsers(
    workspaceId: string,
    opts: { filter?: string; startIndex?: number; count?: number } = {},
  ): Promise<Record<string, unknown>> {
    const parsedFilter = parseScimFilter(opts.filter);
    const startIndex = Math.max(1, opts.startIndex ?? 1);
    const count = Math.min(200, Math.max(0, opts.count ?? 100));

    let query = this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select('u.id as user_id')
      .where('wm.workspace_id', '=', workspaceId)
      .where('u.is_bot', '=', false)
      .orderBy('wm.joined_at', 'asc');

    if (parsedFilter) {
      if (parsedFilter.attribute === 'username' || parsedFilter.attribute === 'emails.value') {
        query = query.where('u.email', '=', parsedFilter.value.toLowerCase());
      } else if (parsedFilter.attribute === 'externalid') {
        query = query.where('wm.external_id', '=', parsedFilter.value);
      } else {
        throw new ScimHttpError(
          400,
          `Unsupported SCIM Users filter attribute: ${parsedFilter.attribute}`,
          'invalidFilter',
        );
      }
    }

    const allRows = await query.execute();
    const totalResults = allRows.length;
    const pageRows = allRows.slice(startIndex - 1, startIndex - 1 + count);
    const resources: ScimUser[] = [];
    for (const r of pageRows) {
      const serialized = await this.serializeScimUser(workspaceId, r.user_id);
      if (serialized) resources.push(serialized);
    }

    return {
      schemas: [SCIM_LIST_RESPONSE_URN],
      totalResults,
      startIndex,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  }

  async getUser(workspaceId: string, userId: string): Promise<ScimUser> {
    if (!isUuidV7(userId)) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }
    const user = await this.serializeScimUser(workspaceId, userId);
    if (!user) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }
    return user;
  }

  private async canRevokeGlobalSessionsForUser(
    workspaceId: string,
    userId: string,
    email: string,
  ): Promise<boolean> {
    const ownsVerifiedDomain = await this.policyService.isVerifiedDomainOwnedByWorkspace(
      workspaceId,
      email,
    );
    if (!ownsVerifiedDomain) {
      return false;
    }
    const otherMembership = await this.db
      .selectFrom('workspace_member')
      .select('id')
      .where('user_id', '=', userId)
      .where('workspace_id', '!=', workspaceId)
      .limit(1)
      .executeTakeFirst();
    return !otherMembership;
  }

  async createUser(workspaceId: string, input: ScimUser): Promise<ScimUser> {
    const email = extractScimUserEmail(input);
    const displayName = extractScimUserName(input, email);
    const active = input.active !== false;
    const externalId = input.externalId ?? null;
    const now = new Date();

    // Require verified, exclusively bound domain ownership on this workspace (BUG-031)
    const ownsVerifiedDomain = await this.policyService.isVerifiedDomainOwnedByWorkspace(
      workspaceId,
      email,
    );
    if (!ownsVerifiedDomain) {
      throw new ScimHttpError(
        403,
        'Email domain is not verified and exclusively bound to this workspace for SCIM provisioning',
        'mutability',
      );
    }

    const userId = await this.db.transaction().execute(async (trx) => {
      let user = await trx
        .selectFrom('user')
        .selectAll()
        .where('email', '=', email)
        .executeTakeFirst();

      if (!user) {
        user = await trx
          .insertInto('user')
          .values({
            id: createUuidV7(),
            email,
            email_verified: true,
            name: displayName,
            avatar_url: null,
            is_bot: false,
            created_at: now,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      } else {
        if (user.is_bot) {
          throw new ScimHttpError(403, 'Cannot SCIM-provision bot accounts', 'mutability');
        }
        // Prevent cross-tenant account attachment/mutation of users in other workspaces (BUG-031)
        const otherMembership = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('user_id', '=', user.id)
          .where('workspace_id', '!=', workspaceId)
          .limit(1)
          .executeTakeFirst();
        if (otherMembership) {
          throw new ScimHttpError(
            403,
            'Cannot SCIM-provision an existing user belonging to another workspace',
            'mutability',
          );
        }
      }

      const existingMember = await trx
        .selectFrom('workspace_member')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', user.id)
        .executeTakeFirst();

      if (existingMember) {
        throw new ScimHttpError(
          409,
          `User ${email} is already a member of this workspace`,
          'uniqueness',
        );
      }

      if (externalId) {
        const dupExternal = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('external_id', '=', externalId)
          .executeTakeFirst();
        if (dupExternal) {
          throw new ScimHttpError(
            409,
            `externalId ${externalId} already exists in this workspace`,
            'uniqueness',
          );
        }
      }

      await trx
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: user.id,
          role: 'member',
          status: active ? 'active' : 'suspended',
          scim_managed: true,
          external_id: externalId,
          suspended_at: active ? null : now,
          invited_by: null,
          joined_at: now,
          created_at: now,
          updated_at: now,
        })
        .execute();

      if (active) {
        await autoJoinDefaultTeamspaces(trx, workspaceId, user.id, 'member', now);
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.user_provisioned',
          actor_id: null,
          payload: JSON.stringify({
            user_id: user.id,
            email,
            external_id: externalId,
            active,
          }),
        })
        .execute();

      return user.id;
    });

    if (!active && (await this.canRevokeGlobalSessionsForUser(workspaceId, userId, email))) {
      await this.authAdapter.revokeAllSessionsForUser(userId);
    }

    const result = await this.serializeScimUser(workspaceId, userId);
    if (!result) {
      throw new ScimHttpError(500, 'Failed to load provisioned SCIM user');
    }
    return result;
  }

  async replaceUser(workspaceId: string, userId: string, input: ScimUser): Promise<ScimUser> {
    if (!isUuidV7(userId)) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select([
        'wm.id as member_id',
        'wm.status',
        'wm.external_id',
        'u.email as current_email',
        'u.name as current_name',
      ])
      .where('wm.workspace_id', '=', workspaceId)
      .where('wm.user_id', '=', userId)
      .executeTakeFirst();
    if (!existing) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }

    const requestedEmail = extractScimUserEmail(input);
    const currentEmail = existing.current_email.trim().toLowerCase();
    // Single-workspace SCIM must NEVER mutate a user's global login email (BUG-031)
    if (requestedEmail !== currentEmail) {
      throw new ScimHttpError(
        403,
        "Workspace-scoped SCIM cannot modify a user's global login email address",
        'mutability',
      );
    }

    const displayName = extractScimUserName(input, currentEmail);
    const active = input.active !== false;
    const now = new Date();
    const canMutateGlobal = await this.canRevokeGlobalSessionsForUser(
      workspaceId,
      userId,
      currentEmail,
    );

    await this.db.transaction().execute(async (trx) => {
      if (canMutateGlobal) {
        await trx
          .updateTable('user')
          .set({ name: displayName, updated_at: now })
          .where('id', '=', userId)
          .execute();
      }

      await trx
        .updateTable('workspace_member')
        .set({
          status: active ? 'active' : 'suspended',
          suspended_at: active ? null : now,
          external_id: input.externalId !== undefined ? input.externalId : existing.external_id,
          scim_managed: true,
          updated_at: now,
        })
        .where('id', '=', existing.member_id)
        .execute();

      if (!active && existing.status === 'active') {
        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: workspaceId,
            event_type: 'scim.user_deactivated',
            actor_id: null,
            payload: JSON.stringify({ user_id: userId, email: currentEmail }),
          })
          .execute();
      }
    });

    if (!active && canMutateGlobal) {
      await this.authAdapter.revokeAllSessionsForUser(userId);
    }

    return this.getUser(workspaceId, userId);
  }

  async patchUser(workspaceId: string, userId: string, patch: ScimPatchRequest): Promise<ScimUser> {
    if (!isUuidV7(userId)) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select(['wm.id as member_id', 'wm.status', 'wm.external_id', 'u.email', 'u.name'])
      .where('wm.workspace_id', '=', workspaceId)
      .where('wm.user_id', '=', userId)
      .executeTakeFirst();

    if (!existing) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }

    const currentEmail = existing.email.trim().toLowerCase();
    let requestedEmail = currentEmail;
    let nextName = existing.name;
    let nextActive = existing.status === 'active';
    let nextExternalId = existing.external_id;

    for (const op of patch.Operations) {
      const path = (op.path ?? '').trim().toLowerCase();

      if (!path && op.value && typeof op.value === 'object') {
        const obj = op.value as Record<string, unknown>;
        const activeVal = coerceBoolean(obj['active']);
        if (activeVal !== undefined) nextActive = activeVal;
        if (typeof obj['displayName'] === 'string' && obj['displayName'].trim()) {
          nextName = obj['displayName'].trim();
        }
        if (typeof obj['userName'] === 'string' && obj['userName'].includes('@')) {
          requestedEmail = obj['userName'].trim().toLowerCase();
        }
        if (Array.isArray(obj['emails']) && obj['emails'][0]?.value) {
          requestedEmail = String(obj['emails'][0].value).trim().toLowerCase();
        }
        if (typeof obj['externalId'] === 'string' || obj['externalId'] === null) {
          nextExternalId = obj['externalId'] as string | null;
        }
        if (obj['name'] && typeof obj['name'] === 'object') {
          const n = obj['name'] as Record<string, unknown>;
          const formatted =
            typeof n['formatted'] === 'string'
              ? n['formatted'].trim()
              : [n['givenName'], n['familyName']]
                  .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                  .join(' ')
                  .trim();
          if (formatted) nextName = formatted;
        }
        continue;
      }

      if (path === 'active') {
        const activeVal = coerceBoolean(op.value);
        if (activeVal !== undefined) nextActive = activeVal;
      } else if (path === 'displayname' || path === 'name.formatted') {
        if (typeof op.value === 'string' && op.value.trim()) {
          nextName = op.value.trim();
        }
      } else if (path === 'username' || path.startsWith('emails')) {
        if (typeof op.value === 'string' && op.value.includes('@')) {
          requestedEmail = op.value.trim().toLowerCase();
        } else if (Array.isArray(op.value) && op.value[0]?.value) {
          requestedEmail = String(op.value[0].value).trim().toLowerCase();
        }
      } else if (path === 'externalid') {
        nextExternalId = typeof op.value === 'string' ? op.value : null;
      }
    }

    // Single-workspace SCIM must NEVER mutate a user's global login email (BUG-031)
    if (requestedEmail !== currentEmail) {
      throw new ScimHttpError(
        403,
        "Workspace-scoped SCIM cannot modify a user's global login email address",
        'mutability',
      );
    }

    const now = new Date();
    const becameSuspended = existing.status === 'active' && !nextActive;
    const canMutateGlobal = await this.canRevokeGlobalSessionsForUser(
      workspaceId,
      userId,
      currentEmail,
    );

    await this.db.transaction().execute(async (trx) => {
      if (canMutateGlobal && nextName !== existing.name) {
        await trx
          .updateTable('user')
          .set({ name: nextName, updated_at: now })
          .where('id', '=', userId)
          .execute();
      }

      await trx
        .updateTable('workspace_member')
        .set({
          status: nextActive ? 'active' : 'suspended',
          suspended_at: nextActive ? null : now,
          external_id: nextExternalId,
          scim_managed: true,
          updated_at: now,
        })
        .where('id', '=', existing.member_id)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: becameSuspended ? 'scim.user_deactivated' : 'scim.user_updated',
          actor_id: null,
          payload: JSON.stringify({
            user_id: userId,
            email: currentEmail,
            active: nextActive,
          }),
        })
        .execute();
    });

    if (!nextActive && canMutateGlobal) {
      await this.authAdapter.revokeAllSessionsForUser(userId);
    }

    return this.getUser(workspaceId, userId);
  }

  async deleteUser(workspaceId: string, userId: string): Promise<void> {
    if (!isUuidV7(userId)) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select(['wm.id', 'u.email'])
      .where('wm.workspace_id', '=', workspaceId)
      .where('wm.user_id', '=', userId)
      .executeTakeFirst();

    if (!existing) {
      throw new ScimHttpError(404, `User ${userId} not found`);
    }

    const canRevokeGlobal = await this.canRevokeGlobalSessionsForUser(
      workspaceId,
      userId,
      existing.email,
    );

    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('workspace_group_member')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .execute();

      await trx
        .deleteFrom('teamspace_member')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .execute();

      await trx.deleteFrom('workspace_member').where('id', '=', existing.id).execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.user_deactivated',
          actor_id: null,
          payload: JSON.stringify({ user_id: userId, deleted_from_workspace: true }),
        })
        .execute();
    });

    if (canRevokeGlobal) {
      await this.authAdapter.revokeAllSessionsForUser(userId);
    }
  }

  // ---------------------------------------------------------------------------
  // SCIM 2.0 /Groups CRUD (Syncs Workspace Permission Groups)
  // ---------------------------------------------------------------------------

  private async serializeScimGroup(
    workspaceId: string,
    groupId: string,
  ): Promise<ScimGroup | null> {
    const group = await this.db
      .selectFrom('workspace_group')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', groupId)
      .executeTakeFirst();

    if (!group) return null;

    const members = await this.db
      .selectFrom('workspace_group_member as wgm')
      .innerJoin('user as u', 'u.id', 'wgm.user_id')
      .select(['u.id', 'u.name'])
      .where('wgm.workspace_id', '=', workspaceId)
      .where('wgm.group_id', '=', groupId)
      .orderBy('wgm.created_at', 'asc')
      .execute();

    return {
      schemas: [SCIM_GROUP_SCHEMA_URN],
      id: group.id,
      ...(group.external_id ? { externalId: group.external_id } : {}),
      displayName: group.name,
      members: members.map((m) => ({
        value: m.id,
        display: m.name,
        $ref: `${this.scimBaseUrl()}/Users/${m.id}`,
      })),
      meta: {
        resourceType: 'Group',
        created: toIso(group.created_at),
        lastModified: toIso(group.updated_at),
        location: `${this.scimBaseUrl()}/Groups/${group.id}`,
      },
    };
  }

  async listGroups(
    workspaceId: string,
    opts: { filter?: string; startIndex?: number; count?: number } = {},
  ): Promise<Record<string, unknown>> {
    const parsedFilter = parseScimFilter(opts.filter);
    const startIndex = Math.max(1, opts.startIndex ?? 1);
    const count = Math.min(200, Math.max(0, opts.count ?? 100));

    let query = this.db
      .selectFrom('workspace_group')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .orderBy('created_at', 'asc');

    if (parsedFilter) {
      if (parsedFilter.attribute === 'displayname') {
        query = query.where('name', '=', parsedFilter.value);
      } else if (parsedFilter.attribute === 'externalid') {
        query = query.where('external_id', '=', parsedFilter.value);
      } else {
        throw new ScimHttpError(
          400,
          `Unsupported SCIM Groups filter attribute: ${parsedFilter.attribute}`,
          'invalidFilter',
        );
      }
    }

    const allRows = await query.execute();
    const totalResults = allRows.length;
    const pageRows = allRows.slice(startIndex - 1, startIndex - 1 + count);
    const resources: ScimGroup[] = [];
    for (const r of pageRows) {
      const serialized = await this.serializeScimGroup(workspaceId, r.id);
      if (serialized) resources.push(serialized);
    }

    return {
      schemas: [SCIM_LIST_RESPONSE_URN],
      totalResults,
      startIndex,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  }

  async getGroup(workspaceId: string, groupId: string): Promise<ScimGroup> {
    if (!isUuidV7(groupId)) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }
    const group = await this.serializeScimGroup(workspaceId, groupId);
    if (!group) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }
    return group;
  }

  async createGroup(workspaceId: string, input: ScimGroup): Promise<ScimGroup> {
    const now = new Date();
    const memberIds = extractMemberIds(input.members ?? []);
    const groupId = createUuidV7();

    await this.db.transaction().execute(async (trx) => {
      const dupName = await trx
        .selectFrom('workspace_group')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('name', '=', input.displayName)
        .executeTakeFirst();
      if (dupName) {
        throw new ScimHttpError(
          409,
          `Group "${input.displayName}" already exists in this workspace`,
          'uniqueness',
        );
      }

      if (input.externalId) {
        const dupExt = await trx
          .selectFrom('workspace_group')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('external_id', '=', input.externalId)
          .executeTakeFirst();
        if (dupExt) {
          throw new ScimHttpError(
            409,
            `Group externalId "${input.externalId}" already exists`,
            'uniqueness',
          );
        }
      }

      await trx
        .insertInto('workspace_group')
        .values({
          id: groupId,
          workspace_id: workspaceId,
          name: input.displayName,
          description: '',
          icon: '👥',
          external_id: input.externalId ?? null,
          scim_managed: true,
          created_by: null,
          created_at: now,
          updated_at: now,
        })
        .execute();

      for (const uid of memberIds) {
        const isMember = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', uid)
          .executeTakeFirst();
        if (isMember) {
          await trx
            .insertInto('workspace_group_member')
            .values({
              workspace_id: workspaceId,
              group_id: groupId,
              user_id: uid,
              added_by: null,
              created_at: now,
            })
            .onConflict((oc) => oc.columns(['workspace_id', 'group_id', 'user_id']).doNothing())
            .execute();
        }
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.group_synced',
          actor_id: null,
          payload: JSON.stringify({
            group_id: groupId,
            name: input.displayName,
            member_count: memberIds.length,
          }),
        })
        .execute();
    });

    return this.getGroup(workspaceId, groupId);
  }

  async replaceGroup(workspaceId: string, groupId: string, input: ScimGroup): Promise<ScimGroup> {
    if (!isUuidV7(groupId)) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_group')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', groupId)
      .executeTakeFirst();
    if (!existing) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }

    const now = new Date();
    const memberIds = extractMemberIds(input.members ?? []);

    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('workspace_group')
        .set({
          name: input.displayName,
          external_id: input.externalId !== undefined ? input.externalId : existing.external_id,
          scim_managed: true,
          updated_at: now,
        })
        .where('id', '=', groupId)
        .execute();

      await trx
        .deleteFrom('workspace_group_member')
        .where('workspace_id', '=', workspaceId)
        .where('group_id', '=', groupId)
        .execute();

      for (const uid of memberIds) {
        const isMember = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', uid)
          .executeTakeFirst();
        if (isMember) {
          await trx
            .insertInto('workspace_group_member')
            .values({
              workspace_id: workspaceId,
              group_id: groupId,
              user_id: uid,
              added_by: null,
              created_at: now,
            })
            .onConflict((oc) => oc.columns(['workspace_id', 'group_id', 'user_id']).doNothing())
            .execute();
        }
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.group_synced',
          actor_id: null,
          payload: JSON.stringify({ group_id: groupId, name: input.displayName }),
        })
        .execute();
    });

    return this.getGroup(workspaceId, groupId);
  }

  async patchGroup(
    workspaceId: string,
    groupId: string,
    patch: ScimPatchRequest,
  ): Promise<ScimGroup> {
    if (!isUuidV7(groupId)) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_group')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', groupId)
      .executeTakeFirst();
    if (!existing) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }

    const now = new Date();
    await this.db.transaction().execute(async (trx) => {
      let nextName = existing.name;
      let nextExternalId = existing.external_id;

      for (const op of patch.Operations) {
        const rawPath = (op.path ?? '').trim();
        const lowPath = rawPath.toLowerCase();

        // Handle members[value eq "<uuid>"] filter path
        const memberFilterMatch = /^members\[value\s+eq\s+(?:"([^"]+)"|'([^']+)')\]$/i.exec(
          rawPath,
        );
        if (memberFilterMatch) {
          const targetUserId = memberFilterMatch[1] ?? memberFilterMatch[2] ?? '';
          if (op.op === 'remove' && isUuidV7(targetUserId)) {
            await trx
              .deleteFrom('workspace_group_member')
              .where('workspace_id', '=', workspaceId)
              .where('group_id', '=', groupId)
              .where('user_id', '=', targetUserId)
              .execute();
          }
          continue;
        }

        if (!lowPath && op.value && typeof op.value === 'object') {
          const obj = op.value as Record<string, unknown>;
          if (typeof obj['displayName'] === 'string' && obj['displayName'].trim()) {
            nextName = obj['displayName'].trim();
          }
          if (typeof obj['externalId'] === 'string' || obj['externalId'] === null) {
            nextExternalId = obj['externalId'] as string | null;
          }
          if (Array.isArray(obj['members'])) {
            const ids = extractMemberIds(obj['members']);
            if (op.op === 'replace') {
              await trx
                .deleteFrom('workspace_group_member')
                .where('workspace_id', '=', workspaceId)
                .where('group_id', '=', groupId)
                .execute();
            }
            for (const uid of ids) {
              const isMember = await trx
                .selectFrom('workspace_member')
                .select('id')
                .where('workspace_id', '=', workspaceId)
                .where('user_id', '=', uid)
                .executeTakeFirst();
              if (isMember) {
                await trx
                  .insertInto('workspace_group_member')
                  .values({
                    workspace_id: workspaceId,
                    group_id: groupId,
                    user_id: uid,
                    added_by: null,
                    created_at: now,
                  })
                  .onConflict((oc) =>
                    oc.columns(['workspace_id', 'group_id', 'user_id']).doNothing(),
                  )
                  .execute();
              }
            }
          }
          continue;
        }

        if (lowPath === 'displayname' && typeof op.value === 'string' && op.value.trim()) {
          nextName = op.value.trim();
        } else if (lowPath === 'externalid') {
          nextExternalId = typeof op.value === 'string' ? op.value : null;
        } else if (lowPath === 'members') {
          const ids = extractMemberIds(op.value);
          if (op.op === 'replace') {
            await trx
              .deleteFrom('workspace_group_member')
              .where('workspace_id', '=', workspaceId)
              .where('group_id', '=', groupId)
              .execute();
          }
          if (op.op === 'add' || op.op === 'replace') {
            for (const uid of ids) {
              const isMember = await trx
                .selectFrom('workspace_member')
                .select('id')
                .where('workspace_id', '=', workspaceId)
                .where('user_id', '=', uid)
                .executeTakeFirst();
              if (isMember) {
                await trx
                  .insertInto('workspace_group_member')
                  .values({
                    workspace_id: workspaceId,
                    group_id: groupId,
                    user_id: uid,
                    added_by: null,
                    created_at: now,
                  })
                  .onConflict((oc) =>
                    oc.columns(['workspace_id', 'group_id', 'user_id']).doNothing(),
                  )
                  .execute();
              }
            }
          } else if (op.op === 'remove') {
            if (ids.length === 0) {
              await trx
                .deleteFrom('workspace_group_member')
                .where('workspace_id', '=', workspaceId)
                .where('group_id', '=', groupId)
                .execute();
            } else {
              await trx
                .deleteFrom('workspace_group_member')
                .where('workspace_id', '=', workspaceId)
                .where('group_id', '=', groupId)
                .where('user_id', 'in', ids)
                .execute();
            }
          }
        }
      }

      await trx
        .updateTable('workspace_group')
        .set({
          name: nextName,
          external_id: nextExternalId,
          scim_managed: true,
          updated_at: now,
        })
        .where('id', '=', groupId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.group_synced',
          actor_id: null,
          payload: JSON.stringify({ group_id: groupId, name: nextName }),
        })
        .execute();
    });

    return this.getGroup(workspaceId, groupId);
  }

  async deleteGroup(workspaceId: string, groupId: string): Promise<void> {
    if (!isUuidV7(groupId)) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }
    const existing = await this.db
      .selectFrom('workspace_group')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', groupId)
      .executeTakeFirst();
    if (!existing) {
      throw new ScimHttpError(404, `Group ${groupId} not found`);
    }

    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('permission_rule')
        .where('workspace_id', '=', workspaceId)
        .where('subject_type', '=', 'group')
        .where('subject_id', '=', groupId)
        .execute();

      await trx
        .deleteFrom('workspace_group_member')
        .where('workspace_id', '=', workspaceId)
        .where('group_id', '=', groupId)
        .execute();

      await trx
        .deleteFrom('workspace_group')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', groupId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'scim.group_deleted',
          actor_id: null,
          payload: JSON.stringify({ group_id: groupId }),
        })
        .execute();
    });
  }
}
