import { createUuidV7 } from '@yesson/contracts';
import { type Transaction, sql } from 'kysely';
import type { Database } from '../../db/types.js';

interface ChainTopRow {
  top_teamspace_id: string | null;
  top_restrict_access: boolean;
  top_created_by: string | null;
  rule_count: string | number;
}

/**
 * Writes down the access a page currently grants only implicitly, so that adding a person to it
 * does not take that access away from everyone else.
 *
 * While no rule exists in a page's chain, workspace (or teamspace) members implicitly hold full
 * access. The first rule of any kind ends that. This stores the implicit grant as a rule on
 * `blockId`; it does nothing when the chain already has rules.
 *
 * `inheritFrom` is where the chain starts (`blockId` itself by default).
 *
 * Subpages that have their own rules would start inheriting the new rule, so they are cut off
 * from their parent first, which leaves the people on them exactly as they were.
 */
export async function preserveImplicitAccess(
  trx: Transaction<Database>,
  workspaceId: string,
  blockId: string,
  inheritFrom: string = blockId,
): Promise<void> {
  const hasMembers = await trx
    .selectFrom('workspace_member')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .limit(1)
    .executeTakeFirst();
  // Without members there is nobody whose access could be written down.
  if (!hasMembers) return;

  const { rows } = await sql<ChainTopRow>`
    WITH RECURSIVE chain AS (
      SELECT b.id, b.parent_id, b.teamspace_id, b.restrict_access, b.created_by, 0 AS depth
      FROM block b
      WHERE b.workspace_id = ${workspaceId}::uuid AND b.id = ${inheritFrom}::uuid
      UNION ALL
      SELECT p.id, p.parent_id, p.teamspace_id, p.restrict_access, p.created_by, c.depth + 1
      FROM chain c
      INNER JOIN block p ON p.id = c.parent_id AND p.workspace_id = ${workspaceId}::uuid
      WHERE c.restrict_access = false AND c.depth < 64
    )
    SELECT
      top.teamspace_id AS top_teamspace_id,
      top.restrict_access AS top_restrict_access,
      top.created_by AS top_created_by,
      (
        SELECT COUNT(*)
        FROM permission_rule pr
        LEFT JOIN "user" u ON pr.subject_type = 'user' AND u.id = pr.subject_id
        WHERE pr.workspace_id = ${workspaceId}::uuid
          AND pr.block_id IN (SELECT id FROM chain)
          AND COALESCE(u.is_bot, false) = false
      ) AS rule_count
    FROM chain top
    ORDER BY top.depth DESC
    LIMIT 1
  `.execute(trx);

  const top = rows[0];
  if (!top || Number(top.rule_count) > 0) return;

  let subjectType: 'user' | 'teamspace' | 'workspace';
  let subjectId: string | null;
  if (top.top_restrict_access) {
    if (!top.top_created_by) return;
    const creator = await trx
      .selectFrom('user')
      .select(['id', 'is_bot'])
      .where('id', '=', top.top_created_by)
      .executeTakeFirst();
    if (!creator || creator.is_bot) return;
    subjectType = 'user';
    subjectId = creator.id;
  } else if (top.top_teamspace_id) {
    subjectType = 'teamspace';
    subjectId = top.top_teamspace_id;
  } else {
    subjectType = 'workspace';
    subjectId = null;
  }

  await sql`
    WITH RECURSIVE below AS (
      SELECT b.id, EXISTS (${ownRulesSql(workspaceId)}) AS has_rules, 1 AS depth
      FROM block b
      WHERE b.workspace_id = ${workspaceId}::uuid
        AND b.parent_id = ${blockId}::uuid
        AND b.restrict_access = false
      UNION ALL
      SELECT b.id, EXISTS (${ownRulesSql(workspaceId)}), t.depth + 1
      FROM below t
      INNER JOIN block b ON b.parent_id = t.id AND b.workspace_id = ${workspaceId}::uuid
      WHERE t.has_rules = false AND b.restrict_access = false AND t.depth < 64
    )
    UPDATE block
    SET restrict_access = true, updated_at = now()
    WHERE workspace_id = ${workspaceId}::uuid
      AND id IN (SELECT id FROM below WHERE has_rules)
  `.execute(trx);

  const now = new Date();
  await trx
    .insertInto('permission_rule')
    .values({
      id: createUuidV7(),
      workspace_id: workspaceId,
      block_id: blockId,
      subject_type: subjectType,
      subject_id: subjectId,
      level: 'full_access',
      created_by: null,
      created_at: now,
      updated_at: now,
    })
    .execute();
}

/** Rules set directly on `b`, integrations aside. */
function ownRulesSql(workspaceId: string) {
  return sql`
    SELECT 1
    FROM permission_rule pr
    LEFT JOIN "user" u ON pr.subject_type = 'user' AND u.id = pr.subject_id
    WHERE pr.workspace_id = ${workspaceId}::uuid
      AND pr.block_id = b.id
      AND COALESCE(u.is_bot, false) = false
  `;
}

/** Gives `userId` full access on `blockId`, raising an existing lower rule of theirs. */
export async function pinFullAccess(
  trx: Transaction<Database>,
  workspaceId: string,
  blockId: string,
  userId: string,
  subjectType: 'user' | 'guest' = 'user',
): Promise<void> {
  const now = new Date();
  const raised = await trx
    .updateTable('permission_rule')
    .set({ level: 'full_access', updated_at: now })
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', blockId)
    .where('subject_type', '=', subjectType)
    .where('subject_id', '=', userId)
    .executeTakeFirst();
  if (Number(raised.numUpdatedRows) > 0) return;
  await trx
    .insertInto('permission_rule')
    .values({
      id: createUuidV7(),
      workspace_id: workspaceId,
      block_id: blockId,
      subject_type: subjectType,
      subject_id: userId,
      level: 'full_access',
      created_by: userId,
      created_at: now,
      updated_at: now,
    })
    .execute();
}

/**
 * True when some rule in the page's chain other than `exceptRuleId` still grants full access to
 * somebody, so dropping that one leaves the page manageable.
 */
export async function hasOtherFullAccessRule(
  trx: Transaction<Database>,
  workspaceId: string,
  blockId: string,
  exceptRuleId: string,
): Promise<boolean> {
  const { rows } = await sql<{ found: boolean }>`
    WITH RECURSIVE chain AS (
      SELECT b.id, b.parent_id, b.restrict_access, 0 AS depth
      FROM block b
      WHERE b.workspace_id = ${workspaceId}::uuid AND b.id = ${blockId}::uuid
      UNION ALL
      SELECT p.id, p.parent_id, p.restrict_access, c.depth + 1
      FROM chain c
      INNER JOIN block p ON p.id = c.parent_id AND p.workspace_id = ${workspaceId}::uuid
      WHERE c.restrict_access = false AND c.depth < 64
    )
    SELECT EXISTS (
      SELECT 1
      FROM permission_rule pr
      LEFT JOIN "user" u ON pr.subject_type = 'user' AND u.id = pr.subject_id
      WHERE pr.workspace_id = ${workspaceId}::uuid
        AND pr.block_id IN (SELECT id FROM chain)
        AND pr.id <> ${exceptRuleId}::uuid
        AND pr.level = 'full_access'
        AND COALESCE(u.is_bot, false) = false
    ) AS found
  `.execute(trx);
  return rows[0]?.found === true;
}
