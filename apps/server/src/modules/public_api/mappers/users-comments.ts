import type {
  CommentMessage,
  CommentThread,
  NotionComment,
  NotionUser,
  UserInfoCapability,
} from '@yesson/contracts';
import type { UserRow } from '../../../db/types.js';
import { plainTextToRichText } from './rich-text.js';

export function serializeUserRowToNotionUser(
  row: UserRow,
  options: {
    userInfoCapability: UserInfoCapability;
    workspaceId?: string;
    workspaceName?: string | null;
  },
): NotionUser {
  if (row.is_bot) {
    return {
      object: 'user',
      id: row.id,
      type: 'bot',
      name: row.name,
      avatar_url: row.avatar_url,
      bot: {
        owner: { type: 'workspace', workspace: true },
        ...(options.workspaceId ? { workspace_id: options.workspaceId } : {}),
        workspace_name: options.workspaceName ?? null,
      },
    };
  }

  return {
    object: 'user',
    id: row.id,
    type: 'person',
    name: row.name,
    avatar_url: row.avatar_url,
    person:
      options.userInfoCapability === 'with_email' ? { email: row.email } : {},
  };
}

export function serializeCommentMessageToNotion(
  thread: Pick<CommentThread, 'id' | 'page_id' | 'block_id'>,
  msg: CommentMessage,
): NotionComment {
  return {
    object: 'comment',
    id: msg.id,
    parent: thread.block_id
      ? { type: 'block_id', block_id: thread.block_id }
      : { type: 'page_id', page_id: thread.page_id },
    discussion_id: thread.id,
    created_time: msg.created_at,
    last_edited_time: msg.edited_at ?? msg.updated_at,
    created_by: { object: 'user', id: msg.author_id },
    rich_text: plainTextToRichText(msg.body),
  };
}
