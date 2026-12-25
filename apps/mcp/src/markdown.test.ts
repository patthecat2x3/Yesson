import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import type { NotionBlockTree, NotionPageLike } from './api-client.js';
import {
  buildBlockPatchPayload,
  markdownToNotionBlocks,
  notionBlocksToMarkdown,
  parseBlockIdAnchor,
  renderPageMarkdown,
} from './markdown.js';

describe('@yesson/mcp Markdown <-> Notion Blocks + ^block-id Codec', () => {
  it('renders Notion blocks with canonical ^block-id anchors and nested children', () => {
    const h1Id = createUuidV7();
    const paraId = createUuidV7();
    const bulletId = createUuidV7();
    const childBulletId = createUuidV7();
    const todoId = createUuidV7();
    const quoteId = createUuidV7();
    const calloutId = createUuidV7();
    const codeId = createUuidV7();
    const divId = createUuidV7();

    const blocks: NotionBlockTree[] = [
      {
        object: 'block',
        id: h1Id,
        type: 'heading_1',
        heading_1: {
          rich_text: [{ type: 'text', plain_text: 'Architecture Overview' }],
        },
      },
      {
        object: 'block',
        id: paraId,
        type: 'paragraph',
        paragraph: {
          rich_text: [
            { type: 'text', plain_text: 'Read ' },
            { type: 'text', plain_text: 'carefully', annotations: { bold: true } },
            { type: 'text', plain_text: ' with ' },
            { type: 'text', plain_text: 'code', annotations: { code: true } },
            { type: 'text', plain_text: ' and ' },
            {
              type: 'text',
              plain_text: 'docs',
              href: 'https://example.com/docs',
            },
          ],
        },
      },
      {
        object: 'block',
        id: bulletId,
        type: 'bulleted_list_item',
        has_children: true,
        bulleted_list_item: {
          rich_text: [{ type: 'text', plain_text: 'Parent bullet' }],
        },
        _children: [
          {
            object: 'block',
            id: childBulletId,
            type: 'bulleted_list_item',
            bulleted_list_item: {
              rich_text: [{ type: 'text', plain_text: 'Nested bullet' }],
            },
          },
        ],
      },
      {
        object: 'block',
        id: todoId,
        type: 'to_do',
        to_do: {
          checked: true,
          rich_text: [{ type: 'text', plain_text: 'Ship MCP server' }],
        },
      },
      {
        object: 'block',
        id: quoteId,
        type: 'quote',
        quote: {
          rich_text: [{ type: 'text', plain_text: 'Zero embedded AI UI' }],
        },
      },
      {
        object: 'block',
        id: calloutId,
        type: 'callout',
        callout: {
          icon: { type: 'emoji', emoji: '💡' },
          rich_text: [{ type: 'text', plain_text: 'Use ^block-id anchors' }],
        },
      },
      {
        object: 'block',
        id: codeId,
        type: 'code',
        code: {
          language: 'typescript',
          rich_text: [{ type: 'text', plain_text: 'const x = 1;' }],
        },
      },
      {
        object: 'block',
        id: divId,
        type: 'divider',
        divider: {},
      },
    ];

    const md = notionBlocksToMarkdown(blocks);
    expect(md).toContain(`# Architecture Overview ^${h1Id}`);
    expect(md).toContain(
      `Read **carefully** with \`code\` and [docs](https://example.com/docs) ^${paraId}`,
    );
    expect(md).toContain(`- Parent bullet ^${bulletId}`);
    expect(md).toContain(`  - Nested bullet ^${childBulletId}`);
    expect(md).toContain(`- [x] Ship MCP server ^${todoId}`);
    expect(md).toContain(`> Zero embedded AI UI ^${quoteId}`);
    expect(md).toContain(`> [!callout] 💡 Use ^block-id anchors ^${calloutId}`);
    expect(md).toContain(`\`\`\`typescript ^${codeId}\nconst x = 1;\n\`\`\``);
    expect(md).toContain(`--- ^${divId}`);
  });

  it('parses Markdown back into Notion block payloads and strips ^block-id anchors cleanly', () => {
    const id = createUuidV7();
    const parsed = parseBlockIdAnchor(`Hello **world** ^${id}`);
    expect(parsed.blockId).toBe(id);
    expect(parsed.text).toBe('Hello **world**');

    const md = [
      `## Section Two ^${id}`,
      'Plain **bold** and *italic* and `inline`',
      '- [x] Completed item',
      '- Bullet item',
      '1. First item',
      '> Quoted text',
      '---',
      '```ts',
      'export const ok = true;',
      '```',
    ].join('\n');

    const notionBlocks = markdownToNotionBlocks(md);
    expect(notionBlocks.map((b) => b['type'])).toEqual([
      'heading_2',
      'paragraph',
      'to_do',
      'bulleted_list_item',
      'numbered_list_item',
      'quote',
      'divider',
      'code',
    ]);

    const h2 = notionBlocks[0]?.['heading_2'] as {
      rich_text: Array<{ text: { content: string } }>;
    };
    expect(h2.rich_text[0]?.text.content).toBe('Section Two');

    const todoPatch = buildBlockPatchPayload('to_do', {
      markdown: `- [x] Done task ^${id}`,
    });
    expect(todoPatch).toEqual({
      to_do: {
        checked: true,
        rich_text: [{ type: 'text', text: { content: 'Done task' } }],
      },
    });
  });

  it('renders full page Markdown with YAML frontmatter and title', () => {
    const pageId = createUuidV7();
    const botId = createUuidV7();
    const blockId = createUuidV7();
    const page: NotionPageLike = {
      object: 'page',
      id: pageId,
      last_edited_time: '2026-12-21T12:00:00.000Z',
      last_edited_by: { object: 'user', id: botId },
      properties: {
        title: {
          type: 'title',
          title: [{ type: 'text', plain_text: 'Spec Page' }],
        },
      },
    };
    const out = renderPageMarkdown(page, [
      {
        object: 'block',
        id: blockId,
        type: 'paragraph',
        paragraph: { rich_text: [{ type: 'text', plain_text: 'Body text' }] },
      },
    ]);
    expect(out).toContain(`id: ${pageId}`);
    expect(out).toContain('title: "Spec Page"');
    expect(out).toContain(`Body text ^${blockId}`);
  });
});
