import crypto from 'node:crypto';
import {
  type AcceptGuestInviteRequest,
  type AddTeamspaceMemberRequest,
  type AddWorkspaceGroupMemberRequest,
  type AddWorkspaceMemberRequest,
  type CreateGuestInviteRequest,
  type CreateWorkspaceGroupRequest,
  type GuestInvite,
  type InviteWorkspaceMemberRequest,
  type TeamspaceMember,
  type TeamspaceMemberDetail,
  type TeamspaceMemberRole,
  type UpdateWorkspaceGroupRequest,
  type UpdateWorkspaceMemberRequest,
  type User,
  type WorkspaceGroup,
  type WorkspaceGroupMember,
  type WorkspaceMember,
  type WorkspaceRole,
  createUuidV7,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type {
  Database,
  GuestInviteRow,
  TeamspaceMemberRow,
  UserRow,
  WorkspaceGroupMemberRow,
  WorkspaceGroupRow,
  WorkspaceMemberRow,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import { autoJoinDefaultTeamspaces } from '../teamspaces/default-join.js';
import { toIso } from '../../lib/helpers.js';
import { preserveImplicitAccess } from '../permissions/implicit-access.js';

function serializeUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    email_verified: row.email_verified,
    name: row.name,
    avatar_url: row.avatar_url,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeWorkspaceMember(row: WorkspaceMemberRow, user?: User): WorkspaceMember {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    user_id: row.user_id,
    role: row.role,
    status: row.status ?? 'active',
    scim_managed: Boolean(row.scim_managed),
    external_id: row.external_id ?? null,
    invited_by: row.invited_by,
    joined_at: toIso(row.joined_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
    ...(user ? { user } : {}),
  };
}

function serializeWorkspaceGroup(row: WorkspaceGroupRow, memberIds?: string[]): WorkspaceGroup {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    created_by: row.created_by,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
    ...(memberIds ? { member_ids: memberIds } : {}),
  };
}

function serializeGroupMember(row: WorkspaceGroupMemberRow): WorkspaceGroupMember {
  return {
    workspace_id: row.workspace_id,
    group_id: row.group_id,
    user_id: row.user_id,
    added_by: row.added_by,
    created_at: toIso(row.created_at),
  };
}

function serializeTeamspaceMember(row: TeamspaceMemberRow): TeamspaceMember {
  return {
    workspace_id: row.workspace_id,
    teamspace_id: row.teamspace_id,
    user_id: row.user_id,
    role: row.role,
    created_at: toIso(row.created_at),
  };
}

function serializeGuestInvite(row: GuestInviteRow): GuestInvite {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    email: row.email,
    block_id: row.block_id,
    permission_level: row.permission_level,
    token: row.token,
    status: row.status,
    invited_by: row.invited_by,
    accepted_by_user_id: row.accepted_by_user_id,
    expires_at: row.expires_at ? toIso(row.expires_at) : null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export interface ResolvedActorContext {
  workspaceId: string;
  userId: string | null;
  workspaceRole: WorkspaceRole | null;
  isWorkspaceMember: boolean;
  isNonGuestMember: boolean;
  isLegacyOpenWorkspace: boolean;
  isBot: boolean;
  groupIds: string[];
  /** All teamspaces this actor can access (open teamspaces + explicit closed/private memberships). */
  allowedTeamspaceIds: string[];
  /** True when workspace policy disables public_link access at read time. */
  disablePublicLinkWorkspace?: boolean;
  /** Teamspace IDs whose security policy disables public_link access at read time. */
  disabledPublicLinkTeamspaceIds?: string[];
}

export class IdentityService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly securityPolicyService?: SecurityPolicyService,
  ) {}

  // ---------------------------------------------------------------------------
  // Workspace ACL Helpers (Fail-Closed — BUG-030)
  // ---------------------------------------------------------------------------

  async assertWorkspaceMemberAccess(
    workspaceId: string,
    actorId: string | null,
    options: { allowGuest?: boolean } = {},
  ): Promise<{ role: WorkspaceRole }> {
    if (this.securityPolicyService) {
      return this.securityPolicyService.assertWorkspaceMember(workspaceId, actorId, options);
    }
    const ws = await this.db
      .selectFrom('workspace')
      .select('id')
      .where('id', '=', workspaceId)
      .executeTakeFirst();
    if (!ws) {
      throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
    }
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

  async assertWorkspaceAdminAccess(workspaceId: string, actorId: string | null): Promise<void> {
    if (this.securityPolicyService) {
      await this.securityPolicyService.assertWorkspaceAdmin(workspaceId, actorId);
      return;
    }
    const ws = await this.db
      .selectFrom('workspace')
      .select('id')
      .where('id', '=', workspaceId)
      .executeTakeFirst();
    if (!ws) {
      throw new HttpError(404, 'not_found', `Workspace ${workspaceId} not found`);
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

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------

  async getUser(userId: string): Promise<User> {
    const row = await this.db
      .selectFrom('user')
      .selectAll()
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!row) {
      throw new HttpError(404, 'not_found', `User ${userId} not found`);
    }
    return serializeUser(row);
  }

  /**
   * Zero-leak user profile lookup: allows self OR active non-guest co-members
   * who share at least one workspace with `targetUserId` (BUG-030).
   */
  async getUserForActor(targetUserId: string, actorId: string | null): Promise<User> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (actorId !== targetUserId) {
      const shared = await this.db
        .selectFrom('workspace_member as actor_m')
        .innerJoin('workspace_member as target_m', 'target_m.workspace_id', 'actor_m.workspace_id')
        .select('actor_m.workspace_id')
        .where('actor_m.user_id', '=', actorId)
        .where('actor_m.status', '=', 'active')
        .where('actor_m.role', '!=', 'guest')
        .where('target_m.user_id', '=', targetUserId)
        .limit(1)
        .executeTakeFirst();
      if (!shared) {
        throw new HttpError(404, 'not_found', `User ${targetUserId} not found`);
      }
    }
    return this.getUser(targetUserId);
  }

  async getUserByEmail(email: string): Promise<User | null> {
    const row = await this.db
      .selectFrom('user')
      .selectAll()
      .where(sql`lower(email)`, '=', email.trim().toLowerCase())
      .executeTakeFirst();
    return row ? serializeUser(row) : null;
  }

  async createUser(input: {
    id?: string;
    email: string;
    name: string;
    avatar_url?: string | null;
    email_verified?: boolean;
  }): Promise<User> {
    const id = input.id ?? createUuidV7();
    const now = new Date();
    try {
      const inserted = await this.db
        .insertInto('user')
        .values({
          id,
          email: input.email.trim().toLowerCase(),
          email_verified: input.email_verified ?? false,
          name: input.name.trim(),
          avatar_url: input.avatar_url ?? null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return serializeUser(inserted);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new HttpError(409, 'conflict', `User with email ${input.email} already exists`);
      }
      throw err;
    }
  }

  async updateUser(
    userId: string,
    patch: { name?: string; avatar_url?: string | null; email_verified?: boolean },
  ): Promise<User> {
    const updated = await this.db
      .updateTable('user')
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.avatar_url !== undefined ? { avatar_url: patch.avatar_url } : {}),
        ...(patch.email_verified !== undefined ? { email_verified: patch.email_verified } : {}),
        updated_at: new Date(),
      })
      .where('id', '=', userId)
      .returningAll()
      .executeTakeFirst();
    if (!updated) {
      throw new HttpError(404, 'not_found', `User ${userId} not found`);
    }
    return serializeUser(updated);
  }

  // ---------------------------------------------------------------------------
  // Workspace Members (Unlimited members & guests per R1 — zero seat caps)
  // ---------------------------------------------------------------------------

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const rows = await this.db
      .selectFrom('workspace_member as wm')
      .innerJoin('user as u', 'u.id', 'wm.user_id')
      .select([
        'wm.id as wm_id',
        'wm.workspace_id as wm_workspace_id',
        'wm.user_id as wm_user_id',
        'wm.role as wm_role',
        'wm.status as wm_status',
        'wm.external_id as wm_external_id',
        'wm.scim_managed as wm_scim_managed',
        'wm.suspended_at as wm_suspended_at',
        'wm.invited_by as wm_invited_by',
        'wm.joined_at as wm_joined_at',
        'wm.created_at as wm_created_at',
        'wm.updated_at as wm_updated_at',
        'u.id as u_id',
        'u.email as u_email',
        'u.email_verified as u_email_verified',
        'u.name as u_name',
        'u.avatar_url as u_avatar_url',
        'u.is_bot as u_is_bot',
        'u.created_at as u_created_at',
        'u.updated_at as u_updated_at',
      ])
      .where('wm.workspace_id', '=', workspaceId)
      .orderBy('wm.joined_at', 'asc')
      .execute();

    return rows.map((r) =>
      serializeWorkspaceMember(
        {
          id: r.wm_id,
          workspace_id: r.wm_workspace_id,
          user_id: r.wm_user_id,
          role: r.wm_role,
          status: r.wm_status,
          external_id: r.wm_external_id,
          scim_managed: r.wm_scim_managed,
          suspended_at: r.wm_suspended_at,
          invited_by: r.wm_invited_by,
          joined_at: r.wm_joined_at,
          created_at: r.wm_created_at,
          updated_at: r.wm_updated_at,
        },
        serializeUser({
          id: r.u_id,
          email: r.u_email,
          email_verified: r.u_email_verified,
          name: r.u_name,
          avatar_url: r.u_avatar_url,
          is_bot: r.u_is_bot,
          created_at: r.u_created_at,
          updated_at: r.u_updated_at,
        }),
      ),
    );
  }

  async getMember(workspaceId: string, userId: string): Promise<WorkspaceMember | null> {
    const row = await this.db
      .selectFrom('workspace_member')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return row ? serializeWorkspaceMember(row) : null;
  }

  async addMember(
    input: AddWorkspaceMemberRequest,
    actingActorId?: string | null,
  ): Promise<WorkspaceMember> {
    // R1: Unlimited members and guests — intentionally zero seat-limit checks.
    const now = new Date();
    const id = createUuidV7();
    const effectiveActorId = actingActorId !== undefined ? actingActorId : (input.actor_id ?? null);
    const desiredRole = input.role ?? 'member';

    return this.db.transaction().execute(async (trx) => {
      if (effectiveActorId) {
        const actorMember = await trx
          .selectFrom('workspace_member')
          .select(['role', 'status'])
          .where('workspace_id', '=', input.workspace_id)
          .where('user_id', '=', effectiveActorId)
          .executeTakeFirst();
        if (actorMember?.role === 'membership_admin' && desiredRole === 'workspace_owner') {
          throw new HttpError(
            403,
            'forbidden',
            'Only a workspace_owner may assign the workspace_owner role',
          );
        }
        const existingTarget = await trx
          .selectFrom('workspace_member')
          .select(['role', 'status'])
          .where('workspace_id', '=', input.workspace_id)
          .where('user_id', '=', input.user_id)
          .executeTakeFirst();
        if (existingTarget?.role === 'workspace_owner' && desiredRole !== 'workspace_owner') {
          if (actorMember?.role === 'membership_admin') {
            throw new HttpError(
              403,
              'forbidden',
              'Only a workspace_owner may change another workspace_owner role',
            );
          }
          const otherOwner = await trx
            .selectFrom('workspace_member')
            .select('id')
            .where('workspace_id', '=', input.workspace_id)
            .where('role', '=', 'workspace_owner')
            .where('status', '=', 'active')
            .where('user_id', '!=', input.user_id)
            .limit(1)
            .executeTakeFirst();
          if (!otherOwner) {
            throw new HttpError(409, 'conflict', 'Cannot demote the last active workspace owner', {
              reason: 'last_workspace_owner',
            });
          }
        }
      }

      const inserted = await trx
        .insertInto('workspace_member')
        .values({
          id,
          workspace_id: input.workspace_id,
          user_id: input.user_id,
          role: desiredRole,
          invited_by: effectiveActorId,
          joined_at: now,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['workspace_id', 'user_id']).doUpdateSet({
            role: desiredRole,
            updated_at: now,
          }),
        )
        .returningAll()
        .executeTakeFirstOrThrow();

      await autoJoinDefaultTeamspaces(
        trx,
        input.workspace_id,
        inserted.user_id,
        inserted.role,
        now,
      );

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'workspace_member.upserted',
          actor_id: effectiveActorId,
          payload: {
            member_id: inserted.id,
            user_id: inserted.user_id,
            role: inserted.role,
          },
        })
        .execute();

      return serializeWorkspaceMember(inserted);
    });
  }

  /**
   * Adds the account registered under `email`. Unlike `addMember`, an existing membership is a
   * conflict, so inviting someone twice can never silently change their role.
   */
  async addMemberByEmail(
    input: InviteWorkspaceMemberRequest,
    actorId: string | null,
  ): Promise<WorkspaceMember> {
    const user = await this.db
      .selectFrom('user')
      .selectAll()
      .where(sql`lower(email)`, '=', input.email.trim().toLowerCase())
      .where('is_bot', '=', false)
      .executeTakeFirst();
    if (!user) {
      throw new HttpError(404, 'not_found', 'No account on this server uses this email', {
        reason: 'user_not_registered',
      });
    }
    const existing = await this.getMember(input.workspace_id, user.id);
    if (existing) {
      throw new HttpError(409, 'conflict', 'This person is already in the workspace', {
        reason: 'already_member',
      });
    }
    const created = await this.addMember(
      { workspace_id: input.workspace_id, user_id: user.id, role: input.role },
      actorId,
    );
    return { ...created, user: serializeUser(user) };
  }

  async updateMemberRole(
    userId: string,
    input: UpdateWorkspaceMemberRequest,
    actingActorId?: string | null,
  ): Promise<WorkspaceMember> {
    const effectiveActorId = actingActorId !== undefined ? actingActorId : (input.actor_id ?? null);
    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('workspace_member')
        .selectAll()
        .where('workspace_id', '=', input.workspace_id)
        .where('user_id', '=', userId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Workspace member ${userId} not found`);
      }

      if (effectiveActorId) {
        const actorMember = await trx
          .selectFrom('workspace_member')
          .select(['role'])
          .where('workspace_id', '=', input.workspace_id)
          .where('user_id', '=', effectiveActorId)
          .executeTakeFirst();
        if (
          actorMember?.role === 'membership_admin' &&
          (input.role === 'workspace_owner' || existing.role === 'workspace_owner')
        ) {
          throw new HttpError(
            403,
            'forbidden',
            'Only a workspace_owner may assign or modify the workspace_owner role',
          );
        }
      }

      // Prevent demoting the last active workspace_owner (BUG-030)
      if (existing.role === 'workspace_owner' && input.role !== 'workspace_owner') {
        const otherOwner = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('workspace_id', '=', input.workspace_id)
          .where('role', '=', 'workspace_owner')
          .where('status', '=', 'active')
          .where('user_id', '!=', userId)
          .limit(1)
          .executeTakeFirst();
        if (!otherOwner) {
          throw new HttpError(409, 'conflict', 'Cannot demote the last active workspace owner', {
            reason: 'last_workspace_owner',
          });
        }
      }

      const updated = await trx
        .updateTable('workspace_member')
        .set({
          role: input.role,
          updated_at: new Date(),
        })
        .where('workspace_id', '=', input.workspace_id)
        .where('user_id', '=', userId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'workspace_member.role_updated',
          actor_id: effectiveActorId,
          payload: {
            member_id: updated.id,
            user_id: updated.user_id,
            role: updated.role,
          },
        })
        .execute();

      return serializeWorkspaceMember(updated);
    });
  }

  async removeMember(
    workspaceId: string,
    userId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; user_id: string }> {
    return this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('workspace_member')
        .select(['id', 'user_id', 'role', 'status'])
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Workspace member ${userId} not found`);
      }

      if (actorId) {
        const actorMember = await trx
          .selectFrom('workspace_member')
          .select(['role'])
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', actorId)
          .executeTakeFirst();
        if (actorMember?.role === 'membership_admin' && existing.role === 'workspace_owner') {
          throw new HttpError(
            403,
            'forbidden',
            'Only a workspace_owner may remove a workspace_owner',
          );
        }
      }

      // Prevent removing the last active workspace_owner (BUG-030)
      if (existing.role === 'workspace_owner') {
        const otherOwner = await trx
          .selectFrom('workspace_member')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('role', '=', 'workspace_owner')
          .where('status', '=', 'active')
          .where('user_id', '!=', userId)
          .limit(1)
          .executeTakeFirst();
        if (!otherOwner) {
          throw new HttpError(409, 'conflict', 'Cannot remove the last active workspace owner', {
            reason: 'last_workspace_owner',
          });
        }
      }

      await trx
        .deleteFrom('workspace_member')
        .where('workspace_id', '=', workspaceId)
        .where('user_id', '=', userId)
        .execute();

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

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'workspace_member.removed',
          actor_id: actorId,
          payload: { user_id: userId },
        })
        .execute();

      return { deleted: true, user_id: userId };
    });
  }

  // ---------------------------------------------------------------------------
  // Workspace Groups & Group Members
  // ---------------------------------------------------------------------------

  async listGroups(workspaceId: string): Promise<WorkspaceGroup[]> {
    const groups = await this.db
      .selectFrom('workspace_group')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('name', 'asc')
      .execute();

    if (groups.length === 0) return [];

    const members = await this.db
      .selectFrom('workspace_group_member')
      .select(['group_id', 'user_id'])
      .where('workspace_id', '=', workspaceId)
      .execute();

    const byGroup = new Map<string, string[]>();
    for (const m of members) {
      const list = byGroup.get(m.group_id) ?? [];
      list.push(m.user_id);
      byGroup.set(m.group_id, list);
    }

    return groups.map((g) => serializeWorkspaceGroup(g, byGroup.get(g.id) ?? []));
  }

  async createGroup(input: CreateWorkspaceGroupRequest): Promise<WorkspaceGroup> {
    const id = createUuidV7();
    const now = new Date();
    try {
      const inserted = await this.db
        .insertInto('workspace_group')
        .values({
          id,
          workspace_id: input.workspace_id,
          name: input.name.trim(),
          description: input.description ?? '',
          icon: input.icon ?? '👥',
          created_by: input.actor_id ?? null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return serializeWorkspaceGroup(inserted, []);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new HttpError(409, 'conflict', `Group "${input.name}" already exists in workspace`);
      }
      throw err;
    }
  }

  async updateGroup(groupId: string, input: UpdateWorkspaceGroupRequest): Promise<WorkspaceGroup> {
    const updated = await this.db
      .updateTable('workspace_group')
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        updated_at: new Date(),
      })
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', groupId)
      .returningAll()
      .executeTakeFirst()
      .catch((err: unknown) => {
        if ((err as { code?: string }).code === '23505') {
          throw new HttpError(409, 'conflict', `Group "${input.name}" already exists in workspace`);
        }
        throw err;
      });

    if (!updated) {
      throw new HttpError(404, 'not_found', `Group ${groupId} not found`);
    }

    const members = await this.listGroupMembers(input.workspace_id, groupId);
    return serializeWorkspaceGroup(
      updated,
      members.map((m) => m.user_id),
    );
  }

  async deleteGroup(workspaceId: string, groupId: string): Promise<{ deleted: true; id: string }> {
    const deleted = await this.db
      .deleteFrom('workspace_group')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', groupId)
      .returning('id')
      .executeTakeFirst();

    if (!deleted) {
      throw new HttpError(404, 'not_found', `Group ${groupId} not found`);
    }

    await this.db
      .deleteFrom('permission_rule')
      .where('workspace_id', '=', workspaceId)
      .where('subject_type', '=', 'group')
      .where('subject_id', '=', groupId)
      .execute();

    return { deleted: true, id: groupId };
  }

  async listGroupMembers(workspaceId: string, groupId: string): Promise<WorkspaceGroupMember[]> {
    const rows = await this.db
      .selectFrom('workspace_group_member')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('group_id', '=', groupId)
      .orderBy('created_at', 'asc')
      .execute();
    return rows.map(serializeGroupMember);
  }

  async addGroupMember(
    groupId: string,
    input: AddWorkspaceGroupMemberRequest,
  ): Promise<WorkspaceGroupMember> {
    const group = await this.db
      .selectFrom('workspace_group')
      .select('id')
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', groupId)
      .executeTakeFirst();
    if (!group) {
      throw new HttpError(404, 'not_found', `Group ${groupId} not found`);
    }

    const now = new Date();
    const row = await this.db
      .insertInto('workspace_group_member')
      .values({
        workspace_id: input.workspace_id,
        group_id: groupId,
        user_id: input.user_id,
        added_by: input.actor_id ?? null,
        created_at: now,
      })
      .onConflict((oc) =>
        oc.columns(['workspace_id', 'group_id', 'user_id']).doUpdateSet({
          added_by: input.actor_id ?? null,
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();

    return serializeGroupMember(row);
  }

  async removeGroupMember(
    workspaceId: string,
    groupId: string,
    userId: string,
  ): Promise<{ deleted: true; user_id: string }> {
    const deleted = await this.db
      .deleteFrom('workspace_group_member')
      .where('workspace_id', '=', workspaceId)
      .where('group_id', '=', groupId)
      .where('user_id', '=', userId)
      .returning('user_id')
      .executeTakeFirst();
    if (!deleted) {
      throw new HttpError(404, 'not_found', `User ${userId} is not a member of group ${groupId}`);
    }
    return { deleted: true, user_id: userId };
  }

  // ---------------------------------------------------------------------------
  // Teamspace Members
  // ---------------------------------------------------------------------------

  async recordEmailLoginAudit(
    userId: string,
    email: string,
    meta: { ipAddress?: string | null; userAgent?: string | null; breakGlass?: boolean } = {},
  ): Promise<void> {
    const memberships = await this.db
      .selectFrom('workspace_member')
      .select('workspace_id')
      .where('user_id', '=', userId)
      .where('status', '=', 'active')
      .execute();

    const now = new Date();
    const eventType = meta.breakGlass ? 'sso.break_glass_login' : 'auth.login_succeeded';
    for (const m of memberships) {
      await this.db
        .insertInto('event_outbox')
        .values({
          workspace_id: m.workspace_id,
          event_type: eventType,
          actor_id: userId,
          payload: JSON.stringify({
            user_id: userId,
            email,
            ip_address: meta.ipAddress ?? null,
            user_agent: meta.userAgent ?? null,
            break_glass: Boolean(meta.breakGlass),
          }),
          created_at: now,
        })
        .execute();
    }
  }

  /**
   * Emits non-sensitive auth security events (`auth.login_failed`, `auth.account_locked`,
   * `auth.mfa_failed`, `auth.mfa_locked`, `auth.rate_limited`) to `event_outbox` for all
   * active workspaces of the targeted user so they flow into the hash-chained audit log.
   */
  async recordAuthSecurityAudit(
    eventType:
      | 'auth.login_failed'
      | 'auth.account_locked'
      | 'auth.mfa_failed'
      | 'auth.mfa_locked'
      | 'auth.rate_limited',
    input: {
      userId?: string | null;
      email?: string | null;
      ipAddress?: string | null;
      userAgent?: string | null;
      failureCount?: number;
      lockoutSeconds?: number;
      lockoutCount?: number;
      reason?: string;
    },
  ): Promise<number> {
    let resolvedUserId = input.userId ?? null;
    let resolvedEmail = input.email ? input.email.trim().toLowerCase() : null;

    if (!resolvedUserId && resolvedEmail) {
      const userRow = await this.db
        .selectFrom('user')
        .select(['id', 'email'])
        .where(sql`lower(email)`, '=', resolvedEmail)
        .executeTakeFirst();
      if (userRow) {
        resolvedUserId = userRow.id;
        resolvedEmail = userRow.email;
      }
    } else if (resolvedUserId && !resolvedEmail) {
      const userRow = await this.db
        .selectFrom('user')
        .select(['email'])
        .where('id', '=', resolvedUserId)
        .executeTakeFirst();
      if (userRow) {
        resolvedEmail = userRow.email;
      }
    }

    if (!resolvedUserId) {
      return 0;
    }

    const memberships = await this.db
      .selectFrom('workspace_member')
      .select('workspace_id')
      .where('user_id', '=', resolvedUserId)
      .where('status', '=', 'active')
      .execute();

    if (memberships.length === 0) {
      return 0;
    }

    const now = new Date();
    const payload = JSON.stringify({
      user_id: resolvedUserId,
      email: resolvedEmail,
      ip_address: input.ipAddress ?? null,
      user_agent: input.userAgent ?? null,
      ...(input.failureCount !== undefined ? { failure_count: input.failureCount } : {}),
      ...(input.lockoutSeconds !== undefined ? { lockout_seconds: input.lockoutSeconds } : {}),
      ...(input.lockoutCount !== undefined ? { lockout_count: input.lockoutCount } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
    });

    for (const m of memberships) {
      await this.db
        .insertInto('event_outbox')
        .values({
          workspace_id: m.workspace_id,
          event_type: eventType,
          actor_id: resolvedUserId,
          payload,
          created_at: now,
        })
        .execute();
    }

    return memberships.length;
  }

  private async assertTeamspaceVisibilityAndManageAccess(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null,
    mode: 'read' | 'manage',
    allowSelfUserId?: string,
  ): Promise<{ id: string; visibility: 'open' | 'closed' | 'private' }> {
    const ts = await this.db
      .selectFrom('teamspace')
      .select(['id', 'visibility'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', teamspaceId)
      .executeTakeFirst();

    if (!ts) {
      throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
    }

    const actor = await this.resolveActorContext(workspaceId, actorId);
    if (actor.isLegacyOpenWorkspace) {
      return ts;
    }

    const actorMembership = actorId
      ? await this.db
          .selectFrom('teamspace_member')
          .select(['role'])
          .where('workspace_id', '=', workspaceId)
          .where('teamspace_id', '=', teamspaceId)
          .where('user_id', '=', actorId)
          .executeTakeFirst()
      : undefined;

    const isWorkspaceAdmin =
      actor.workspaceRole === 'workspace_owner' || actor.workspaceRole === 'membership_admin';

    if (ts.visibility === 'private') {
      if (!actorMembership) {
        // Legacy fallback: only allow a workspace admin to bootstrap a private teamspace that has 0 members
        if (mode === 'manage' && isWorkspaceAdmin) {
          const anyMember = await this.db
            .selectFrom('teamspace_member')
            .select('user_id')
            .where('workspace_id', '=', workspaceId)
            .where('teamspace_id', '=', teamspaceId)
            .limit(1)
            .executeTakeFirst();
          if (!anyMember) {
            return ts;
          }
        }
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }
      if (mode === 'read') {
        return ts;
      }
      if (
        actorMembership.role === 'owner' ||
        (allowSelfUserId !== undefined && actorId === allowSelfUserId)
      ) {
        return ts;
      }
      throw new HttpError(403, 'forbidden', 'Teamspace owner privileges required');
    }

    if (mode === 'read') {
      if (!actor.isNonGuestMember) {
        throw new HttpError(403, 'forbidden', 'Workspace member access required');
      }
      return ts;
    }

    if (
      actorMembership?.role === 'owner' ||
      isWorkspaceAdmin ||
      (allowSelfUserId !== undefined && actorId === allowSelfUserId)
    ) {
      return ts;
    }

    throw new HttpError(403, 'forbidden', 'Teamspace owner or workspace administrator required');
  }

  async listTeamspaceMembers(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null = null,
  ): Promise<TeamspaceMemberDetail[]> {
    await this.assertTeamspaceVisibilityAndManageAccess(workspaceId, teamspaceId, actorId, 'read');

    const rows = await this.db
      .selectFrom('teamspace_member as tm')
      .leftJoin('user as u', 'u.id', 'tm.user_id')
      .select([
        'tm.workspace_id',
        'tm.teamspace_id',
        'tm.user_id',
        'tm.role',
        'tm.created_at',
        'u.id as u_id',
        'u.name as u_name',
        'u.email as u_email',
        'u.avatar_url as u_avatar_url',
      ])
      .where('tm.workspace_id', '=', workspaceId)
      .where('tm.teamspace_id', '=', teamspaceId)
      .orderBy('tm.created_at', 'asc')
      .execute();

    return rows.map((row) => ({
      workspace_id: row.workspace_id,
      teamspace_id: row.teamspace_id,
      user_id: row.user_id,
      role: row.role,
      created_at: toIso(row.created_at),
      ...(row.u_id && row.u_email !== null && row.u_name !== null
        ? {
            user: {
              id: row.u_id,
              name: row.u_name,
              email: row.u_email,
              avatar_url: row.u_avatar_url,
            },
          }
        : {}),
    }));
  }

  /** Only active, non-guest workspace members can belong to a teamspace. */
  private async assertCanJoinTeamspace(workspaceId: string, userId: string): Promise<void> {
    const target = await this.resolveActorContext(workspaceId, userId);
    if (target.isLegacyOpenWorkspace || target.isNonGuestMember) return;
    throw new HttpError(
      409,
      'conflict',
      'Only workspace members who are not guests can join a teamspace',
    );
  }

  async addTeamspaceMember(
    teamspaceId: string,
    input: AddTeamspaceMemberRequest,
    actorId?: string | null,
  ): Promise<TeamspaceMemberDetail> {
    const effectiveActor = actorId !== undefined ? actorId : (input.actor_id ?? null);
    await this.assertTeamspaceVisibilityAndManageAccess(
      input.workspace_id,
      teamspaceId,
      effectiveActor,
      'manage',
    );

    const role = input.role ?? 'member';
    await this.assertCanJoinTeamspace(input.workspace_id, input.user_id);
    const row = await this.db.transaction().execute(async (trx) => {
      const now = new Date();
      if (role !== 'owner') {
        const owners = await trx
          .selectFrom('teamspace_member')
          .select('user_id')
          .where('workspace_id', '=', input.workspace_id)
          .where('teamspace_id', '=', teamspaceId)
          .where('role', '=', 'owner')
          .execute();
        if (owners.length === 1 && owners[0]?.user_id === input.user_id) {
          throw new HttpError(409, 'conflict', 'Cannot demote the last owner of a teamspace');
        }
      }
      const saved = await trx
        .insertInto('teamspace_member')
        .values({
          workspace_id: input.workspace_id,
          teamspace_id: teamspaceId,
          user_id: input.user_id,
          role,
          created_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['workspace_id', 'teamspace_id', 'user_id']).doUpdateSet({
            role,
          }),
        )
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'teamspace_member.added',
          actor_id: effectiveActor,
          payload: JSON.stringify({
            teamspace_id: teamspaceId,
            user_id: input.user_id,
            role,
          }),
          created_at: now,
        })
        .execute();

      return saved;
    });

    const user = await this.db
      .selectFrom('user')
      .select(['id', 'name', 'email', 'avatar_url'])
      .where('id', '=', row.user_id)
      .executeTakeFirst();

    return {
      ...serializeTeamspaceMember(row),
      ...(user ? { user } : {}),
    };
  }

  async updateTeamspaceMemberRole(
    workspaceId: string,
    teamspaceId: string,
    userId: string,
    role: TeamspaceMemberRole,
    actorId: string | null = null,
  ): Promise<TeamspaceMemberDetail> {
    await this.assertTeamspaceVisibilityAndManageAccess(
      workspaceId,
      teamspaceId,
      actorId,
      'manage',
    );

    const row = await this.db.transaction().execute(async (trx) => {
      const members = await trx
        .selectFrom('teamspace_member')
        .select(['user_id', 'role'])
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .execute();

      const target = members.find((m) => m.user_id === userId);
      if (!target) {
        throw new HttpError(404, 'not_found', `Teamspace member ${userId} not found`);
      }

      if (target.role === 'owner' && role !== 'owner') {
        const ownerCount = members.filter((m) => m.role === 'owner').length;
        if (ownerCount <= 1) {
          throw new HttpError(409, 'conflict', 'Cannot demote the last owner of a teamspace');
        }
      }

      const updated = await trx
        .updateTable('teamspace_member')
        .set({ role })
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .where('user_id', '=', userId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace_member.role_updated',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: teamspaceId,
            user_id: userId,
            role,
          }),
        })
        .execute();

      return updated;
    });

    const user = await this.db
      .selectFrom('user')
      .select(['id', 'name', 'email', 'avatar_url'])
      .where('id', '=', row.user_id)
      .executeTakeFirst();

    return {
      ...serializeTeamspaceMember(row),
      ...(user ? { user } : {}),
    };
  }

  async removeTeamspaceMember(
    workspaceId: string,
    teamspaceId: string,
    userId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; user_id: string }> {
    await this.assertTeamspaceVisibilityAndManageAccess(
      workspaceId,
      teamspaceId,
      actorId,
      'manage',
      userId,
    );

    await this.db.transaction().execute(async (trx) => {
      const members = await trx
        .selectFrom('teamspace_member')
        .select(['user_id', 'role'])
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .execute();

      const target = members.find((m) => m.user_id === userId);
      if (!target) {
        throw new HttpError(404, 'not_found', `Teamspace member ${userId} not found`);
      }

      if (target.role === 'owner') {
        const ownerCount = members.filter((m) => m.role === 'owner').length;
        if (ownerCount <= 1) {
          throw new HttpError(409, 'conflict', 'Cannot remove the last owner of a teamspace');
        }
      }

      await trx
        .deleteFrom('teamspace_member')
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .where('user_id', '=', userId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace_member.removed',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: teamspaceId,
            user_id: userId,
          }),
        })
        .execute();
    });

    return { deleted: true, user_id: userId };
  }

  // ---------------------------------------------------------------------------
  // Guest Invites (Unlimited guests per R1, strictly scoped to invited block)
  // ---------------------------------------------------------------------------

  async listGuestInvites(workspaceId: string, blockId?: string): Promise<GuestInvite[]> {
    let query = this.db
      .selectFrom('guest_invite')
      .selectAll()
      .where('workspace_id', '=', workspaceId);
    if (blockId) {
      query = query.where('block_id', '=', blockId);
    }
    const rows = await query.orderBy('created_at', 'desc').execute();
    return rows.map(serializeGuestInvite);
  }

  async getGuestInvite(workspaceId: string, inviteId: string): Promise<GuestInvite | null> {
    const row = await this.db
      .selectFrom('guest_invite')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', inviteId)
      .executeTakeFirst();
    return row ? serializeGuestInvite(row) : null;
  }

  async createGuestInvite(input: CreateGuestInviteRequest): Promise<GuestInvite> {
    // R1: Unlimited guests — zero seat-limit checks.
    if (this.securityPolicyService) {
      await this.securityPolicyService.assertGuestInvitesAllowed(
        input.workspace_id,
        input.block_id,
      );
    }
    const block = await this.db
      .selectFrom('block')
      .select(['id', 'deleted_at'])
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', input.block_id)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Target block ${input.block_id} not found`);
    }

    const id = createUuidV7();
    const token = `gst_${crypto.randomBytes(24).toString('base64url')}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (input.expires_in_days ?? 30) * 24 * 60 * 60 * 1000);

    const inserted = await this.db.transaction().execute(async (trx) => {
      const invite = await trx
        .insertInto('guest_invite')
        .values({
          id,
          workspace_id: input.workspace_id,
          email: input.email.trim().toLowerCase(),
          block_id: input.block_id,
          permission_level: input.permission_level ?? 'can_view',
          token,
          status: 'pending',
          invited_by: input.actor_id ?? null,
          accepted_by_user_id: null,
          expires_at: expiresAt,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'guest_invite.created',
          actor_id: input.actor_id ?? null,
          payload: {
            invite_id: invite.id,
            email: invite.email,
            block_id: invite.block_id,
            permission_level: invite.permission_level,
          },
        })
        .execute();

      return invite;
    });

    return serializeGuestInvite(inserted);
  }

  async acceptGuestInvite(
    input: AcceptGuestInviteRequest,
    authenticatedUserId: string | null = null,
  ): Promise<{ invite: GuestInvite; member: WorkspaceMember }> {
    const userId = authenticatedUserId;
    if (!userId) {
      throw new HttpError(
        401,
        'unauthorized',
        'An authenticated user session is required to accept a guest invite',
      );
    }

    return this.db.transaction().execute(async (trx) => {
      const invite = await trx
        .selectFrom('guest_invite')
        .selectAll()
        .where('token', '=', input.token)
        .executeTakeFirst();

      if (!invite) {
        throw new HttpError(404, 'not_found', 'Guest invite not found');
      }
      if (this.securityPolicyService) {
        await this.securityPolicyService.assertGuestInvitesAllowed(
          invite.workspace_id,
          invite.block_id,
        );
      }
      if (invite.status !== 'pending') {
        throw new HttpError(409, 'conflict', `Guest invite is already ${invite.status}`);
      }
      if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
        await trx
          .updateTable('guest_invite')
          .set({ status: 'expired', updated_at: new Date() })
          .where('id', '=', invite.id)
          .execute();
        throw new HttpError(410, 'conflict', 'Guest invite has expired');
      }

      const now = new Date();
      // Ensure user exists as a workspace member (guest if not already a member)
      const existingMember = await trx
        .selectFrom('workspace_member')
        .selectAll()
        .where('workspace_id', '=', invite.workspace_id)
        .where('user_id', '=', userId)
        .executeTakeFirst();

      const memberRow =
        existingMember ??
        (await trx
          .insertInto('workspace_member')
          .values({
            id: createUuidV7(),
            workspace_id: invite.workspace_id,
            user_id: userId,
            role: 'guest',
            invited_by: invite.invited_by,
            joined_at: now,
            created_at: now,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow());

      // Grant scoped permission rule on the invited block
      const subjectType = memberRow.role === 'guest' ? 'guest' : 'user';
      const existingRule = await trx
        .selectFrom('permission_rule')
        .select('id')
        .where('workspace_id', '=', invite.workspace_id)
        .where('block_id', '=', invite.block_id)
        .where('subject_type', '=', subjectType)
        .where('subject_id', '=', userId)
        .executeTakeFirst();

      if (existingRule) {
        await trx
          .updateTable('permission_rule')
          .set({ level: invite.permission_level, updated_at: now })
          .where('id', '=', existingRule.id)
          .execute();
      } else {
        await preserveImplicitAccess(trx, invite.workspace_id, invite.block_id);
        await trx
          .insertInto('permission_rule')
          .values({
            id: createUuidV7(),
            workspace_id: invite.workspace_id,
            block_id: invite.block_id,
            subject_type: subjectType,
            subject_id: userId,
            level: invite.permission_level,
            created_by: invite.invited_by,
            created_at: now,
            updated_at: now,
          })
          .execute();
      }

      const updatedInvite = await trx
        .updateTable('guest_invite')
        .set({
          status: 'accepted',
          accepted_by_user_id: userId,
          updated_at: now,
        })
        .where('id', '=', invite.id)
        .returningAll()
        .executeTakeFirstOrThrow();

      return {
        invite: serializeGuestInvite(updatedInvite),
        member: serializeWorkspaceMember(memberRow),
      };
    });
  }

  async revokeGuestInvite(
    workspaceId: string,
    inviteId: string,
    actorId: string | null = null,
  ): Promise<GuestInvite> {
    const updated = await this.db
      .updateTable('guest_invite')
      .set({ status: 'revoked', updated_at: new Date() })
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', inviteId)
      .returningAll()
      .executeTakeFirst();

    if (!updated) {
      throw new HttpError(404, 'not_found', `Guest invite ${inviteId} not found`);
    }

    await this.db
      .insertInto('event_outbox')
      .values({
        workspace_id: workspaceId,
        event_type: 'guest_invite.revoked',
        actor_id: actorId,
        payload: { invite_id: inviteId },
      })
      .execute();

    return serializeGuestInvite(updated);
  }

  // ---------------------------------------------------------------------------
  // Actor Context Resolution (consumed by PermissionsService)
  // ---------------------------------------------------------------------------

  async resolveActorContext(
    workspaceId: string,
    userId: string | null,
  ): Promise<ResolvedActorContext> {
    // Check whether this workspace has any explicit members yet (legacy MS-01..MS-03 workspaces have 0)
    const [anyMember, publicLinkSuppression] = await Promise.all([
      this.db
        .selectFrom('workspace_member')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .limit(1)
        .executeTakeFirst(),
      this.securityPolicyService
        ? this.securityPolicyService.getPublicLinkSuppression(workspaceId)
        : Promise.resolve({
            disablePublicLinkWorkspace: false,
            disabledPublicLinkTeamspaceIds: [] as string[],
          }),
    ]);

    const isLegacyOpenWorkspace = !anyMember;

    if (!userId) {
      return {
        workspaceId,
        userId: null,
        workspaceRole: null,
        isWorkspaceMember: false,
        isNonGuestMember: false,
        isLegacyOpenWorkspace,
        isBot: false,
        groupIds: [],
        allowedTeamspaceIds: [],
        ...publicLinkSuppression,
      };
    }

    // Integration bot users are strictly isolated: zero implicit workspace, teamspace,
    // group, public_link, or legacy-open access. Only explicit permission_rule grants apply.
    const userFlags = await this.db
      .selectFrom('user')
      .select('is_bot')
      .where('id', '=', userId)
      .executeTakeFirst();

    if (userFlags?.is_bot) {
      return {
        workspaceId,
        userId,
        workspaceRole: null,
        isWorkspaceMember: false,
        isNonGuestMember: false,
        isLegacyOpenWorkspace: false,
        isBot: true,
        groupIds: [],
        allowedTeamspaceIds: [],
        ...publicLinkSuppression,
      };
    }

    const member = await this.db
      .selectFrom('workspace_member')
      .select(['role', 'status'])
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .executeTakeFirst();

    // Suspended members (e.g. SCIM deactivation) have zero workspace, group, teamspace, or user-rule access.
    if (member?.status === 'suspended') {
      return {
        workspaceId,
        userId: null,
        workspaceRole: null,
        isWorkspaceMember: false,
        isNonGuestMember: false,
        isLegacyOpenWorkspace: false,
        isBot: false,
        groupIds: [],
        allowedTeamspaceIds: [],
        ...publicLinkSuppression,
      };
    }

    const workspaceRole = member?.role ?? null;
    const isWorkspaceMember = member !== undefined;
    const isNonGuestMember = isWorkspaceMember && workspaceRole !== 'guest';

    if (!isWorkspaceMember) {
      return {
        workspaceId,
        userId,
        workspaceRole: null,
        isWorkspaceMember: false,
        isNonGuestMember: false,
        isLegacyOpenWorkspace,
        isBot: false,
        groupIds: [],
        allowedTeamspaceIds: [],
        ...publicLinkSuppression,
      };
    }

    const groupRows = await this.db
      .selectFrom('workspace_group_member')
      .select('group_id')
      .where('workspace_id', '=', workspaceId)
      .where('user_id', '=', userId)
      .execute();

    const groupIds = groupRows.map((g) => g.group_id);

    let allowedTeamspaceIds: string[] = [];
    if (isNonGuestMember) {
      const [openTeamspaces, explicitTeamspaces] = await Promise.all([
        this.db
          .selectFrom('teamspace')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('visibility', '=', 'open')
          .where('archived_at', 'is', null)
          .execute(),
        this.db
          .selectFrom('teamspace_member')
          .select('teamspace_id')
          .where('workspace_id', '=', workspaceId)
          .where('user_id', '=', userId)
          .execute(),
      ]);

      const set = new Set<string>();
      for (const ts of openTeamspaces) set.add(ts.id);
      for (const ts of explicitTeamspaces) set.add(ts.teamspace_id);
      allowedTeamspaceIds = Array.from(set);
    }

    return {
      workspaceId,
      userId,
      workspaceRole,
      isWorkspaceMember,
      isNonGuestMember,
      isLegacyOpenWorkspace,
      isBot: false,
      groupIds,
      allowedTeamspaceIds,
      ...publicLinkSuppression,
    };
  }
}
