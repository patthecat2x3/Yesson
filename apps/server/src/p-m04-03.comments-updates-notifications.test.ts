import {
  CommentMessageSchema,
  CommentThreadSchema,
  InboxNotificationListResponseSchema,
  ListCommentThreadsResponseSchema,
  PageActivityItemSchema,
  PageFollowStatusSchema,
  PageUpdatesResponseSchema,
  ProcessNotificationsResponseSchema,
  SendEmailDigestResponseSchema,
  ToggleCommentReactionResponseSchema,
  createUuidV7,
} from '@yesson/contracts';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import type { Database } from './db/types.js';
import type { EmailDigestMessage, EmailDigestTransport } from './modules/notifications/smtp.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ??
  'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev';

describe('P-M04-03 — Comments, Suggested Edits, Reactions, Updates Feed & Notification Worker', () => {
  let app: FastifyInstance;
  let db: Kysely<Database>;
  const sentEmails: EmailDigestMessage[] = [];
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

  const mockTransport: EmailDigestTransport = {
    kind: 'custom',
    async send(msg) {
      sentEmails.push(msg);
    },
  };

  beforeAll(async () => {
    await runMigrations(DATABASE_URL);
    db = createDatabase(DATABASE_URL);
    app = await buildServer({
      config: {
        databaseUrl: DATABASE_URL,
        enableHocuspocus: false,
        enablePgBoss: false,
        requireAuth: false,
      },
      enableReminderScheduler: false,
      enableNotificationWorker: false,
      emailDigestTransport: mockTransport,
    });
    await app.ready();
  });

  afterAll(async () => {
    for (const wsId of createdWorkspaceIds) {
      await db.deleteFrom('workspace').where('id', '=', wsId).execute();
    }
    for (const userId of createdUserIds) {
      await db.deleteFrom('user').where('id', '=', userId).execute();
    }
    await app.close();
    await db.destroy();
  });

  it('enforces can_comment vs can_view vs none ACLs, supports threads/replies/reactions/attachments/resolve, updates feed, follows, and outbox -> Inbox + SMTP digest', async () => {
    const workspaceId = createUuidV7();
    createdWorkspaceIds.push(workspaceId);

    const ownerId = createUuidV7();
    const commenterId = createUuidV7();
    const viewerId = createUuidV7();
    const outsiderId = createUuidV7();
    createdUserIds.push(ownerId, commenterId, viewerId, outsiderId);

    // Seed workspace + users + members
    await db
      .insertInto('workspace')
      .values({ id: workspaceId, slug: `ws-m04-03-${workspaceId.slice(0, 8)}`, name: 'M04-03 WS' })
      .execute();

    await db
      .insertInto('user')
      .values([
        { id: ownerId, email: `owner-${ownerId.slice(0, 8)}@yesson.test`, name: 'Alex Owner' },
        {
          id: commenterId,
          email: `commenter-${commenterId.slice(0, 8)}@yesson.test`,
          name: 'Linh Commenter',
        },
        { id: viewerId, email: `viewer-${viewerId.slice(0, 8)}@yesson.test`, name: 'View Only' },
        {
          id: outsiderId,
          email: `outsider-${outsiderId.slice(0, 8)}@yesson.test`,
          name: 'Outsider',
        },
      ])
      .execute();

    await db
      .insertInto('workspace_member')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          user_id: ownerId,
          role: 'workspace_owner',
        },
        { id: createUuidV7(), workspace_id: workspaceId, user_id: commenterId, role: 'guest' },
        { id: createUuidV7(), workspace_id: workspaceId, user_id: viewerId, role: 'guest' },
      ])
      .execute();

    // Create a restricted page with owner = full_access, commenter = can_comment, viewer = can_view
    const pageId = createUuidV7();
    await db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        parent_id: null,
        type: 'page',
        title: 'Launch Readiness Spec',
        sort_key: 'a0',
        restrict_access: true,
        created_by: ownerId,
      })
      .execute();

    await db
      .insertInto('permission_rule')
      .values([
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          block_id: pageId,
          subject_type: 'user',
          subject_id: ownerId,
          level: 'full_access',
          created_by: ownerId,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          block_id: pageId,
          subject_type: 'user',
          subject_id: commenterId,
          level: 'can_comment',
          created_by: ownerId,
        },
        {
          id: createUuidV7(),
          workspace_id: workspaceId,
          block_id: pageId,
          subject_type: 'user',
          subject_id: viewerId,
          level: 'can_view',
          created_by: ownerId,
        },
      ])
      .execute();

    // Owner follows the page
    const followRes = await app.inject({
      method: 'PUT',
      url: `/api/pages/${pageId}/follow`,
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId, following: true },
    });
    expect(followRes.statusCode).toBe(200);
    const followData = PageFollowStatusSchema.parse(followRes.json());
    expect(followData.following).toBe(true);
    expect(followData.follower_count).toBe(1);

    // Outsider gets 404 (zero-leak) when trying to list or create comments
    const outsiderRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/comments?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': outsiderId },
    });
    expect(outsiderRes.statusCode).toBe(404);

    // Viewer (`can_view`) can read comments (200) but gets 403 when trying to create one
    const viewerRead = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/comments?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': viewerId },
    });
    expect(viewerRead.statusCode).toBe(200);

    const viewerCreate = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/comments`,
      headers: { 'x-actor-id': viewerId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'page',
        body: 'Should be forbidden',
      },
    });
    expect(viewerCreate.statusCode).toBe(403);

    // Commenter (`can_comment`) CAN create an inline comment with @mention & attachment (without edit rights!)
    const inlineMarkId = createUuidV7();
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/comments`,
      headers: { 'x-actor-id': commenterId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'inline',
        inline_mark_id: inlineMarkId,
        quoted_text: 'cutover gate',
        body: 'Please verify the cutover gate @owner',
        mentions: [ownerId],
        attachments: [
          {
            id: createUuidV7(),
            name: 'checklist.pdf',
            mime_type: 'application/pdf',
            size_bytes: 2048,
            url: '/internal/blobs/test',
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const thread = CommentThreadSchema.parse(createRes.json());
    expect(thread.anchor_type).toBe('inline');
    expect(thread.inline_mark_id).toBe(inlineMarkId);
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]!.attachments[0]!.name).toBe('checklist.pdf');

    // Commenter can also create a property-anchored comment
    const propId = createUuidV7();
    const propThreadRes = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/comments`,
      headers: { 'x-actor-id': commenterId },
      payload: {
        workspace_id: workspaceId,
        anchor_type: 'property',
        property_id: propId,
        quoted_text: 'Status',
        body: 'Should this be In Progress?',
      },
    });
    expect(propThreadRes.statusCode).toBe(201);

    // Owner replies to the inline thread
    const replyRes = await app.inject({
      method: 'POST',
      url: `/api/comments/${thread.id}/replies`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        body: 'Verified! Looks good to ship.',
      },
    });
    expect(replyRes.statusCode).toBe(201);
    const replyMsg = CommentMessageSchema.parse(replyRes.json());

    // Commenter reacts with 👍 (toggle on then check count)
    const reactRes = await app.inject({
      method: 'POST',
      url: `/api/comments/messages/${replyMsg.id}/reactions`,
      headers: { 'x-actor-id': commenterId },
      payload: {
        workspace_id: workspaceId,
        emoji: '👍',
      },
    });
    expect(reactRes.statusCode).toBe(200);
    const reactData = ToggleCommentReactionResponseSchema.parse(reactRes.json());
    expect(reactData.added).toBe(true);
    expect(reactData.reactions[0]).toEqual({ emoji: '👍', user_ids: [commenterId], count: 1 });

    // Commenter resolves and reopens the thread
    const resolveRes = await app.inject({
      method: 'PATCH',
      url: `/api/comments/${thread.id}/status`,
      headers: { 'x-actor-id': commenterId },
      payload: { workspace_id: workspaceId, status: 'resolved' },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(CommentThreadSchema.parse(resolveRes.json()).status).toBe('resolved');

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/comments?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(listRes.statusCode).toBe(200);
    const listData = ListCommentThreadsResponseSchema.parse(listRes.json());
    expect(listData.open_count).toBe(1);
    expect(listData.resolved_count).toBe(1);

    // Suggested edit ACL: `can_comment` can CREATE a suggestion, but gets 403 trying to ACCEPT it
    const suggestionId = createUuidV7();
    const sugCreate = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/suggestions/events`,
      headers: { 'x-actor-id': commenterId },
      payload: {
        workspace_id: workspaceId,
        suggestion_id: suggestionId,
        action: 'created',
        deleted_text: 'v1',
        inserted_text: 'v2',
      },
    });
    expect(sugCreate.statusCode).toBe(201);
    PageActivityItemSchema.parse(sugCreate.json());

    const sugAcceptByCommenter = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/suggestions/events`,
      headers: { 'x-actor-id': commenterId },
      payload: {
        workspace_id: workspaceId,
        suggestion_id: suggestionId,
        action: 'accepted',
        author_id: commenterId,
        deleted_text: 'v1',
        inserted_text: 'v2',
      },
    });
    expect(sugAcceptByCommenter.statusCode).toBe(403);

    // Owner (`full_access`) CAN accept the suggestion
    const sugAcceptByOwner = await app.inject({
      method: 'POST',
      url: `/api/pages/${pageId}/suggestions/events`,
      headers: { 'x-actor-id': ownerId },
      payload: {
        workspace_id: workspaceId,
        suggestion_id: suggestionId,
        action: 'accepted',
        author_id: commenterId,
        deleted_text: 'v1',
        inserted_text: 'v2',
      },
    });
    expect(sugAcceptByOwner.statusCode).toBe(201);

    // Trigger NotificationWorker to consume `event_outbox` -> populate `inbox_notification`
    const procRes = await app.inject({
      method: 'POST',
      url: '/internal/notifications/process',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(procRes.statusCode).toBe(200);
    const procData = ProcessNotificationsResponseSchema.parse(procRes.json());
    expect(procData.events_processed).toBeGreaterThanOrEqual(4);
    expect(procData.notifications_created).toBeGreaterThanOrEqual(3);

    // Verify Owner received @mention + suggestion notifications in Inbox
    const ownerInboxRes = await app.inject({
      method: 'GET',
      url: `/internal/inbox?workspace_id=${workspaceId}&user_id=${ownerId}&filter=unread`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(ownerInboxRes.statusCode).toBe(200);
    const ownerInbox = InboxNotificationListResponseSchema.parse(ownerInboxRes.json());
    expect(ownerInbox.items.some((n) => n.kind === 'mention')).toBe(true);
    expect(ownerInbox.items.some((n) => n.kind === 'suggestion')).toBe(true);

    // Verify Commenter received comment_reply + suggestion accepted notifications in Inbox
    const commenterInboxRes = await app.inject({
      method: 'GET',
      url: `/internal/inbox?workspace_id=${workspaceId}&user_id=${commenterId}&filter=unread`,
      headers: { 'x-actor-id': commenterId },
    });
    expect(commenterInboxRes.statusCode).toBe(200);
    const commenterInbox = InboxNotificationListResponseSchema.parse(commenterInboxRes.json());
    expect(commenterInbox.items.some((n) => n.kind === 'comment_reply')).toBe(true);
    expect(commenterInbox.items.some((n) => n.kind === 'suggestion')).toBe(true);

    // Verify Updates drawer API returns chronological comment + suggestion activities + follow status
    const updatesRes = await app.inject({
      method: 'GET',
      url: `/api/pages/${pageId}/updates?workspace_id=${workspaceId}`,
      headers: { 'x-actor-id': ownerId },
    });
    expect(updatesRes.statusCode).toBe(200);
    const updates = PageUpdatesResponseSchema.parse(updatesRes.json());
    expect(updates.is_following).toBe(true);
    expect(updates.follower_count).toBe(1);
    expect(updates.items.some((a) => a.category === 'comment')).toBe(true);
    expect(updates.items.some((a) => a.category === 'suggestion')).toBe(true);

    // Verify optional SMTP email digest delivery is sent once and idempotent on second run
    const digestRes1 = await app.inject({
      method: 'POST',
      url: '/internal/notifications/send-digests',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(digestRes1.statusCode).toBe(200);
    const digest1 = SendEmailDigestResponseSchema.parse(digestRes1.json());
    expect(digest1.transport).toBe('custom');
    expect(digest1.recipients_emailed).toBe(2);
    expect(sentEmails).toHaveLength(2);

    const digestRes2 = await app.inject({
      method: 'POST',
      url: '/internal/notifications/send-digests',
      headers: { 'x-actor-id': ownerId },
      payload: { workspace_id: workspaceId },
    });
    expect(digestRes2.statusCode).toBe(200);
    expect(SendEmailDigestResponseSchema.parse(digestRes2.json()).recipients_emailed).toBe(0);
  });
});
