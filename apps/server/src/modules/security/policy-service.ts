import crypto from 'node:crypto';
import {
  AllowedEmailDomainSchema,
  TeamspaceSecurityPolicySchema,
  createUuidV7,
  type AllowedEmailDomain,
  type BootstrapStatusResponse,
  type EffectiveSecurityPolicy,
  type InstanceBootstrapRequest,
  type InstanceBootstrapResponse,
  type SecurityPolicySource,
  type SecurityToggleKey,
  type TeamspaceSecurityPolicy,
  type UpdateWorkspaceSecurityPolicyRequest,
  type WorkspaceBootstrapAdminResponse,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database, WorkspaceSecurityPolicyRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { AuthAdapter } from '../identity/auth-adapter.js';
import { autoJoinDefaultTeamspaces } from '../teamspaces/default-join.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function parseAllowedEmailDomains(raw: unknown): AllowedEmailDomain[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: AllowedEmailDomain[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const parsed = AllowedEmailDomainSchema.safeParse(item);
    if (parsed.success && !seen.has(parsed.data.domain)) {
      seen.add(parsed.data.domain);
      result.push(parsed.data);
    }
  }
  return result;
}

export function parseTeamspaceSecurityPolicy(raw: unknown): TeamspaceSecurityPolicy {
  const parsed = TeamspaceSecurityPolicySchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

function serializePolicy(row: WorkspaceSecurityPolicyRow): WorkspaceSecurityPolicy {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    enforce_sso: row.enforce_sso,
    owner_break_glass_enabled: row.owner_break_glass_enabled,
    allowed_email_domains: parseAllowedEmailDomains(row.allowed_email_domains),
    disable_public_page_sharing: row.disable_public_page_sharing,
    disable_guest_invites: row.disable_guest_invites,
    disable_export: row.disable_export,
    disable_duplicate_to_other_workspaces: row.disable_duplicate_to_other_workspaces,
    updated_by: row.updated_by,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function defaultPolicy(workspaceId: string): WorkspaceSecurityPolicy {
  const now = new Date().toISOString();
  return {
    id: workspaceId,
    workspace_id: workspaceId,
    enforce_sso: false,
    owner_break_glass_enabled: true,
    allowed_email_domains: [],
    disable_public_page_sharing: false,
    disable_guest_invites: false,
    disable_export: false,
    disable_duplicate_to_other_workspaces: false,
    updated_by: null,
    created_at: now,
    updated_at: now,
  };
}

export interface SecurityPolicyServiceOptions {
  bootstrapToken?: string;
}

function slugifyWorkspaceName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64);
  return base.length > 0 ? base : 'workspace';
}

