import { Extension, type JSONContent } from '@tiptap/core';
import { Fragment, Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { createUuidV7 } from '@yesson/contracts';
import { sanitizeMediaUrl } from './image-block.js';

export interface UploadedMediaAsset {
  id: string;
  url: string;
  filename: string;
  mimeType: string;
  byteSize: number;
}

export interface SmartPasteOptions {
  onUploadFile?: (file: File) => Promise<UploadedMediaAsset>;
  onPasteNotice?: (message: string) => void;
}

export const smartPastePluginKey = new PluginKey('yessonSmartPaste');
export const MAX_SMART_PASTE_CSV_ROWS = 200;
export const MAX_SMART_PASTE_CSV_CELLS = 2_000;

const SINGLE_URL_RE = /^https?:\/\/[^\s]+$/i;

// ---------------------------------------------------------------------------
// 1. RFC 4180 CSV / TSV -> SimpleTable conversion
// ---------------------------------------------------------------------------

interface ParsedDelimitedResult {
  rows: string[][];
  exceededRowCap: boolean;
}

function parseDelimitedRows(
  input: string,
  delimiter: ',' | '\t',
  maxRows = MAX_SMART_PASTE_CSV_ROWS,
): ParsedDelimitedResult | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length > 0) {
        return null;
      }
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i += 1;
      }
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
        if (rows.length > maxRows) {
          return { rows, exceededRowCap: true };
        }
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
        if (rows.length > maxRows) {
          return { rows, exceededRowCap: true };
        }
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    return null;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
      if (rows.length > maxRows) {
        return { rows, exceededRowCap: true };
      }
    }
  }

  return rows.length >= 2 ? { rows, exceededRowCap: false } : null;
}

export type CsvSimpleTableInspection =
  | { kind: 'table'; table: JSONContent }
  | { kind: 'too_large'; rowCount: number; colCount: number }
  | { kind: 'not_csv' };

function looksLikeCommaProse(rows: readonly string[][], colCount: number): boolean {
  const sampleRows = rows.slice(0, Math.min(rows.length, 25));
  let totalWords = 0;
  let totalCells = 0;
  let longSentenceCells = 0;

  for (const row of sampleRows) {
    for (let c = 0; c < colCount; c += 1) {
      const cell = row[c] ?? '';
      const words = cell.split(/\s+/).filter(Boolean).length;
      totalWords += words;
      totalCells += 1;
      if (words >= 8 || (cell.length > 48 && /[.!?]$/.test(cell))) {
        longSentenceCells += 1;
      }
    }
  }

  if (totalCells === 0) return false;
  const avgWordCount = totalWords / totalCells;
  if (avgWordCount > 6) {
    return true;
  }
  if (longSentenceCells / totalCells >= 0.4) {
    return true;
  }
  return false;
}

/**
 * Inspects CSV/TSV plain text for SimpleTable smart-paste conversion while enforcing
 * `MAX_SMART_PASTE_CSV_ROWS` (200) and `MAX_SMART_PASTE_CSV_CELLS` (2,000) safety caps
 * and comma-prose heuristics across all `colCount >= 2` (PERF-002).
 */
