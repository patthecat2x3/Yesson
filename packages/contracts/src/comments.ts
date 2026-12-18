import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const CommentAnchorTypeSchema = z
  .enum(['page', 'block', 'inline', 'property'])
  .openapi('CommentAnchorType');

export type CommentAnchorType = z.infer<typeof CommentAnchorTypeSchema>;

export const CommentThreadStatusSchema = z
  .enum(['open', 'resolved'])
  .openapi('CommentThreadStatus');

export type CommentThreadStatus = z.infer<typeof CommentThreadStatusSchema>;

export const CommentAttachmentSchema = z
  .object({
    id: z.string().min(1).max(120),
    blob_id: uuidV7Schema.nullable().optional(),
    name: z.string().min(1).max(255),
    mime_type: z.string().min(1).max(120),
    size_bytes: z.number().int().nonnegative(),
    url: z.string().min(1).max(2048),
  })
  .openapi('CommentAttachment');

export type CommentAttachment = z.infer<typeof CommentAttachmentSchema>;

export const CommentReactionSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    message_id: uuidV7Schema,
    user_id: z.string().min(1).max(120),
    emoji: z.string().min(1).max(32),
    created_at: z.string().datetime(),
  })
  .openapi('CommentReaction');

export type CommentReaction = z.infer<typeof CommentReactionSchema>;

export const CommentReactionGroupSchema = z
  .object({
    emoji: z.string().min(1).max(32),
    user_ids: z.array(z.string().min(1).max(120)),
    count: z.number().int().nonnegative(),
  })
  .openapi('CommentReactionGroup');

export type CommentReactionGroup = z.infer<typeof CommentReactionGroupSchema>;

export const CommentMessageSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    thread_id: uuidV7Schema,
    author_id: z.string().min(1).max(120),
    body: z.string().max(10000),
    mentions: z.array(z.string().min(1).max(120)),
    attachments: z.array(CommentAttachmentSchema),
    reactions: z.array(CommentReactionGroupSchema),
    edited_at: z.string().datetime().nullable(),
    deleted_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
  })
  .openapi('CommentMessage');

export type CommentMessage = z.infer<typeof CommentMessageSchema>;

export const CommentThreadSchema = z
  .object({
    id: uuidV7Schema,
    workspace_id: uuidV7Schema,
    page_id: uuidV7Schema,
    anchor_type: CommentAnchorTypeSchema,
    block_id: uuidV7Schema.nullable(),
    inline_mark_id: z.string().max(120).nullable(),
    property_id: uuidV7Schema.nullable(),
    quoted_text: z.string().max(1000),
    status: CommentThreadStatusSchema,
    created_by: z.string().min(1).max(120),
    resolved_by: z.string().max(120).nullable(),
    resolved_at: z.string().datetime().nullable(),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime(),
    messages: z.array(CommentMessageSchema),
  })
  .openapi('CommentThread');

export type CommentThread = z.infer<typeof CommentThreadSchema>;

export const CreateCommentThreadRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    anchor_type: CommentAnchorTypeSchema.default('page'),
    block_id: uuidV7Schema.nullable().optional(),
    inline_mark_id: z.string().min(1).max(120).nullable().optional(),
    property_id: uuidV7Schema.nullable().optional(),
    quoted_text: z.string().max(1000).optional().default(''),
    author_id: z.string().min(1).max(120).optional(),
    body: z.string().min(1).max(10000),
    mentions: z.array(z.string().min(1).max(120)).optional().default([]),
    attachments: z.array(CommentAttachmentSchema).optional().default([]),
  })
  .openapi('CreateCommentThreadRequest');

export type CreateCommentThreadRequest = z.infer<typeof CreateCommentThreadRequestSchema>;

export const CreateCommentReplyRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    author_id: z.string().min(1).max(120).optional(),
    body: z.string().min(1).max(10000),
    mentions: z.array(z.string().min(1).max(120)).optional().default([]),
    attachments: z.array(CommentAttachmentSchema).optional().default([]),
  })
  .openapi('CreateCommentReplyRequest');

export type CreateCommentReplyRequest = z.infer<typeof CreateCommentReplyRequestSchema>;

export const UpdateCommentMessageRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    body: z.string().min(1).max(10000),
    mentions: z.array(z.string().min(1).max(120)).optional(),
    attachments: z.array(CommentAttachmentSchema).optional(),
  })
  .openapi('UpdateCommentMessageRequest');

export type UpdateCommentMessageRequest = z.infer<typeof UpdateCommentMessageRequestSchema>;

export const ResolveCommentThreadRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    status: CommentThreadStatusSchema,
  })
  .openapi('ResolveCommentThreadRequest');

export type ResolveCommentThreadRequest = z.infer<typeof ResolveCommentThreadRequestSchema>;

export const ToggleCommentReactionRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    user_id: z.string().min(1).max(120).optional(),
    emoji: z.string().min(1).max(32),
  })
  .openapi('ToggleCommentReactionRequest');

export type ToggleCommentReactionRequest = z.infer<typeof ToggleCommentReactionRequestSchema>;

export const ToggleCommentReactionResponseSchema = z
  .object({
    message_id: uuidV7Schema,
    emoji: z.string().min(1).max(32),
    added: z.boolean(),
    reactions: z.array(CommentReactionGroupSchema),
  })
  .openapi('ToggleCommentReactionResponse');

export type ToggleCommentReactionResponse = z.infer<typeof ToggleCommentReactionResponseSchema>;

export const ListCommentThreadsResponseSchema = z
  .object({
    items: z.array(CommentThreadSchema),
    open_count: z.number().int().nonnegative(),
    resolved_count: z.number().int().nonnegative(),
  })
  .openapi('ListCommentThreadsResponse');

export type ListCommentThreadsResponse = z.infer<typeof ListCommentThreadsResponseSchema>;
