import {
  type EffectivePermissionResponse,
  type PermissionLevel,
  type ShareEntry,
  type ShareGeneralAccess,
  type ShareInviteRequest,
  type ShareInviteResult,
  type ShareSnapshot,
  type UpdateGeneralAccessRequest,
  createUuidV7,
} from '@yesson/contracts';
import { type Kysely, sql } from 'kysely';
import type { Database } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { IdentityService } from '../identity/service.js';
import type { SecurityPolicyService } from '../security/policy-service.js';
import type { PermissionsService } from './service.js';

interface ChainRow {
  id: string;
  parent_id: string | null;
  title: string;
  restrict_access: boolean;
  depth: number | string;
}

interface ChainRuleRow {
  id: string;
  block_id: string;
  subject_type: string;
  subject_id: string | null;
  level: PermissionLevel;
}

const LEVEL_RANK: Record<PermissionLevel, number> = {
  can_view: 1,
  can_comment: 2,
  can_edit_content: 3,
  can_edit: 4,
  full_access: 5,
};

export interface SharingRequestContext {
  actorId: string | null;
  /** `true` whenever ACL checks must run (authenticated actor or anonymous public-link request). */
  enforce: boolean;
}

/**
 * Share Menu backend (`SDD-04` §2.3).
 *
 * All reads are permission-filtered with the canonical ACL engine:
 * - Callers without `read` receive `404` (existence is never disclosed).
 * - Ancestor titles in inherited badges are redacted when the actor cannot read the ancestor.
 * - Member emails and pending guest invites are only exposed to actors with `share` capability.
 */
