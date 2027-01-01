import crypto from 'node:crypto';
import {
  AllowedEmailDomainSchema,
  SecurityControlOverridesSchema,
  SecurityPresetSchema,
  TeamspaceSecurityPolicySchema,
  createUuidV7,
  type AllowedEmailDomain,
  type BootstrapStatusResponse,
  type EffectiveSecurityPolicy,
  type InstanceBootstrapRequest,
  type InstanceBootstrapResponse,
  type ResolvedSecurityProfile,
  type SecurityControlOverrides,
  type SecurityPolicySource,
  type SecurityPreset,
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
import type { InstanceSecurityConfigService } from './instance-config-service.js';
import {
  evaluateLiveExposureWarnings,
  isPresetAtLeastAsStrict,
  resolveActivePreset,
  resolveSecurityPolicyMatrix,
} from './policy-precedence.js';
import { toIso } from '../../lib/helpers.js';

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

export function parseSecurityControlOverrides(raw: unknown): SecurityControlOverrides {
  const parsed = SecurityControlOverridesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

function parseOptionalPreset(raw: unknown): SecurityPreset | null {
  if (raw === null || raw === undefined) return null;
  const parsed = SecurityPresetSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function serializePolicy(row: WorkspaceSecurityPolicyRow): WorkspaceSecurityPolicy {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    security_preset: parseOptionalPreset(row.security_preset),
    control_overrides: parseSecurityControlOverrides(row.control_overrides),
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
    security_preset: null,
    control_overrides: {},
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
  instanceConfigService?: InstanceSecurityConfigService;
}

function slugifyWorkspaceName(name: string): string {
  const lower = name.trim().toLowerCase();
  let out = '';
  let prevDash = false;
  for (let i = 0; i < lower.length && out.length < 64; i += 1) {
    const code = lower.charCodeAt(i);
    const isAlnum = (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
    if (isAlnum) {
      out += lower[i];
      prevDash = false;
    } else if (out.length > 0 && !prevDash) {
      out += '-';
      prevDash = true;
    }
  }
  if (out.endsWith('-')) {
    out = out.slice(0, -1);
  }
  return out.length > 0 ? out : 'workspace';
}

export class SecurityPolicyService {
  private readonly bootstrapToken: string | undefined;
  private readonly instanceConfigService: InstanceSecurityConfigService | undefined;

  constructor(
    private readonly db: Kysely<Database>,
    options: SecurityPolicyServiceOptions = {},
  ) {
    this.bootstrapToken = options.bootstrapToken?.trim() || undefined;
    this.instanceConfigService = options.instanceConfigService;
  }

  /**
   * Verifies that `actorId` is an active `workspace_owner` on at least one workspace
   * (host-admin authority until MS-16 adds dedicated `/host-admin` tokens).
   */
  async assertInstanceOwner(actorId: string | null): Promise<void> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required for host configuration');
    }
    const owner = await this.db
      .selectFrom('workspace_member')
      .select('id')
      .where('user_id', '=', actorId)
      .where('role', '=', 'workspace_owner')
      .where('status', '=', 'active')
      .limit(1)
      .executeTakeFirst();
    if (!owner) {
      throw new HttpError(
        403,
        'forbidden',
        'Host administrator (workspace_owner) privileges required',
      );
    }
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
   * Enforces active workspace membership (optionally excluding external guests).
   * Fail-closed: returns 404 if workspace does not exist, 401 if unauthenticated,
   * 403 if the actor is not an active member (or is a guest when `allowGuest === false`).
   */
  async assertWorkspaceMember(
    workspaceId: string,
    actorId: string | null,
    options: { allowGuest?: boolean } = {},
  ): Promise<{ role: 'workspace_owner' | 'membership_admin' | 'member' | 'guest' }> {
    await this.assertWorkspaceExists(workspaceId);

    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }

    const member = await this.db
      .selectFrom('workspace_member')
      .select(['role', 'status'])
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', actorId)
      .executeTakeFirst();

    if (!member || member.status !== 'active') {
      throw new HttpError(403, 'forbidden', 'Workspace membership required');
    }

    if (options.allowGuest === false && member.role === 'guest') {
      throw new HttpError(403, 'forbidden', 'Workspace member privileges required');
    }

    return { role: member.role };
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
   * Verifies that `email`'s domain is verified and exclusively owned by `workspaceId`
   * (no other workspace claims verified ownership of the same domain).
   */
  async isVerifiedDomainOwnedByWorkspace(workspaceId: string, email: string): Promise<boolean> {
    const normalized = email.trim().toLowerCase();
    const atIndex = normalized.lastIndexOf('@');
    if (atIndex === -1) {
      return false;
    }
    const domain = normalized.slice(atIndex + 1);
    if (!domain) {
      return false;
    }

    const policies = await this.db
      .selectFrom('workspace_security_policy')
      .select(['workspace_id', 'allowed_email_domains'])
      .execute();

    let ownedByTarget = false;
    for (const p of policies) {
      const domains = parseAllowedEmailDomains(p.allowed_email_domains);
      const hasVerified = domains.some((d) => d.domain === domain && d.verified);
      if (!hasVerified) continue;
      if (p.workspace_id === workspaceId) {
        ownedByTarget = true;
      } else {
        // Domain claimed by another workspace -> not exclusively owned
        return false;
      }
    }

    return ownedByTarget;
  }

  /**
   * Evaluates whether `userId` must satisfy MFA verification for the current session:
   * 1. Always required when the user has MFA enrolled (enabled TOTP or >=1 Passkey).
   * 2. Required when an explicitly configured instance or workspace policy mandates MFA
   *    (`mfa_enforcement === 'all'` for any active member, or `'admins'` for active
   *    `workspace_owner` / `membership_admin`).
   */
  async evaluateUserMfaRequirement(
    userId: string,
    targetWorkspaceId?: string | null,
  ): Promise<{ mfaRequired: boolean; mfaEnrolled: boolean }> {
    return evaluateSessionMfaRequirement(this.db, userId, {
      ...(targetWorkspaceId !== undefined ? { targetWorkspaceId } : {}),
      instanceConfigService: this.instanceConfigService,
    });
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
  ): Promise<{
    response: InstanceBootstrapResponse;
    setCookieHeaders: string[];
    sessionToken?: string;
  }> {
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
        ...(authResult.token ? { sessionToken: authResult.token } : {}),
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
    options: { isRemoteSession?: boolean } = {},
  ): Promise<WorkspaceSecurityPolicy> {
    await this.assertWorkspaceExists(workspaceId);

    // Forbid switching to local_only from any remote session or non-loopback server binding
    if (input.security_preset === 'local_only') {
      if (options.isRemoteSession) {
        throw new HttpError(
          403,
          'forbidden',
          'Switching to local_only security mode is forbidden from a remote session',
          { reason: 'local_only_remote_session_forbidden' },
        );
      }
      if (this.instanceConfigService && !this.instanceConfigService.isHostBoundLoopback()) {
        throw new HttpError(
          403,
          'forbidden',
          'Cannot enable local_only mode while server HOST is bound to a non-loopback interface',
          { reason: 'local_only_non_loopback_host' },
        );
      }
      throw new HttpError(
        403,
        'forbidden',
        'local_only mode is an instance-level transport profile and must be enabled via host configuration on a loopback interface',
        { reason: 'local_only_instance_only' },
      );
    }

    // Forbid loosening workspace preset below a host-locked preset floor
    if (input.security_preset && this.instanceConfigService) {
      const hostRes = this.instanceConfigService.resolveHostPreset();
      if (
        hostRes.presetLockedByHost &&
        hostRes.hostFloorPreset &&
        !isPresetAtLeastAsStrict(input.security_preset, hostRes.hostFloorPreset)
      ) {
        throw new HttpError(
          403,
          'forbidden',
          `Cannot loosen workspace security preset below host-locked preset "${hostRes.hostFloorPreset}"`,
          {
            reason: 'preset_locked_by_higher_layer',
            locked_by: hostRes.presetSource,
            host_preset: hostRes.hostFloorPreset,
          },
        );
      }
    }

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

    // Enforce exclusive verified domain ownership across workspaces (BUG-031)
    if (input.allowed_email_domains !== undefined) {
      const verifiedClaimed = new Set(nextDomains.filter((d) => d.verified).map((d) => d.domain));
      if (verifiedClaimed.size > 0) {
        const otherPolicies = await this.db
          .selectFrom('workspace_security_policy')
          .select(['workspace_id', 'allowed_email_domains'])
          .where('workspace_id', '!=', workspaceId)
          .execute();
        for (const other of otherPolicies) {
          const otherDomains = parseAllowedEmailDomains(other.allowed_email_domains);
          for (const od of otherDomains) {
            if (od.verified && verifiedClaimed.has(od.domain)) {
              throw new HttpError(
                409,
                'conflict',
                `Domain "${od.domain}" is already verified and exclusively bound to another workspace`,
                { reason: 'domain_already_claimed', domain: od.domain },
              );
            }
          }
        }
      }
    }

    const existingOverrides = existing
      ? parseSecurityControlOverrides(existing.control_overrides)
      : {};
    const nextOverrides: SecurityControlOverrides = input.reset_overrides
      ? { ...(input.control_overrides ?? {}) }
      : input.control_overrides !== undefined
        ? { ...existingOverrides, ...input.control_overrides }
        : existingOverrides;

    const nextPreset =
      input.security_preset !== undefined
        ? input.security_preset
        : parseOptionalPreset(existing?.security_preset);

    const nextValues = {
      security_preset: nextPreset,
      control_overrides: JSON.stringify(nextOverrides),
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
      updated_by: actorId,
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
          actor_id: actorId,
          payload: JSON.stringify({
            security_preset: row.security_preset,
            override_keys: Object.keys(nextOverrides),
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
   * 1-click Reset-to-Preset: clears workspace-level custom overrides and resets
   * workspace toggles so the active preset baseline (and any host locks) govern cleanly.
   */
  async resetWorkspaceOverrides(
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<WorkspaceSecurityPolicy> {
    return this.updatePolicy(
      workspaceId,
      {
        reset_overrides: true,
        control_overrides: {},
        enforce_sso: false,
        owner_break_glass_enabled: true,
        disable_public_page_sharing: false,
        disable_guest_invites: false,
        disable_export: false,
        disable_duplicate_to_other_workspaces: false,
      },
      actorId,
    );
  }

  private buildWorkspaceControlOverrides(
    wsPolicy: WorkspaceSecurityPolicy,
  ): SecurityControlOverrides {
    const merged: SecurityControlOverrides = {
      ...(wsPolicy.control_overrides ?? {}),
    };
    if (wsPolicy.enforce_sso) {
      merged.enforce_sso = true;
    }
    if (!wsPolicy.owner_break_glass_enabled) {
      merged.owner_break_glass_enabled = false;
    }
    if (wsPolicy.disable_public_page_sharing) {
      merged.disable_public_page_sharing = true;
    }
    if (wsPolicy.disable_guest_invites) {
      merged.disable_guest_invites = true;
    }
    if (wsPolicy.disable_export) {
      merged.disable_export = true;
    }
    if (wsPolicy.disable_duplicate_to_other_workspaces) {
      merged.disable_duplicate_to_other_workspaces = true;
    }
    return merged;
  }

  /**
   * Resolves the full 5-tier tightening-only security profile matrix across:
   * `instance_config` > `instance_env` > `preset` > `workspace` > `teamspace` > `default`
   * returning `{ effectiveValue, presetValue, source, lockedByHigherLayer, deviatesFromPreset }`
   * per control plus live exposure warnings.
   */
  async resolveFullSecurityProfile(
    workspaceId: string,
    teamspaceId: string | null = null,
    options: { isRemoteSession?: boolean } = {},
  ): Promise<ResolvedSecurityProfile> {
    const wsPolicy = await this.getPolicy(workspaceId);
    let tsPolicy: TeamspaceSecurityPolicy | null = null;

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

    const cfgLayer = this.instanceConfigService?.getInstanceConfigLayer() ?? {
      preset: null,
      localOnly: false,
      overrides: {},
    };
    const envLayer = this.instanceConfigService?.getInstanceEnvLayer() ?? {
      preset: null,
      localOnly: false,
      overrides: {},
    };

    const presetResolution = resolveActivePreset({
      instanceConfigPreset: cfgLayer.preset,
      instanceConfigLocalOnly: cfgLayer.localOnly,
      instanceEnvPreset: envLayer.preset,
      instanceEnvLocalOnly: envLayer.localOnly,
      workspacePreset: wsPolicy.security_preset ?? null,
    });

    const workspaceOverrides = this.buildWorkspaceControlOverrides(wsPolicy);
    const matrix = resolveSecurityPolicyMatrix({
      presetResolution,
      instanceConfigOverrides: cfgLayer.overrides,
      instanceConfigLockedByFile: this.instanceConfigService?.isLockedByPolicyFile() ?? false,
      instanceEnvOverrides: envLayer.overrides,
      workspaceOverrides,
      teamspaceOverrides: tsPolicy,
      perspective: teamspaceId ? 'teamspace' : 'workspace',
    });

    const isRemoteSession = Boolean(options.isRemoteSession);
    const runtimeCtx = this.instanceConfigService
      ? this.instanceConfigService.buildRuntimeContext({
          activePreset: presetResolution.activePreset,
          localOnlyActive: presetResolution.localOnlyActive,
          isRemoteSession,
        })
      : {
          nodeEnv: process.env['NODE_ENV'] ?? 'test',
          host: '127.0.0.1',
          authBaseUrl: 'http://127.0.0.1:3001',
          requireAuth: true,
          csrfRequireDoubleSubmit: true,
          hasExternalEncryptionKeys: false,
          hasIpAllowlist: false,
          hasEgressAllowlist: false,
          localOnlyActive: presetResolution.localOnlyActive,
          activePreset: presetResolution.activePreset,
          isRemoteSession,
        };

    const warnings = evaluateLiveExposureWarnings(matrix.controls, runtimeCtx);

    return {
      workspace_id: workspaceId,
      teamspace_id: teamspaceId,
      active_preset: presetResolution.activePreset,
      preset_source: presetResolution.presetSource,
      preset_locked_by_host: presetResolution.presetLockedByHost,
      local_only_active: presetResolution.localOnlyActive,
      is_remote_session: isRemoteSession,
      custom_override_count: matrix.customOverrideCount,
      controls: matrix.controls,
      warnings,
    };
  }

  /**
   * Resolves effective workspace + teamspace security policy using strict tightening-only
   * precedence across `instance_config` > `instance_env` > `preset` > `workspace` > `teamspace` > `default`.
   */
  async resolveEffectivePolicy(
    workspaceId: string,
    teamspaceId: string | null = null,
    options: { isRemoteSession?: boolean } = {},
  ): Promise<EffectiveSecurityPolicy> {
    const profile = await this.resolveFullSecurityProfile(workspaceId, teamspaceId, options);
    const c = profile.controls;

    return {
      workspace_id: workspaceId,
      teamspace_id: teamspaceId,
      enforce_sso: Boolean(c['enforce_sso']?.effectiveValue),
      owner_break_glass_enabled: Boolean(c['owner_break_glass_enabled']?.effectiveValue),
      disable_public_page_sharing: Boolean(c['disable_public_page_sharing']?.effectiveValue),
      disable_guest_invites: Boolean(c['disable_guest_invites']?.effectiveValue),
      disable_export: Boolean(c['disable_export']?.effectiveValue),
      disable_duplicate_to_other_workspaces: Boolean(
        c['disable_duplicate_to_other_workspaces']?.effectiveValue,
      ),
      sources: {
        disable_public_page_sharing: c['disable_public_page_sharing']?.source ?? 'default',
        disable_guest_invites: c['disable_guest_invites']?.source ?? 'default',
        disable_export: c['disable_export']?.source ?? 'default',
        disable_duplicate_to_other_workspaces:
          c['disable_duplicate_to_other_workspaces']?.source ?? 'default',
      },
      active_preset: profile.active_preset,
      preset_source: profile.preset_source,
      preset_locked_by_host: profile.preset_locked_by_host,
      local_only_active: profile.local_only_active,
      is_remote_session: profile.is_remote_session,
      custom_override_count: profile.custom_override_count,
      controls: profile.controls,
      warnings: profile.warnings,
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
    const scopeLabel =
      source === 'instance_config'
        ? 'instance configuration'
        : source === 'instance_env'
          ? 'host environment'
          : source === 'preset'
            ? 'security preset'
            : source === 'teamspace'
              ? 'teamspace'
              : 'workspace';
    const reason =
      source === 'instance_config'
        ? 'instance_config_policy'
        : source === 'instance_env'
          ? 'instance_env_policy'
          : source === 'preset'
            ? 'preset_policy'
            : source === 'teamspace'
              ? 'teamspace_policy'
              : 'workspace_policy';
    throw new HttpError(403, 'forbidden', `${label} is disabled by ${scopeLabel} security policy`, {
      reason,
      source,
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
   * Strictly gated on `email_verified === true` (BUG-029).
   */
  async applyDomainAutoJoin(
    userId: string,
    email: string,
    options: { emailVerified?: boolean } = {},
  ): Promise<string[]> {
    if (options.emailVerified === false) {
      return [];
    }

    const userRow = await this.db
      .selectFrom('user')
      .select(['email', 'email_verified', 'is_bot'])
      .where('id', '=', userId)
      .executeTakeFirst();

    if (!userRow || userRow.is_bot || userRow.email_verified !== true) {
      return [];
    }

    const normalized = email.trim().toLowerCase();
    if (userRow.email.trim().toLowerCase() !== normalized) {
      return [];
    }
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
        .select(['disable_public_page_sharing', 'security_preset', 'control_overrides'])
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst(),
      this.db
        .selectFrom('teamspace')
        .select(['id', 'security_policy'])
        .where('workspace_id', '=', workspaceId)
        .where('archived_at', 'is', null)
        .execute(),
    ]);

    const cfgLayer = this.instanceConfigService?.getInstanceConfigLayer() ?? {
      preset: null,
      localOnly: false,
      overrides: {},
    };
    const envLayer = this.instanceConfigService?.getInstanceEnvLayer() ?? {
      preset: null,
      localOnly: false,
      overrides: {},
    };
    const presetResolution = resolveActivePreset({
      instanceConfigPreset: cfgLayer.preset,
      instanceConfigLocalOnly: cfgLayer.localOnly,
      instanceEnvPreset: envLayer.preset,
      instanceEnvLocalOnly: envLayer.localOnly,
      workspacePreset: parseOptionalPreset(wsPolicy?.security_preset),
    });
    const wsOverrides = parseSecurityControlOverrides(wsPolicy?.control_overrides);
    if (wsPolicy?.disable_public_page_sharing) {
      wsOverrides.disable_public_page_sharing = true;
    }
    const matrix = resolveSecurityPolicyMatrix({
      presetResolution,
      instanceConfigOverrides: cfgLayer.overrides,
      instanceConfigLockedByFile: this.instanceConfigService?.isLockedByPolicyFile() ?? false,
      instanceEnvOverrides: envLayer.overrides,
      workspaceOverrides: wsOverrides,
      perspective: 'workspace',
    });

    const disabledTeamspaceIds: string[] = [];
    for (const ts of teamspaces) {
      const parsed = parseTeamspaceSecurityPolicy(ts.security_policy);
      if (parsed.disable_public_page_sharing === true) {
        disabledTeamspaceIds.push(ts.id);
      }
    }

    return {
      disablePublicLinkWorkspace: Boolean(
        matrix.controls.disable_public_page_sharing.effectiveValue,
      ),
      disabledPublicLinkTeamspaceIds: disabledTeamspaceIds,
    };
  }
}

/**
 * Shared server-side MFA requirement evaluator used by both HTTP `registerAuthContextHook`
 * and Hocuspocus `authenticateHocuspocusRoom` (BUG-029).
 *
 * Returns `mfaRequired: true` whenever:
 * 1. The user has an active MFA factor enrolled (enabled TOTP or >=1 WebAuthn passkey), OR
 * 2. An explicitly configured instance/workspace security policy mandates MFA for the user's
 *    role (`mfa_enforcement === 'all'` for any active member, or `'admins'` for active
 *    `workspace_owner` / `membership_admin`).
 */
export async function evaluateSessionMfaRequirement(
  db: Kysely<Database>,
  userId: string,
  options: {
    targetWorkspaceId?: string | null;
    instanceConfigService?: InstanceSecurityConfigService | undefined;
  } = {},
): Promise<{ mfaRequired: boolean; mfaEnrolled: boolean }> {
  const [totpRow, passkeyRow, memberships] = await Promise.all([
    db
      .selectFrom('auth_totp_factor')
      .select('id')
      .where('user_id', '=', userId)
      .where('status', '=', 'enabled')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('auth_webauthn_credential')
      .select('id')
      .where('user_id', '=', userId)
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('workspace_member')
      .select(['workspace_id', 'role'])
      .where('user_id', '=', userId)
      .where('status', '=', 'active')
      .execute(),
  ]);

  const mfaEnrolled = Boolean(totpRow || passkeyRow);
  if (mfaEnrolled) {
    return { mfaRequired: true, mfaEnrolled: true };
  }

  const cfgLayer = options.instanceConfigService?.getInstanceConfigLayer() ?? {
    preset: null,
    localOnly: false,
    overrides: {},
  };
  const envLayer = options.instanceConfigService?.getInstanceEnvLayer() ?? {
    preset: null,
    localOnly: false,
    overrides: {},
  };

  const hasExplicitHostPolicy =
    cfgLayer.preset !== null ||
    cfgLayer.localOnly ||
    cfgLayer.overrides.mfa_enforcement !== undefined ||
    envLayer.preset !== null ||
    envLayer.localOnly ||
    envLayer.overrides.mfa_enforcement !== undefined;

  // Check host-level explicit MFA requirement even when user has 0 memberships (for `all`)
  if (hasExplicitHostPolicy) {
    const hostPresetRes = resolveActivePreset({
      instanceConfigPreset: cfgLayer.preset,
      instanceConfigLocalOnly: cfgLayer.localOnly,
      instanceEnvPreset: envLayer.preset,
      instanceEnvLocalOnly: envLayer.localOnly,
    });
    const hostMatrix = resolveSecurityPolicyMatrix({
      presetResolution: hostPresetRes,
      instanceConfigOverrides: cfgLayer.overrides,
      instanceConfigLockedByFile: options.instanceConfigService?.isLockedByPolicyFile() ?? false,
      instanceEnvOverrides: envLayer.overrides,
      perspective: 'instance',
    });
    const hostMfa = hostMatrix.controls.mfa_enforcement;
    if (hostMfa.source !== 'default') {
      if (hostMfa.effectiveValue === 'all') {
        return { mfaRequired: true, mfaEnrolled: false };
      }
      if (
        hostMfa.effectiveValue === 'admins' &&
        memberships.some((m) => m.role === 'workspace_owner' || m.role === 'membership_admin')
      ) {
        return { mfaRequired: true, mfaEnrolled: false };
      }
    }
  }

  if (memberships.length === 0) {
    return { mfaRequired: false, mfaEnrolled: false };
  }

  const relevantMemberships = options.targetWorkspaceId
    ? memberships.filter((m) => m.workspace_id === options.targetWorkspaceId)
    : memberships;

  if (relevantMemberships.length === 0) {
    return { mfaRequired: false, mfaEnrolled: false };
  }

  const wsIds = Array.from(new Set(relevantMemberships.map((m) => m.workspace_id)));
  const wsPolicies = await db
    .selectFrom('workspace_security_policy')
    .select(['workspace_id', 'security_preset', 'control_overrides'])
    .where('workspace_id', 'in', wsIds)
    .execute();

  const policyByWs = new Map(wsPolicies.map((p) => [p.workspace_id, p]));

  for (const membership of relevantMemberships) {
    const wsPolicy = policyByWs.get(membership.workspace_id);
    if (!wsPolicy) continue;
    const wsPreset = parseOptionalPreset(wsPolicy.security_preset);
    const wsOverrides = parseSecurityControlOverrides(wsPolicy.control_overrides);
    if (wsPreset === null && wsOverrides.mfa_enforcement === undefined && !hasExplicitHostPolicy) {
      continue;
    }

    const presetResolution = resolveActivePreset({
      instanceConfigPreset: cfgLayer.preset,
      instanceConfigLocalOnly: cfgLayer.localOnly,
      instanceEnvPreset: envLayer.preset,
      instanceEnvLocalOnly: envLayer.localOnly,
      workspacePreset: wsPreset,
    });
    const matrix = resolveSecurityPolicyMatrix({
      presetResolution,
      instanceConfigOverrides: cfgLayer.overrides,
      instanceConfigLockedByFile: options.instanceConfigService?.isLockedByPolicyFile() ?? false,
      instanceEnvOverrides: envLayer.overrides,
      workspaceOverrides: wsOverrides,
      perspective: 'workspace',
    });
    const mfaCtrl = matrix.controls.mfa_enforcement;
    if (mfaCtrl.source === 'default') continue;

    if (mfaCtrl.effectiveValue === 'all') {
      return { mfaRequired: true, mfaEnrolled: false };
    }
    if (
      mfaCtrl.effectiveValue === 'admins' &&
      (membership.role === 'workspace_owner' || membership.role === 'membership_admin')
    ) {
      return { mfaRequired: true, mfaEnrolled: false };
    }
  }

  return { mfaRequired: false, mfaEnrolled: false };
}
