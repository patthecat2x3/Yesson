import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const RecordPageViewRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    viewer_token: z.string().trim().min(1).max(200).optional(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('RecordPageViewRequest');

export type RecordPageViewRequest = z.infer<typeof RecordPageViewRequestSchema>;

export const RecordPageViewResponseSchema = z
  .object({
    recorded: z.literal(true),
    view_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    view_count: z.number().int().nonnegative(),
    unique_viewer_count: z.number().int().nonnegative(),
  })
  .openapi('RecordPageViewResponse');

export type RecordPageViewResponse = z.infer<typeof RecordPageViewResponseSchema>;

export const PageViewDailyPointSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    views: z.number().int().nonnegative(),
    unique_viewers: z.number().int().nonnegative(),
    edits: z.number().int().nonnegative(),
  })
  .openapi('PageViewDailyPoint');

export type PageViewDailyPoint = z.infer<typeof PageViewDailyPointSchema>;

export const PageAnalyticsViewerSchema = z
  .object({
    user_id: uuidV7Schema,
    name: z.string(),
    avatar_url: z.string().nullable().optional(),
    last_viewed_at: z.string().datetime(),
    view_count: z.number().int().positive(),
  })
  .openapi('PageAnalyticsViewer');

export type PageAnalyticsViewer = z.infer<typeof PageAnalyticsViewerSchema>;

export const PageAnalyticsEditorSchema = z
  .object({
    user_id: uuidV7Schema.nullable(),
    name: z.string(),
    avatar_url: z.string().nullable().optional(),
    at: z.string().datetime(),
  })
  .openapi('PageAnalyticsEditor');

export type PageAnalyticsEditor = z.infer<typeof PageAnalyticsEditorSchema>;

export const UpdateViewerHistoryPrefRequestSchema = z
  .object({
    workspace_id: uuidV7Schema,
    allow: z.boolean(),
    actor_id: uuidV7Schema.nullable().optional(),
  })
  .openapi('UpdateViewerHistoryPrefRequest');

export type UpdateViewerHistoryPrefRequest = z.infer<typeof UpdateViewerHistoryPrefRequestSchema>;

export const UpdateViewerHistoryPrefResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    allow: z.boolean(),
  })
  .openapi('UpdateViewerHistoryPrefResponse');

export type UpdateViewerHistoryPrefResponse = z.infer<typeof UpdateViewerHistoryPrefResponseSchema>;

export const PageAnalyticsResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    block_id: uuidV7Schema,
    days: z.number().int().min(1).max(365),
    total_views: z.number().int().nonnegative(),
    unique_viewers: z.number().int().nonnegative(),
    total_edits: z.number().int().nonnegative(),
    last_edited_at: z.string().datetime().nullable(),
    daily: z.array(PageViewDailyPointSchema),
    viewer_history_allowed: z.boolean().optional(),
    viewers: z.array(PageAnalyticsViewerSchema).optional(),
    created_by: PageAnalyticsEditorSchema.nullable().optional(),
    last_edited_by: PageAnalyticsEditorSchema.nullable().optional(),
  })
  .openapi('PageAnalyticsResponse');

export type PageAnalyticsResponse = z.infer<typeof PageAnalyticsResponseSchema>;

export const WorkspaceAnalyticsTopPageSchema = z
  .object({
    block_id: uuidV7Schema,
    title: z.string(),
    icon: z.string().nullable(),
    views: z.number().int().nonnegative(),
    unique_viewers: z.number().int().nonnegative(),
    last_edited_at: z.string().datetime().nullable(),
    verification_status: z.enum(['verified', 'expired']).nullable(),
  })
  .openapi('WorkspaceAnalyticsTopPage');

export type WorkspaceAnalyticsTopPage = z.infer<typeof WorkspaceAnalyticsTopPageSchema>;

export const WorkspaceAnalyticsStalePageSchema = z
  .object({
    block_id: uuidV7Schema,
    title: z.string(),
    icon: z.string().nullable(),
    last_edited_at: z.string().datetime(),
    days_since_edit: z.number().int().nonnegative(),
    verification_status: z.enum(['verified', 'expired']).nullable(),
  })
  .openapi('WorkspaceAnalyticsStalePage');

export type WorkspaceAnalyticsStalePage = z.infer<typeof WorkspaceAnalyticsStalePageSchema>;

export const WorkspaceAnalyticsResponseSchema = z
  .object({
    workspace_id: uuidV7Schema,
    days: z.number().int().min(1).max(365),
    total_views: z.number().int().nonnegative(),
    unique_viewers: z.number().int().nonnegative(),
    total_pages: z.number().int().nonnegative(),
    verified_pages: z.number().int().nonnegative(),
    expired_verifications: z.number().int().nonnegative(),
    active_contributors: z.number().int().nonnegative(),
    top_pages: z.array(WorkspaceAnalyticsTopPageSchema),
    stale_pages: z.array(WorkspaceAnalyticsStalePageSchema),
    daily_trend: z.array(PageViewDailyPointSchema),
  })
  .openapi('WorkspaceAnalyticsResponse');

export type WorkspaceAnalyticsResponse = z.infer<typeof WorkspaceAnalyticsResponseSchema>;