export class SharingService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly identityService: IdentityService,
    private readonly permissionsService: PermissionsService,
    private readonly securityPolicyService?: SecurityPolicyService,
  ) {}

  private async loadChain(workspaceId: string, blockId: string): Promise<ChainRow[]> {
    const result = await sql<ChainRow>`
      WITH RECURSIVE chain AS (
        SELECT b.id, b.parent_id, b.title, b.restrict_access, 0 AS depth
        FROM block b
        WHERE b.workspace_id = ${workspaceId}::uuid
          AND b.id = ${blockId}::uuid
          AND b.deleted_at IS NULL
        UNION ALL
        SELECT p.id, p.parent_id, p.title, p.restrict_access, c.depth + 1
        FROM chain c
        INNER JOIN block p
          ON p.id = c.parent_id
         AND p.workspace_id = ${workspaceId}::uuid
        WHERE c.restrict_access = false
          AND c.depth < 64
      )
      SELECT id, parent_id, title, restrict_access, depth FROM chain ORDER BY depth ASC
    `.execute(this.db);
    return result.rows;
  }

  private async evaluateFor(
    workspaceId: string,
    blockId: string,
    ctx: SharingRequestContext,
  ): Promise<EffectivePermissionResponse | null> {
    if (!ctx.enforce) return null;
    return this.permissionsService.evaluate(workspaceId, blockId, ctx.actorId);
  }

  async getSnapshot(
    workspaceId: string,
    blockId: string,
    ctx: SharingRequestContext,
  ): Promise<ShareSnapshot> {
    const chain = await this.loadChain(workspaceId, blockId);
    const self = chain[0];
    if (!self) {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    const eff = await this.evaluateFor(workspaceId, blockId, ctx);
    if (eff && eff.level === 'none') {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    const canShare = eff ? eff.capabilities.can_share : true;
    const chainIds = chain.map((c) => c.id);
    const depthById = new Map(chain.map((c) => [c.id, Number(c.depth)]));
    const titleById = new Map(chain.map((c) => [c.id, c.title]));

    // Ancestor titles are only disclosed when the actor can read that ancestor.
    const readableChain = ctx.enforce
      ? await this.permissionsService.getReadableBlockIds(workspaceId, ctx.actorId, chainIds)
      : new Set(chainIds);
    const visibleTitle = (id: string): string | null =>
      readableChain.has(id) ? (titleById.get(id) ?? null) : null;

    const rules = (await this.db
      .selectFrom('permission_rule as pr')
      .leftJoin('user as u', (join) =>
        join.on('pr.subject_type', '=', 'user').onRef('u.id', '=', 'pr.subject_id'),
      )
      .select(['pr.id', 'pr.block_id', 'pr.subject_type', 'pr.subject_id', 'pr.level'])
      .where('pr.workspace_id', '=', workspaceId)
      .where('pr.block_id', 'in', chainIds)
      .where((eb) => eb.or([eb('u.is_bot', 'is', null), eb('u.is_bot', '=', false)]))
      .execute()) as ChainRuleRow[];

    // Nearest-depth rule per (subject_type, subject_id) — identical to the ACL engine.
    const nearest = new Map<string, ChainRuleRow>();
    for (const rule of rules) {
      const key = `${rule.subject_type}:${rule.subject_id ?? '-'}`;
      const existing = nearest.get(key);
      if (
        !existing ||
        (depthById.get(rule.block_id) ?? 0) < (depthById.get(existing.block_id) ?? 0)
      ) {
        nearest.set(key, rule);
      }
    }

    const top = chain[chain.length - 1]!;
    const generalAccess = this.resolveGeneralAccess(
      [...nearest.values()],
      rules.length > 0,
      top.restrict_access,
      blockId,
      visibleTitle,
    );

    const entries = await this.buildEntries(
      workspaceId,
      [...nearest.values()],
      blockId,
      canShare,
      visibleTitle,
    );

    const pendingInvites = canShare
      ? (await this.identityService.listGuestInvites(workspaceId, blockId))
          .filter((inv) => inv.status === 'pending')
          .map((inv) => ({
            id: inv.id,
            email: inv.email,
            level: inv.permission_level,
            created_at: inv.created_at,
          }))
      : [];

    const level = eff?.level ?? 'full_access';
    return {
      workspace_id: workspaceId,
      block_id: blockId,
      title: self.title,
      parent_id: self.parent_id,
      is_top_level: self.parent_id === null,
      restrict_access: self.restrict_access,
      actor_level: level,
      capabilities: eff?.capabilities ?? {
        can_read: true,
        can_comment: true,
        can_edit_content: true,
        can_edit: true,
        can_share: true,
        can_delete: true,
      },
      general_access: generalAccess,
      entries,
      pending_invites: pendingInvites,
    };
  }

  private resolveGeneralAccess(
    nearestRules: ChainRuleRow[],
    chainHasRules: boolean,
    topRestricted: boolean,
    blockId: string,
    visibleTitle: (id: string) => string | null,
  ): ShareGeneralAccess {
    const publicRule = nearestRules.find((r) => r.subject_type === 'public_link');
    const workspaceRule = nearestRules.find((r) => r.subject_type === 'workspace');
    const chosen = publicRule ?? workspaceRule;
    if (chosen) {
      const inherited = chosen.block_id !== blockId;
      return {
        mode: chosen.subject_type === 'public_link' ? 'public_link' : 'workspace',
        level: chosen.level,
        source: inherited ? 'inherited' : 'explicit',
        inherited_from_block_id: inherited ? chosen.block_id : null,
        inherited_from_title: inherited ? visibleTitle(chosen.block_id) : null,
      };
    }
    if (!chainHasRules && !topRestricted) {
      // No rules anywhere in the chain: workspace members implicitly hold Full access.
      return {
        mode: 'workspace',
        level: 'full_access',
        source: 'implicit',
        inherited_from_block_id: null,
        inherited_from_title: null,
      };
    }
    return {
      mode: 'private',
      level: null,
      source: 'explicit',
      inherited_from_block_id: null,
      inherited_from_title: null,
    };
  }

  private async buildEntries(
    workspaceId: string,
    nearestRules: ChainRuleRow[],
    blockId: string,
    canShare: boolean,
    visibleTitle: (id: string) => string | null,
  ): Promise<ShareEntry[]> {
    const subjectRules = nearestRules.filter(
      (r): r is ChainRuleRow & { subject_id: string } =>
        r.subject_id !== null &&
        (r.subject_type === 'user' ||
          r.subject_type === 'guest' ||
          r.subject_type === 'group' ||
          r.subject_type === 'teamspace'),
    );

    const userIds = subjectRules
      .filter((r) => r.subject_type === 'user' || r.subject_type === 'guest')
      .map((r) => r.subject_id);
    const groupIds = subjectRules
      .filter((r) => r.subject_type === 'group')
      .map((r) => r.subject_id);
    const teamspaceIds = subjectRules
      .filter((r) => r.subject_type === 'teamspace')
      .map((r) => r.subject_id);

    const [users, groups, teamspaces] = await Promise.all([
      userIds.length > 0
        ? this.db
            .selectFrom('user')
            .select(['id', 'name', 'email'])
            .where('id', 'in', userIds)
            .execute()
        : Promise.resolve([]),
      groupIds.length > 0
        ? this.db
            .selectFrom('workspace_group')
            .select(['id', 'name'])
            .where('workspace_id', '=', workspaceId)
            .where('id', 'in', groupIds)
            .execute()
        : Promise.resolve([]),
      teamspaceIds.length > 0
        ? this.db
            .selectFrom('teamspace')
            .select(['id', 'name'])
            .where('workspace_id', '=', workspaceId)
            .where('id', 'in', teamspaceIds)
            .execute()
        : Promise.resolve([]),
    ]);

    const userById = new Map(users.map((u) => [u.id, u]));
    const groupById = new Map(groups.map((g) => [g.id, g]));
    const teamspaceById = new Map(teamspaces.map((t) => [t.id, t]));

    const entries: ShareEntry[] = subjectRules.map((rule) => {
      const inherited = rule.block_id !== blockId;
      let displayName = 'Unknown';
      let email: string | null = null;
      if (rule.subject_type === 'user' || rule.subject_type === 'guest') {
        const u = userById.get(rule.subject_id);
        displayName = u?.name || u?.email || 'Unknown user';
        email = canShare ? (u?.email ?? null) : null;
      } else if (rule.subject_type === 'group') {
        displayName = groupById.get(rule.subject_id)?.name ?? 'Unknown group';
      } else {
        displayName = teamspaceById.get(rule.subject_id)?.name ?? 'Unknown teamspace';
      }
      return {
        rule_id: rule.id,
        subject_type: rule.subject_type as ShareEntry['subject_type'],
        subject_id: rule.subject_id,
        display_name: displayName,
        email,
        level: rule.level,
        inherited,
        source_block_id: rule.block_id,
        source_block_title: inherited ? visibleTitle(rule.block_id) : visibleTitle(blockId),
      };
    });

    // Explicit entries first, then by level (highest first), then by name.
    return entries.sort(
      (a, b) =>
        Number(a.inherited) - Number(b.inherited) ||
        LEVEL_RANK[b.level] - LEVEL_RANK[a.level] ||
        a.display_name.localeCompare(b.display_name),
    );
  }

  async setGeneralAccess(
    blockId: string,
    input: UpdateGeneralAccessRequest,
    ctx: SharingRequestContext,
  ): Promise<ShareSnapshot> {
    const workspaceId = input.workspace_id;
    if (ctx.enforce) {
      await this.permissionsService.assertCan(workspaceId, blockId, ctx.actorId, 'share');
    }
    if (input.mode === 'public_link' && this.securityPolicyService) {
      await this.securityPolicyService.assertPublicSharingAllowed(workspaceId, blockId);
    }
    const chain = await this.loadChain(workspaceId, blockId);
    if (chain.length === 0) {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    const actor = ctx.actorId
      ? await this.permissionsService.resolveActor(workspaceId, ctx.actorId)
      : null;
    const now = new Date();

    await this.db.transaction().execute(async (trx) => {
      await trx
        .deleteFrom('permission_rule')
        .where('workspace_id', '=', workspaceId)
        .where('block_id', '=', blockId)
        .where('subject_type', 'in', ['workspace', 'public_link'])
        .execute();

      if (input.mode === 'workspace' || input.mode === 'public_link') {
        await trx
          .insertInto('permission_rule')
          .values({
            id: createUuidV7(),
            workspace_id: workspaceId,
            block_id: blockId,
            subject_type: input.mode,
            subject_id: null,
            level: input.level!,
            created_by: ctx.actorId,
            created_at: now,
            updated_at: now,
          })
          .execute();
      }

      if (input.mode === 'private' && actor?.userId) {
        // Pin the acting user so the page never falls back to implicit workspace access.
        const subjectType = actor.workspaceRole === 'guest' ? 'guest' : 'user';
        const existing = await trx
          .selectFrom('permission_rule')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('block_id', '=', blockId)
          .where('subject_type', '=', subjectType)
          .where('subject_id', '=', actor.userId)
          .executeTakeFirst();
        if (!existing) {
          await trx
            .insertInto('permission_rule')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              block_id: blockId,
              subject_type: subjectType,
              subject_id: actor.userId,
              level: 'full_access',
              created_by: ctx.actorId,
              created_at: now,
              updated_at: now,
            })
            .execute();
        }
      }

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: 'share.general_access_updated',
          actor_id: ctx.actorId,
          payload: {
            block_id: blockId,
            mode: input.mode,
            level: input.level ?? null,
          },
        })
        .execute();
    });

    return this.getSnapshot(workspaceId, blockId, ctx);
  }

  async invite(
    blockId: string,
    input: ShareInviteRequest,
    ctx: SharingRequestContext,
  ): Promise<ShareInviteResult> {
    const workspaceId = input.workspace_id;
    if (ctx.enforce) {
      await this.permissionsService.assertCan(workspaceId, blockId, ctx.actorId, 'share');
    }
    const chain = await this.loadChain(workspaceId, blockId);
    if (chain.length === 0) {
      throw new HttpError(404, 'not_found', `Block ${blockId} not found`);
    }

    if (input.group_id) {
      const group = await this.db
        .selectFrom('workspace_group')
        .select('id')
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', input.group_id)
        .executeTakeFirst();
      if (!group) {
        throw new HttpError(404, 'not_found', `Group ${input.group_id} not found`);
      }
      const rule = await this.permissionsService.upsertRule(
        {
          workspace_id: workspaceId,
          block_id: blockId,
          subject_type: 'group',
          subject_id: input.group_id,
          level: input.level,
        },
        ctx.actorId,
      );
      return {
        kind: 'rule',
        subject_type: 'group',
        rule_id: rule.id,
        invite_id: null,
        invite_token: null,
        snapshot: await this.getSnapshot(workspaceId, blockId, ctx),
      };
    }

    const email = input.email!.trim().toLowerCase();
    const user = await this.identityService.getUserByEmail(email);
    const member = user ? await this.identityService.getMember(workspaceId, user.id) : null;

    if (user && member) {
      const subjectType = member.role === 'guest' ? 'guest' : 'user';
      const rule = await this.permissionsService.upsertRule(
        {
          workspace_id: workspaceId,
          block_id: blockId,
          subject_type: subjectType,
          subject_id: user.id,
          level: input.level,
        },
        ctx.actorId,
      );
      return {
        kind: 'rule',
        subject_type: subjectType,
        rule_id: rule.id,
        invite_id: null,
        invite_token: null,
        snapshot: await this.getSnapshot(workspaceId, blockId, ctx),
      };
    }

    // External email -> unlimited, page-scoped guest invite (R1: zero seat limits).
    if (this.securityPolicyService) {
      await this.securityPolicyService.assertGuestInvitesAllowed(workspaceId, blockId);
    }
    const invite = await this.identityService.createGuestInvite({
      workspace_id: workspaceId,
      email,
      block_id: blockId,
      permission_level: input.level,
      expires_in_days: 30,
      actor_id: ctx.actorId,
    });
    return {
      kind: 'guest_invite',
      subject_type: 'guest',
      rule_id: null,
      invite_id: invite.id,
      invite_token: invite.token,
      snapshot: await this.getSnapshot(workspaceId, blockId, ctx),
    };
  }
}
