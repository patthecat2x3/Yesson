import {
  type CommentAttachment,
  type CommentMessage,
  type CommentReactionGroup,
  type CommentThread,
  type CommentThreadStatus,
  type CreateCommentReplyRequest,
  type CreateCommentThreadRequest,
  type ListCommentThreadsResponse,
  type ToggleCommentReactionRequest,
  type ToggleCommentReactionResponse,
  type UpdateCommentMessageRequest,
  createUuidV7,
  isUuidV7,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type {
  CommentMessageRow,
  CommentReactionRow,
  CommentThreadRow,
  Database,
} from '../../db/types.js';
import { HttpError } from '../blocks/errors.js';
import type { PermissionsService } from '../permissions/service.js';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIso(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function groupReactions(rows: readonly CommentReactionRow[]): CommentReactionGroup[] {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const existing = map.get(row.emoji);
    if (existing) {
      if (!existing.includes(row.user_id)) existing.push(row.user_id);
    } else {
      map.set(row.emoji, [row.user_id]);
    }
  }
  const groups: CommentReactionGroup[] = [];
  for (const [emoji, userIds] of map.entries()) {
    groups.push({ emoji, user_ids: userIds, count: userIds.length });
  }
  return groups;
}

function serializeMessage(
  row: CommentMessageRow,
  reactions: readonly CommentReactionRow[],
): CommentMessage {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    thread_id: row.thread_id,
    author_id: row.author_id,
    body: row.deleted_at ? '' : row.body,
    mentions: parseJsonArray<string>(row.mentions),
    attachments: row.deleted_at ? [] : parseJsonArray<CommentAttachment>(row.attachments),
    reactions: groupReactions(reactions),
    edited_at: toNullableIso(row.edited_at),
    deleted_at: toNullableIso(row.deleted_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

function serializeThread(row: CommentThreadRow, messages: CommentMessage[]): CommentThread {
  return {
    id: row.id,
    workspace_id: row.workspace_id,
    page_id: row.page_id,
    anchor_type: row.anchor_type,
    block_id: row.block_id,
    inline_mark_id: row.inline_mark_id,
    property_id: row.property_id,
    quoted_text: row.quoted_text,
    status: row.status,
    created_by: row.created_by,
    resolved_by: row.resolved_by,
    resolved_at: toNullableIso(row.resolved_at),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
    messages,
  };
}

export class CommentsService {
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
  ): Promise<void> {
    if (enforceAcl && this.permissions) {
      await this.permissions.assertCan(workspaceId, pageId, actorId, action);
    }
    const page = await this.db
      .selectFrom('block')
      .select(['id', 'deleted_at'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', pageId)
      .executeTakeFirst();

    if (!page || page.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Page ${pageId} not found`);
    }
  }

  private async hydrateThreads(
    workspaceId: string,
    threadRows: readonly CommentThreadRow[],
  ): Promise<CommentThread[]> {
    if (threadRows.length === 0) return [];
    const threadIds = threadRows.map((t) => t.id);

    const messageRows = await this.db
      .selectFrom('comment_message')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('thread_id', 'in', threadIds)
      .orderBy('created_at', 'asc')
      .execute();

    const messageIds = messageRows.map((m) => m.id);
    const reactionRows =
      messageIds.length > 0
        ? await this.db
            .selectFrom('comment_reaction')
            .selectAll()
            .where('workspace_id', '=', workspaceId)
            .where('message_id', 'in', messageIds)
            .orderBy('created_at', 'asc')
            .execute()
        : [];

    const reactionsByMessage = new Map<string, CommentReactionRow[]>();
    for (const r of reactionRows) {
      const list = reactionsByMessage.get(r.message_id);
      if (list) list.push(r);
      else reactionsByMessage.set(r.message_id, [r]);
    }

    const messagesByThread = new Map<string, CommentMessage[]>();
    for (const m of messageRows) {
      const serialized = serializeMessage(m, reactionsByMessage.get(m.id) ?? []);
      const list = messagesByThread.get(m.thread_id);
      if (list) list.push(serialized);
      else messagesByThread.set(m.thread_id, [serialized]);
    }

    return threadRows.map((t) => serializeThread(t, messagesByThread.get(t.id) ?? []));
  }

  async listThreads(
    workspaceId: string,
    pageId: string,
    options: {
      status?: CommentThreadStatus;
      anchorType?: 'page' | 'block' | 'inline' | 'property';
      propertyId?: string;
      actorId?: string | null;
      enforceAcl?: boolean;
    } = {},
  ): Promise<ListCommentThreadsResponse> {
    await this.assertPageAccess(
      workspaceId,
      pageId,
      options.actorId ?? null,
      'read',
      options.enforceAcl ?? false,
    );

    let query = this.db
      .selectFrom('comment_thread')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('page_id', '=', pageId)
      .orderBy('created_at', 'desc');

    if (options.status) {
      query = query.where('status', '=', options.status);
    }
    if (options.anchorType) {
      query = query.where('anchor_type', '=', options.anchorType);
    }
    if (options.propertyId) {
      query = query.where('property_id', '=', options.propertyId);
    }

    const [rows, allStatusRows] = await Promise.all([
      query.execute(),
      this.db
        .selectFrom('comment_thread')
        .select(['status'])
        .where('workspace_id', '=', workspaceId)
        .where('page_id', '=', pageId)
        .execute(),
    ]);

    const items = await this.hydrateThreads(workspaceId, rows);
    let openCount = 0;
    let resolvedCount = 0;
    for (const row of allStatusRows) {
      if (row.status === 'resolved') resolvedCount += 1;
      else openCount += 1;
    }

    return {
      items,
      open_count: openCount,
      resolved_count: resolvedCount,
    };
  }

  async createThread(
    pageId: string,
    input: CreateCommentThreadRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<CommentThread> {
    const effectiveActor = actorId ?? input.author_id ?? 'local-user';
    await this.assertPageAccess(input.workspace_id, pageId, actorId, 'comment', enforceAcl);

    const threadId = createUuidV7();
    const messageId = createUuidV7();
    const now = new Date();
    const inlineMarkId =
      input.anchor_type === 'inline'
        ? (input.inline_mark_id ?? threadId)
        : (input.inline_mark_id ?? null);

    const result = await this.db.transaction().execute(async (trx) => {
      const threadRow = await trx
        .insertInto('comment_thread')
        .values({
          id: threadId,
          workspace_id: input.workspace_id,
          page_id: pageId,
          anchor_type: input.anchor_type,
          block_id: input.block_id ?? null,
          inline_mark_id: inlineMarkId,
          property_id: input.property_id ?? null,
          quoted_text: input.quoted_text ?? '',
          status: 'open',
          created_by: effectiveActor,
          resolved_by: null,
          resolved_at: null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      const messageRow = await trx
        .insertInto('comment_message')
        .values({
          id: messageId,
          workspace_id: input.workspace_id,
          thread_id: threadId,
          author_id: effectiveActor,
          body: input.body,
          mentions: JSON.stringify(input.mentions ?? []),
          attachments: JSON.stringify(input.attachments ?? []),
          edited_at: null,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('page_activity')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          page_id: pageId,
          category: 'comment',
          event_type: 'comment.created',
          actor_id: effectiveActor,
          summary: input.quoted_text
            ? `Commented on "${input.quoted_text.slice(0, 60)}": ${input.body.slice(0, 120)}`
            : `Added comment: ${input.body.slice(0, 140)}`,
          metadata: JSON.stringify({
            thread_id: threadId,
            message_id: messageId,
            anchor_type: input.anchor_type,
            block_id: input.block_id ?? null,
            inline_mark_id: inlineMarkId,
            property_id: input.property_id ?? null,
          }),
          created_at: now,
        })
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'comment.created',
          actor_id: isUuidV7(effectiveActor) ? effectiveActor : null,
          payload: JSON.stringify({
            page_id: pageId,
            thread_id: threadId,
            message_id: messageId,
            anchor_type: input.anchor_type,
            block_id: input.block_id ?? null,
            inline_mark_id: inlineMarkId,
            property_id: input.property_id ?? null,
            quoted_text: input.quoted_text ?? '',
            body: input.body,
            mentions: input.mentions ?? [],
          }),
          created_at: now,
        })
        .execute();

      return { threadRow, messageRow };
    });

    return serializeThread(result.threadRow, [serializeMessage(result.messageRow, [])]);
  }

  async addReply(
    threadId: string,
    input: CreateCommentReplyRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<CommentMessage> {
    const thread = await this.db
      .selectFrom('comment_thread')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', threadId)
      .executeTakeFirst();

    if (!thread) {
      throw new HttpError(404, 'not_found', `Comment thread ${threadId} not found`);
    }

    const effectiveActor = actorId ?? input.author_id ?? 'local-user';
    await this.assertPageAccess(input.workspace_id, thread.page_id, actorId, 'comment', enforceAcl);

    const priorMessages = await this.db
      .selectFrom('comment_message')
      .select(['author_id'])
      .where('workspace_id', '=', input.workspace_id)
      .where('thread_id', '=', threadId)
      .where('deleted_at', 'is', null)
      .execute();

    const participants = Array.from(
      new Set([thread.created_by, ...priorMessages.map((m) => m.author_id)]),
    );

    const messageId = createUuidV7();
    const now = new Date();

    const messageRow = await this.db.transaction().execute(async (trx) => {
      const inserted = await trx
        .insertInto('comment_message')
        .values({
          id: messageId,
          workspace_id: input.workspace_id,
          thread_id: threadId,
          author_id: effectiveActor,
          body: input.body,
          mentions: JSON.stringify(input.mentions ?? []),
          attachments: JSON.stringify(input.attachments ?? []),
          edited_at: null,
          deleted_at: null,
          created_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .updateTable('comment_thread')
        .set({ updated_at: now })
        .where('id', '=', threadId)
        .execute();

      await trx
        .insertInto('page_activity')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          page_id: thread.page_id,
          category: 'comment',
          event_type: 'comment.replied',
          actor_id: effectiveActor,
          summary: `Replied to comment: ${input.body.slice(0, 140)}`,
          metadata: JSON.stringify({
            thread_id: threadId,
            message_id: messageId,
          }),
          created_at: now,
        })
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: input.workspace_id,
          event_type: 'comment.replied',
          actor_id: isUuidV7(effectiveActor) ? effectiveActor : null,
          payload: JSON.stringify({
            page_id: thread.page_id,
            thread_id: threadId,
            message_id: messageId,
            block_id: thread.block_id,
            body: input.body,
            mentions: input.mentions ?? [],
            participants,
          }),
          created_at: now,
        })
        .execute();

      return inserted;
    });

    return serializeMessage(messageRow, []);
  }

  async updateMessage(
    messageId: string,
    input: UpdateCommentMessageRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<CommentMessage> {
    const existing = await this.db
      .selectFrom('comment_message')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', messageId)
      .executeTakeFirst();

    if (!existing || existing.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Comment message ${messageId} not found`);
    }

    const thread = await this.db
      .selectFrom('comment_thread')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', existing.thread_id)
      .executeTakeFirstOrThrow();

    if (enforceAcl && this.permissions) {
      if (actorId && actorId === existing.author_id) {
        await this.permissions.assertCan(input.workspace_id, thread.page_id, actorId, 'comment');
      } else {
        await this.permissions.assertCan(input.workspace_id, thread.page_id, actorId, 'edit');
      }
    }

    const now = new Date();
    const updated = await this.db
      .updateTable('comment_message')
      .set({
        body: input.body,
        ...(input.mentions !== undefined ? { mentions: JSON.stringify(input.mentions) } : {}),
        ...(input.attachments !== undefined
          ? { attachments: JSON.stringify(input.attachments) }
          : {}),
        edited_at: now,
        updated_at: now,
      })
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', messageId)
      .returningAll()
      .executeTakeFirstOrThrow();

    const reactions = await this.db
      .selectFrom('comment_reaction')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('message_id', '=', messageId)
      .execute();

    return serializeMessage(updated, reactions);
  }

  async deleteMessage(
    workspaceId: string,
    messageId: string,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<{ deleted: true; id: string }> {
    const existing = await this.db
      .selectFrom('comment_message')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', messageId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Comment message ${messageId} not found`);
    }

    const thread = await this.db
      .selectFrom('comment_thread')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', existing.thread_id)
      .executeTakeFirstOrThrow();

    if (enforceAcl && this.permissions) {
      if (actorId && actorId === existing.author_id) {
        await this.permissions.assertCan(workspaceId, thread.page_id, actorId, 'comment');
      } else {
        await this.permissions.assertCan(workspaceId, thread.page_id, actorId, 'edit');
      }
    }

    const now = new Date();
    await this.db
      .updateTable('comment_message')
      .set({ deleted_at: now, updated_at: now })
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', messageId)
      .execute();

    return { deleted: true, id: messageId };
  }

  async setThreadStatus(
    threadId: string,
    workspaceId: string,
    status: CommentThreadStatus,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<CommentThread> {
    const existing = await this.db
      .selectFrom('comment_thread')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', threadId)
      .executeTakeFirst();

    if (!existing) {
      throw new HttpError(404, 'not_found', `Comment thread ${threadId} not found`);
    }

    await this.assertPageAccess(workspaceId, existing.page_id, actorId, 'comment', enforceAcl);

    const now = new Date();
    const effectiveActor = actorId ?? 'local-user';

    const updated = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .updateTable('comment_thread')
        .set({
          status,
          resolved_by: status === 'resolved' ? effectiveActor : null,
          resolved_at: status === 'resolved' ? now : null,
          updated_at: now,
        })
        .where('workspace_id', '=', workspaceId)
        .where('id', '=', threadId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('page_activity')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          page_id: existing.page_id,
          category: 'comment',
          event_type: status === 'resolved' ? 'comment.resolved' : 'comment.reopened',
          actor_id: effectiveActor,
          summary:
            status === 'resolved' ? 'Resolved a comment thread' : 'Reopened a comment thread',
          metadata: JSON.stringify({ thread_id: threadId, status }),
          created_at: now,
        })
        .execute();

      await trx
        .insertInto('event_outbox')
        .values({
          workspace_id: workspaceId,
          event_type: status === 'resolved' ? 'comment.resolved' : 'comment.reopened',
          actor_id: isUuidV7(effectiveActor) ? effectiveActor : null,
          payload: JSON.stringify({
            page_id: existing.page_id,
            thread_id: threadId,
            status,
          }),
          created_at: now,
        })
        .execute();

      return row;
    });

    const hydrated = await this.hydrateThreads(workspaceId, [updated]);
    return hydrated[0]!;
  }

  async toggleReaction(
    messageId: string,
    input: ToggleCommentReactionRequest,
    actorId: string | null = null,
    enforceAcl = false,
  ): Promise<ToggleCommentReactionResponse> {
    const message = await this.db
      .selectFrom('comment_message')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', messageId)
      .executeTakeFirst();

    if (!message || message.deleted_at !== null) {
      throw new HttpError(404, 'not_found', `Comment message ${messageId} not found`);
    }

    const thread = await this.db
      .selectFrom('comment_thread')
      .select(['page_id'])
      .where('workspace_id', '=', input.workspace_id)
      .where('id', '=', message.thread_id)
      .executeTakeFirstOrThrow();

    await this.assertPageAccess(input.workspace_id, thread.page_id, actorId, 'comment', enforceAcl);

    const effectiveUser = actorId ?? input.user_id ?? 'local-user';

    const existing = await this.db
      .selectFrom('comment_reaction')
      .select(['id'])
      .where('workspace_id', '=', input.workspace_id)
      .where('message_id', '=', messageId)
      .where('user_id', '=', effectiveUser)
      .where('emoji', '=', input.emoji)
      .executeTakeFirst();

    let added = false;
    if (existing) {
      await this.db.deleteFrom('comment_reaction').where('id', '=', existing.id).execute();
    } else {
      await this.db
        .insertInto('comment_reaction')
        .values({
          id: createUuidV7(),
          workspace_id: input.workspace_id,
          message_id: messageId,
          user_id: effectiveUser,
          emoji: input.emoji,
        })
        .execute();
      added = true;
    }

    const reactionRows = await this.db
      .selectFrom('comment_reaction')
      .selectAll()
      .where('workspace_id', '=', input.workspace_id)
      .where('message_id', '=', messageId)
      .orderBy('created_at', 'asc')
      .execute();

    return {
      message_id: messageId,
      emoji: input.emoji,
      added,
      reactions: groupReactions(reactionRows),
    };
  }
}
