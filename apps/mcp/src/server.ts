import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { YessonApiClientError, type YessonPublicApiClient } from './api-client.js';
import { buildBlockPatchPayload, markdownToNotionBlocks, renderPageMarkdown } from './markdown.js';
import {
  DEFAULT_MCP_RETRIEVAL_MAX_BYTES,
  DEFAULT_MCP_RETRIEVAL_MAX_TOKENS,
  MAX_MCP_RETRIEVAL_BYTES,
  MIN_MCP_RETRIEVAL_BYTES,
  buildBlocksWindowEnvelope,
  buildHybridSearchEnvelope,
  buildKnowledgeGraphEnvelope,
  buildOutlineEnvelope,
  normalizeBlockIdAnchor,
} from './retrieval-envelope.js';

export const MCP_SERVER_NAME = 'yesson-mcp';
export const MCP_SERVER_VERSION = '0.1.0';

function okText(text: string): CallToolResult {
  return {
    content: [{ type: 'text', text }],
  };
}

function okJson(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

function okCompactJson(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
  };
}

function toToolError(err: unknown): CallToolResult {
  if (err instanceof YessonApiClientError) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            error: err.code,
            status: err.status,
            message: err.message,
          }),
        },
      ],
    };
  }
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          error: 'internal_error',
          message: err instanceof Error ? err.message : 'Unexpected MCP tool error',
        }),
      },
    ],
  };
}

function extractSingleTemplateVar(
  variables: Record<string, string | string[]>,
  key: string,
): string {
  const raw = variables[key];
  if (Array.isArray(raw)) return raw[0] ?? '';
  return raw ?? '';
}

