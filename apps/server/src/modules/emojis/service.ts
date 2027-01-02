import {
  type CreateWorkspaceCustomEmojiRequest,
  type WorkspaceCustomEmoji,
  createUuidV7,
  parseBlobPathId,
} from '@yesson/contracts';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { toIso } from '../../lib/helpers.js';
import { HttpError } from '../blocks/errors.js';
import type { IdentityService } from '../identity/service.js';

const EMOJI_MIME_TYPES = new Set([
  'image/png',
  'image/gif',
  'image/webp',
  'image/jpeg',
  'image/svg+xml',
]);

/** Shared custom emoji: every member can use and add them; only creators and admins delete. */
export class CustomEmojiService {
  constructor(
    private readonly db: Kysely<Database>,
    private readonly identityService: IdentityService,
  ) {}

  private selectEmojis() {
    return this.db
      .selectFrom('workspace_custom_emojis as e')
      .leftJoin('user as u', 'u.id', 'e.created_by')
      .select([
        'e.id',
        'e.workspace_id',
        'e.shortcode',
        'e.media_url',
        'e.created_by',
        'e.created_at',
        'u.name as created_by_name',
      ]);
  }

  async list(workspaceId: string, actorId: string | null): Promise<WorkspaceCustomEmoji[]> {
    await this.identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
      allowGuest: true,
    });
    const rows = await this.selectEmojis()
      .where('e.workspace_id', '=', workspaceId)
      .orderBy('e.created_at', 'desc')
      .orderBy('e.id', 'desc')
      .execute();
    return rows.map((row) => ({ ...row, created_at: toIso(row.created_at) }));
  }

  async create(
    workspaceId: string,
    input: CreateWorkspaceCustomEmojiRequest,
    actorId: string | null,
  ): Promise<WorkspaceCustomEmoji> {
    const { role } = await this.identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
      allowGuest: false,
    });
    const isAdmin = role === 'workspace_owner' || role === 'membership_admin';

    // Registering a file shows it to the whole workspace, so it must be the caller's own to show.
    const asset = await this.db
      .selectFrom('blob_asset')
      .select(['id', 'mime_type', 'created_by', 'block_id'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', parseBlobPathId(input.media_url) ?? '')
      .executeTakeFirst();
    if (!asset || (asset.created_by !== actorId && !(isAdmin && asset.block_id === null))) {
      throw new HttpError(404, 'not_found', 'Uploaded image not found');
    }
    if (!EMOJI_MIME_TYPES.has(asset.mime_type)) {
      throw new HttpError(400, 'validation_error', 'Custom emoji must be an image');
    }

    const id = createUuidV7();
    const inserted = await this.db
      .insertInto('workspace_custom_emojis')
      .values({
        id,
        workspace_id: workspaceId,
        shortcode: input.shortcode,
        media_url: input.media_url,
        created_by: actorId,
      })
      .onConflict((oc) => oc.columns(['workspace_id', 'shortcode']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!inserted) {
      throw new HttpError(409, 'conflict', `An emoji named :${input.shortcode}: already exists`);
    }

    const row = await this.selectEmojis().where('e.id', '=', id).executeTakeFirstOrThrow();
    return { ...row, created_at: toIso(row.created_at) };
  }

  async delete(
    workspaceId: string,
    emojiId: string,
    actorId: string | null,
  ): Promise<{ deleted: true; id: string }> {
    const { role } = await this.identityService.assertWorkspaceMemberAccess(workspaceId, actorId, {
      allowGuest: false,
    });
    const existing = await this.db
      .selectFrom('workspace_custom_emojis')
      .select(['id', 'created_by'])
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', emojiId)
      .executeTakeFirst();
    if (!existing) {
      throw new HttpError(404, 'not_found', 'Custom emoji not found');
    }
    const isAdmin = role === 'workspace_owner' || role === 'membership_admin';
    if (!isAdmin && existing.created_by !== actorId) {
      throw new HttpError(
        403,
        'forbidden',
        'Only the person who added this emoji or an administrator can delete it',
      );
    }
    await this.db
      .deleteFrom('workspace_custom_emojis')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', emojiId)
      .execute();
    return { deleted: true, id: emojiId };
  }
}
