import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../db/types.js';

/**
 * Automatically adds a non-guest workspace member to all active, non-archived
 * teamspaces marked `is_default = true` with `visibility IN ('open', 'closed')`.
 * Guests are never auto-joined into teamspaces (zero-leak invariant).
 */
export async function autoJoinDefaultTeamspaces(
  db: Kysely<Database> | Transaction<Database>,
  workspaceId: string,
  userId: string,
  workspaceRole: string,
  now: Date = new Date(),
): Promise<string[]> {
  if (workspaceRole === 'guest') {
    return [];
  }

  const defaults = await db
    .selectFrom('teamspace')
    .select('id')
    .where('workspace_id', '=', workspaceId)
    .where('is_default', '=', true)
    .where('visibility', 'in', ['open', 'closed'])
    .where('archived_at', 'is', null)
    .execute();

  const joined: string[] = [];
  for (const ts of defaults) {
    await db
      .insertInto('teamspace_member')
      .values({
        workspace_id: workspaceId,
        teamspace_id: ts.id,
        user_id: userId,
        role: 'member',
        created_at: now,
      })
      .onConflict((oc) => oc.columns(['workspace_id', 'teamspace_id', 'user_id']).doNothing())
      .execute();
    joined.push(ts.id);
  }

  return joined;
}