export function createYessonMcpServer(apiClient: YessonPublicApiClient): McpServer {
  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  // 1. search
  server.registerTool(
    'search',
    {
      description: 'Search pages and databases accessible to this integration bot user.',
      inputSchema: {
        query: z.string().optional().describe('Optional search query string'),
        filter_type: z
          .enum(['page', 'database'])
          .optional()
          .describe('Restrict results to pages or databases'),
        page_size: z.number().int().min(1).max(100).optional(),
        start_cursor: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.search({
          ...(args.query !== undefined ? { query: args.query } : {}),
          ...(args.filter_type !== undefined ? { filter_type: args.filter_type } : {}),
          ...(args.page_size !== undefined ? { page_size: args.page_size } : {}),
          ...(args.start_cursor !== undefined ? { start_cursor: args.start_cursor } : {}),
        });
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 2. get_page
  server.registerTool(
    'get_page',
    {
      description:
        'Retrieve a page as canonical Markdown with trailing ^block-id anchors on every block.',
      inputSchema: {
        page_id: z.string().min(1).describe('UUID of the page to retrieve'),
        max_depth: z.number().int().min(0).max(8).optional().describe('Maximum nested block depth'),
      },
    },
    async (args) => {
      try {
        const page = await apiClient.getPage(args.page_id);
        const blocks = await apiClient.getBlockTree(args.page_id, args.max_depth ?? 4);
        const markdown = renderPageMarkdown(page, blocks);
        return okText(markdown);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 3. create_page
  server.registerTool(
    'create_page',
    {
      description:
        'Create a new page under a connected parent page or database with optional Markdown body.',
      inputSchema: {
        parent_page_id: z.string().optional().describe('Parent page UUID'),
        parent_database_id: z.string().optional().describe('Parent database UUID'),
        title: z.string().min(1).describe('Title of the new page'),
        markdown: z.string().optional().describe('Optional Markdown body content'),
        properties: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('Optional Notion-formatted properties (for database rows)'),
      },
    },
    async (args) => {
      try {
        if (!args.parent_page_id && !args.parent_database_id) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'validation_error',
                  message: 'Either parent_page_id or parent_database_id is required',
                }),
              },
            ],
          };
        }

        const parent = args.parent_database_id
          ? { database_id: args.parent_database_id }
          : { page_id: args.parent_page_id };

        const properties: Record<string, unknown> = { ...(args.properties ?? {}) };
        const hasTitleProp = Object.values(properties).some(
          (v) => v && typeof v === 'object' && 'title' in (v as Record<string, unknown>),
        );
        if (!hasTitleProp) {
          properties['title'] = {
            title: [{ type: 'text', text: { content: args.title } }],
          };
        }

        const payload: Record<string, unknown> = {
          parent,
          properties,
        };
        if (args.markdown && args.markdown.trim().length > 0) {
          payload['children'] = markdownToNotionBlocks(args.markdown);
        }

        const created = await apiClient.createPage(payload);
        return okJson(created);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 4. update_blocks (Pre-flight validated with best-effort atomic rollback — BUG-040)
  server.registerTool(
    'update_blocks',
    {
      description:
        'Surgically update or delete one or more blocks by their ^block-id while preserving block identity and Page History attribution. Validates all targets upfront and rolls back prior updates on mid-batch failure.',
      inputSchema: {
        edits: z
          .array(
            z.object({
              block_id: z.string().min(1).describe('Target block UUID (from ^block-id anchor)'),
              type: z.string().optional().describe('Optional Notion block type override'),
              markdown: z.string().optional().describe('Updated Markdown content for this block'),
              text: z.string().optional().describe('Updated plain text for this block'),
              checked: z.boolean().optional().describe('Updated checkbox state for to_do blocks'),
              color: z.string().optional().describe('Optional Notion block color'),
              language: z.string().optional().describe('Optional code block language'),
              delete: z.boolean().optional().describe('Set true to delete this block'),
            }),
          )
          .min(1)
          .max(50),
      },
    },
    async (args) => {
      try {
        // Phase 1: Pre-flight validate every target block and capture snapshots BEFORE any write
        const prepared: Array<{
          blockId: string;
          isDelete: boolean;
          patchPayload?: Record<string, unknown>;
          rollbackPayload?: Record<string, unknown>;
        }> = [];

        for (const edit of args.edits) {
          const existing = await apiClient.getBlock(edit.block_id);
          if (edit.delete) {
            prepared.push({ blockId: edit.block_id, isDelete: true });
            continue;
          }
          const blockType = edit.type ?? existing.type;
          const patchPayload = buildBlockPatchPayload(blockType, {
            ...(edit.markdown !== undefined ? { markdown: edit.markdown } : {}),
            ...(edit.text !== undefined ? { text: edit.text } : {}),
            ...(edit.checked !== undefined ? { checked: edit.checked } : {}),
            ...(edit.color !== undefined ? { color: edit.color } : {}),
            ...(edit.language !== undefined ? { language: edit.language } : {}),
          });
          const existingContent = (existing as Record<string, unknown>)[existing.type];
          const rollbackPayload =
            existingContent && typeof existingContent === 'object'
              ? { [existing.type]: existingContent }
              : undefined;
          prepared.push({
            blockId: edit.block_id,
            isDelete: false,
            patchPayload,
            ...(rollbackPayload ? { rollbackPayload } : {}),
          });
        }

        // Phase 2: Apply edits with best-effort rollback on mid-batch write error
        const results: Array<Record<string, unknown>> = [];
        const appliedRollbacks: Array<{ blockId: string; payload: Record<string, unknown> }> = [];
        try {
          for (const op of prepared) {
            if (op.isDelete) {
              const deleted = await apiClient.deleteBlock(op.blockId);
              results.push(deleted);
            } else {
              const updated = await apiClient.updateBlock(op.blockId, op.patchPayload!);
              if (op.rollbackPayload) {
                appliedRollbacks.push({ blockId: op.blockId, payload: op.rollbackPayload });
              }
              results.push(updated);
            }
          }
        } catch (writeErr) {
          for (let i = appliedRollbacks.length - 1; i >= 0; i -= 1) {
            const rb = appliedRollbacks[i]!;
            await apiClient.updateBlock(rb.blockId, rb.payload).catch(() => {});
          }
          throw writeErr;
        }

        return okJson({ updated: results, atomic: true });
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 5. append_content
  server.registerTool(
    'append_content',
    {
      description:
        'Append Markdown blocks as children of a page or block (optionally after a specific ^block-id).',
      inputSchema: {
        block_id: z.string().min(1).describe('Target page or block UUID'),
        markdown: z.string().min(1).describe('Markdown content to convert and append'),
        after_block_id: z
          .string()
          .optional()
          .describe('Optional sibling block UUID after which to insert'),
      },
    },
    async (args) => {
      try {
        const children = markdownToNotionBlocks(args.markdown);
        if (children.length === 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'validation_error',
                  message: 'Markdown produced no blocks to append',
                }),
              },
            ],
          };
        }
        const appended = await apiClient.appendBlockChildren(
          args.block_id,
          children,
          args.after_block_id,
        );
        return okJson(appended);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 6. query_database
  server.registerTool(
    'query_database',
    {
      description:
        'Query rows of a connected database/data source with optional Notion filter and sort JSON.',
      inputSchema: {
        database_id: z.string().min(1).describe('Database or data_source UUID'),
        filter: z.record(z.string(), z.unknown()).optional(),
        sorts: z.array(z.record(z.string(), z.unknown())).optional(),
        filter_properties: z.array(z.string()).optional(),
        page_size: z.number().int().min(1).max(100).optional(),
        start_cursor: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.queryDatabase(args.database_id, {
          ...(args.filter !== undefined ? { filter: args.filter } : {}),
          ...(args.sorts !== undefined ? { sorts: args.sorts } : {}),
          ...(args.filter_properties !== undefined
            ? { filter_properties: args.filter_properties }
            : {}),
          ...(args.page_size !== undefined ? { page_size: args.page_size } : {}),
          ...(args.start_cursor !== undefined ? { start_cursor: args.start_cursor } : {}),
        });
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 7. create_row
  server.registerTool(
    'create_row',
    {
      description:
        'Create a new row page in a connected database with Notion-formatted property values.',
      inputSchema: {
        database_id: z.string().min(1).describe('Target database UUID'),
        properties: z.record(z.string(), z.unknown()).describe('Notion-formatted property values'),
        markdown: z.string().optional().describe('Optional Markdown body for the row page'),
      },
    },
    async (args) => {
      try {
        const payload: Record<string, unknown> = {
          parent: { database_id: args.database_id },
          properties: args.properties,
        };
        if (args.markdown && args.markdown.trim().length > 0) {
          payload['children'] = markdownToNotionBlocks(args.markdown);
        }
        const created = await apiClient.createPage(payload);
        return okJson(created);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 8. update_row
  server.registerTool(
    'update_row',
    {
      description: 'Update property values or trash status on an existing database row page.',
      inputSchema: {
        row_id: z.string().min(1).describe('Row page UUID'),
        properties: z.record(z.string(), z.unknown()).optional(),
        in_trash: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const body: Record<string, unknown> = {};
        if (args.properties !== undefined) body['properties'] = args.properties;
        if (args.in_trash !== undefined) body['in_trash'] = args.in_trash;
        const updated = await apiClient.updatePage(args.row_id, body);
        return okJson(updated);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 9. list_backlinks
  server.registerTool(
    'list_backlinks',
    {
      description: 'List backlinks pointing to a connected page (strictly filtered by bot ACLs).',
      inputSchema: {
        page_id: z.string().min(1).describe('Target page UUID'),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.listBacklinks(args.page_id);
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 10. get_graph_neighbors
  server.registerTool(
    'get_graph_neighbors',
    {
      description:
        'Fetch the local link graph neighborhood around a connected page (strictly filtered by bot ACLs).',
      inputSchema: {
        page_id: z.string().min(1).describe('Center page UUID'),
        depth: z.number().int().min(1).max(3).optional().describe('BFS hop depth (1-3)'),
        direction: z
          .enum(['both', 'in', 'out', 'incoming', 'outgoing'])
          .optional()
          .describe('Edge traversal direction'),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.getGraphNeighbors(args.page_id, {
          ...(args.depth !== undefined ? { depth: args.depth } : {}),
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
        });
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 11. add_comment
  server.registerTool(
    'add_comment',
    {
      description: 'Add a comment to a connected page or reply to an existing discussion thread.',
      inputSchema: {
        page_id: z.string().optional().describe('Target page UUID (for a new thread)'),
        discussion_id: z.string().optional().describe('Discussion thread UUID (for a reply)'),
        text: z.string().min(1).describe('Plain text comment body'),
      },
    },
    async (args) => {
      try {
        if (!args.page_id && !args.discussion_id) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'validation_error',
                  message: 'Either page_id or discussion_id is required',
                }),
              },
            ],
          };
        }
        const res = await apiClient.addComment({
          ...(args.page_id !== undefined ? { page_id: args.page_id } : {}),
          ...(args.discussion_id !== undefined ? { discussion_id: args.discussion_id } : {}),
          text: args.text,
        });
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 12. list_comments
  server.registerTool(
    'list_comments',
    {
      description: 'List unresolved comments on a connected page or block.',
      inputSchema: {
        block_id: z.string().min(1).describe('Page or block UUID'),
        page_size: z.number().int().min(1).max(100).optional(),
        start_cursor: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.listComments(args.block_id, {
          ...(args.page_size !== undefined ? { page_size: args.page_size } : {}),
          ...(args.start_cursor !== undefined ? { start_cursor: args.start_cursor } : {}),
        });
        return okJson(res);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 13. hybrid_search (MS-20 Progressive Retrieval)
  server.registerTool(
    'hybrid_search',
    {
      description:
        'Execute bot-ACL-enforced hybrid (lexical + semantic + optional rerank) search with strict token/byte ceilings and facet filters. Returns compact cited chunks with heading_path, ^block-id anchors, and clickable HTTPS & yesson:// deep-links wrapped in an untrusted_workspace_data provenance envelope.',
      inputSchema: {
        query: z.string().min(1).max(2000).describe('Search query string'),
        mode: z
          .enum(['hybrid', 'lexical_only', 'semantic_only'])
          .optional()
          .describe('Retrieval mode (default: hybrid; gracefully degrades to lexical_only)'),
        top_k: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Maximum number of ranked chunks to return (default: 10)'),
        max_tokens: z
          .number()
          .int()
          .min(100)
          .max(32_000)
          .optional()
          .describe(
            `Strict token ceiling for returned chunk content (default: ${DEFAULT_MCP_RETRIEVAL_MAX_TOKENS})`,
          ),
        max_bytes: z
          .number()
          .int()
          .min(MIN_MCP_RETRIEVAL_BYTES)
          .max(MAX_MCP_RETRIEVAL_BYTES)
          .optional()
          .describe(
            `Strict UTF-8 byte ceiling for serialized response envelope (default: ${DEFAULT_MCP_RETRIEVAL_MAX_BYTES})`,
          ),
        rrf_k: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe('Optional Reciprocal Rank Fusion k smoothing parameter (default: 60)'),
        use_rerank: z
          .boolean()
          .optional()
          .describe('Whether to invoke workspace reranker if enabled (default: true)'),
        filters: z
          .object({
            page_ids: z.array(z.string().min(1)).max(100).optional(),
            in_page_id: z.string().min(1).nullable().optional(),
            teamspace_id: z.string().min(1).nullable().optional(),
            created_by: z.string().min(1).nullable().optional(),
            date_from: z.string().datetime().nullable().optional(),
            date_to: z.string().datetime().nullable().optional(),
            block_types: z
              .array(z.enum(['page', 'database', 'row']))
              .max(10)
              .optional(),
          })
          .optional()
          .describe('Optional facet filters scoped strictly within bot-readable pages'),
      },
    },
    async (args) => {
      try {
        const res = await apiClient.retrievalSearch({
          query: args.query,
          ...(args.mode !== undefined ? { mode: args.mode } : {}),
          ...(args.top_k !== undefined ? { top_k: args.top_k } : {}),
          ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
          ...(args.rrf_k !== undefined ? { rrf_k: args.rrf_k } : {}),
          ...(args.use_rerank !== undefined ? { use_rerank: args.use_rerank } : {}),
          ...(args.filters !== undefined ? { filters: args.filters } : {}),
        });
        const envelope = buildHybridSearchEnvelope(res, {
          ...(args.max_tokens !== undefined ? { maxTokens: args.max_tokens } : {}),
          ...(args.max_bytes !== undefined ? { maxBytes: args.max_bytes } : {}),
        });
        return okCompactJson(envelope);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 14. get_outline (MS-20 Progressive Retrieval)
  server.registerTool(
    'get_outline',
    {
      description:
        'Fetch a compact page outline (title, properties, heading tree with ^block-id anchors, block counts, child pages, and estimated token size) before reading full page bodies. Wrapped in an untrusted_workspace_data provenance envelope.',
      inputSchema: {
        page_id: z.string().min(1).describe('UUID of the connected page'),
        max_headings: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe('Maximum number of headings to include (default: 200)'),
        include_properties: z
          .boolean()
          .optional()
          .describe('Include structured page/row properties (default: true)'),
        max_tokens: z
          .number()
          .int()
          .min(100)
          .max(32_000)
          .optional()
          .describe(
            `Strict token ceiling for outline payload (default: ${DEFAULT_MCP_RETRIEVAL_MAX_TOKENS})`,
          ),
        max_bytes: z
          .number()
          .int()
          .min(MIN_MCP_RETRIEVAL_BYTES)
          .max(MAX_MCP_RETRIEVAL_BYTES)
          .optional()
          .describe(
            `Strict UTF-8 byte ceiling for serialized response envelope (default: ${DEFAULT_MCP_RETRIEVAL_MAX_BYTES})`,
          ),
      },
    },
    async (args) => {
      try {
        const pageId = normalizeBlockIdAnchor(args.page_id);
        const res = await apiClient.retrievalPageOutline(pageId, {
          ...(args.max_headings !== undefined ? { max_headings: args.max_headings } : {}),
          ...(args.include_properties !== undefined
            ? { include_properties: args.include_properties }
            : {}),
        });
        const envelope = buildOutlineEnvelope(res, {
          ...(args.max_tokens !== undefined ? { maxTokens: args.max_tokens } : {}),
          ...(args.max_bytes !== undefined ? { maxBytes: args.max_bytes } : {}),
        });
        return okCompactJson(envelope);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 15. get_blocks_window (MS-20 Progressive Retrieval)
  server.registerTool(
    'get_blocks_window',
    {
      description:
        'Fetch bounded surrounding sibling, parent, and child blocks around a target ^block-id with strict token/byte ceilings and deep-link citations. Wrapped in an untrusted_workspace_data provenance envelope.',
      inputSchema: {
        block_id: z
          .string()
          .min(1)
          .describe('Target block UUID or ^block-id anchor (leading ^ is optional)'),
        before: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .describe('Number of preceding sibling blocks to include (default: 3)'),
        after: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .describe('Number of following sibling blocks to include (default: 3)'),
        include_parent: z
          .boolean()
          .optional()
          .describe('Include enclosing parent block(s) when target is nested (default: true)'),
        include_children: z
          .boolean()
          .optional()
          .describe('Include nested child blocks under the target block (default: true)'),
        max_tokens: z
          .number()
          .int()
          .min(100)
          .max(16_000)
          .optional()
          .describe('Strict token ceiling for returned window blocks (default: 2000)'),
        max_bytes: z
          .number()
          .int()
          .min(MIN_MCP_RETRIEVAL_BYTES)
          .max(MAX_MCP_RETRIEVAL_BYTES)
          .optional()
          .describe(
            `Strict UTF-8 byte ceiling for serialized response envelope (default: ${DEFAULT_MCP_RETRIEVAL_MAX_BYTES})`,
          ),
      },
    },
    async (args) => {
      try {
        const blockId = normalizeBlockIdAnchor(args.block_id);
        const res = await apiClient.retrievalBlocksWindow(blockId, {
          ...(args.before !== undefined ? { before: args.before } : {}),
          ...(args.after !== undefined ? { after: args.after } : {}),
          ...(args.include_parent !== undefined ? { include_parent: args.include_parent } : {}),
          ...(args.include_children !== undefined
            ? { include_children: args.include_children }
            : {}),
          ...(args.max_tokens !== undefined ? { max_tokens: args.max_tokens } : {}),
        });
        const envelope = buildBlocksWindowEnvelope(res, {
          ...(args.max_tokens !== undefined ? { maxTokens: args.max_tokens } : {}),
          ...(args.max_bytes !== undefined ? { maxBytes: args.max_bytes } : {}),
        });
        return okCompactJson(envelope);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // 16. query_knowledge_graph (MS-20 Progressive Retrieval)
  server.registerTool(
    'query_knowledge_graph',
    {
      description:
        'Combine a seed page or search query with 1-2 hop bot-ACL-filtered backlinks and database relations, returning clickable HTTPS & yesson:// citations wrapped in an untrusted_workspace_data provenance envelope.',
      inputSchema: {
        page_id: z
          .string()
          .min(1)
          .optional()
          .describe('Center page UUID (required if query is omitted)'),
        query: z
          .string()
          .min(1)
          .max(2000)
          .optional()
          .describe('Search query to match seed pages (required if page_id is omitted)'),
        depth: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe('BFS hop depth across backlinks and database relations (default: 1, max: 3)'),
        direction: z
          .enum(['both', 'in', 'out', 'incoming', 'outgoing'])
          .optional()
          .describe('Graph edge traversal direction (default: both)'),
        include_relations: z
          .boolean()
          .optional()
          .describe('Include database relation edges and backlinks (default: true)'),
        max_nodes: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Maximum graph nodes to return (default: 50)'),
        max_edges: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe('Maximum graph edges to return (default: 150)'),
        max_tokens: z
          .number()
          .int()
          .min(100)
          .max(32_000)
          .optional()
          .describe(
            `Strict token ceiling for graph payload (default: ${DEFAULT_MCP_RETRIEVAL_MAX_TOKENS})`,
          ),
        max_bytes: z
          .number()
          .int()
          .min(MIN_MCP_RETRIEVAL_BYTES)
          .max(MAX_MCP_RETRIEVAL_BYTES)
          .optional()
          .describe(
            `Strict UTF-8 byte ceiling for serialized response envelope (default: ${DEFAULT_MCP_RETRIEVAL_MAX_BYTES})`,
          ),
      },
    },
    async (args) => {
      try {
        if (!args.page_id && !args.query) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  error: 'validation_error',
                  message: 'Either page_id or query is required',
                }),
              },
            ],
          };
        }
        const res = await apiClient.retrievalGraph({
          ...(args.page_id !== undefined ? { page_id: normalizeBlockIdAnchor(args.page_id) } : {}),
          ...(args.query !== undefined ? { query: args.query } : {}),
          ...(args.depth !== undefined ? { depth: args.depth } : {}),
          ...(args.direction !== undefined ? { direction: args.direction } : {}),
          ...(args.include_relations !== undefined
            ? { include_relations: args.include_relations }
            : {}),
          ...(args.max_nodes !== undefined ? { max_nodes: args.max_nodes } : {}),
          ...(args.max_edges !== undefined ? { max_edges: args.max_edges } : {}),
        });
        const envelope = buildKnowledgeGraphEnvelope(res, {
          ...(args.max_tokens !== undefined ? { maxTokens: args.max_tokens } : {}),
          ...(args.max_bytes !== undefined ? { maxBytes: args.max_bytes } : {}),
        });
        return okCompactJson(envelope);
      } catch (err) {
        return toToolError(err);
      }
    },
  );

  // Resource 1: yesson://page/{id}
  server.registerResource(
    'yesson-page',
    new ResourceTemplate('yesson://page/{id}', { list: undefined }),
    {
      title: 'Yesson Page (Markdown)',
      description: 'Canonical Markdown representation of a Yesson page with ^block-id anchors.',
      mimeType: 'text/markdown',
    },
    async (uri, variables) => {
      const pageId = extractSingleTemplateVar(variables, 'id');
      const page = await apiClient.getPage(pageId);
      const blocks = await apiClient.getBlockTree(pageId, 4);
      const markdown = renderPageMarkdown(page, blocks);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: markdown,
          },
        ],
      };
    },
  );

  // Resource 2: yesson://database/{id}/schema
  server.registerResource(
    'yesson-database-schema',
    new ResourceTemplate('yesson://database/{id}/schema', { list: undefined }),
    {
      title: 'Yesson Database Schema',
      description: 'Structured database and data_source property schema in JSON format.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const databaseId = extractSingleTemplateVar(variables, 'id');
      const database = await apiClient.getDatabase(databaseId);
      const dataSource = await apiClient.getDataSource(databaseId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify({ database, data_source: dataSource }, null, 2),
          },
        ],
      };
    },
  );

  return server;
}