export function inspectCsvForSimpleTable(rawText: string): CsvSimpleTableInspection {
  const trimmed = rawText.trim();
  if (!trimmed || !trimmed.includes('\n')) {
    return { kind: 'not_csv' };
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  // Reject Markdown pipe tables or headings/lists
  if (
    firstLine.startsWith('|') ||
    firstLine.startsWith('#') ||
    firstLine.startsWith('```') ||
    /^[-*+]\s/.test(firstLine)
  ) {
    return { kind: 'not_csv' };
  }

  const delimiter: ',' | '\t' = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(',')
      ? ','
      : ',';
  if (!firstLine.includes(delimiter)) {
    return { kind: 'not_csv' };
  }

  const parsed = parseDelimitedRows(trimmed, delimiter, MAX_SMART_PASTE_CSV_ROWS);
  if (!parsed || parsed.rows.length < 2) {
    return { kind: 'not_csv' };
  }

  const { rows, exceededRowCap } = parsed;
  const colCount = rows[0]?.length ?? 0;
  if (colCount < 2) {
    return { kind: 'not_csv' };
  }

  // Every parsed row must have the same column count to avoid false positives on prose
  if (!rows.every((r) => r.length === colCount)) {
    return { kind: 'not_csv' };
  }

  // Comma-prose heuristics for ALL colCount >= 2 (PERF-002)
  if (delimiter === ',' && looksLikeCommaProse(rows, colCount)) {
    return { kind: 'not_csv' };
  }

  if (exceededRowCap || rows.length * colCount > MAX_SMART_PASTE_CSV_CELLS) {
    return { kind: 'too_large', rowCount: rows.length, colCount };
  }

  return { kind: 'table', table: buildSimpleTableFromMatrix(rows, true) };
}

/**
 * Parses CSV or TSV text into a Yesson `simpleTable` JSONContent node.
 * Returns `null` if the text does not look like structured tabular data
 * or exceeds the safe SimpleTable row/cell cap (`<= 200` rows, `<= 2,000` cells).
 */
export function parseCsvToSimpleTable(rawText: string): JSONContent | null {
  const inspected = inspectCsvForSimpleTable(rawText);
  return inspected.kind === 'table' ? inspected.table : null;
}

function buildSimpleTableFromMatrix(rows: string[][], hasHeaderRow: boolean): JSONContent {
  const maxCols = Math.max(1, ...rows.map((r) => r.length));
  return {
    type: 'simpleTable',
    attrs: {
      blockId: createUuidV7(),
      hasHeaderRow,
      hasHeaderColumn: false,
      fitToWidth: true,
    },
    content: rows.map((cells) => ({
      type: 'simpleTableRow',
      attrs: { blockId: createUuidV7() },
      content: Array.from({ length: maxCols }, (_, colIdx) => {
        const text = cells[colIdx] ?? '';
        return {
          type: 'simpleTableCell',
          attrs: { blockId: createUuidV7(), backgroundColor: null },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              ...(text ? { content: parseMarkdownInline(text) } : {}),
            },
          ],
        };
      }),
    })),
  };
}

// ---------------------------------------------------------------------------
// 2. Markdown -> Native Yesson Blocks
// ---------------------------------------------------------------------------

