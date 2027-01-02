import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

/** Written without colons, in the exact form stored and typed between `:` in the editor. */
export const EmojiShortcodeSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,30}[a-z0-9]$/, 'Use 2-32 letters, numbers, hyphens or underscores')
  .openapi('EmojiShortcode');

const BLOB_PATH_PATTERN =
  /^\/internal\/blobs\/([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;

/** Blob ID of an uploaded file's path on this server, or `null` for any other location. */
export function parseBlobPathId(value: string): string | null {
  return BLOB_PATH_PATTERN.exec(value)?.[1] ?? null;
}

export const WorkspaceCustomEmojiSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    shortcode: EmojiShortcodeSchema,
    media_url: z.string().min(1),
    created_by: uuidV7Schema.nullable(),
    created_by_name: z.string().nullable(),
    created_at: z.string().datetime(),
  })
  .openapi('WorkspaceCustomEmoji');

export type WorkspaceCustomEmoji = z.infer<typeof WorkspaceCustomEmojiSchema>;

export const CreateWorkspaceCustomEmojiRequestSchema = z
  .object({
    shortcode: EmojiShortcodeSchema,
    media_url: z
      .string()
      .max(200)
      .refine((value) => parseBlobPathId(value) !== null, {
        message: 'media_url must be the path of an uploaded file',
      }),
  })
  .openapi('CreateWorkspaceCustomEmojiRequest');

export type CreateWorkspaceCustomEmojiRequest = z.infer<
  typeof CreateWorkspaceCustomEmojiRequestSchema
>;

export const WorkspaceCustomEmojiListResponseSchema = z
  .object({
    object: z.literal('list'),
    results: z.array(WorkspaceCustomEmojiSchema),
  })
  .openapi('WorkspaceCustomEmojiListResponse');

export type WorkspaceCustomEmojiListResponse = z.infer<
  typeof WorkspaceCustomEmojiListResponseSchema
>;