export class SecurityPolicyService {
  private readonly bootstrapToken: string | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    options: SecurityPolicyServiceOptions = {},
  ) {
    this.bootstrapToken = options.bootstrapToken?.trim() || undefined;
  }

  private assertBootstrapTokenValid(providedToken?: string): void {
    if (!this.bootstrapToken) {
      return;
    }
    const candidate = providedToken?.trim() ?? '';
    const expectedBuf = Buffer.from(this.bootstrapToken, 'utf8');
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      candidateBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(candidateBuf, expectedBuf)
    ) {
      throw new HttpError(403, 'forbidden', 'Invalid or missing bootstrap token', {
        reason: 'invalid_bootstrap_token',
      });
    }
  }

  async assertWorkspaceExists(workspaceId: string): Promise<void> {
    const ws = await this.db
      .selectFrom('workspace')
      .select('id')
      .where('id', '=', workspaceId)
      .executeTakeFirst();
    if (!ws) {
      throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
    }
  }

  /**
   * Enforces workspace admin authorization (`workspace_owner` or `membership_admin`).
   * Fail-closed: zero-member workspaces are NEVER granted silent admin access —
   * they must complete the explicit one-time First-Admin Bootstrap flow.
   */
  async assertWorkspaceAdmin(workspaceId: string, actorId: string | null): Promise<void> {
    await this.assertWorkspaceExists(workspaceId);

    if (!actorId) {
      throw new HttpError(403, 'forbidden', 'Workspace administrator privileges required');
    }

    const member = await this.db
      .selectFrom('workspace_member')
      .select(['role', 'status'])
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', actorId)
      .executeTakeFirst();

    if (
      !member ||
      member.status !== 'active' ||
      (member.role !== 'workspace_owner' && member.role !== 'membership_admin')
    ) {
      throw new HttpError(403, 'forbidden', 'Workspace administrator privileges required');
    }
  }

  /**
   * Returns whether this Yesson instance has already completed First-Admin Bootstrap
   * (at least one active `workspace_owner` exists).
   */
  async getBootstrapStatus(): Promise<BootstrapStatusResponse> {
    const anyOwner = await this.db
      .selectFrom('workspace_member')
      .select('id')
      .where('role', '=', 'workspace_owner')
      .where('status', '=', 'active')
      .limit(1)
      .executeTakeFirst();

    const bootstrapped = Boolean(anyOwner);
    return {
      bootstrapped,
      needs_bootstrap: !bootstrapped,
      bootstrap_token_required: Boolean(this.bootstrapToken),
    };
  }

  /**
   * Explicit one-time Instance First-Admin Bootstrap (`P-M13-01` / `P-M13-03`).
   * Atomically creates the initial owner account, initial workspace, and `workspace_owner`
   * membership when zero active owners exist, then permanently locks with HTTP 409.
   */
  async bootstrapFirstInstanceAdmin(
    input: InstanceBootstrapRequest,
    authAdapter: AuthAdapter,
  ): Promise<{ response: InstanceBootstrapResponse; setCookieHeaders: string[] }> {
    this.assertBootstrapTokenValid(input.bootstrap_token);

    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('yesson:instance-bootstrap'))`.execute(trx);

      const existingOwner = await trx
        .selectFrom('workspace_member')
        .select('id')
        .where('role', '=', 'workspace_owner')
        .where('status', '=', 'active')
        .limit(1)
        .executeTakeFirst();

      if (existingOwner) {
        throw new HttpError(
          409,
          'conflict',
          'Instance has already been bootstrapped; first-admin bootstrap is permanently locked',
          { reason: 'already_bootstrapped' },
        );
      }

      const authResult = await authAdapter.signUpEmail({
        email: input.email,
        password: input.password,
        name: input.name,
      });

      const workspaceId = createUuidV7();
      const baseSlug = input.workspace_slug ?? slugifyWorkspaceName(input.workspace_name);
      const slugTaken = await trx
        .selectFrom('workspace')
        .select('id')
        .where('slug', '=', baseSlug)
        .executeTakeFirst();
      const slug = slugTaken ? `${baseSlug}-${workspaceId.slice(-6)}` : baseSlug;
      const now = new Date();

      const wsRow = await trx
        .insertInto('workspace')
        .values({
          id: workspaceId,
          slug,
          name: input.workspace_name.trim(),
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      const memberRow = await trx
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: wsRow.id,
          user_id: authResult.user.id,
          role: 'workspace_owner',
          status: 'active',
          scim_managed: false,
          external_id: null,
          suspended_at: null,
          invited_by: authResult.user.id,
          joined_at: now,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await autoJoinDefaultTeamspaces(trx, wsRow.id, authResult.user.id, 'workspace_owner', now);

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: wsRow.id,
          event_type: 'instance.first_admin_bootstrapped',
          actor_id: authResult.user.id,
          payload: JSON.stringify({
            workspace_id: wsRow.id,
            user_id: authResult.user.id,
            email: authResult.user.email,
          }),
        })
        .execute();

      return {
        response: {
          user: authResult.user,
          session: authResult.session,
          workspace: {
            id: wsRow.id,
            slug: wsRow.slug,
            name: wsRow.name,
            created_at: toIso(wsRow.created_at),
            updated_at: toIso(wsRow.updated_at),
          },
          member: {
            id: memberRow.id,
            workspace_id: memberRow.workspace_id,
            user_id: memberRow.user_id,
            role: memberRow.role,
            status: memberRow.status ?? 'active',
            scim_managed: Boolean(memberRow.scim_managed),
            external_id: memberRow.external_id ?? null,
            invited_by: memberRow.invited_by,
            joined_at: toIso(memberRow.joined_at),
            created_at: toIso(memberRow.created_at),
            updated_at: toIso(memberRow.updated_at),
          },
        },
        setCookieHeaders: authResult.setCookieHeaders,
      };
    });
  }

  /**
   * Explicit one-time Workspace First-Admin Bootstrap replacing the silent 0-member
   * `assertWorkspaceAdmin` bypass. Atomically assigns the authenticated caller as
   * `workspace_owner` ONLY if the workspace has zero `workspace_member` rows, then
   * permanently locks with HTTP 409.
   */
  async bootstrapWorkspaceFirstAdmin(
    workspaceId: string,
    actorId: string,
    bootstrapToken?: string,
  ): Promise<WorkspaceBootstrapAdminResponse> {
    this.assertBootstrapTokenValid(bootstrapToken);

    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`yesson:ws-bootstrap:${workspaceId}`}))`.execute(
        trx,
      );

      const ws = await trx
        .selectFrom('workspace')
        .select('id')
        .where('id', '=', workspaceId)
        .executeTakeFirst();
      if (!ws) {
        throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
      }

      const anyMember = await trx
        .selectFrom('workspace_member')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .limit(1)
        .executeTakeFirst();

      if (anyMember) {
        throw new HttpError(
          409,
          'conflict',
          'Workspace already has members; first-admin bootstrap is permanently locked',
          { reason: 'workspace_already_bootstrapped' },
        );
      }

      const now = new Date();
      await trx
        .insertInto('workspace_member')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: actorId,
          role: 'workspace_owner',
          status: 'active',
          scim_managed: false,
          external_id: null,
          suspended_at: null,
          invited_by: actorId,
          joined_at: now,
          created_at: now,
          updated_at: now,
        })
        .execute();

      await autoJoinDefaultTeamspaces(trx, workspaceId, actorId, 'workspace_owner', now);

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'workspace.first_admin_bootstrapped',
          actor_id: actorId,
          payload: JSON.stringify({
            workspace_id: workspaceId,
            user_id: actorId,
          }),
        })
        .execute();

      return {
        workspace_id: workspaceId,
        user_id: actorId,
        role: 'workspace_owner',
        bootstrapped_at: now.toISOString(),
      };
    });
  }

  async getPolicy(workspaceId: string): Promise<WorkspaceSecurityPolicy> {
    await this.assertWorkspaceExists(workspaceId);
    const row = await this.db
      .selectFrom('workspace_security_policy')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();
    return row ? serializePolicy(row) : defaultPolicy(workspaceId);
  }

  async updatePolicy(
    workspaceId: string,
    input: UpdateWorkspaceSecurityPolicyRequest,
    actorId: string | null = null,
  ): Promise<WorkspaceSecurityPolicy> {
    await this.assertWorkspaceExists(workspaceId);

    if (input.enforce_sso === true) {
      const enabledProvider = await this.db
        .selectFrom('sso_provider')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('enabled', '=', true)
        .limit(1)
        .executeTakeFirst();

      if (!enabledProvider) {
        throw new HttpError(
          400,
          'validation_error',
          'Cannot enforce SSO without at least one enabled SAML 2.0 or OIDC provider',
          { reason: 'no_enabled_sso_provider' },
        );
      }
    }

    const existing = await this.db
      .selectFrom('workspace_security_policy')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    const now = new Date();
    const nextDomains =
      input.allowed_email_domains !== undefined
        ? parseAllowedEmailDomains(input.allowed_email_domains)
        : existing
          ? parseAllowedEmailDomains(existing.allowed_email_domains)
          : [];

    const nextValues = {
      enforce_sso: input.enforce_sso ?? existing?.enforce_sso ?? false,
      owner_break_glass_enabled:
        input.owner_break_glass_enabled ?? existing?.owner_break_glass_enabled ?? true,
      allowed_email_domains: JSON.stringify(nextDomains),
      disable_public_page_sharing:
        input.disable_public_page_sharing ?? existing?.disable_public_page_sharing ?? false,
      disable_guest_invites:
        input.disable_guest_invites ?? existing?.disable_guest_invites ?? false,
      disable_export: input.disable_export ?? existing?.disable_export ?? false,
      disable_duplicate_to_other_workspaces:
        input.disable_duplicate_to_other_workspaces ??
        existing?.disable_duplicate_to_other_workspaces ??
        false,
      updated_by: actorId ?? input.actor_id ?? null,
      updated_at: now,
    };

    const saved = await this.db.transaction().execute(async (trx) => {
      const row = existing
        ? await trx
            .updateTable('workspace_security_policy')
            .set(nextValues)
            .where('workspace_id', '=', workspaceId)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto('workspace_security_policy')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              ...nextValues,
              created_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'workspace_security_policy.updated',
          actor_id: actorId ?? input.actor_id ?? null,
          payload: JSON.stringify({
            enforce_sso: row.enforce_sso,
            owner_break_glass_enabled: row.owner_break_glass_enabled,
            disable_public_page_sharing: row.disable_public_page_sharing,
            disable_guest_invites: row.disable_guest_invites,
            disable_export: row.disable_export,
            disable_duplicate_to_other_workspaces: row.disable_duplicate_to_other_workspaces,
            allowed_domain_count: nextDomains.length,
          }),
        })
        .execute();

      return row;
    });

    return serializePolicy(saved);
  }

  /**
   * Resolves effective workspace + teamspace security policy using hard-floor OR precedence:
   * `effective[flag] = Boolean(workspace[flag]) || Boolean(teamspace?.[flag])`.
   * Teamspaces can tighten restrictions, never weaken a workspace-wide lock.
   */
  async resolveEffectivePolicy(
    workspaceId: string,
    teamspaceId: string | null = null,
  ): Promise<EffectiveSecurityPolicy> {
    const wsPolicy = await this.getPolicy(workspaceId);
    let tsPolicy: TeamspaceSecurityPolicy = {};

    if (teamspaceId) {
      const ts = await this.db
        .selectFrom('teamspace')
        .select('security_policy')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', teamspaceId)
        .executeTakeFirst();
      if (ts) {
        tsPolicy = parseTeamspaceSecurityPolicy(ts.security_policy);
      }
    }

    const resolveFlag = (
      key: SecurityToggleKey,
    ): { enabled: boolean; source: SecurityPolicySource } => {
      if (wsPolicy[key]) {
        return { enabled: true, source: 'workspace' };
      }
      if (tsPolicy[key] === true) {
        return { enabled: true, source: 'teamspace' };
      }
      return { enabled: false, source: 'default' };
    };

    const pub = resolveFlag('disable_public_page_sharing');
    const guest = resolveFlag('disable_guest_invites');
    const exp = resolveFlag('disable_export');
    const dup = resolveFlag('disable_duplicate_to_other_workspaces');

    return {
      workspace_id: workspaceId,
      teamspace_id: teamspaceId,
      enforce_sso: wsPolicy.enforce_sso,
      owner_break_glass_enabled: wsPolicy.owner_break_glass_enabled,
      disable_public_page_sharing: pub.enabled,
      disable_guest_invites: guest.enabled,
      disable_export: exp.enabled,
      disable_duplicate_to_other_workspaces: dup.enabled,
      sources: {
        disable_public_page_sharing: pub.source,
        disable_guest_invites: guest.source,
        disable_export: exp.source,
        disable_duplicate_to_other_workspaces: dup.source,
      },
    };
  }

  async resolveEffectivePolicyForBlock(
    workspaceId: string,
    blockId: string | null,
  ): Promise<EffectiveSecurityPolicy> {
    let teamspaceId: string | null = null;
    if (blockId) {
      const block = await this.db
        .selectFrom('block')
        .select('teamspace_id')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .executeTakeFirst();
      teamspaceId = block?.teamspace_id ?? null;
    }
    return this.resolveEffectivePolicy(workspaceId, teamspaceId);
  }

  private throwToggleForbidden(
    toggle: SecurityToggleKey,
    source: SecurityPolicySource,
    label: string,
  ): never {
    const scopeLabel = source === 'teamspace' ? 'teamspace' : 'workspace';
    throw new HttpError(403, 'forbidden', `${label} is disabled by ${scopeLabel} security policy`, {
      reason: source === 'teamspace' ? 'teamspace_policy' : 'workspace_policy',
      toggle,
    });
  }

  async assertPublicSharingAllowed(workspaceId: string, blockId: string | null): Promise<void> {
    const eff = await this.resolveEffectivePolicyForBlock(workspaceId, blockId);
    if (eff.disable_public_page_sharing) {
      this.throwToggleForbidden(
        'disable_public_page_sharing',
        eff.sources.disable_public_page_sharing,
        'Public page sharing',
      );
    }
  }

  async assertGuestInvitesAllowed(workspaceId: string, blockId: string | null): Promise<void> {
    const eff = await this.resolveEffectivePolicyForBlock(workspaceId, blockId);
    if (eff.disable_guest_invites) {
      this.throwToggleForbidden(
        'disable_guest_invites',
        eff.sources.disable_guest_invites,
        'Guest invites',
      );
    }
  }

  async assertExportAllowed(workspaceId: string, blockId: string | null): Promise<void> {
    const eff = await this.resolveEffectivePolicyForBlock(workspaceId, blockId);
    if (eff.disable_export) {
      this.throwToggleForbidden('disable_export', eff.sources.disable_export, 'Export');
    }
  }

  async assertCrossWorkspaceDuplicateAllowed(
    sourceWorkspaceId: string,
    blockId: string | null,
  ): Promise<void> {
    const eff = await this.resolveEffectivePolicyForBlock(sourceWorkspaceId, blockId);
    if (eff.disable_duplicate_to_other_workspaces) {
      this.throwToggleForbidden(
        'disable_duplicate_to_other_workspaces',
        eff.sources.disable_duplicate_to_other_workspaces,
        'Duplicating pages to other workspaces',
      );
    }
  }

  /**
   * Enforces "Enforce SSO" on email/password sign-in, with Owner break-glass recovery.
   */
  async assertEmailPasswordSignInAllowed(
    email: string,
    opts: { workspaceId?: string; breakGlass?: boolean } = {},
  ): Promise<{ breakGlassUsed: boolean }> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.db
      .selectFrom('user')
      .select(['id', 'email'])
      .where('email', '=', normalizedEmail)
      .executeTakeFirst();

    if (!user) {
      return { breakGlassUsed: false };
    }

    let query = this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('workspace_security_policy as wsp', 'wsp.workspace_id', 'wm.workspace_id')
      .select([
        'wm.workspace_id',
        'wm.role',
        'wm.status',
        'wsp.enforce_sso',
        'wsp.owner_break_glass_enabled',
      ])
      .where('wm.user_id', '=', user.id)
      .where('wm.status', '=', 'active')
      .where('wsp.enforce_sso', '=', true);

    if (opts.workspaceId) {
      query = query.where('wm.workspace_id', '=', opts.workspaceId);
    }

    const enforcedRows = await query.execute();
    if (enforcedRows.length === 0) {
      return { breakGlassUsed: false };
    }

    const canBreakGlass = enforcedRows.every(
      (row) => row.role === 'workspace_owner' && row.owner_break_glass_enabled,
    );

    if (canBreakGlass && opts.breakGlass === true) {
      for (const row of enforcedRows) {
        await this.db
          .insertInto('event_outbox')
          .values({
            workspace_id: row.workspace_id,
            event_type: 'sso.break_glass_login',
            actor_id: user.id,
            payload: JSON.stringify({
              user_id: user.id,
              email: user.email,
              workspace_id: row.workspace_id,
            }),
          })
          .execute();
      }
      return { breakGlassUsed: true };
    }

    throw new HttpError(
      403,
      'forbidden',
      'Single Sign-On (SSO) is enforced for this workspace. Sign in via your identity provider.',
      {
        reason: 'sso_required',
        owner_break_glass_available: canBreakGlass,
      },
    );
  }

  /**
   * Auto-joins a user into any workspace whose allowed email domains match the user's
   * email domain with `auto_join: true`, plus default open teamspaces.
   */
  async applyDomainAutoJoin(userId: string, email: string): Promise<string[]> {
    const normalized = email.trim().toLowerCase();
    const atIndex = normalized.lastIndexOf('@');
    if (atIndex === -1) {
      return [];
    }
    const domain = normalized.slice(atIndex + 1);
    if (!domain) {
      return [];
    }

    const policies = await this.db
      .selectFrom('workspace_security_policy')
      .select(['workspace_id', 'allowed_email_domains'])
      .execute();

    const joinedWorkspaces: string[] = [];

    for (const policy of policies) {
      const domains = parseAllowedEmailDomains(policy.allowed_email_domains);
      const match = domains.find((d) => d.domain === domain && d.auto_join && d.verified);
      if (!match) {
        continue;
      }

      const existing = await this.db
        .selectFrom('workspace_member')
        .select(['id', 'status'])
        .where('workspace_id', '=', policy.workspace_id)
        .where('user_id', '=', userId)
        .executeTakeFirst();

      if (existing) {
        continue;
      }

      const now = new Date();
      await this.db.transaction().execute(async (trx) => {
        await trx
          .insertInto('workspace_member')
          .values({
            id: createUuidV7(),
            workspace_id: policy.workspace_id,
            user_id: userId,
            role: match.default_role,
            status: 'active',
            scim_managed: false,
            external_id: null,
            suspended_at: null,
            invited_by: null,
            joined_at: now,
            created_at: now,
            updated_at: now,
          })
          .onConflict((oc) => oc.columns(['workspace_id', 'user_id']).doNothing())
          .execute();

        await autoJoinDefaultTeamspaces(trx, policy.workspace_id, userId, match.default_role, now);

        await trx
          .insertInto('event_outbox')
          .values({
            workspace_id: policy.workspace_id,
            event_type: 'domain.auto_joined',
            actor_id: userId,
            payload: JSON.stringify({
              user_id: userId,
              email: normalized,
              domain,
              role: match.default_role,
            }),
          })
          .execute();
      });

      joinedWorkspaces.push(policy.workspace_id);
    }

    return joinedWorkspaces;
  }

  /**
   * Returns read-time public_link suppression metadata for `IdentityService.resolveActorContext`.
   */
  async getPublicLinkSuppression(workspaceId: string): Promise<{
    disablePublicLinkWorkspace: boolean;
    disabledPublicLinkTeamspaceIds: string[];
  }> {
    const [wsPolicy, teamspaces] = await Promise.all([
      this.db
        .selectFrom('workspace_security_policy')
        .select('disable_public_page_sharing')
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst(),
      this.db
        .selectFrom('teamspace')
        .select(['id', 'security_policy'])
        .where('workspace_id', '=', workspaceId)
        .where('archived_at', 'is', null)
        .execute(),
    ]);

    const disabledTeamspaceIds: string[] = [];
    for (const ts of teamspaces) {
      const parsed = parseTeamspaceSecurityPolicy(ts.security_policy);
      if (parsed.disable_public_page_sharing === true) {
        disabledTeamspaceIds.push(ts.id);
      }
    }

    return {
      disablePublicLinkWorkspace: Boolean(wsPolicy?.disable_public_page_sharing),
      disabledPublicLinkTeamspaceIds: disabledTeamspaceIds,
    };
  }
}
