import type { NotionBlockTree, NotionPageLike, NotionRichTextLike } from './api-client.js';

const BLOCK_ID_EXACT_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

function isAsciiWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12;
}

export function parseBlockIdAnchor(line: string): { text: string; blockId: string | null } {
  const trimmedEnd = line.trimEnd();
  const caretIdx = trimmedEnd.lastIndexOf('^');
  if (caretIdx <= 0) {
    return { text: line, blockId: null };
  }
  if (!isAsciiWhitespace(trimmedEnd.charCodeAt(caretIdx - 1))) {
    return { text: line, blockId: null };
  }
  const candidate = trimmedEnd.slice(caretIdx + 1);
  if (!BLOCK_ID_EXACT_RE.test(candidate)) {
    return { text: line, blockId: null };
  }
  let textEnd = caretIdx - 1;
  while (textEnd > 0 && isAsciiWhitespace(trimmedEnd.charCodeAt(textEnd - 1))) {
    textEnd -= 1;
  }
  return {
    text: trimmedEnd.slice(0, textEnd),
    blockId: candidate.toLowerCase(),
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

  const result: Array<Record<string, unknown>> = [];
  let plainStart = 0;
  let i = 0;
  const len = cleaned.length;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      result.push({
        type: 'text',
        text: { content: cleaned.slice(plainStart, end) },
      });
    }
  };

  while (i < len) {
    const ch = cleaned[i];

    // [label](https://...)
    if (ch === '[') {
      const closeBracket = cleaned.indexOf(']', i + 1);
      if (
        closeBracket > i + 1 &&
        closeBracket + 2 < len &&
        cleaned[closeBracket + 1] === '(' &&
        (cleaned.startsWith('https://', closeBracket + 2) ||
          cleaned.startsWith('http://', closeBracket + 2))
      ) {
        let urlEnd = closeBracket + 2;
        while (
          urlEnd < len &&
          cleaned[urlEnd] !== ')' &&
          !isAsciiWhitespace(cleaned.charCodeAt(urlEnd))
        ) {
          urlEnd += 1;
        }
        if (urlEnd > closeBracket + 2 && urlEnd < len && cleaned[urlEnd] === ')') {
          flushPlain(i);
          result.push({
            type: 'text',
            text: {
              content: cleaned.slice(i + 1, closeBracket),
              link: { url: cleaned.slice(closeBracket + 2, urlEnd) },
            },
          });
          i = urlEnd + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // `code`
    if (ch === '`') {
      const close = cleaned.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        result.push({
          type: 'text',
          text: { content: cleaned.slice(i + 1, close) },
          annotations: { code: true },
        });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // **bold**
    if (ch === '*' && cleaned[i + 1] === '*') {
      let close = cleaned.indexOf('**', i + 2);
      if (close > i + 2 && cleaned.indexOf('*', i + 2) === close) {
        flushPlain(i);
        result.push({
          type: 'text',
          text: { content: cleaned.slice(i + 2, close) },
          annotations: { bold: true },
        });
        i = close + 2;
        plainStart = i;
        continue;
      }
      close = -1;
    }

    // ~~strike~~
    if (ch === '~' && cleaned[i + 1] === '~') {
      const firstTilde = cleaned.indexOf('~', i + 2);
      if (firstTilde > i + 2 && cleaned[firstTilde + 1] === '~') {
        flushPlain(i);
        result.push({
          type: 'text',
          text: { content: cleaned.slice(i + 2, firstTilde) },
          annotations: { strikethrough: true },
        });
        i = firstTilde + 2;
        plainStart = i;
        continue;
      }
    }

    // *italic*
    if (ch === '*') {
      const close = cleaned.indexOf('*', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        result.push({
          type: 'text',
          text: { content: cleaned.slice(i + 1, close) },
          annotations: { italic: true },
        });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushPlain(len);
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

function skipInlineWhitespace(line: string, start: number): number {
  let pos = start;
  while (pos < line.length && isAsciiWhitespace(line.charCodeAt(pos))) {
    pos += 1;
  }
  return pos;
}

function stripBlockMarkdownPrefix(raw: string): { content: string; checked?: boolean } {
  const line = parseBlockIdAnchor(raw.trim()).text;
  if (!line) return { content: '' };

  // Todo: - [ ] / - [x] / * [x]
  if (line[0] === '-' || line[0] === '*') {
    const afterBullet = skipInlineWhitespace(line, 1);
    if (
      afterBullet > 1 &&
      line[afterBullet] === '[' &&
      (line[afterBullet + 1] === ' ' ||
        line[afterBullet + 1] === 'x' ||
        line[afterBullet + 1] === 'X') &&
      line[afterBullet + 2] === ']'
    ) {
      const afterBox = skipInlineWhitespace(line, afterBullet + 3);
      if (afterBox > afterBullet + 3) {
        return {
          content: line.slice(afterBox),
          checked: line[afterBullet + 1]!.toLowerCase() === 'x',
        };
      }
    }
  }

  // Heading: #{1,4} + whitespace + non-empty content
  if (line[0] === '#') {
    let hashes = 0;
    while (hashes < line.length && hashes < 5 && line[hashes] === '#') {
      hashes += 1;
    }
    if (hashes >= 1 && hashes <= 4) {
      const afterSpace = skipInlineWhitespace(line, hashes);
      if (afterSpace > hashes && afterSpace < line.length) {
        return { content: line.slice(afterSpace) };
      }
    }
  }

  // Bullet: - / * / + followed by whitespace + non-empty content
  if (line[0] === '-' || line[0] === '*' || line[0] === '+') {
    const afterSpace = skipInlineWhitespace(line, 1);
    if (afterSpace > 1 && afterSpace < line.length) {
      return { content: line.slice(afterSpace) };
    }
  }

  // Numbered: digits + '.' + whitespace + non-empty content
  if (line.charCodeAt(0) >= 48 && line.charCodeAt(0) <= 57) {
    let pos = 0;
    while (pos < line.length && line.charCodeAt(pos) >= 48 && line.charCodeAt(pos) <= 57) {
      pos += 1;
    }
    if (line[pos] === '.') {
      const afterSpace = skipInlineWhitespace(line, pos + 1);
      if (afterSpace > pos + 1 && afterSpace < line.length) {
        return { content: line.slice(afterSpace) };
      }
    }
  }

  // Quote / Callout: > [!NOTE] ...
  if (line[0] === '>') {
    let pos = skipInlineWhitespace(line, 1);
    if (line[pos] === '[' && line[pos + 1] === '!') {
      let tagEnd = pos + 2;
      while (
        tagEnd < line.length &&
        ((line.charCodeAt(tagEnd) >= 65 && line.charCodeAt(tagEnd) <= 90) ||
          (line.charCodeAt(tagEnd) >= 97 && line.charCodeAt(tagEnd) <= 122))
      ) {
        tagEnd += 1;
      }
      if (tagEnd > pos + 2 && line[tagEnd] === ']') {
        pos = skipInlineWhitespace(line, tagEnd + 1);
      }
    }
    return { content: line.slice(pos) };
  }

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
      const stripped = raw.replace(/^```[^\n]*\n?/, '').replace(/\n?```\s*$/, '');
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