function parseMarkdownInline(text: string): JSONContent[] {
  const result: JSONContent[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;

  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      result.push({ type: 'text', text: text.slice(lastIndex, idx) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      result.push({
        type: 'text',
        text: token.slice(2, -2),
        marks: [{ type: 'bold' }],
      });
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      result.push({
        type: 'text',
        text: token.slice(2, -2),
        marks: [{ type: 'strike' }],
      });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      result.push({
        type: 'text',
        text: token.slice(1, -1),
        marks: [{ type: 'code' }],
      });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      result.push({
        type: 'text',
        text: token.slice(1, -1),
        marks: [{ type: 'italic' }],
      });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safeHref = sanitizeMediaUrl(match[3]);
      if (safeHref) {
        result.push({
          type: 'text',
          text: match[2],
          marks: [{ type: 'link', attrs: { href: safeHref } }],
        });
      } else {
        result.push({ type: 'text', text: match[2] });
      }
    }
    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    result.push({ type: 'text', text: text.slice(lastIndex) });
  }
  return result.length > 0 ? result : [{ type: 'text', text }];
}

function hasPairedDelimiter(text: string, delim: string): boolean {
  const first = text.indexOf(delim);
  if (first === -1) return false;
  const second = text.indexOf(delim, first + delim.length);
  return second > first + delim.length;
}

function hasInlineMarkdownLink(text: string): boolean {
  let pos = 0;
  while (pos < text.length) {
    const open = text.indexOf('[', pos);
    if (open === -1) return false;
    const close = text.indexOf(']', open + 1);
    if (close === -1) return false;
    if (
      close > open + 1 &&
      text[close + 1] === '(' &&
      (text.startsWith('https://', close + 2) || text.startsWith('http://', close + 2))
    ) {
      const endParen = text.indexOf(')', close + 2);
      if (endParen > close + 2) return true;
    }
    pos = open + 1;
  }
  return false;
}

export function looksLikeMarkdown(text: string): boolean {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const t = line.trim();
    if (
      /^#{1,4}[ \t]+\S/.test(t) ||
      /^```/.test(t) ||
      /^[-*+][ \t]+\[[ xX]\][ \t]+/.test(t) ||
      /^[-*+][ \t]+\S/.test(t) ||
      /^\d+\.[ \t]+\S/.test(t) ||
      /^>[ \t]+\S/.test(t) ||
      /^(?:---|___|\*\*\*)$/.test(t) ||
      /^!\[[^\]]*\]\([^)]+\)$/.test(t) ||
      (t.length >= 3 && t.startsWith('|') && t.endsWith('|'))
    ) {
      return true;
    }
  }
  return (
    hasPairedDelimiter(text, '**') ||
    hasPairedDelimiter(text, '`') ||
    hasPairedDelimiter(text, '~~') ||
    hasInlineMarkdownLink(text)
  );
}

function parsePipeRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isPipeSeparator(line: string): boolean {
  const cells = parsePipeRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

export function parseMarkdownToBlocks(markdown: string): JSONContent[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'plaintext';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      i += 1;
      blocks.push({
        type: 'codeBlock',
        attrs: { blockId: createUuidV7(), language },
        content: [{ type: 'text', text: codeLines.join('\n') }],
      });
      continue;
    }

    // Horizontal rule
    if (/^(?:---|___|\*\*\*)$/.test(trimmed)) {
      blocks.push({ type: 'horizontalRule', attrs: { blockId: createUuidV7() } });
      i += 1;
      continue;
    }

    // Heading 1-4
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        attrs: { blockId: createUuidV7(), level: headingMatch[1]!.length },
        content: parseMarkdownInline(headingMatch[2]!),
      });
      i += 1;
      continue;
    }

    // Standalone Markdown image
    const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (imgMatch) {
      const safeSrc = sanitizeMediaUrl(imgMatch[2] ?? '');
      blocks.push({
        type: 'imageBlock',
        attrs: {
          blockId: createUuidV7(),
          src: safeSrc,
          alt: imgMatch[1] ?? '',
          caption: '',
          width: 100,
          alignment: 'center',
        },
      });
      i += 1;
      continue;
    }

    // GFM Pipe Table
    if (trimmed.startsWith('|') && i + 1 < lines.length && isPipeSeparator(lines[i + 1] ?? '')) {
      const tableRows: string[][] = [parsePipeRow(trimmed)];
      i += 2; // Skip header & separator
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        tableRows.push(parsePipeRow(lines[i] ?? ''));
        i += 1;
      }
      blocks.push(buildSimpleTableFromMatrix(tableRows, true));
      continue;
    }

    // Callout (> [!type] text)
    const calloutMatch = /^>\s*\[!([a-z]+)\]\s*(.*)$/i.exec(trimmed);
    if (calloutMatch) {
      const kind = (calloutMatch[1] ?? 'note').toLowerCase();
      const iconMap: Record<string, string> = {
        note: '📝',
        info: '💡',
        tip: '✨',
        warning: '⚠️',
        caution: '🔥',
        important: '📌',
      };
      const colorMap: Record<string, string> = {
        note: 'blue',
        info: 'blue',
        tip: 'green',
        warning: 'yellow',
        caution: 'red',
        important: 'purple',
      };
      const bodyLines: string[] = [];
      if (calloutMatch[2]) bodyLines.push(calloutMatch[2]);
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        bodyLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const text = bodyLines.join(' ').trim();
      blocks.push({
        type: 'callout',
        attrs: {
          blockId: createUuidV7(),
          icon: iconMap[kind] ?? '💡',
          color: colorMap[kind] ?? 'blue',
        },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            ...(text ? { content: parseMarkdownInline(text) } : {}),
          },
        ],
      });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const text = quoteLines.join(' ').trim();
      blocks.push({
        type: 'blockquote',
        attrs: { blockId: createUuidV7(), size: 'default' },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            ...(text ? { content: parseMarkdownInline(text) } : {}),
          },
        ],
      });
      continue;
    }

    // Task list
    if (/^[-*+]\s+\[[ xX]\]\s+/.test(trimmed)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^[-*+]\s+\[[ xX]\]\s+/.test((lines[i] ?? '').trim())) {
        const m = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec((lines[i] ?? '').trim());
        if (m) {
          items.push({
            type: 'taskItem',
            attrs: { blockId: createUuidV7(), checked: m[1]!.toLowerCase() === 'x' },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                content: parseMarkdownInline(m[2]!),
              },
            ],
          });
        }
        i += 1;
      }
      blocks.push({ type: 'taskList', attrs: { blockId: createUuidV7() }, content: items });
      continue;
    }

    // Bullet list
    if (/^[-*+]\s+\S/.test(trimmed)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^[-*+]\s+\S/.test((lines[i] ?? '').trim())) {
        const text = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '');
        items.push({
          type: 'listItem',
          attrs: { blockId: createUuidV7() },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              content: parseMarkdownInline(text),
            },
          ],
        });
        i += 1;
      }
      blocks.push({ type: 'bulletList', attrs: { blockId: createUuidV7() }, content: items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+\S/.test(trimmed)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^\d+\.\s+\S/.test((lines[i] ?? '').trim())) {
        const text = (lines[i] ?? '').trim().replace(/^\d+\.\s+/, '');
        items.push({
          type: 'listItem',
          attrs: { blockId: createUuidV7() },
          content: [
            {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
              content: parseMarkdownInline(text),
            },
          ],
        });
        i += 1;
      }
      blocks.push({ type: 'orderedList', attrs: { blockId: createUuidV7() }, content: items });
      continue;
    }

    // Default paragraph
    blocks.push({
      type: 'paragraph',
      attrs: { blockId: createUuidV7() },
      content: parseMarkdownInline(trimmed),
    });
    i += 1;
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// 3. Web HTML & Notion Clipboard Fragment -> Native Yesson Blocks
// ---------------------------------------------------------------------------

