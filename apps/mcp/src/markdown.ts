import type {
  NotionBlockTree,
  NotionPageLike,
  NotionRichTextLike,
} from './api-client.js';

const BLOCK_ID_ANCHOR_RE = /\s+\^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})\s*$/i;

export function parseBlockIdAnchor(line: string): { text: string; blockId: string | null } {
  const match = BLOCK_ID_ANCHOR_RE.exec(line);
  if (!match || !match[1]) {
    return { text: line, blockId: null };
  }
  return {
    text: line.slice(0, match.index),
    blockId: match[1].toLowerCase(),
  };
}

export function richTextToMarkdown(raw: unknown): string {
  if (!Array.isArray(raw)) return '';
  return (raw as NotionRichTextLike[])
    .map((item) => {
      const base =
        typeof item.plain_text === 'string'
          ? item.plain_text
          : typeof item.text?.content === 'string'
            ? item.text.content
            : '';
      if (!base) return '';

      let out = base;
      const ann = item.annotations;
      if (ann?.code) {
        out = `\`${out}\``;
      } else {
        if (ann?.bold) out = `**${out}**`;
        if (ann?.italic) out = `*${out}*`;
        if (ann?.strikethrough) out = `~~${out}~~`;
      }

      const href = item.href ?? item.text?.link?.url ?? null;
      if (href) {
        out = `[${out}](${href})`;
      }
      return out;
    })
    .join('');
}

export function extractPageTitle(page: NotionPageLike): string {
  const props = page.properties;
  if (!props || typeof props !== 'object') return 'Untitled';
  for (const val of Object.values(props)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    if (obj['type'] === 'title' && Array.isArray(obj['title'])) {
      const plain = (obj['title'] as NotionRichTextLike[])
        .map((r) => r.plain_text ?? r.text?.content ?? '')
        .join('')
        .trim();
      if (plain.length > 0) return plain;
    }
  }
  return 'Untitled';
}

export function markdownInlineToRichText(input: string): Array<Record<string, unknown>> {
  const cleaned = parseBlockIdAnchor(input).text;
  if (!cleaned) {
    return [{ type: 'text', text: { content: '' } }];
  }

  const tokenRe =
    /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*)/g;
  const result: Array<Record<string, unknown>> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      result.push({
        type: 'text',
        text: { content: cleaned.slice(lastIndex, match.index) },
      });
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      result.push({
        type: 'text',
        text: { content: match[2], link: { url: match[3] } },
      });
    } else if (match[4] !== undefined) {
      result.push({
        type: 'text',
        text: { content: match[4] },
        annotations: { code: true },
      });
    } else if (match[5] !== undefined) {
      result.push({
        type: 'text',
        text: { content: match[5] },
        annotations: { bold: true },
      });
    } else if (match[6] !== undefined) {
      result.push({
        type: 'text',
        text: { content: match[6] },
        annotations: { strikethrough: true },
      });
    } else if (match[7] !== undefined) {
      result.push({
        type: 'text',
        text: { content: match[7] },
        annotations: { italic: true },
      });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < cleaned.length) {
    result.push({
      type: 'text',
      text: { content: cleaned.slice(lastIndex) },
    });
  }

  return result.length > 0 ? result : [{ type: 'text', text: { content: cleaned } }];
}

function getBlockPayload(block: NotionBlockTree): Record<string, unknown> {
  const payload = block[block.type];
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
}

function withAnchor(line: string, blockId: string): string {
  return line.length > 0 ? `${line} ^${blockId}` : `^${blockId}`;
}

