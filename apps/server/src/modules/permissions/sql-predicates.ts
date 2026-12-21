import { type RawBuilder, sql } from 'kysely';
import type { ResolvedActorContext } from '../identity/service.js';

function uuidArraySql(ids: readonly string[]): RawBuilder<unknown> {
  if (ids.length === 0) {
    return sql`ARRAY[]::uuid[]`;
  }
  return sql`ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`))}]::uuid[]`;
}

/**
 * Builds the canonical recursive PostgreSQL CTE evaluating Yesson's inherited
 * Notion-parity ACL model for either a single `targetBlockId` or all blocks in
 * `actor.workspaceId`.
 *
 * Guarantees:
 * - Walks upward from each block via `parent_id` with cycle protection (max depth 64).
 * - Immediately breaks upward inheritance at the first node where `restrict_access = true`.
 * - Resolves per-subject `(subject_type, subject_id)` overrides by nearest depth (`depth ASC`).
 * - Combines distinct matched subjects by `MAX(level_rank)`.
 * - Enforces strict guest isolation (guests never receive implicit workspace/teamspace access).
 * - Enforces closed/private teamspace isolation via `allowedTeamspaceIds`.
 * - Supports `public_link` rules for anonymous/unauthenticated readers.
 */
export function buildAclCteBody(
  actor: ResolvedActorContext,
  options: { targetBlockId?: string; candidateBlockIds?: readonly string[] } = {},
): RawBuilder<unknown> {
  const wsId = actor.workspaceId;
  const userIdSql = actor.userId ? sql`${actor.userId}::uuid` : sql`NULL::uuid`;
  const groupIdsSql = uuidArraySql(actor.groupIds);
  const teamspaceIdsSql = uuidArraySql(actor.allowedTeamspaceIds);
  const isNonGuestSql = actor.isNonGuestMember ? sql`true` : sql`false`;
  const isLegacyOpenSql = actor.isLegacyOpenWorkspace ? sql`true` : sql`false`;
  const isBotSql = actor.isBot ? sql`true` : sql`false`;
  const disablePublicLinkWsSql = actor.disablePublicLinkWorkspace ? sql`true` : sql`false`;
  const disabledPublicLinkTsIdsSql = uuidArraySql(actor.disabledPublicLinkTeamspaceIds ?? []);

  const baseFilter = options.targetBlockId
    ? sql`b.workspace_id = ${wsId}::uuid AND b.id = ${options.targetBlockId}::uuid`
    : options.candidateBlockIds && options.candidateBlockIds.length > 0
      ? sql`b.workspace_id = ${wsId}::uuid AND b.id = ANY(${uuidArraySql(options.candidateBlockIds)})`
      : sql`b.workspace_id = ${wsId}::uuid`;

  return sql`
    acl_ancestors AS (
      SELECT
        b.id AS target_id,
        b.id AS ancestor_id,
        b.parent_id,
        b.teamspace_id,
        b.restrict_access,
        b.created_by,
        0 AS depth,
        ARRAY[b.id] AS path
      FROM block b
      WHERE ${baseFilter}

      UNION ALL

      SELECT
        a.target_id,
        p.id AS ancestor_id,
        p.parent_id,
        p.teamspace_id,
        p.restrict_access,
        p.created_by,
        a.depth + 1 AS depth,
        a.path || p.id
      FROM acl_ancestors a
      INNER JOIN block p
        ON p.id = a.parent_id
       AND p.workspace_id = ${wsId}::uuid
      WHERE a.restrict_access = false
        AND a.depth < 64
        AND NOT (p.id = ANY(a.path))
    ),
    acl_top AS (
      SELECT DISTINCT ON (target_id)
        target_id,
        ancestor_id AS top_ancestor_id,
        teamspace_id AS top_teamspace_id,
        restrict_access AS top_restrict_access,
        created_by AS top_created_by
      FROM acl_ancestors
      ORDER BY target_id, depth DESC
    ),
    acl_chain_rules AS (
      SELECT
        a.target_id,
        COUNT(pr.id) FILTER (
          WHERE COALESCE(pr_u.is_bot, false) = false
            AND NOT (
              pr.subject_type = 'public_link'
              AND (
                ${disablePublicLinkWsSql}
                OR (
                  COALESCE(a.teamspace_id, top_row.top_teamspace_id) IS NOT NULL
                  AND COALESCE(a.teamspace_id, top_row.top_teamspace_id) = ANY(${disabledPublicLinkTsIdsSql})
                )
              )
            )
        ) > 0 AS chain_has_rules
      FROM acl_ancestors a
      INNER JOIN acl_top top_row
        ON top_row.target_id = a.target_id
      LEFT JOIN permission_rule pr
        ON pr.workspace_id = ${wsId}::uuid
       AND pr.block_id = a.ancestor_id
      LEFT JOIN "user" pr_u
        ON pr.subject_type = 'user'
       AND pr_u.id = pr.subject_id
      GROUP BY a.target_id
    ),
    acl_subject_nearest AS (
      SELECT DISTINCT ON (
        a.target_id,
        pr.subject_type,
        COALESCE(pr.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
      )
        a.target_id,
        a.ancestor_id AS rule_block_id,
        a.depth AS rule_depth,
        CASE pr.level
          WHEN 'full_access' THEN 5
          WHEN 'can_edit' THEN 4
          WHEN 'can_edit_content' THEN 3
          WHEN 'can_comment' THEN 2
          WHEN 'can_view' THEN 1
          ELSE 0
        END AS level_rank
      FROM acl_ancestors a
      INNER JOIN acl_top top_row
        ON top_row.target_id = a.target_id
      INNER JOIN permission_rule pr
        ON pr.workspace_id = ${wsId}::uuid
       AND pr.block_id = a.ancestor_id
      WHERE (
        (
          pr.subject_type = 'public_link'
          AND NOT ${isBotSql}
          AND NOT ${disablePublicLinkWsSql}
          AND (
            COALESCE(a.teamspace_id, top_row.top_teamspace_id) IS NULL
            OR NOT (COALESCE(a.teamspace_id, top_row.top_teamspace_id) = ANY(${disabledPublicLinkTsIdsSql}))
          )
        )
        OR (pr.subject_type = 'user' AND ${userIdSql} IS NOT NULL AND pr.subject_id = ${userIdSql})
        OR (pr.subject_type = 'guest' AND ${userIdSql} IS NOT NULL AND pr.subject_id = ${userIdSql})
        OR (pr.subject_type = 'group' AND ${isNonGuestSql} AND pr.subject_id = ANY(${groupIdsSql}))
        OR (pr.subject_type = 'teamspace' AND ${isNonGuestSql} AND pr.subject_id = ANY(${teamspaceIdsSql}))
        OR (pr.subject_type = 'workspace' AND ${isNonGuestSql})
      )
      ORDER BY
        a.target_id,
        pr.subject_type,
        COALESCE(pr.subject_id, '00000000-0000-0000-0000-000000000000'::uuid),
        a.depth ASC
    ),
    acl_explicit_best AS (
      SELECT DISTINCT ON (target_id)
        target_id,
        level_rank AS explicit_rank,
        rule_block_id AS explicit_source_block_id
      FROM acl_subject_nearest
      ORDER BY target_id, level_rank DESC, rule_depth ASC
    ),
    acl_effective AS (
      SELECT
        t.target_id,
        CASE
          WHEN eb.explicit_rank IS NOT NULL THEN eb.explicit_rank
          WHEN t.top_restrict_access = true THEN
            CASE
              WHEN COALESCE(cr.chain_has_rules, false) = false
                   AND ${userIdSql} IS NOT NULL
                   AND NOT ${isBotSql}
                   AND t.top_created_by = ${userIdSql}
              THEN 5
              ELSE 0
            END
          WHEN COALESCE(cr.chain_has_rules, false) = false THEN
            CASE
              WHEN ${isLegacyOpenSql} THEN 5
              WHEN ${isNonGuestSql} THEN
                CASE
                  WHEN t.top_teamspace_id IS NULL THEN 5
                  WHEN t.top_teamspace_id = ANY(${teamspaceIdsSql}) THEN 5
                  ELSE 0
                END
              ELSE 0
            END
          ELSE 0
        END AS effective_rank,
        CASE
          WHEN eb.explicit_rank IS NOT NULL THEN eb.explicit_source_block_id
          ELSE t.top_ancestor_id
        END AS inherited_from_block_id,
        CASE
          WHEN t.top_restrict_access = true THEN t.top_ancestor_id
          ELSE NULL::uuid
        END AS restrict_access_boundary_id
      FROM acl_top t
      LEFT JOIN acl_chain_rules cr ON cr.target_id = t.target_id
      LEFT JOIN acl_explicit_best eb ON eb.target_id = t.target_id
    )
  `;
}

/**
 * Self-contained SQL subquery returning all `target_id`s in `actor.workspaceId`
 * where `effective_rank >= minRank` (default `1` = `can_view`).
 *
 * Designed for direct injection into `WHERE block.id IN (<subquery>)` across
 * Search, Backlinks, Graph View, Relation/Rollup resolvers, and List routes.
 */
export function buildReadableBlockIdsSubquery(
  actor: ResolvedActorContext,
  options: { minRank?: number; candidateBlockIds?: readonly string[] } = {},
): RawBuilder<unknown> {
  const minRank = options.minRank ?? 1;
  const cteBody = buildAclCteBody(actor, {
    ...(options.candidateBlockIds ? { candidateBlockIds: options.candidateBlockIds } : {}),
  });
  return sql`(
    WITH RECURSIVE ${cteBody}
    SELECT target_id FROM acl_effective WHERE effective_rank >= ${minRank}
  )`;
}
