import {
  createUuidV7,
  type CreateTeamspaceRequest,
  type Teamspace,
  type UpdateTeamspaceRequest,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, TeamspaceRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import { parseTeamspaceSecurityPolicy } from '../security/policy-service.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function serializeTeamspace(row: TeamspaceRow): Teamspace {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    name: row.name,
    icon: row.icon,
    description: row.description,
    visibility: row.visibility,
    is_default: row.is_default,
    security_policy: parseTeamspaceSecurityPolicy(row.security_policy),
    archived_at: row.archived_at ? toIso(row.archived_at) : null,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export class TeamspacesService {
  constructor(private readonly db: Kysely<Database>) {}

  async listTeamspaces(
    workspaceId: string,
    options: { includeArchived?: boolean } = {},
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

    const rows = await query.execute();
    return rows.map(serializeTeamspace);
  }

  async getTeamspace(workspaceId: string, teamspaceId: string): Promise<Teamspace> {
    const row = await this.db
      .selectFrom('teamspace')
      .selectAll()
      .where('id', '=', teamspaceId)
      .where('workspace_id', '=', workspaceId)
      .executeTakeFirst();

    if (!row) {
      throw new HttpError(404, 'not_found', `Teamspace ${teamspaceId} not found`);
    }

    return serializeTeamspace(row);
  }

  async createTeamspace(input: CreateTeamspaceRequest): Promise<Teamspace> {
    const id = createUuidV7();
    const actorId = input.actor_id ?? null;

    const row = await this.db.transaction().execute(async (trx) => {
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
          }),
        })
        .execute();

      return inserted;
    });

    return serializeTeamspace(row);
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
          }),
        })
        .execute();

      return updated;
    });

    return serializeTeamspace(row);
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
          payload: JSON.stringify({ teamspace_id: teamspaceId }),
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
          payload: JSON.stringify({ teamspace_id: teamspaceId }),
        })
        .execute();

      return updated;
    });

    return serializeTeamspace(row);
  }
}
