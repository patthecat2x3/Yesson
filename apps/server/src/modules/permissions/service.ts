import {
  type EffectivePermissionLevel,
  type EffectivePermissionResponse,
  type PermissionAction,
  type PermissionRule,
  type UpsertPermissionRuleRequest,
  createUuidV7,
  levelSatisfiesAction,
  rankToEffectivePermissionLevel,
} from '@yesson/contracts';
import { type Kysely, type RawBuilder, type Transaction, sql } from 'kysely';
import type { Database, PermissionRuleRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { IdentityService, ResolvedActorContext } from '../identity/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import {
  hasOtherFullAccessRule,
  pinFullAccess,
  preserveImplicitAccess,
} from './implicit-access.js';
import { buildAclCteBody, buildReadableBlockIdsSubquery } from './sql-predicates.js';
import { toIso } from '../../lib/helpers.js';

function serializeRule(row: PermissionRuleRow): PermissionRule {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    block_id: row.block_id,
    subject_type: row.subject_type,
    subject_id: row.subject_id,
    level: row.level,
    created_by: row.created_by,
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function isOwnFullAccessRule(row: PermissionRuleRow, actorId: string | null): boolean {
  return (
    actorId !== null &&
    row.subject_id === actorId &&
    (row.subject_type === 'user' || row.subject_type === 'guest') &&
    row.level === 'full_access'
  );
}

interface EffectiveAclQueryRow {
  target_id: string;
  effective_rank: number | string;
  inherited_from_block_id: string | null;
  restrict_access_boundary_id: string | null;
}

export class PermissionsService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly identityService: IdentityService,
    private readonly securityPolicyService?: SecurityPolicyService,
  ) {}

  async resolveActor(workspaceId: string, actorId: string | null): Promise<ResolvedActorContext> {
    return this.identityService.resolveActorContext(workspaceId, actorId);
  }

  /**
   * Evaluates the effective inherited permission level for `actorId` on `blockId`,
   * honoring `restrict_access = true` breaks and per-subject nearest-depth overrides.
   */
  async evaluate(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
    preResolvedActor?: ResolvedActorContext,
  ): Promise<EffectivePermissionResponse> {
    const actor = preResolvedActor ?? (await this.resolveActor(workspaceId, actorId));
    const cteBody = buildAclCteBody(actor, { targetBlockId: blockId });

    const result = await sql<EffectiveAclQueryRow>`
      WITH RECURSIVE ${cteBody}
      SELECT
        target_id,
        effective_rank,
        inherited_from_block_id,
        restrict_access_boundary_id
      FROM acl_effective
    `.execute(this.db);

    const row = result.rows[0];
    const rank = row ? Number(row.effective_rank) : 0;
    const level: EffectivePermissionLevel = rankToEffectivePermissionLevel(rank);

    return {
      workspace_id: workspaceId,
      block_id: blockId,
      actor_id: actorId,
      level,
      inherited_from_block_id: rank > 0 ? (row?.inherited_from_block_id ?? null) : null,
      restrict_access_boundary_id: row?.restrict_access_boundary_id ?? null,
      capabilities: {
        can_read: levelSatisfiesAction(level, 'read'),
        can_comment: levelSatisfiesAction(level, 'comment'),
        can_edit_content: levelSatisfiesAction(level, 'edit_content'),
        can_edit: levelSatisfiesAction(level, 'edit'),
        can_share: levelSatisfiesAction(level, 'share'),
        can_delete: levelSatisfiesAction(level, 'delete'),
      },
    };
  }

  async can(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
    action: PermissionAction,
  ): Promise<boolean> {
    const eff = await this.evaluate(workspaceId, blockId, actorId);
    return levelSatisfiesAction(eff.level, action);
  }

  /**
   * Strict zero-leak assertion:
   * - If the actor cannot even `read` the block (`level === 'none'`), throws `404 not_found`
   *   so unauthorized callers never learn whether a restricted/foreign block ID exists.
   * - If the actor CAN `read` the block but lacks the requested action level, throws `403 forbidden`.
   */
  async assertCan(
    workspaceId: string,
    blockId: string,
    actorId: string | null,
    action: PermissionAction,
  ): Promise<EffectivePermissionResponse> {
    const eff = await this.evaluate(workspaceId, blockId, actorId);
    if (eff.level === 'none') {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }
    if (!levelSatisfiesAction(eff.level, action)) {
      throw new HttpError(
        403,
        'forbidden',
        `Insufficient permission (${eff.level}) to perform "${action}" on block ${blockId}`,
      );
    }
    return eff;
  }

  /**
   * Batch-evaluates readable block IDs in a single SQL recursive CTE query.
   */
  async getReadableBlockIds(
    workspaceId: string,
    actorId: string | null,
    candidateBlockIds?: readonly string[],
    minRank = 1,
  ): Promise<Set<string>> {
    if (candidateBlockIds && candidateBlockIds.length === 0) {
      return new Set<string>();
    }
    const actor = await this.resolveActor(workspaceId, actorId);
    const cteBody = buildAclCteBody(actor, {
      ...(candidateBlockIds ? { candidateBlockIds } : {}),
    });

    const result = await sql<{ target_id: string }>`
      WITH RECURSIVE ${cteBody}
      SELECT target_id
      FROM acl_effective
      WHERE effective_rank >= ${minRank}
    `.execute(this.db);

    return new Set(result.rows.map((r) => r.target_id));
  }

  /**
   * Returns a SQL subquery helper (`SELECT target_id FROM ...`) ready to inject
   * directly into `WHERE b.id IN (...)` in Search, Backlinks, Graph, and Queries.
   */
  async getReadableBlocksSql(
    workspaceId: string,
    actorId: string | null,
    options: { minRank?: number; candidateBlockIds?: readonly string[] } = {},
  ): Promise<{ actor: ResolvedActorContext; subquery: RawBuilder<unknown> }> {
    const actor = await this.resolveActor(workspaceId, actorId);
    const subquery = buildReadableBlockIdsSubquery(actor, options);
    return { actor, subquery };
  }

  // ---------------------------------------------------------------------------
  // Permission Rules CRUD & Restrict Access
  // ---------------------------------------------------------------------------

  async listRules(
    workspaceId: string,
    blockId: string,
    actorId: string | null = null,
  ): Promise<PermissionRule[]> {
    await this.assertCan(workspaceId, blockId, actorId, 'read');
    const rows = await this.db
      .selectFrom('permission_rule')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('block_id', '=', blockId)
      .orderBy('created_at', 'asc')
      .execute();
    return rows.map(serializeRule);
  }

  async upsertRule(
    input: UpsertPermissionRuleRequest,
    enforceActorId: string | null = null,
    options: { skipAclCheck?: boolean } = {},
  ): Promise<PermissionRule> {
    const actorId = enforceActorId ?? null;
    if (!options.skipAclCheck) {
      await this.assertCan(input.workspace_id, input.block_id, actorId, 'share');
    }

    if (this.securityPolicyService) {
      if (input.subject_type === 'public_link') {
        await this.securityPolicyService.assertPublicSharingAllowed(
          input.workspace_id,
          input.block_id,
        );
      } else if (input.subject_type === 'guest') {
        await this.securityPolicyService.assertGuestInvitesAllowed(
          input.workspace_id,
          input.block_id,
        );
      }
    }

    const block = await this.db
      .selectFrom('block')
      .select(['id', 'deleted_at'])
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', input.block_id)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Block ${input.block_id} not found`);
    }

    const now = new Date();
    const subjectId = input.subject_id ?? null;

    return this.db.transaction().execute(async (trx) => {
      let existingQuery = trx
        .selectFrom('permission_rule')
        .selectAll()
        .where('workspace_id', '=', input.workspace_id)
        .where('block_id', '=', input.block_id)
        .where('subject_type', '=', input.subject_type);

      existingQuery =
        subjectId === null
          ? existingQuery.where('subject_id', 'is', null)
          : existingQuery.where('subject_id', '=', subjectId);

      const existing = await existingQuery.executeTakeFirst();

      if (existing) {
        if (isOwnFullAccessRule(existing, actorId) && input.level !== 'full_access') {
          await this.assertNotLastFullAccess(trx, existing);
        }
      } else if (input.keep_general_access) {
        await preserveImplicitAccess(trx, input.workspace_id, input.block_id);
      }

      const saved = existing
        ? await trx
            .updateTable('permission_rule')
            .set({
              level: input.level,
              updated_at: now,
            })
            .where('id', '=', existing.id)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await trx
            .insertInto('permission_rule')
            .values({
              id: createUuidV7(),
              workspace_id: input.workspace_id,
              block_id: input.block_id,
              subject_type: input.subject_type,
              subject_id: subjectId,
              level: input.level,
              created_by: actorId,
              created_at: now,
              updated_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'permission_rule.upserted',
          actor_id: actorId,
          payload: {
            rule_id: saved.id,
            block_id: saved.block_id,
            subject_type: saved.subject_type,
            subject_id: saved.subject_id,
            level: saved.level,
          },
        })
        .execute();

      return serializeRule(saved);
    });
  }

  /** Keeps people from removing their own way to manage a page that nobody else can manage. */
  private async assertNotLastFullAccess(
    trx: Transaction<Database>,
    rule: PermissionRuleRow,
  ): Promise<void> {
    if (!(await hasOtherFullAccessRule(trx, rule.workspace_id, rule.block_id, rule.id))) {
      throw new HttpError(
        409,
        'conflict',
        'Give someone else full access before you give up your own',
      );
    }
  }

  async deleteRule(
    workspaceId: string,
    ruleId: string,
    actorId: string | null = null,
  ): Promise<{ deleted: true; id: string; block_id: string }> {
    const existing = await this.db
      .selectFrom('permission_rule')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', ruleId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Permission rule ${ruleId} not found`);
    }

    await this.assertCan(workspaceId, existing.block_id, actorId, 'share');

    await this.db.transaction().execute(async (trx) => {
      if (isOwnFullAccessRule(existing, actorId)) {
        await this.assertNotLastFullAccess(trx, existing);
      }
      await trx
        .deleteFrom('permission_rule')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', ruleId)
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'permission_rule.deleted',
          actor_id: actorId,
          payload: {
            rule_id: ruleId,
            block_id: existing.block_id,
            subject_type: existing.subject_type,
            subject_id: existing.subject_id,
          },
        })
        .execute();
    });

    return { deleted: true, id: ruleId, block_id: existing.block_id };
  }

  async setRestrictAccess(
    workspaceId: string,
    blockId: string,
    restrictAccess: boolean,
    actorId: string | null = null,
  ): Promise<{ block_id: string; restrict_access: boolean }> {
    await this.assertCan(workspaceId, blockId, actorId, 'share');

    const block = await this.db
      .selectFrom('block')
      .select(['id', 'parent_id', 'restrict_access', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', blockId)
      .executeTakeFirst();

    if (!block || block.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    const now = new Date();
    await this.db.transaction().execute(async (trx) => {
      if (!restrictAccess && block.restrict_access && block.parent_id) {
        // The page inherits again. If its parent is only implicitly open, the rules this page
        // gathered while restricted would keep it closed.
        await preserveImplicitAccess(trx, workspaceId, blockId, block.parent_id);
      }
      await trx
        .updateTable('block')
        .set({ restrict_access: restrictAccess, updated_at: now })
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', blockId)
        .execute();

      // When enabling restrict_access, ensure the acting user retains explicit full_access
      if (restrictAccess && actorId) {
        await pinFullAccess(trx, workspaceId, blockId, actorId);
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'block.restrict_access_updated',
          actor_id: actorId,
          payload: {
            block_id: blockId,
            restrict_access: restrictAccess,
          },
        })
        .execute();
    });

    return { block_id: blockId, restrict_access: restrictAccess };
  }
}