export function isNotionClipboardHtml(html: string): boolean {
  return (
    /class="[^"]*notion-[a-z_-]+/i.test(html) ||
    /data-block-id=/i.test(html) ||
    /notion-page-content/i.test(html)
  );
}

interface InlineMark {
  type: string;
  attrs?: Record<string, unknown>;
}

function extractInlineNodes(el: Node, activeMarks: InlineMark[] = []): JSONContent[] {
  const out: JSONContent[] = [];

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === 3) {
      // Text node
      const raw = child.textContent ?? '';
      const normalized = raw.replace(/\s+/g, ' ');
      if (normalized.length > 0) {
        out.push({
          type: 'text',
          text: normalized,
          ...(activeMarks.length > 0 ? { marks: activeMarks.map((m) => ({ ...m })) } : {}),
        });
      }
      continue;
    }

    if (child.nodeType !== 1) continue;
    const elem = child as HTMLElement;
    const tag = elem.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'noscript') {
      continue;
    }

    if (tag === 'br') {
      out.push({ type: 'hardBreak' });
      continue;
    }

    const nextMarks = [...activeMarks];
    if (tag === 'strong' || tag === 'b') {
      nextMarks.push({ type: 'bold' });
    } else if (tag === 'em' || tag === 'i') {
      nextMarks.push({ type: 'italic' });
    } else if (tag === 'u') {
      nextMarks.push({ type: 'underline' });
    } else if (tag === 's' || tag === 'del' || tag === 'strike') {
      nextMarks.push({ type: 'strike' });
    } else if (tag === 'code') {
      nextMarks.push({ type: 'code' });
    } else if (tag === 'a') {
      const safeHref = sanitizeMediaUrl(elem.getAttribute('href') ?? '');
      if (safeHref) {
        nextMarks.push({ type: 'link', attrs: { href: safeHref } });
      }
    }

    out.push(...extractInlineNodes(elem, nextMarks));
  }

  return out;
}

function makeParagraphFromElement(elem: HTMLElement): JSONContent | null {
  const inline = extractInlineNodes(elem);
  const hasText = inline.some((n) => n.type === 'text' && (n.text ?? '').trim().length > 0);
  if (!hasText) return null;
  return {
    type: 'paragraph',
    attrs: { blockId: createUuidV7() },
    content: inline,
  };
}

function convertHtmlTable(tableEl: HTMLElement): JSONContent {
  const rowEls = Array.from(tableEl.querySelectorAll('tr'));
  const hasHeaderRow =
    tableEl.querySelector('thead') !== null || (rowEls[0]?.querySelectorAll('th').length ?? 0) > 0;

  const matrix = rowEls
    .map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) => (cell.textContent ?? '').trim()),
    )
    .filter((row) => row.length > 0);

  if (matrix.length === 0) {
    return buildSimpleTableFromMatrix([['', '']], true);
  }
  return buildSimpleTableFromMatrix(matrix, hasHeaderRow);
}