export function notionBlocksToMarkdown(blocks: NotionBlockTree[], depth = 0): string {
  const indent = '  '.repeat(depth);
  const lines: string[] = [];
  let numberedCounter = 0;

  for (const block of blocks) {
    const payload = getBlockPayload(block);
    if (block.type !== 'numbered_list_item') {
      numberedCounter = 0;
    }

    let rendered: string;
    switch (block.type) {
      case 'heading_1':
        rendered = `${indent}${withAnchor(`# ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'heading_2':
        rendered = `${indent}${withAnchor(`## ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'heading_3':
        rendered = `${indent}${withAnchor(`### ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'heading_4':
        rendered = `${indent}${withAnchor(`#### ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'paragraph': {
        const text = richTextToMarkdown(payload['rich_text']);
        rendered = `${indent}${withAnchor(text, block.id)}`;
        break;
      }
      case 'bulleted_list_item':
        rendered = `${indent}${withAnchor(`- ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'numbered_list_item':
        numberedCounter += 1;
        rendered = `${indent}${withAnchor(`${numberedCounter}. ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'to_do': {
        const checked = payload['checked'] === true ? 'x' : ' ';
        rendered = `${indent}${withAnchor(`- [${checked}] ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      }
      case 'quote':
        rendered = `${indent}${withAnchor(`> ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'callout': {
        const iconObj = payload['icon'] as { emoji?: string } | undefined;
        const emoji = typeof iconObj?.emoji === 'string' ? `${iconObj.emoji} ` : '';
        rendered = `${indent}${withAnchor(`> [!callout] ${emoji}${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      }
      case 'toggle':
        rendered = `${indent}${withAnchor(`> [!toggle] ${richTextToMarkdown(payload['rich_text'])}`, block.id)}`;
        break;
      case 'code': {
        const lang = typeof payload['language'] === 'string' ? payload['language'] : '';
        const codeText = richTextToMarkdown(payload['rich_text']);
        rendered = `${indent}\`\`\`${lang} ^${block.id}\n${codeText}\n${indent}\`\`\``;
        break;
      }
      case 'divider':
        rendered = `${indent}${withAnchor('---', block.id)}`;
        break;
      case 'equation': {
        const expr = typeof payload['expression'] === 'string' ? payload['expression'] : '';
        rendered = `${indent}${withAnchor(`$$${expr}$$`, block.id)}`;
        break;
      }
      case 'bookmark': {
        const url = typeof payload['url'] === 'string' ? payload['url'] : '';
        rendered = `${indent}${withAnchor(`[${url}](${url})`, block.id)}`;
        break;
      }
      case 'image': {
        const ext = payload['external'] as { url?: string } | undefined;
        const file = payload['file'] as { url?: string } | undefined;
        const url = ext?.url ?? file?.url ?? '';
        const caption = richTextToMarkdown(payload['caption']);
        rendered = `${indent}${withAnchor(`![${caption}](${url})`, block.id)}`;
        break;
      }
      case 'child_page': {
        const title = typeof payload['title'] === 'string' ? payload['title'] : 'Untitled';
        rendered = `${indent}${withAnchor(`[[${title}]]`, block.id)}`;
        break;
      }
      case 'child_database': {
        const title = typeof payload['title'] === 'string' ? payload['title'] : 'Database';
        rendered = `${indent}${withAnchor(`[[Database: ${title}]]`, block.id)}`;
        break;
      }
      case 'table_row': {
        const cells = Array.isArray(payload['cells'])
          ? (payload['cells'] as unknown[]).map((c) => richTextToMarkdown(c)).join(' | ')
          : '';
        rendered = `${indent}${withAnchor(`| ${cells} |`, block.id)}`;
        break;
      }
      default: {
        const fallback = richTextToMarkdown(payload['rich_text']);
        rendered = `${indent}${withAnchor(fallback || `[${block.type}]`, block.id)}`;
        break;
      }
    }

    lines.push(rendered);

    if (block._children && block._children.length > 0) {
      const childMd = notionBlocksToMarkdown(block._children, depth + 1);
      if (childMd.length > 0) {
        lines.push(childMd);
      }
    }
  }

  return lines.join('\n');
}

export function renderPageMarkdown(page: NotionPageLike, blocks: NotionBlockTree[]): string {
  const title = extractPageTitle(page);
  const headerLines = [
    '---',
    `id: ${page.id}`,
    `title: ${JSON.stringify(title)}`,
    ...(page.last_edited_time ? [`last_edited_time: ${page.last_edited_time}`] : []),
    ...(page.last_edited_by?.id ? [`last_edited_by: ${page.last_edited_by.id}`] : []),
    '---',
    '',
    `# ${title}`,
  ];
  const body = notionBlocksToMarkdown(blocks);
  return body.length > 0 ? `${headerLines.join('\n')}\n\n${body}` : headerLines.join('\n');
}

