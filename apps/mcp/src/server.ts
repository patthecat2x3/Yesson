import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { YessonApiClientError, type YessonPublicApiClient } from './api-client.js';
import { buildBlockPatchPayload, markdownToNotionBlocks, renderPageMarkdown } from './markdown.js';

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
          .record(z.unknown())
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

  // 4. update_blocks
  server.registerTool(
    'update_blocks',
    {
      description:
        'Surgically update or delete one or more blocks by their ^block-id while preserving block identity and Page History attribution.',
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
          .min(1),
      },
    },
    async (args) => {
      try {
        const results: Array<Record<string, unknown>> = [];
        for (const edit of args.edits) {
          if (edit.delete) {
            const deleted = await apiClient.deleteBlock(edit.block_id);
            results.push(deleted);
            continue;
          }

          let blockType = edit.type;
          if (!blockType) {
            const existing = await apiClient.getBlock(edit.block_id);
            blockType = existing.type;
          }

          const patchPayload = buildBlockPatchPayload(blockType, {
            ...(edit.markdown !== undefined ? { markdown: edit.markdown } : {}),
            ...(edit.text !== undefined ? { text: edit.text } : {}),
            ...(edit.checked !== undefined ? { checked: edit.checked } : {}),
            ...(edit.color !== undefined ? { color: edit.color } : {}),
            ...(edit.language !== undefined ? { language: edit.language } : {}),
          });

          const updated = await apiClient.updateBlock(edit.block_id, patchPayload);
          results.push(updated);
        }
        return okJson({ updated: results });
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
        filter: z.record(z.unknown()).optional(),
        sorts: z.array(z.record(z.unknown())).optional(),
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
        properties: z.record(z.unknown()).describe('Notion-formatted property values'),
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
        properties: z.record(z.unknown()).optional(),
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