function convertElementToBlocks(elem: HTMLElement): JSONContent[] {
  const tag = elem.tagName.toLowerCase();
  const cls = (elem.getAttribute('class') ?? '').toLowerCase();

  if (
    tag === 'script' ||
    tag === 'style' ||
    tag === 'noscript' ||
    tag === 'meta' ||
    tag === 'link'
  ) {
    return [];
  }

  // Notion Callout block
  if (cls.includes('notion-callout-block') || elem.getAttribute('data-type') === 'callout') {
    const iconEl = elem.querySelector('[class*="emoji"], [role="img"], .yesson-callout-icon');
    const icon = iconEl?.textContent?.trim() || '💡';
    const textClone = elem.cloneNode(true) as HTMLElement;
    textClone
      .querySelectorAll('[class*="emoji"], [role="img"], .yesson-callout-icon')
      .forEach((n) => n.remove());
    const text = (textClone.textContent ?? '').trim();
    return [
      {
        type: 'callout',
        attrs: { blockId: createUuidV7(), icon, color: 'blue' },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            ...(text ? { content: [{ type: 'text', text }] } : {}),
          },
        ],
      },
    ];
  }

  // Notion To-do block
  if (cls.includes('notion-to_do-block')) {
    const checkbox = elem.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const checked = Boolean(checkbox?.checked || elem.getAttribute('data-checked') === 'true');
    const text = (elem.textContent ?? '').trim();
    return [
      {
        type: 'taskList',
        attrs: { blockId: createUuidV7() },
        content: [
          {
            type: 'taskItem',
            attrs: { blockId: createUuidV7(), checked },
            content: [
              {
                type: 'paragraph',
                attrs: { blockId: createUuidV7() },
                ...(text ? { content: [{ type: 'text', text }] } : {}),
              },
            ],
          },
        ],
      },
    ];
  }

  // Notion Bookmark block
  if (
    cls.includes('notion-bookmark-block') ||
    elem.getAttribute('data-type') === 'bookmark-block'
  ) {
    const anchor = elem.querySelector('a[href]');
    const url = sanitizeMediaUrl(
      elem.getAttribute('data-url') ?? anchor?.getAttribute('href') ?? '',
    );
    const title =
      elem.getAttribute('data-title') ??
      elem.querySelector('[class*="title"]')?.textContent?.trim() ??
      anchor?.textContent?.trim() ??
      url;
    const description =
      elem.getAttribute('data-description') ??
      elem.querySelector('[class*="description"]')?.textContent?.trim() ??
      '';
    if (url) {
      return [
        {
          type: 'bookmarkBlock',
          attrs: {
            blockId: createUuidV7(),
            url,
            title,
            description,
            siteName: '',
            faviconUrl: '',
            imageUrl: '',
            caption: '',
          },
        },
      ];
    }
  }

  // Toggle (<details> or Notion toggle)
  if (tag === 'details' || cls.includes('notion-toggle-block')) {
    const summaryEl = elem.querySelector('summary');
    const summary = summaryEl?.textContent?.trim() || 'Toggle';
    const clone = elem.cloneNode(true) as HTMLElement;
    clone.querySelector('summary')?.remove();
    const innerText = (clone.textContent ?? '').trim();
    return [
      {
        type: 'toggle',
        attrs: { blockId: createUuidV7(), summary, open: elem.hasAttribute('open') },
        content: [
          {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
            ...(innerText ? { content: [{ type: 'text', text: innerText }] } : {}),
          },
        ],
      },
    ];
  }

  // Headings
  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(4, Math.max(1, Number(tag.slice(1))));
    const inline = extractInlineNodes(elem);
    if (inline.length === 0) return [];
    return [
      {
        type: 'heading',
        attrs: { blockId: createUuidV7(), level },
        content: inline,
      },
    ];
  }

  // Code block
  if (tag === 'pre' || cls.includes('notion-code-block')) {
    const codeEl = elem.querySelector('code');
    const classAttr = codeEl?.getAttribute('class') ?? elem.getAttribute('data-language') ?? '';
    const langMatch = /language-([a-z0-9_+-]+)/i.exec(classAttr);
    const language = langMatch?.[1] ?? 'plaintext';
    const text = (codeEl?.textContent ?? elem.textContent ?? '').replace(/\n$/, '');
    return [
      {
        type: 'codeBlock',
        attrs: { blockId: createUuidV7(), language },
        content: text ? [{ type: 'text', text }] : [],
      },
    ];
  }

  // Table
  if (tag === 'table') {
    return [convertHtmlTable(elem)];
  }

  // Image
  if (tag === 'img') {
    const src = sanitizeMediaUrl(elem.getAttribute('src') ?? '');
    if (!src) return [];
    return [
      {
        type: 'imageBlock',
        attrs: {
          blockId: createUuidV7(),
          src,
          alt: elem.getAttribute('alt') ?? '',
          caption: elem.getAttribute('title') ?? '',
          width: 100,
          alignment: 'center',
        },
      },
    ];
  }

  // Horizontal rule
  if (tag === 'hr') {
    return [{ type: 'horizontalRule', attrs: { blockId: createUuidV7() } }];
  }

  // Blockquote
  if (tag === 'blockquote') {
    const p = makeParagraphFromElement(elem);
    return p
      ? [
          {
            type: 'blockquote',
            attrs: { blockId: createUuidV7(), size: 'default' },
            content: [p],
          },
        ]
      : [];
  }

  // Lists (ul / ol, including checkbox task lists)
  if (tag === 'ul' || tag === 'ol') {
    const liEls = Array.from(elem.children).filter(
      (c) => c.tagName.toLowerCase() === 'li',
    ) as HTMLElement[];
    if (liEls.length === 0) return [];

    const hasCheckboxes = liEls.some((li) => li.querySelector('input[type="checkbox"]') !== null);
    if (hasCheckboxes) {
      return [
        {
          type: 'taskList',
          attrs: { blockId: createUuidV7() },
          content: liEls.map((li) => {
            const cb = li.querySelector<HTMLInputElement>('input[type="checkbox"]');
            const checked = Boolean(cb?.checked);
            const p = makeParagraphFromElement(li) ?? {
              type: 'paragraph',
              attrs: { blockId: createUuidV7() },
            };
            return {
              type: 'taskItem',
              attrs: { blockId: createUuidV7(), checked },
              content: [p],
            };
          }),
        },
      ];
    }

    return [
      {
        type: tag === 'ol' ? 'orderedList' : 'bulletList',
        attrs: { blockId: createUuidV7() },
        content: liEls.map((li) => {
          const p = makeParagraphFromElement(li) ?? {
            type: 'paragraph',
            attrs: { blockId: createUuidV7() },
          };
          return {
            type: 'listItem',
            attrs: { blockId: createUuidV7() },
            content: [p],
          };
        }),
      },
    ];
  }

  // Paragraph
  if (tag === 'p') {
    // Unwrap standalone <img> inside <p>
    const imgOnly =
      elem.children.length === 1 &&
      elem.children[0]?.tagName.toLowerCase() === 'img' &&
      (elem.textContent ?? '').trim().length === 0;
    if (imgOnly) {
      return convertElementToBlocks(elem.children[0] as HTMLElement);
    }
    const p = makeParagraphFromElement(elem);
    return p ? [p] : [];
  }

  // Container elements (div, section, article, main, figure, etc.)
  const childElements = Array.from(elem.children) as HTMLElement[];
  const hasBlockChildren = childElements.some((child) =>
    [
      'div',
      'p',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'ul',
      'ol',
      'table',
      'pre',
      'blockquote',
      'hr',
      'details',
      'section',
      'article',
      'figure',
      'img',
    ].includes(child.tagName.toLowerCase()),
  );

  if (hasBlockChildren) {
    const collected: JSONContent[] = [];
    for (const child of childElements) {
      collected.push(...convertElementToBlocks(child));
    }
    return collected;
  }

  const p = makeParagraphFromElement(elem);
  return p ? [p] : [];
}

