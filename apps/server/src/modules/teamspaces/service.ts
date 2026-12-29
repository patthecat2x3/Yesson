import {
  createUuidV7,
  type CreateTeamspaceRequest,
  type Teamspace,
  type TeamspaceMemberDetail,
  type UpdateTeamspaceRequest,
} from '@yesson/contracts';
import type { Kysely, Transaction } from 'kysely';
import type { Database, TeamspaceRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { IdentityService } from '../identity/service.js';
import { parseTeamspaceSecurityPolicy } from '../security/policy-service.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializeTeamspace(
  row: TeamspaceRow,
  meta?: {
    memberCount?: number;
    currentUserRole?: 'owner' | 'member' | null;
    isMember?: boolean;
  },
): Teamspace {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    name: row.name,
    icon: row.icon,
    description: row.description,
    visibility: row.visibility,
    is_default: row.is_default,
    security_policy: parseTeamspaceSecurityPolicy(row.security_policy),
    ...(meta?.memberCount !== undefined ? { member_count: meta.memberCount } : {}),
    ...(meta?.currentUserRole !== undefined ? { current_user_role: meta.currentUserRole } : {}),
    ...(meta?.isMember !== undefined ? { is_member: meta.isMember } : {}),
    archived_at: row.archived_at ? toIso(row.archived_at) : null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export class TeamspacesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly identityService?: IdentityService,
  ) {}

  private async isWorkspaceAdminRole(
    workspaceId: string,
    actorId: string | null,
  ): Promise<{ isLegacyOpen: boolean; isAdmin: boolean; isNonGuestMember: boolean }> {
    if (!this.identityService) {
      return { isLegacyOpen: true, isAdmin: true, isNonGuestMember: true };
    }
    const actor = await this.identityService.resolveActorContext(workspaceId, actorId);
    const isAdmin =
      actor.isLegacyOpenWorkspace ||
      actor.workspaceRole === 'workspace_owner' ||
      actor.workspaceRole === 'membership_admin';
    return {
      isLegacyOpen: actor.isLegacyOpenWorkspace,
      isAdmin,
      isNonGuestMember: actor.isNonGuestMember,
    };
  }

  private async assertCanManageTeamspace(
    trx: Kysely<Database> | Transaction<Database>,
    workspaceId: string,
    row: TeamspaceRow,
    actorId: string | null,
  ): Promise<void> {
    if (!this.identityService) {
      return;
    }
    const { isLegacyOpen, isAdmin } = await this.isWorkspaceAdminRole(workspaceId, actorId);
    if (isLegacyOpen) {
      return;
    }

    const membership = actorId
      ? await trx
          .selectFrom('teamspace_member')
          .select(['role'])
          .where('workspace_id', '=', workspaceId)
          .where('teamspace_id', '=', row.id)
          .where('user_id', '=', actorId)
          .executeTakeFirst()
      : undefined;

    if (membership?.role === 'owner') {
      return;
    }

    if (row.visibility === 'private') {
      // Zero-leak: non-members cannot discover or mutate a private teamspace unless it has
      // zero owners (legacy-created) and the actor is a workspace admin.
      if (!membership) {
        if (isAdmin) {
          const anyMember = await trx
            .selectFrom('teamspace_member')
            .select('user_id')
            .where('workspace_id', '=', workspaceId)
            .where('teamspace_id', '=', row.id)
            .limit(1)
            .executeTakeFirst();
          if (!anyMember) {
            return;
          }
        }
        throw new HttpError(404, 'not_found', `Teamspace ${row.id} not found`);
      }
      throw new HttpError(403, 'forbidden', 'Teamspace owner privileges required');
    }

    if (isAdmin) {
      return;
    }

    throw new HttpError(403, 'forbidden', 'Teamspace owner or workspace administrator required');
  }

  /**
   * Enforces zero-leak visibility when creating or moving a page into a teamspace.
   * Non-members receive `404` for `private` teamspaces (zero-leak) and `403` for `closed`.
   */
  async assertCanPlaceBlockInTeamspace(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null,
  ): Promise<void> {
    if (!this.identityService) {
      return;
    }
    const actor = await this.identityService.resolveActorContext(workspaceId, actorId);
    if (actor.isLegacyOpenWorkspace) {
      return;
    }

    const ts = await this.db
      .selectFrom('teamspace')
      .select(['id', 'visibility', 'archived_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', teamspaceId)
      .executeTakeFirst();

    if (!ts || ts.archived_at !== null) {
      throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
    }

    if (!actor.isNonGuestMember || !actor.userId) {
      if (ts.visibility === 'private') {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }
      throw new HttpError(403, 'forbidden', 'Workspace member access required for teamspace');
    }

    if (ts.visibility === 'open') {
      return;
    }

    const membership = await this.db
      .selectFrom('teamspace_member')
      .select('role')
      .where('workspace_id', '=', workspaceId)
      .where('teamspace_id', '=', teamspaceId)
      .where('user_id', '=', actor.userId)
      .executeTakeFirst();

    if (!membership) {
      if (ts.visibility === 'private') {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }
      throw new HttpError(
        403,
        'forbidden',
        'Membership is required to add or move pages into a closed teamspace',
      );
    }
  }

  async listTeamspaces(
    workspaceId: string,
    options: { includeArchived?: boolean; actorId?: string | null } = {},
  ): Promise<Teamspace[]> {
    let query = this.db
      .selectFrom('teamspace')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .orderBy('is_default', 'desc')
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc');

    if (!options.includeArchived) {
      query = query.where('archived_at', 'is', null);
    }

    const [rows, memberRows] = await Promise.all([
      query.execute(),
      this.db
        .selectFrom('teamspace_member')
        .select(['teamspace_id', 'user_id', 'role'])
        .where('workspace_id', '=', workspaceId)
        .execute(),
    ]);

    const countByTs = new Map<string, number>();
    const actorRoleByTs = new Map<string, 'owner' | 'member'>();
    const actorId = options.actorId ?? null;

    for (const m of memberRows) {
      countByTs.set(m.teamspace_id, (countByTs.get(m.teamspace_id) ?? 0) + 1);
      if (actorId && m.user_id === actorId) {
        actorRoleByTs.set(m.teamspace_id, m.role);
      }
    }

    let visibleRows = rows;
    if (this.identityService) {
      const actor = await this.identityService.resolveActorContext(workspaceId, actorId);
      if (!actor.isLegacyOpenWorkspace) {
        if (!actor.isNonGuestMember) {
          visibleRows = [];
        } else {
          visibleRows = rows.filter(
            (row) => row.visibility !== 'private' || actorRoleByTs.has(row.id),
          );
        }
      }
    }

    return visibleRows.map((row) =>
      serializeTeamspace(row, {
        memberCount: countByTs.get(row.id) ?? 0,
        currentUserRole: actorRoleByTs.get(row.id) ?? null,
        isMember: actorRoleByTs.has(row.id),
      }),
    );
  }

  async getTeamspace(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null = null,
  ): Promise<Teamspace> {
    const row = await this.db
      .selectFrom('teamspace')
      .selectAll()
      .where('id', '=', teamspaceId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
    }

    const members = await this.db
      .selectFrom('teamspace_member')
      .select(['user_id', 'role'])
      .where('workspace_id', '=', workspaceId)
      .where('teamspace_id', '=', teamspaceId)
      .execute();

    const actorMembership = actorId ? members.find((m) => m.user_id === actorId) : undefined;

    if (this.identityService) {
      const actor = await this.identityService.resolveActorContext(workspaceId, actorId);
      if (!actor.isLegacyOpenWorkspace) {
        if (row.visibility === 'private') {
          if (!actor.isNonGuestMember || !actorMembership) {
            throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
          }
        } else if (!actor.isNonGuestMember) {
          throw new HttpError(403, 'forbidden', 'Workspace member access required');
        }
      }
    }

    return serializeTeamspace(row, {
      memberCount: members.length,
      currentUserRole: actorMembership?.role ?? null,
      isMember: actorMembership !== undefined,
    });
  }

  async createTeamspace(input: CreateTeamspaceRequest): Promise<Teamspace> {
    const id = input.id ?? createUuidV7();
    const actorId = input.actor_id ?? null;

    if (this.identityService) {
      const actor = await this.identityService.resolveActorContext(input.workspace_id, actorId);
      if (!actor.isLegacyOpenWorkspace) {
        if (!actorId) {
          throw new HttpError(401, 'unauthorized', 'Authentication required to create teamspaces');
        }
        if (!actor.isNonGuestMember) {
          throw new HttpError(
            403,
            'forbidden',
            'Workspace member access required to create teamspaces',
          );
        }
      }
    }

    const row = await this.db.transaction().execute(async (trx) => {
      const now = new Date();
      const inserted = await trx
        .insertInto('teamspace')
        .values({
          id,
          workspace_id: input.workspace_id,
          name: input.name,
          icon: input.icon ?? '🏛️',
          description: input.description ?? '',
          visibility: input.visibility ?? 'open',
          is_default: input.is_default ?? false,
          security_policy: JSON.stringify(parseTeamspaceSecurityPolicy(input.security_policy)),
          archived_at: null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      if (actorId) {
        await trx
          .insertInto('teamspace_member')
          .values({
            workspace_id: input.workspace_id,
            teamspace_id: inserted.id,
            user_id: actorId,
            role: 'owner',
            created_at: now,
          })
          .onConflict((oc) =>
            oc.columns(['workspace_id', 'teamspace_id', 'user_id']).doUpdateSet({ role: 'owner' }),
          )
          .execute();
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'teamspace.created',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: inserted.id,
            name: inserted.name,
            visibility: inserted.visibility,
            is_default: inserted.is_default,
          }),
        })
        .execute();

      return inserted;
    });

    return serializeTeamspace(row, {
      memberCount: actorId ? 1 : 0,
      currentUserRole: actorId ? 'owner' : null,
      isMember: Boolean(actorId),
    });
  }

  async updateTeamspace(teamspaceId: string, input: UpdateTeamspaceRequest): Promise<Teamspace> {
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('teamspace')
        .selectAll()
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', input.workspace_id)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      await this.assertCanManageTeamspace(trx, input.workspace_id, existing, actorId);

      const changedFields: string[] = [];
      const patch: Record<string, unknown> = { updated_at: new Date() };

      if (input.name !== undefined) {
        patch['name'] = input.name;
        changedFields.push('name');
      }
      if (input.icon !== undefined) {
        patch['icon'] = input.icon;
        changedFields.push('icon');
      }
      if (input.description !== undefined) {
        patch['description'] = input.description;
        changedFields.push('description');
      }
      if (input.visibility !== undefined) {
        patch['visibility'] = input.visibility;
        changedFields.push('visibility');
      }
      if (input.is_default !== undefined) {
        patch['is_default'] = input.is_default;
        changedFields.push('is_default');
      }
      if (input.security_policy !== undefined) {
        const merged = {
          ...parseTeamspaceSecurityPolicy(existing.security_policy),
          ...parseTeamspaceSecurityPolicy(input.security_policy),
        };
        patch['security_policy'] = JSON.stringify(merged);
        changedFields.push('security_policy');
      }

      const updated = await trx
        .updateTable('teamspace')
        .set(patch)
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', input.workspace_id)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'teamspace.updated',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: updated.id,
            changed_fields: changedFields,
            name: updated.name,
            visibility: updated.visibility,
            is_default: updated.is_default,
          }),
        })
        .execute();

      return updated;
    });

    const members = await this.db
      .selectFrom('teamspace_member')
      .select(['user_id', 'role'])
      .where('workspace_id', '=', input.workspace_id)
      .where('teamspace_id', '=', teamspaceId)
      .execute();
    const actorMembership = actorId ? members.find((m) => m.user_id === actorId) : undefined;

    return serializeTeamspace(row, {
      memberCount: members.length,
      currentUserRole: actorMembership?.role ?? null,
      isMember: actorMembership !== undefined,
    });
  }

  async archiveTeamspace(
    teamspaceId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<Teamspace> {
    const row = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('teamspace')
        .selectAll()
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      await this.assertCanManageTeamspace(trx, workspaceId, existing, actorId);

      const now = new Date();
      const updated = await trx
        .updateTable('teamspace')
        .set({ archived_at: now, updated_at: now })
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace.archived',
          actor_id: actorId,
          payload: JSON.stringify({ teamspace_id: teamspaceId, name: updated.name }),
        })
        .execute();

      return updated;
    });

    return serializeTeamspace(row);
  }

  async restoreTeamspace(
    teamspaceId: string,
    workspaceId: string,
    actorId: string | null = null,
  ): Promise<Teamspace> {
    const row = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('teamspace')
        .selectAll()
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', workspaceId)
        .executeTakeFirst();

      if (!existing) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      await this.assertCanManageTeamspace(trx, workspaceId, existing, actorId);

      const now = new Date();
      const updated = await trx
        .updateTable('teamspace')
        .set({ archived_at: null, updated_at: now })
        .where('id', '=', teamspaceId)
        .where('workspace_id', '=', workspaceId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace.restored',
          actor_id: actorId,
          payload: JSON.stringify({ teamspace_id: teamspaceId, name: updated.name }),
        })
        .execute();

      return updated;
    });

    return serializeTeamspace(row);
  }

  async joinTeamspace(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null,
  ): Promise<TeamspaceMemberDetail> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required to join a teamspace');
    }

    if (this.identityService) {
      const actor = await this.identityService.resolveActorContext(workspaceId, actorId);
      if (!actor.isLegacyOpenWorkspace && !actor.isNonGuestMember) {
        throw new HttpError(403, 'forbidden', 'Only workspace members can join teamspaces');
      }
    }

    const row = await this.db.transaction().execute(async (trx) => {
      const ts = await trx
        .selectFrom('teamspace')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', teamspaceId)
        .where('archived_at', 'is', null)
        .executeTakeFirst();

      if (!ts) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      const existing = await trx
        .selectFrom('teamspace_member')
        .selectAll()
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .where('user_id', '=', actorId)
        .executeTakeFirst();

      if (existing) {
        return existing;
      }

      if (ts.visibility === 'private') {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      if (ts.visibility === 'closed') {
        throw new HttpError(
          403,
          'forbidden',
          'Closed teamspaces require an invitation from a teamspace owner',
        );
      }

      const now = new Date();
      const inserted = await trx
        .insertInto('teamspace_member')
        .values({
          workspace_id: workspaceId,
          teamspace_id: teamspaceId,
          user_id: actorId,
          role: 'member',
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace_member.added',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: teamspaceId,
            user_id: actorId,
            role: 'member',
            self_joined: true,
          }),
        })
        .execute();

      return inserted;
    });

    const user = await this.db
      .selectFrom('user')
      .select(['id', 'name', 'email', 'avatar_url'])
      .where('id', '=', row.user_id)
      .executeTakeFirst();

    return {
      workspace_id: row.workspace_id,
      teamspace_id: row.teamspace_id,
      user_id: row.user_id,
      role: row.role,
      created_at: toIso(row.created_at),
      ...(user ? { user } : {}),
    };
  }

  async leaveTeamspace(
    workspaceId: string,
    teamspaceId: string,
    actorId: string | null,
  ): Promise<{ left: true; teamspace_id: string; user_id: string }> {
    if (!actorId) {
      throw new HttpError(401, 'unauthorized', 'Authentication required to leave a teamspace');
    }

    await this.db.transaction().execute(async (trx) => {
      const ts = await trx
        .selectFrom('teamspace')
        .select(['id', 'visibility'])
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', teamspaceId)
        .executeTakeFirst();

      if (!ts) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
      }

      const members = await trx
        .selectFrom('teamspace_member')
        .select(['user_id', 'role'])
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .execute();

      const current = members.find((m) => m.user_id === actorId);
      if (!current) {
        throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} membership not found`);
      }

      if (current.role === 'owner') {
        const ownerCount = members.filter((m) => m.role === 'owner').length;
        if (ownerCount <= 1 && (members.length > 1 || ts.visibility === 'private')) {
          throw new HttpError(
            409,
            'conflict',
            'Assign another teamspace owner before leaving this teamspace',
          );
        }
      }

      await trx
        .deleteFrom('teamspace_member')
        .where('workspace_id', '=', workspaceId)
        .where('teamspace_id', '=', teamspaceId)
        .where('user_id', '=', actorId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'teamspace_member.removed',
          actor_id: actorId,
          payload: JSON.stringify({
            teamspace_id: teamspaceId,
            user_id: actorId,
            self_left: true,
          }),
        })
        .execute();
    });

    return { left: true, teamspace_id: teamspaceId, user_id: actorId };
  }
}
