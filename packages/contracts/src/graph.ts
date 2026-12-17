import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { BlockTypeSchema, IconCoverSchema, LinkKindSchema } from './blocks.js';
import { uuidV7Schema } from './uuidv7.js';

extendZodWithOpenApi(z);

export const BacklinksDisplayModeSchema = z
  .enum(['expanded', 'popover', 'off'])
  .openapi('BacklinksDisplayMode');

export type BacklinksDisplayMode = z.infer<typeof BacklinksDisplayModeSchema>;

export const BacklinkItemSchema = z
  .object({
    link_id: uuidV7Schema,
    source_page_id: uuidV7Schema,
    source_title: z.string(),
    source_icon_cover: IconCoverSchema,
    source_teamspace_id: uuidV7Schema.nullable(),
    source_parent_id: uuidV7Schema.nullable(),
    source_inner_block_id: uuidV7Schema.nullable(),
    kind: LinkKindSchema,
    snippet: z.string(),
    updated_at: z.string().datetime(),
  })
  .openapi('BacklinkItem');

export type BacklinkItem = z.infer<typeof BacklinkItemSchema>;

export const BacklinksResponseSchema = z
  .object({
    object: z.literal('list'),
    target_page_id: uuidV7Schema,
    total: z.number().int().nonnegative(),
    results: z.array(BacklinkItemSchema),
  })
  .openapi('BacklinksResponse');

export type BacklinksResponse = z.infer<typeof BacklinksResponseSchema>;

export const GraphDirectionSchema = z
  .enum(['both', 'incoming', 'outgoing'])
  .openapi('GraphDirection');

export type GraphDirection = z.infer<typeof GraphDirectionSchema>;

export const GraphNodeTypeSchema = z
  .enum(['page', 'database', 'row'])
  .openapi('GraphNodeType');

export type GraphNodeType = z.infer<typeof GraphNodeTypeSchema>;

export const GraphQuerySchema = z
  .object({
    workspace_id: uuidV7Schema,
    actor_id: uuidV7Schema.nullable().optional(),
    teamspace_id: uuidV7Schema.nullable().optional(),
    node_types: z.array(GraphNodeTypeSchema).optional(),
    edge_kinds: z.array(LinkKindSchema).optional(),
    search: z.string().max(200).optional(),
    center_id: uuidV7Schema.nullable().optional(),
    depth: z.number().int().min(1).max(3).optional().default(1),
    direction: GraphDirectionSchema.optional().default('both'),
    include_orphans: z.boolean().optional().default(true),
  })
  .openapi('GraphQuery');

export type GraphQuery = z.infer<typeof GraphQuerySchema>;

export const GraphNodeSchema = z
  .object({
    id: uuidV7Schema,
    title: z.string(),
    type: BlockTypeSchema,
    teamspace_id: uuidV7Schema.nullable(),
    parent_id: uuidV7Schema.nullable(),
    icon_cover: IconCoverSchema,
    in_degree: z.number().int().nonnegative(),
    out_degree: z.number().int().nonnegative(),
    snippet: z.string(),
    updated_at: z.string().datetime(),
  })
  .openapi('GraphNode');

export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const GraphEdgeSchema = z
  .object({
    id: uuidV7Schema,
    source: uuidV7Schema,
    target: uuidV7Schema,
    source_inner_block_id: uuidV7Schema.nullable(),
    kind: LinkKindSchema,
  })
  .openapi('GraphEdge');

export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const GraphStatsSchema = z
  .object({
    total_nodes: z.number().int().nonnegative(),
    total_edges: z.number().int().nonnegative(),
    orphan_count: z.number().int().nonnegative(),
    query_ms: z.number().nonnegative(),
  })
  .openapi('GraphStats');

export type GraphStats = z.infer<typeof GraphStatsSchema>;

export const GraphResponseSchema = z
  .object({
    object: z.literal('graph'),
    workspace_id: uuidV7Schema,
    center_id: uuidV7Schema.nullable(),
    depth: z.number().int().min(1).max(3).nullable(),
    nodes: z.array(GraphNodeSchema),
    edges: z.array(GraphEdgeSchema),
    stats: GraphStatsSchema,
  })
  .openapi('GraphResponse');

export type GraphResponse = z.infer<typeof GraphResponseSchema>;