/**
 * Parses web HTML or Notion clipboard HTML fragments into native Yesson block nodes.
 */
export function parseHtmlToBlocks(html: string): JSONContent[] {
  if (typeof DOMParser === 'undefined') {
    return [];
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: JSONContent[] = [];

  for (const child of Array.from(doc.body.childNodes)) {
    if (child.nodeType === 3) {
      const text = (child.textContent ?? '').trim();
      if (text) {
        blocks.push({
          type: 'paragraph',
          attrs: { blockId: createUuidV7() },
          content: [{ type: 'text', text }],
        });
      }
    } else if (child.nodeType === 1) {
      blocks.push(...convertElementToBlocks(child as HTMLElement));
    }
  }

  return blocks;
}

// ---------------------------------------------------------------------------
// 4. ProseMirror SmartPasteExtension (Clipboard + Drag-and-Drop Upload)
// ---------------------------------------------------------------------------

const EXTENSION_MIME_FALLBACK: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  avi: 'video/x-msvideo',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/opus',
  pdf: 'application/pdf',
};

export function inferFileMimeType(file: Pick<File, 'name' | 'type'>): string {
  const declared = (file.type || '').trim().toLowerCase();
  if (declared && declared !== 'application/octet-stream') {
    return declared;
  }
  const name = (file.name || '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  if (dot > -1 && dot < name.length - 1) {
    const ext = name.slice(dot + 1);
    const mapped = EXTENSION_MIME_FALLBACK[ext];
    if (mapped) return mapped;
  }
  return declared || 'application/octet-stream';
}

function insertBlocksIntoView(
  view: EditorView,
  blocks: JSONContent[],
  insertAtPos?: number | null,
): boolean {
  if (blocks.length === 0) return false;
  const { schema } = view.state;
  const pmNodes: ProseMirrorNode[] = [];

  for (const block of blocks) {
    try {
      pmNodes.push(ProseMirrorNode.fromJSON(schema, block));
    } catch {
      // Skip incompatible node fragments
    }
  }

  if (pmNodes.length === 0) return false;

  if (typeof insertAtPos === 'number' && Number.isFinite(insertAtPos)) {
    const clamped = Math.max(0, Math.min(view.state.doc.content.size, insertAtPos));
    const $pos = view.state.doc.resolve(clamped);
    // Always insert block-level media nodes cleanly between top-level blocks rather than splitting text mid-word
    const safePos = $pos.depth >= 1 ? $pos.after(1) : clamped;
    const tr = view.state.tr.insert(safePos, Fragment.fromArray(pmNodes)).scrollIntoView();
    view.dispatch(tr);
    return true;
  }

  const { $from } = view.state.selection;
  const isInlineSingleParagraph =
    pmNodes.length === 1 &&
    pmNodes[0]!.type.name === 'paragraph' &&
    $from.parent.isTextblock &&
    $from.parent.type.name !== 'codeBlock';
  const slice = isInlineSingleParagraph
    ? new Slice(Fragment.fromArray(pmNodes), 1, 1)
    : new Slice(Fragment.fromArray(pmNodes), 0, 0);
  const tr = view.state.tr.replaceSelection(slice).scrollIntoView();
  view.dispatch(tr);
  return true;
}

