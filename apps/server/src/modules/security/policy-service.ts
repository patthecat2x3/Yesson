import {
  AllowedEmailDomainSchema,
  TeamspaceSecurityPolicySchema,
  createUuidV7,
  type AllowedEmailDomain,
  type EffectiveSecurityPolicy,
  type SecurityPolicySource,
  type SecurityToggleKey,
  type TeamspaceSecurityPolicy,
  type UpdateWorkspaceSecurityPolicyRequest,
  type WorkspaceSecurityPolicy,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, WorkspaceSecurityPolicyRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';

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

export class SecurityPolicyService {
  constructor(private readonly db: Kysely<Database>) {}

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
   * Legacy-open workspaces (with 0 active members) remain accessible for single-user / dev flows.
   */
  async assertWorkspaceAdmin(workspaceId: string, actorId: string | null): Promise<void> {
    await this.assertWorkspaceExists(workspaceId);

    const anyMember = await this.db
      .selectFrom('workspace_member')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('status', '=', 'active')
      .limit(1)
      .executeTakeFirst();

    if (!anyMember) {
      return;
    }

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
    throw new HttpError(
      403,
      'forbidden',
      `${label} is disabled by ${scopeLabel} security policy`,
      {
        reason: source === 'teamspace' ? 'teamspace_policy' : 'workspace_policy',
        toggle,
      },
    );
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

        const defaultTeamspaces = await trx
          .selectFrom('teamspace')
          .select('id')
          .where('workspace_id', '=', policy.workspace_id)
          .where('is_default', '=', true)
          .where('visibility', '=', 'open')
          .where('archived_at', 'is', null)
          .execute();

        for (const ts of defaultTeamspaces) {
          await trx
            .insertInto('teamspace_member')
            .values({
              workspace_id: policy.workspace_id,
              teamspace_id: ts.id,
              user_id: userId,
              role: 'member',
              created_at: now,
            })
            .onConflict((oc) =>
              oc.columns(['workspace_id', 'teamspace_id', 'user_id']).doNothing(),
            )
            .execute();
        }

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