export function markdownToNotionBlocks(markdown: string): Array<Record<string, unknown>> {
  const rawLines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: Array<Record<string, unknown>> = [];

  let i = 0;
  while (i < rawLines.length) {
    const rawLine = rawLines[i] ?? '';
    const trimmed = rawLine.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const fenceHeader = parseBlockIdAnchor(trimmed.slice(3)).text.trim();
      const language = fenceHeader || 'plain text';
      const codeLines: string[] = [];
      i += 1;
      while (i < rawLines.length && !(rawLines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(rawLines[i] ?? '');
        i += 1;
      }
      if (i < rawLines.length) i += 1; // skip closing ```
      blocks.push({
        object: 'block',
        type: 'code',
        code: {
          language,
          rich_text: [{ type: 'text', text: { content: codeLines.join('\n') } }],
        },
      });
      continue;
    }

    const line = parseBlockIdAnchor(trimmed).text;

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push({ object: 'block', type: 'divider', divider: {} });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      const level = headingMatch[1].length;
      const type = `heading_${level}`;
      blocks.push({
        object: 'block',
        type,
        [type]: { rich_text: markdownInlineToRichText(headingMatch[2]) },
      });
      i += 1;
      continue;
    }

    const todoMatch = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (todoMatch && todoMatch[1] !== undefined && todoMatch[2] !== undefined) {
      blocks.push({
        object: 'block',
        type: 'to_do',
        to_do: {
          checked: todoMatch[1].toLowerCase() === 'x',
          rich_text: markdownInlineToRichText(todoMatch[2]),
        },
      });
      i += 1;
      continue;
    }

    const bulletMatch = /^[-*+]\s+(.+)$/.exec(line);
    if (bulletMatch && bulletMatch[1]) {
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: markdownInlineToRichText(bulletMatch[1]),
        },
      });
      i += 1;
      continue;
    }

    const numberedMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (numberedMatch && numberedMatch[1]) {
      blocks.push({
        object: 'block',
        type: 'numbered_list_item',
        numbered_list_item: {
          rich_text: markdownInlineToRichText(numberedMatch[1]),
        },
      });
      i += 1;
      continue;
    }

    const calloutMatch = /^>\s*\[!callout\]\s*(.*)$/i.exec(line);
    if (calloutMatch && calloutMatch[1] !== undefined) {
      blocks.push({
        object: 'block',
        type: 'callout',
        callout: {
          rich_text: markdownInlineToRichText(calloutMatch[1]),
        },
      });
      i += 1;
      continue;
    }

    const quoteMatch = /^>\s*(.+)$/.exec(line);
    if (quoteMatch && quoteMatch[1]) {
      blocks.push({
        object: 'block',
        type: 'quote',
        quote: {
          rich_text: markdownInlineToRichText(quoteMatch[1]),
        },
      });
      i += 1;
      continue;
    }

    blocks.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: markdownInlineToRichText(line),
      },
    });
    i += 1;
  }

  return blocks;
}

function stripBlockMarkdownPrefix(raw: string): { content: string; checked?: boolean } {
  const line = parseBlockIdAnchor(raw.trim()).text;
  const todo = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
  if (todo && todo[1] !== undefined && todo[2] !== undefined) {
    return { content: todo[2], checked: todo[1].toLowerCase() === 'x' };
  }
  const heading = /^#{1,4}\s+(.+)$/.exec(line);
  if (heading && heading[1]) return { content: heading[1] };
  const bullet = /^[-*+]\s+(.+)$/.exec(line);
  if (bullet && bullet[1]) return { content: bullet[1] };
  const numbered = /^\d+\.\s+(.+)$/.exec(line);
  if (numbered && numbered[1]) return { content: numbered[1] };
  const quote = /^>\s*(?:\[![a-z]+\]\s*)?(.*)$/i.exec(line);
  if (quote && quote[1] !== undefined) return { content: quote[1] };
  return { content: line };
}

export function buildBlockPatchPayload(
  blockType: string,
  edit: {
    markdown?: string;
    text?: string;
    checked?: boolean;
    color?: string;
    language?: string;
  },
): Record<string, unknown> {
  const inner: Record<string, unknown> = {};

  if (edit.color !== undefined) {
    inner['color'] = edit.color;
  }
  if (edit.language !== undefined) {
    inner['language'] = edit.language;
  }

  if (blockType === 'equation') {
    const raw = edit.text ?? edit.markdown;
    if (raw !== undefined) {
      inner['expression'] = parseBlockIdAnchor(raw.trim()).text.replace(/^\$\$|\$\$$/g, '');
    }
    return { [blockType]: inner };
  }

  if (blockType === 'code') {
    const raw = edit.text ?? edit.markdown;
    if (raw !== undefined) {
      const stripped = raw
        .replace(/^```[^\n]*\n?/, '')
        .replace(/\n?```\s*$/, '');
      inner['rich_text'] = [{ type: 'text', text: { content: stripped } }];
    }
    return { [blockType]: inner };
  }

  if (edit.markdown !== undefined) {
    const parsed = stripBlockMarkdownPrefix(edit.markdown);
    inner['rich_text'] = markdownInlineToRichText(parsed.content);
    if (blockType === 'to_do') {
      const resolvedChecked = edit.checked ?? parsed.checked;
      if (resolvedChecked !== undefined) {
        inner['checked'] = resolvedChecked;
      }
    }
  } else if (edit.text !== undefined) {
    inner['rich_text'] = [{ type: 'text', text: { content: parseBlockIdAnchor(edit.text).text } }];
    if (blockType === 'to_do' && edit.checked !== undefined) {
      inner['checked'] = edit.checked;
    }
  } else if (blockType === 'to_do' && edit.checked !== undefined) {
    inner['checked'] = edit.checked;
  }

  return { [blockType]: inner };
}