function updateMediaBlockByBlockId(
  view: EditorView,
  blockId: string,
  patch: Record<string, unknown>,
): void {
  if ((view as unknown as { isDestroyed?: boolean }).isDestroyed) return;
  let targetPos: number | null = null;
  let targetNode: ProseMirrorNode | null = null;
  view.state.doc.descendants((node, pos) => {
    if (node.attrs['blockId'] === blockId) {
      targetPos = pos;
      targetNode = node;
      return false;
    }
    return true;
  });

  if (targetPos !== null && targetNode !== null) {
    const tr = view.state.tr.setNodeMarkup(targetPos, undefined, {
      ...(targetNode as ProseMirrorNode).attrs,
      ...patch,
    });
    view.dispatch(tr);
  }
}

function resolveDropInsertPosition(
  view: EditorView,
  coords: { left: number; top: number },
): number | null {
  try {
    const hit = view.posAtCoords(coords);
    if (!hit) return null;
    const clamped = Math.max(0, Math.min(view.state.doc.content.size, hit.pos));
    const $pos = view.state.doc.resolve(clamped);
    if ($pos.depth >= 1) {
      const topPos = $pos.before(1);
      const domNode = view.nodeDOM(topPos);
      if (domNode instanceof HTMLElement) {
        const rect = domNode.getBoundingClientRect();
        return coords.top < rect.top + rect.height / 2 ? topPos : $pos.after(1);
      }
      return $pos.after(1);
    }
    return clamped;
  } catch {
    return null;
  }
}

function handleFileUploadInsertion(
  view: EditorView,
  files: File[],
  onUploadFile?: (file: File) => Promise<UploadedMediaAsset>,
  dropCoords?: { left: number; top: number },
): boolean {
  if (files.length === 0) return false;

  const insertPos = dropCoords ? resolveDropInsertPosition(view, dropCoords) : null;
  const prepared: Array<{
    file: File;
    blockId: string;
    previewUrl: string;
    blockJson: JSONContent;
  }> = [];

  for (const file of files) {
    const blockId = createUuidV7();
    const mime = inferFileMimeType(file);
    const previewUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';

    let blockJson: JSONContent;
    if (mime.startsWith('image/')) {
      blockJson = {
        type: 'imageBlock',
        attrs: {
          blockId,
          src: previewUrl,
          assetId: null,
          alt: file.name || 'Pasted image',
          caption: '',
          width: 100,
          alignment: 'center',
        },
      };
    } else if (mime.startsWith('video/')) {
      blockJson = {
        type: 'videoBlock',
        attrs: {
          blockId,
          src: previewUrl,
          assetId: null,
          caption: file.name || '',
          width: 100,
          poster: '',
          provider: 'upload',
        },
      };
    } else if (mime.startsWith('audio/')) {
      blockJson = {
        type: 'audioBlock',
        attrs: {
          blockId,
          src: previewUrl,
          assetId: null,
          title: file.name || 'Audio',
          caption: '',
          provider: 'upload',
        },
      };
    } else if (mime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      blockJson = {
        type: 'pdfBlock',
        attrs: {
          blockId,
          src: previewUrl,
          assetId: null,
          filename: file.name || 'Document.pdf',
          height: 560,
          caption: '',
        },
      };
    } else {
      blockJson = {
        type: 'fileBlock',
        attrs: {
          blockId,
          src: previewUrl,
          assetId: null,
          filename: file.name || 'Attachment',
          mimeType: mime,
          byteSize: file.size || 0,
          caption: '',
        },
      };
    }

    prepared.push({ file, blockId, previewUrl, blockJson });
  }

  const inserted = insertBlocksIntoView(
    view,
    prepared.map((p) => p.blockJson),
    insertPos,
  );
  if (!inserted) return false;

  if (onUploadFile) {
    for (const entry of prepared) {
      void onUploadFile(entry.file)
        .then((uploaded) => {
          updateMediaBlockByBlockId(view, entry.blockId, {
            src: uploaded.url,
            assetId: uploaded.id,
            ...(entry.blockJson.type === 'fileBlock'
              ? {
                  filename: uploaded.filename,
                  mimeType: uploaded.mimeType,
                  byteSize: uploaded.byteSize,
                }
              : {}),
            ...(entry.blockJson.type === 'pdfBlock' ? { filename: uploaded.filename } : {}),
          });
          if (
            entry.previewUrl &&
            entry.previewUrl.startsWith('blob:') &&
            uploaded.url &&
            uploaded.url !== entry.previewUrl &&
            typeof URL !== 'undefined' &&
            typeof URL.revokeObjectURL === 'function'
          ) {
            try {
              URL.revokeObjectURL(entry.previewUrl);
            } catch {
              // ignore already-revoked preview URLs
            }
          }
        })
        .catch(() => {
          // Retain local preview URL if server upload fails in offline/standalone mode
        });
    }
  }

  return true;
}

