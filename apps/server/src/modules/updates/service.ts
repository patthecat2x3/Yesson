import {
  type PageActivityCategory,
  type PageActivityItem,
  type PageFollowStatus,
  type PageUpdatesResponse,
  type RecordSuggestionEventRequest,
  type TogglePageFollowRequest,
  createUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database, PageActivityRow } from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function parseMetadata(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function serializeActivity(row: PageActivityRow): PageActivityItem {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    page_id: row.page_id,
    category: row.category,
    event_type: row.event_type,
    actor_id: row.actor_id,
    summary: row.summary,
    metadata: parseMetadata(row.metadata),
    created_at: toIso(row.created_at),
  };
}

export class UpdatesService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly permissions?: PermissionsService,
  ) {}

  private async assertPageAccess(
    workspaceId: string,
    pageId: string,
    actorId: string | null,
    action: 'read' | 'comment' | 'edit',
    enforceAcl: boolean,
  ): Promise<{ id: string; title: string }> {
    if (enforceAcl && this.permissions) {
      await this.permissions.assertCan(workspaceId, pageId, actorId, action);
    }
    const page = await this.db
      .selectFrom('block')
      .select(['id', 'title', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', pageId)
      .executeTakeFirst();

    if (!page || page.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Page ${pageId} not found`);
    }
    return { id: page.id, title: page.title };
  }

  async listPageUpdates(
    workspaceId: string,
    pageId: string,
    options: {
      userId?: string | null;
      category?: PageActivityCategory;
      limit?: number;
      actorId?: string | null;
      enforceAcl?: boolean;
    } = {},
  ): Promise<PageUpdatesResponse> {
    await this.assertPageAccess(
      workspaceId,
      pageId,
      options.actorId ?? null,
      'read',
      options.enforceAcl ?? false,
    );

    const effectiveUser = options.actorId ?? 'local-user';
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

    let activityQuery = this.db
      .selectFrom('page_activity')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('page_id', '=', pageId)
      .orderBy('created_at', 'desc')
      .limit(limit);

    if (options.category) {
      activityQuery = activityQuery.where('category', '=', options.category);
    }

    const [rows, followRow, followerCountRow] = await Promise.all([
      activityQuery.execute(),
      this.db
        .selectFrom('page_follow')
        .select(['user_id'])
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageId)
        .where('user_id', '=', effectiveUser)
        .executeTakeFirst(),
      this.db
        .selectFrom('page_follow')
        .select((eb) => eb.fn.countAll<string>().as('cnt'))
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageId)
        .executeTakeFirst(),
    ]);

    return {
      page_id: pageId,
      is_following: Boolean(followRow),
      follower_count: Number(followerCountRow?.cnt ?? 0),
      items: rows.map(serializeActivity),
    };
  }

  async setFollow(
    pageId: string,
    input: TogglePageFollowRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<PageFollowStatus> {
    await this.assertPageAccess(input.workspace_id, pageId, actorId, 'read', enforceAcl);

    const effectiveUser = actorId ?? 'local-user';

    if (input.following) {
      await this.db
        .insertInto('page_follow')
        .values({
          workspace_id: input.workspace_id,
          page_id: pageId,
          user_id: effectiveUser,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    } else {
      await this.db
        .deleteFrom('page_follow')
        .where('workspace_id', '=', input.workspace_id)
        .where('page_id', '=', pageId)
        .where('user_id', '=', effectiveUser)
        .execute();
    }

    const countRow = await this.db
      .selectFrom('page_follow')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('workspace_id', '=', input.workspace_id)
      .where('page_id', '=', pageId)
      .executeTakeFirst();

    return {
      workspace_id: input.workspace_id,
      page_id: pageId,
      user_id: effectiveUser,
      following: input.following,
      follower_count: Number(countRow?.cnt ?? 0),
    };
  }

  async recordSuggestionEvent(
    pageId: string,
    input: RecordSuggestionEventRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<PageActivityItem> {
    // Accepting or rejecting a suggested edit strictly requires `can_edit`+; creating requires `can_comment`+
    const requiredAction = input.action === 'created' ? 'comment' : 'edit';
    await this.assertPageAccess(input.workspace_id, pageId, actorId, requiredAction, enforceAcl);

    const effectiveActor = actorId ?? 'local-user';
    const suggestionAuthorId =
      input.action === 'created' ? effectiveActor : (input.author_id ?? effectiveActor);
    const now = new Date();
    const eventType = `suggestion.${input.action}`;

    const snippetParts: string[] = [];
    if (input.deleted_text) snippetParts.push(`-"${input.deleted_text.slice(0, 50)}"`);
    if (input.inserted_text) snippetParts.push(`+"${input.inserted_text.slice(0, 50)}"`);
    const snippet = snippetParts.join(' → ');

    const summary =
      input.action === 'created'
        ? `Suggested edit${snippet ? `: ${snippet}` : ''}`
        : input.action === 'accepted'
          ? `Accepted suggested edit${snippet ? `: ${snippet}` : ''}`
          : `Rejected suggested edit${snippet ? `: ${snippet}` : ''}`;

    const row = await this.db.transaction().execute(async (trx) => {
      const inserted = await trx
        .insertInto('page_activity')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          page_id: pageId,
          category: 'suggestion',
          event_type: eventType,
          actor_id: effectiveActor,
          summary,
          metadata: JSON.stringify({
            suggestion_id: input.suggestion_id,
            action: input.action,
            author_id: suggestionAuthorId,
            inserted_text: input.inserted_text ?? '',
            deleted_text: input.deleted_text ?? '',
            block_uuid: input.block_uuid ?? null,
          }),
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: eventType,
          actor_id: effectiveActor,
          payload: JSON.stringify({
            page_id: pageId,
            suggestion_id: input.suggestion_id,
            action: input.action,
            author_id: suggestionAuthorId,
            inserted_text: input.inserted_text ?? '',
            deleted_text: input.deleted_text ?? '',
            block_uuid: input.block_uuid ?? null,
            summary,
          }),
          created_at: now,
        })
        .execute();

      return inserted;
    });

    return serializeActivity(row);
  }
}