/**
 * Smart Paste & File Drop Extension (`SDD-01` §3):
 * - Automatically uploads pasted/dropped images and media files via `onUploadFile`
 * - Converts Notion clipboard HTML, rich web HTML, Markdown, and CSV/TSV into native Yesson blocks/tables
 * - Preserves URL paste-over-selection link conversion
 */
export const SmartPasteExtension = Extension.create<SmartPasteOptions>({
  name: 'smartPaste',

  addOptions() {
    return {};
  },

  addProseMirrorPlugins() {
    const { onUploadFile, onPasteNotice } = this.options;

    return [
      new Plugin({
        key: smartPastePluginKey,
        props: {
          handlePaste(view, event) {
            const clipboard = event.clipboardData;
            if (!clipboard) return false;

            // 1. Pasted image / binary files -> upload automatically
            const files: File[] = [];
            if (clipboard.files && clipboard.files.length > 0) {
              for (const f of Array.from(clipboard.files)) {
                files.push(f);
              }
            } else if (clipboard.items && clipboard.items.length > 0) {
              for (const item of Array.from(clipboard.items)) {
                if (item.kind === 'file') {
                  const f = item.getAsFile();
                  if (f) files.push(f);
                }
              }
            }

            if (files.length > 0) {
              return handleFileUploadInsertion(view, files, onUploadFile);
            }

            const html = clipboard.getData('text/html');
            const text = clipboard.getData('text/plain');

            // Preserve URL paste-over-selection link conversion (StarterKit linkOnPaste)
            if (!view.state.selection.empty && text && SINGLE_URL_RE.test(text.trim())) {
              return false;
            }

            // Do not convert Markdown/CSV inside a code block
            if (view.state.selection.$from.parent.type.name === 'codeBlock') {
              return false;
            }

            // 2. Notion clipboard HTML fragments
            if (html && isNotionClipboardHtml(html)) {
              const blocks = parseHtmlToBlocks(html);
              if (blocks.length > 0) {
                return insertBlocksIntoView(view, blocks);
              }
            }

            // 3. CSV / TSV plain text -> SimpleTable (capped at <= 200 rows / <= 2,000 cells)
            if (text && !html) {
              const csvResult = inspectCsvForSimpleTable(text);
              if (csvResult.kind === 'table') {
                return insertBlocksIntoView(view, [csvResult.table]);
              }
              if (csvResult.kind === 'too_large') {
                onPasteNotice?.(
                  `Large CSV pasted as plain text blocks (exceeds ${MAX_SMART_PASTE_CSV_ROWS}-row / ${MAX_SMART_PASTE_CSV_CELLS.toLocaleString()}-cell simple table limit). Use Database CSV Import for large datasets.`,
                );
                return false;
              }
            }

            // 4. Rich Web HTML -> Native Yesson blocks
            if (html && /<(?:h[1-6]|table|ul|ol|pre|blockquote|img|details|hr)\b/i.test(html)) {
              const blocks = parseHtmlToBlocks(html);
              if (blocks.length > 0) {
                return insertBlocksIntoView(view, blocks);
              }
            }

            // 5. Markdown plain text -> Native Yesson blocks
            if (text && !html && looksLikeMarkdown(text)) {
              const blocks = parseMarkdownToBlocks(text);
              if (blocks.length > 0) {
                return insertBlocksIntoView(view, blocks);
              }
            }

            return false;
          },

          handleDrop(view, event, _slice, moved) {
            if (moved) return false;
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-media-dropzone="true"]')) {
              return false;
            }
            const dt = event.dataTransfer;
            if (!dt || !dt.files || dt.files.length === 0) return false;
            event.preventDefault();
            return handleFileUploadInsertion(view, Array.from(dt.files), onUploadFile, {
              left: event.clientX,
              top: event.clientY,
            });
          },
        },
      }),
    ];
  },
});
