import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  type ImportJob,
  type ImportProgressStats,
  type ParityPageSummary,
  type ParityReport,
  type ParityWarning,
  type PropertyType,
  createEmptyImportStats,
  createUuidV7,
  generateSortKeyBetween,
  inferCsvSchema,
  isUuidV7,
  parseCsv,
} from '@yesson/contracts';
import * as Y from 'yjs';
import type { PortabilityImportService } from './notion-importer.js';
import { parseYamlFrontmatter } from './yaml-frontmatter.js';
import { safeHref } from './yjs-html-renderer.js';
import { readZipEntriesStream } from './zip-reader.js';

const ALLOWED_CUSTOM_BLOCK_TYPES = new Set([
  'paragraph',
  'heading',
  'toggleHeading',
  'bulletList',
  'orderedList',
  'listItem',
  'taskList',
  'taskItem',
  'blockquote',
  'callout',
  'toggle',
  'codeBlock',
  'horizontalRule',
  'table',
  'tableRow',
  'tableHeader',
  'tableCell',
  'imageBlock',
  'videoBlock',
  'audioBlock',
  'fileBlock',
  'pdfBlock',
  'bookmarkBlock',
  'embedBlock',
  'equationBlock',
  'inlineEquation',
  'childPage',
  'linkToPage',
  'syncedBlock',
  'tocBlock',
  'breadcrumbBlock',
  'columnLayout',
  'column',
  'inlineDatabase',
  'linkedDatabase',
  'buttonBlock',
  'tabsBlock',
  'tabItem',
  'htmlBlock',
  'mention',
]);

const CUSTOM_BLOCK_URL_ATTRS = new Set(['src', 'href', 'url', 'embedUrl']);
const MAX_CUSTOM_BLOCK_DEPTH = 32;

function safeDecodeURIComponent(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export interface VaultFileEntry {
  /** Normalized POSIX relative path inside the vault/archive */
  path: string;
  data: Buffer;
}

export interface MirrorDatabaseSchemaFile {
  version: 1;
  yesson_collection_id?: string;
  yesson_block_id?: string;
  title: string;
  description?: string;
  is_inline?: boolean;
  is_locked?: boolean;
  icon_cover?: Record<string, unknown>;
  properties: Array<{
    id: string;
    name: string;
    type: PropertyType;
    config: Record<string, unknown>;
    is_primary: boolean;
    is_visible: boolean;
  }>;
  views?: Array<{
    name: string;
    type: string;
    filter?: Record<string, unknown>;
    sorts?: unknown[];
    group_by?: Record<string, unknown> | null;
    sub_group_by?: Record<string, unknown> | null;
    properties_config?: unknown[];
    view_settings?: Record<string, unknown>;
  }>;
}

export interface MarkdownVaultImportOptions {
  workspaceId: string;
  parentId?: string | null;
  actorId?: string | null;
  zipBuffer?: Buffer;
  folderPath?: string;
  files?: VaultFileEntry[];
}

const CALLOUT_ICON_MAP: Record<string, { icon: string; color: string }> = {
  note: { icon: '📝', color: 'blue_background' },
  info: { icon: 'ℹ️', color: 'blue_background' },
  tip: { icon: '💡', color: 'green_background' },
  hint: { icon: '💡', color: 'green_background' },
  important: { icon: '❗', color: 'purple_background' },
  warning: { icon: '⚠️', color: 'yellow_background' },
  caution: { icon: '⚠️', color: 'orange_background' },
  danger: { icon: '🔥', color: 'red_background' },
  error: { icon: '❌', color: 'red_background' },
  bug: { icon: '🐛', color: 'red_background' },
  success: { icon: '✅', color: 'green_background' },
  check: { icon: '✅', color: 'green_background' },
  question: { icon: '❓', color: 'yellow_background' },
  example: { icon: '🧪', color: 'purple_background' },
  quote: { icon: '💬', color: 'gray_background' },
  abstract: { icon: '📋', color: 'blue_background' },
  summary: { icon: '📋', color: 'blue_background' },
  todo: { icon: '☑️', color: 'blue_background' },
};

const RESERVED_PAGE_FM_KEYS = new Set([
  'yesson_id',
  'id',
  'title',
  'type',
  'icon',
  'cover',
  'font',
  'small_text',
  'full_width',
  'is_locked',
  'parent_id',
  'updated',
  'database',
  'database_id',
]);

function normalizeRelPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg !== '' && seg !== '.' && seg !== '..')
    .join('/');
}

function guessMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    case '.pdf':
      return 'application/pdf';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.csv':
      return 'text/csv';
    case '.md':
      return 'text/markdown';
    case '.json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

async function readFolderRecursive(rootDir: string, relPrefix = ''): Promise<VaultFileEntry[]> {
  const entries = await readdir(rootDir, { withFileTypes: true });
  const results: VaultFileEntry[] = [];
  for (const entry of entries) {
    if (entry.name === '.obsidian' || entry.name === '.git' || entry.name === '__MACOSX') {
      continue;
    }
    const fullPath = path.join(rootDir, entry.name);
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const sub = await readFolderRecursive(fullPath, relPath);
      results.push(...sub);
    } else if (entry.isFile()) {
      const data = await readFile(fullPath);
      results.push({ path: normalizeRelPath(relPath), data });
    }
  }
  return results;
}

function extractTrailingBlockId(line: string): { text: string; blockId: string | null } {
  const match = /\s+\^([a-zA-Z0-9_-]+)$/.exec(line);
  if (!match || !match[1]) {
    return { text: line, blockId: null };
  }
  const candidate = match[1];
  const text = line.slice(0, match.index);
  return {
    text,
    blockId: isUuidV7(candidate) ? candidate.toLowerCase() : null,
  };
}

interface RichMarkdownContext {
  resolveImage: (rawSrc: string) => { url: string; blobId: string | null; filename: string } | null;
  resolveWikilink: (rawTarget: string) => { yessonId: string; title: string } | null;
  resolveInternalLink: (rawHref: string) => { yessonId: string; title: string } | null;
  remapCollectionId?: (oldId: string) => string | null;
  remapPageId?: (oldId: string) => string | null;
  remapBlobUrl?: (rawSrc: string) => { url: string; blobId: string | null } | null;
}

function appendRichInline(
  parentEl: Y.XmlElement,
  text: string,
  ctx: RichMarkdownContext,
  counters: { linksResolved: number },
): void {
  let activeText: Y.XmlText | null = null;
  const ensureText = (): Y.XmlText => {
    if (!activeText) {
      activeText = new Y.XmlText();
      parentEl.insert(parentEl.length, [activeText]);
    }
    return activeText;
  };
  const closeText = (): void => {
    activeText = null;
  };

  // Tokenize inline syntax: [[wikilink]], [label](href), `code`, **bold**, ~~strike~~, ==highlight==, *italic*, $math$
  const tokenRe =
    /\[\[([^\]]+)\]\]|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|==([^=]+)==|\*([^*]+)\*|\$([^$\n]+)\$/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRe.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      const t = ensureText();
      t.insert(t.length, text.slice(lastIndex, match.index));
    }

    if (match[1] !== undefined) {
      // [[Target]] or [[Target|Alias]]
      const rawInner = match[1];
      const pipeIdx = rawInner.indexOf('|');
      const rawTarget = (pipeIdx >= 0 ? rawInner.slice(0, pipeIdx) : rawInner).trim();
      const alias = (pipeIdx >= 0 ? rawInner.slice(pipeIdx + 1) : '').trim();
      const resolved = ctx.resolveWikilink(rawTarget);
      if (resolved) {
        closeText();
        const mentionEl = new Y.XmlElement('mention');
        parentEl.insert(parentEl.length, [mentionEl]);
        mentionEl.setAttribute('kind', 'page');
        mentionEl.setAttribute('trigger', '[[');
        mentionEl.setAttribute('targetId', resolved.yessonId);
        mentionEl.setAttribute('label', alias || resolved.title);
        counters.linksResolved += 1;
      } else {
        const t = ensureText();
        t.insert(t.length, alias || rawTarget);
      }
    } else if (match[2] !== undefined && match[3] !== undefined) {
      // [label](href)
      const label = match[2];
      const rawHref = match[3].trim();
      const resolved = ctx.resolveInternalLink(rawHref);
      const t = ensureText();
      if (resolved) {
        counters.linksResolved += 1;
        t.insert(t.length, label, { link: { href: `/pages/${resolved.yessonId}` } });
      } else {
        const sanitized = safeHref(rawHref);
        if (sanitized) {
          t.insert(t.length, label, { link: { href: sanitized } });
        } else {
          t.insert(t.length, label);
        }
      }
    } else if (match[4] !== undefined) {
      const t = ensureText();
      t.insert(t.length, match[4], { code: {} });
    } else if (match[5] !== undefined) {
      const t = ensureText();
      t.insert(t.length, match[5], { bold: {} });
    } else if (match[6] !== undefined) {
      const t = ensureText();
      t.insert(t.length, match[6], { strike: {} });
    } else if (match[7] !== undefined) {
      const t = ensureText();
      t.insert(t.length, match[7], { highlight: { color: 'yellow_background' } });
    } else if (match[8] !== undefined) {
      const t = ensureText();
      t.insert(t.length, match[8], { italic: {} });
    } else if (match[9] !== undefined) {
      closeText();
      const eqEl = new Y.XmlElement('inlineEquation');
      parentEl.insert(parentEl.length, [eqEl]);
      eqEl.setAttribute('expression', match[9]);
    }

    lastIndex = match.index + match[0].length;
    match = tokenRe.exec(text);
  }

  if (lastIndex < text.length) {
    const t = ensureText();
    t.insert(t.length, text.slice(lastIndex));
  }
}

function appendJsonCustomBlock(
  fragment: Y.XmlFragment | Y.XmlElement,
  rawJson: string,
  ctx: RichMarkdownContext,
  depth = 0,
): boolean {
  if (depth > MAX_CUSTOM_BLOCK_DEPTH) {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  const nodeType = typeof obj['type'] === 'string' ? obj['type'] : null;
  if (!nodeType || !ALLOWED_CUSTOM_BLOCK_TYPES.has(nodeType)) return false;

  const rawAttrs =
    obj['attrs'] && typeof obj['attrs'] === 'object' && !Array.isArray(obj['attrs'])
      ? ({ ...(obj['attrs'] as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  // Remap workspace-scoped IDs so round-tripped custom blocks point to the new workspace
  if (typeof rawAttrs['collectionId'] === 'string' && ctx.remapCollectionId) {
    const mapped = ctx.remapCollectionId(rawAttrs['collectionId']);
    if (mapped) rawAttrs['collectionId'] = mapped;
  }
  if (typeof rawAttrs['pageId'] === 'string' && ctx.remapPageId) {
    const mapped = ctx.remapPageId(rawAttrs['pageId']);
    if (mapped) rawAttrs['pageId'] = mapped;
  }
  if (typeof rawAttrs['targetPageId'] === 'string' && ctx.remapPageId) {
    const mapped = ctx.remapPageId(rawAttrs['targetPageId']);
    if (mapped) rawAttrs['targetPageId'] = mapped;
  }
  if (typeof rawAttrs['sourcePageId'] === 'string' && ctx.remapPageId) {
    const mapped = ctx.remapPageId(rawAttrs['sourcePageId']);
    if (mapped) rawAttrs['sourcePageId'] = mapped;
  }
  if (typeof rawAttrs['src'] === 'string' && ctx.remapBlobUrl) {
    const mapped = ctx.remapBlobUrl(rawAttrs['src']);
    if (mapped) {
      rawAttrs['src'] = mapped.url;
      if (mapped.blobId) rawAttrs['blobId'] = mapped.blobId;
    }
  }

  // Sanitize any URL attributes inside custom blocks against javascript:/data:/protocol-relative URIs
  for (const attrKey of CUSTOM_BLOCK_URL_ATTRS) {
    const val = rawAttrs[attrKey];
    if (typeof val === 'string') {
      const sanitized = safeHref(val);
      if (sanitized) {
        rawAttrs[attrKey] = sanitized;
      } else {
        delete rawAttrs[attrKey];
      }
    }
  }

  const el = new Y.XmlElement(nodeType);
  fragment.insert(fragment.length, [el]);
  const blockId =
    typeof rawAttrs['blockId'] === 'string' && isUuidV7(rawAttrs['blockId'])
      ? rawAttrs['blockId']
      : createUuidV7();
  el.setAttribute('blockId', blockId);

  for (const [k, v] of Object.entries(rawAttrs)) {
    if (k === 'blockId' || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === undefined || v === null) continue;
    el.setAttribute(k, typeof v === 'string' ? v : JSON.stringify(v));
  }

  if (typeof obj['text'] === 'string' && obj['text'].length > 0) {
    const t = new Y.XmlText();
    el.insert(0, [t]);
    t.insert(0, obj['text']);
  }

  if (Array.isArray(obj['children'])) {
    for (const child of obj['children']) {
      appendJsonCustomBlock(el, JSON.stringify(child), ctx, depth + 1);
    }
  }

  return true;
}

/**
 * Rich Obsidian/Markdown-to-Yjs converter supporting YAML frontmatter stripping,
 * `[[wikilinks]]`, `![[image]]` embeds, Obsidian callouts (`> [!info]`, `> [!callout|...]`),
 * `^block-id` anchors, fenced JSON custom blocks (` ```yesson-block `), GFM tables,
 * block equations (`$$`), `<details>` toggles, checklists, lists, quotes, and code blocks.
 */
export function buildRichYDocFromMarkdown(
  markdownBody: string,
  ctx: RichMarkdownContext,
): { ydoc: Y.Doc; blocksCount: number; linksResolved: number } {
  const ydoc = new Y.Doc();
  const fragment = ydoc.getXmlFragment('prosemirror');
  const lines = markdownBody.replace(/\r\n/g, '\n').split('\n');

  let blocksCount = 0;
  const counters = { linksResolved: 0 };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Fenced code block OR fenced JSON custom block (```yesson-block)
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```

      if (lang === 'yesson-block' || lang === 'json yesson:block') {
        const ok = appendJsonCustomBlock(fragment, codeLines.join('\n'), ctx);
        if (ok) {
          blocksCount += 1;
          continue;
        }
      }

      const el = new Y.XmlElement('codeBlock');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      el.setAttribute('language', lang || 'plain text');
      const t = new Y.XmlText();
      el.insert(0, [t]);
      t.insert(0, codeLines.join('\n'));
      blocksCount += 1;
      continue;
    }

    // 2. Block equation $$ ... $$
    if (trimmed === '$$') {
      const eqLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim() !== '$$') {
        eqLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      const el = new Y.XmlElement('blockEquation');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      el.setAttribute('expression', eqLines.join('\n'));
      blocksCount += 1;
      continue;
    }

    // 3. <details><summary>...</summary>...</details> toggle
    const detailsStart = /^<details(\s+open)?><summary>(.*?)<\/summary>\s*$/i.exec(trimmed);
    if (detailsStart) {
      const isOpen = Boolean(detailsStart[1]);
      const summary = detailsStart[2] ?? 'Toggle';
      const innerLines: string[] = [];
      i += 1;
      while (i < lines.length && (lines[i] ?? '').trim().toLowerCase() !== '</details>') {
        innerLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1;
      const el = new Y.XmlElement('toggle');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      el.setAttribute('summary', summary);
      el.setAttribute('open', isOpen ? 'true' : 'false');
      const pEl = new Y.XmlElement('paragraph');
      el.insert(el.length, [pEl]);
      appendRichInline(pEl, innerLines.join('\n').trim(), ctx, counters);
      blocksCount += 1;
      continue;
    }

    // 4. Obsidian Callout: > [!callout|💡|default] ... or > [!info] Title
    const calloutMatch = /^>\s*\[!([^\]]+)\]\s*(.*)$/.exec(trimmed);
    if (calloutMatch) {
      const tagSpec = (calloutMatch[1] ?? '').trim();
      const firstLineRest = (calloutMatch[2] ?? '').trim();
      let icon = '💡';
      let color = 'default';

      if (tagSpec.toLowerCase().startsWith('callout|')) {
        const parts = tagSpec.split('|');
        icon = parts[1] || '💡';
        color = parts[2] || 'default';
      } else {
        const mapped = CALLOUT_ICON_MAP[tagSpec.toLowerCase()];
        if (mapped) {
          icon = mapped.icon;
          color = mapped.color;
        }
      }

      const bodyParts: string[] = [];
      let blockId: string | null = null;
      if (firstLineRest) {
        const extracted = extractTrailingBlockId(firstLineRest);
        blockId = extracted.blockId;
        if (extracted.text) bodyParts.push(extracted.text);
      }

      i += 1;
      while (i < lines.length && /^>\s?/.test((lines[i] ?? '').trim())) {
        const contentLine = (lines[i] ?? '').trim().replace(/^>\s?/, '');
        const extracted = extractTrailingBlockId(contentLine);
        if (extracted.blockId && !blockId) blockId = extracted.blockId;
        bodyParts.push(extracted.text);
        i += 1;
      }

      const el = new Y.XmlElement('callout');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', blockId ?? createUuidV7());
      el.setAttribute('icon', icon);
      el.setAttribute('color', color);
      const pEl = new Y.XmlElement('paragraph');
      el.insert(el.length, [pEl]);
      appendRichInline(pEl, bodyParts.join('\n').trim(), ctx, counters);
      blocksCount += 1;
      continue;
    }

    // 5. Obsidian embed image ![[filename.png]] or ![[filename.png|caption]]
    const obsidianEmbed = /^!\[\[([^\]]+)\]\](?:\s+\^([a-zA-Z0-9_-]+))?$/.exec(trimmed);
    if (obsidianEmbed && obsidianEmbed[1]) {
      const pipeIdx = obsidianEmbed[1].indexOf('|');
      const rawSrc = (pipeIdx >= 0 ? obsidianEmbed[1].slice(0, pipeIdx) : obsidianEmbed[1]).trim();
      const caption = (pipeIdx >= 0 ? obsidianEmbed[1].slice(pipeIdx + 1) : '').trim();
      const resolved = ctx.resolveImage(rawSrc);
      const safeImageSrc = resolved?.url ?? safeHref(rawSrc);
      if (!safeImageSrc) {
        i += 1;
        continue;
      }
      const el = new Y.XmlElement('imageBlock');
      fragment.insert(fragment.length, [el]);
      el.setAttribute(
        'blockId',
        obsidianEmbed[2] && isUuidV7(obsidianEmbed[2])
          ? obsidianEmbed[2].toLowerCase()
          : createUuidV7(),
      );
      el.setAttribute('src', safeImageSrc);
      if (resolved?.blobId) el.setAttribute('blobId', resolved.blobId);
      if (caption) el.setAttribute('caption', caption);
      if (resolved?.filename) el.setAttribute('filename', resolved.filename);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 6. Standard Markdown image ![alt](src)
    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)(?:\s+\^([a-zA-Z0-9_-]+))?$/.exec(trimmed);
    if (imgMatch) {
      const alt = imgMatch[1] ?? '';
      const rawSrc = (imgMatch[2] ?? '').trim();
      const resolved = ctx.resolveImage(rawSrc);
      const safeImageSrc = resolved?.url ?? safeHref(rawSrc);
      if (!safeImageSrc) {
        i += 1;
        continue;
      }
      const el = new Y.XmlElement('imageBlock');
      fragment.insert(fragment.length, [el]);
      el.setAttribute(
        'blockId',
        imgMatch[3] && isUuidV7(imgMatch[3]) ? imgMatch[3].toLowerCase() : createUuidV7(),
      );
      el.setAttribute('src', safeImageSrc);
      if (resolved?.blobId) el.setAttribute('blobId', resolved.blobId);
      if (alt) el.setAttribute('caption', alt);
      if (resolved?.filename) el.setAttribute('filename', resolved.filename);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 7. GFM Table
    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s:|-]+\|?$/.test((lines[i + 1] ?? '').trim())
    ) {
      const parseTableCells = (rowLine: string): string[] =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim().replace(/\\\|/g, '|'));

      const headerCells = parseTableCells(trimmed);
      i += 2; // skip header & separator
      const bodyRows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        bodyRows.push(parseTableCells(lines[i]!));
        i += 1;
      }

      const tableEl = new Y.XmlElement('table');
      fragment.insert(fragment.length, [tableEl]);
      tableEl.setAttribute('blockId', createUuidV7());
      tableEl.setAttribute('hasColumnHeader', 'true');
      tableEl.setAttribute('hasRowHeader', 'false');

      const allRows = [headerCells, ...bodyRows];
      for (let rIdx = 0; rIdx < allRows.length; rIdx += 1) {
        const tr = new Y.XmlElement('tableRow');
        tableEl.insert(tableEl.length, [tr]);
        for (const cellText of allRows[rIdx]!) {
          const cellEl = new Y.XmlElement(rIdx === 0 ? 'tableHeader' : 'tableCell');
          tr.insert(tr.length, [cellEl]);
          const pEl = new Y.XmlElement('paragraph');
          cellEl.insert(cellEl.length, [pEl]);
          appendRichInline(pEl, cellText, ctx, counters);
        }
      }
      blocksCount += 1;
      continue;
    }

    // 8. Heading
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1]!.length);
      const { text, blockId } = extractTrailingBlockId(headingMatch[2]!);
      const el = new Y.XmlElement('heading');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', blockId ?? createUuidV7());
      el.setAttribute('level', String(level));
      appendRichInline(el, text, ctx, counters);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 9. Divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const el = new Y.XmlElement('horizontalRule');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 10. Task list item
    const todoMatch = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (todoMatch) {
      const { text, blockId } = extractTrailingBlockId(todoMatch[2]!);
      const listEl = new Y.XmlElement('taskList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('taskItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', blockId ?? createUuidV7());
      itemEl.setAttribute('checked', todoMatch[1]!.toLowerCase() === 'x' ? 'true' : 'false');
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendRichInline(pEl, text, ctx, counters);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 11. Bulleted list item
    const bulletMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (bulletMatch) {
      const { text, blockId } = extractTrailingBlockId(bulletMatch[1]!);
      const listEl = new Y.XmlElement('bulletList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', blockId ?? createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendRichInline(pEl, text, ctx, counters);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 12. Ordered list item
    const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (orderedMatch) {
      const { text, blockId } = extractTrailingBlockId(orderedMatch[1]!);
      const listEl = new Y.XmlElement('orderedList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', blockId ?? createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendRichInline(pEl, text, ctx, counters);
      blocksCount += 1;
      i += 1;
      continue;
    }

    // 13. Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      let blockId: string | null = null;
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        const contentLine = (lines[i] ?? '').trim().replace(/^>\s?/, '');
        const extracted = extractTrailingBlockId(contentLine);
        if (extracted.blockId && !blockId) blockId = extracted.blockId;
        quoteLines.push(extracted.text);
        i += 1;
      }
      const el = new Y.XmlElement('blockquote');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', blockId ?? createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      el.insert(el.length, [pEl]);
      appendRichInline(pEl, quoteLines.join('\n').trim(), ctx, counters);
      blocksCount += 1;
      continue;
    }

    // 14. Default Paragraph
    const { text, blockId } = extractTrailingBlockId(trimmed);
    const el = new Y.XmlElement('paragraph');
    fragment.insert(fragment.length, [el]);
    el.setAttribute('blockId', blockId ?? createUuidV7());
    appendRichInline(el, text, ctx, counters);
    blocksCount += 1;
    i += 1;
  }

  return { ydoc, blocksCount, linksResolved: counters.linksResolved };
}

function extractWikilinkTargets(val: unknown): string[] {
  const results: string[] = [];
  const scanStr = (s: string): void => {
    const re = /\[\[([^\]]+)\]\]/g;
    let m: RegExpExecArray | null = re.exec(s);
    while (m !== null) {
      if (m[1]) {
        const pipeIdx = m[1].indexOf('|');
        const target = (pipeIdx >= 0 ? m[1].slice(0, pipeIdx) : m[1]).trim();
        if (target) results.push(target);
      }
      m = re.exec(s);
    }
  };
  if (typeof val === 'string') {
    scanStr(val);
    if (results.length === 0 && val.trim()) {
      // Plain comma-separated row titles from CSV
      for (const part of val.split(',')) {
        const t = part.trim();
        if (t) results.push(t);
      }
    }
  } else if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === 'string') {
        const before = results.length;
        scanStr(item);
        if (results.length === before && item.trim()) {
          results.push(item.trim());
        }
      }
    }
  }
  return results;
}

/**
 * Full Obsidian / Markdown Vault importer.
 * Accepts a local directory path (`folderPath`), a ZIP `Buffer` (`zipBuffer`),
 * or an in-memory array of `files`.
 *
 * Preserves:
 * - Folder hierarchy -> nested Yesson pages
 * - YAML frontmatter -> Yesson page/row properties & chrome settings
 * - `[[wikilinks]]` & relative `.md` links -> internal Yesson page links + `link` projections
 * - Obsidian callouts (`> [!info]`, `> [!callout|...]`) -> `callout` blocks
 * - Relative images & `![[image]]` embeds -> `BlobStore` re-hosting
 * - Database folders (`<Database>.csv` + optional `_schema.yesson.json` + per-row `.md`) -> Collections, Properties, Rows, 1-way/2-way Relations & Row Bodies
 */
export async function runMarkdownVaultImport(
  service: PortabilityImportService,
  options: MarkdownVaultImportOptions,
): Promise<ImportJob> {
  const job = await service.createImportJob({
    workspaceId: options.workspaceId,
    source: 'markdown_vault',
    actorId: options.actorId ?? null,
    includeComments: false,
  });

  const jobId = job.id;
  const workspaceId = options.workspaceId;
  const rootParentId = options.parentId ?? null;
  const stats: ImportProgressStats = createEmptyImportStats();
  const warnings: ParityWarning[] = [];
  const pageSummaries: ParityPageSummary[] = [];

  const updateJob = async (
    phase: string,
    status: 'running' | 'completed' | 'failed',
    parityReport: ParityReport | null = null,
    errorMessage: string | null = null,
  ): Promise<void> => {
    const now = new Date();
    stats.warnings_count = warnings.length;
    await service.db
      .updateTable('import_job')
      .set({
        status,
        phase,
        stats: JSON.stringify(stats),
        ...(parityReport ? { parity_report: JSON.stringify(parityReport) } : {}),
        error_message: errorMessage,
        ...(status === 'running' ? { started_at: now } : {}),
        ...(status === 'completed' ? { completed_at: now } : {}),
        updated_at: now,
      })
      .where('id', '=', jobId)
      .execute();
  };

  try {
    await updateJob('discover', 'running');

    let allFiles: VaultFileEntry[] = [];
    if (options.files && options.files.length > 0) {
      allFiles = options.files.map((f) => ({ path: normalizeRelPath(f.path), data: f.data }));
    } else if (options.zipBuffer) {
      allFiles = (await readZipEntriesStream(options.zipBuffer))
        .filter((e) => !e.isDirectory)
        .map((e) => ({ path: normalizeRelPath(e.name), data: e.data }));
    } else if (options.folderPath) {
      allFiles = await readFolderRecursive(options.folderPath);
    }

    // Filter out mirror manifest files
    const vaultFiles = allFiles.filter(
      (f) =>
        f.path !== '' &&
        !f.path.endsWith('/.yesson-mirror-manifest.json') &&
        f.path !== '.yesson-mirror-manifest.json',
    );

    const schemaFiles = vaultFiles.filter(
      (f) => path.posix.basename(f.path) === '_schema.yesson.json',
    );
    const csvFiles = vaultFiles.filter((f) => f.path.toLowerCase().endsWith('.csv'));
    const mdFiles = vaultFiles.filter((f) => f.path.toLowerCase().endsWith('.md'));
    const assetFiles = vaultFiles.filter(
      (f) =>
        !f.path.toLowerCase().endsWith('.md') &&
        !f.path.toLowerCase().endsWith('.csv') &&
        path.posix.basename(f.path) !== '_schema.yesson.json',
    );

    // Detect database folders: any folder containing `_schema.yesson.json` or `<FolderName>.csv`
    const dbFolderSet = new Set<string>();
    const schemaByFolder = new Map<string, MirrorDatabaseSchemaFile>();
    const csvByFolder = new Map<string, VaultFileEntry>();
    const standaloneCsvs: VaultFileEntry[] = [];

    for (const sf of schemaFiles) {
      const folder = path.posix.dirname(sf.path);
      if (folder !== '.') {
        try {
          const parsed = JSON.parse(sf.data.toString('utf8')) as MirrorDatabaseSchemaFile;
          schemaByFolder.set(folder, parsed);
          dbFolderSet.add(folder);
        } catch {
          warnings.push({
            code: 'invalid_schema_json',
            message: `Could not parse ${sf.path}; falling back to CSV inference`,
            external_id: sf.path,
            yesson_id: null,
          });
        }
      }
    }

    for (const cf of csvFiles) {
      const folder = path.posix.dirname(cf.path);
      const stem = path.posix.basename(cf.path, path.posix.extname(cf.path));
      const folderName = folder !== '.' ? path.posix.basename(folder) : '';
      if (
        folder !== '.' &&
        (dbFolderSet.has(folder) || stem.toLowerCase() === folderName.toLowerCase())
      ) {
        dbFolderSet.add(folder);
        csvByFolder.set(folder, cf);
      } else {
        standaloneCsvs.push(cf);
      }
    }

    // Separate regular markdown pages from database row markdown files
    const rowMdByDbFolder = new Map<string, VaultFileEntry[]>();
    const pageMdFiles: VaultFileEntry[] = [];
    for (const mf of mdFiles) {
      const folder = path.posix.dirname(mf.path);
      if (dbFolderSet.has(folder)) {
        const list = rowMdByDbFolder.get(folder) ?? [];
        list.push(mf);
        rowMdByDbFolder.set(folder, list);
      } else {
        pageMdFiles.push(mf);
      }
    }

    stats.discovered_pages = pageMdFiles.length;
    stats.discovered_databases = dbFolderSet.size + standaloneCsvs.length;
    stats.percent = 10;
    await updateJob('pass1_pages', 'running');

    // 1. Re-host all assets into BlobStore
    const assetByPath = new Map<string, { url: string; blobId: string; filename: string }>();
    const assetByBasename = new Map<string, { url: string; blobId: string; filename: string }>();
    const assetByStrippedName = new Map<
      string,
      { url: string; blobId: string; filename: string }
    >();

    for (const af of assetFiles) {
      const basename = path.posix.basename(af.path);
      // Strip <sha256>- prefix if re-importing from an Obsidian export mirror
      const shaPrefixMatch = /^[0-9a-f]{64}-(.+)$/i.exec(basename);
      const originalFilename = shaPrefixMatch?.[1] ?? basename;
      const mimeType = guessMimeType(originalFilename);

      const blob = await service.blobService.uploadStream({
        workspaceId,
        originalFilename,
        mimeType,
        createdBy: options.actorId ?? null,
        stream: Readable.from([af.data]),
      });

      const info = {
        url: `/internal/blobs/${blob.id}`,
        blobId: blob.id,
        filename: originalFilename,
      };
      assetByPath.set(af.path, info);
      assetByBasename.set(basename.toLowerCase(), info);
      assetByStrippedName.set(originalFilename.toLowerCase(), info);
      stats.files_rehosted += 1;
    }

    // Lookup registries for Pass 2 link & relation resolution
    const folderToPageId = new Map<string, string>();
    const pageByPath = new Map<string, { yessonId: string; title: string }>();
    const pageByStem = new Map<string, { yessonId: string; title: string }>();
    const pageByTitle = new Map<string, { yessonId: string; title: string }>();
    const entityByOldYessonId = new Map<string, { yessonId: string; title: string }>();
    const oldCollectionToNew = new Map<string, string>();
    const oldPropertyToNew = new Map<string, string>();

    let sortKey: string | null = null;

    const registerEntityLookup = (
      relPathNoExt: string,
      title: string,
      yessonId: string,
      oldId?: string | null,
    ): void => {
      const entry = { yessonId, title };
      pageByPath.set(relPathNoExt.toLowerCase(), entry);
      pageByPath.set(`${relPathNoExt.toLowerCase()}.md`, entry);
      const stem = path.posix.basename(relPathNoExt);
      if (!pageByStem.has(stem.toLowerCase())) {
        pageByStem.set(stem.toLowerCase(), entry);
      }
      if (!pageByTitle.has(title.toLowerCase())) {
        pageByTitle.set(title.toLowerCase(), entry);
      }
      if (oldId) {
        entityByOldYessonId.set(oldId.toLowerCase(), entry);
      }
    };

    // Helper: ensure every ancestor folder has a parent page block
    const ensureFolderPage = async (folderRelPath: string): Promise<string | null> => {
      if (!folderRelPath || folderRelPath === '.') return rootParentId;
      const existing = folderToPageId.get(folderRelPath);
      if (existing) return existing;

      const parentFolder = path.posix.dirname(folderRelPath);
      const parentId = await ensureFolderPage(parentFolder);
      const folderTitle = path.posix.basename(folderRelPath);
      const mapped = await service.getOrCreateIdMap(
        jobId,
        workspaceId,
        `folder:${folderRelPath}`,
        'page',
      );
      if (mapped.created) {
        sortKey = generateSortKeyBetween(sortKey, null);
        await service.db
          .insertInto('block')
          .values({
            id: mapped.yessonId,
            workspace_id: workspaceId,
            teamspace_id: null,
            parent_id: parentId,
            type: 'page',
            title: folderTitle,
            icon_cover: JSON.stringify({}),
            page_settings: JSON.stringify({}),
            properties: JSON.stringify({}),
            sort_key: sortKey,
            is_locked: false,
            restrict_access: false,
            created_by: options.actorId ?? null,
            updated_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();
        await service.saveYjsDocAndProjections(
          workspaceId,
          mapped.yessonId,
          folderTitle,
          new Y.Doc(),
        );
        stats.pages_imported += 1;
      }

      folderToPageId.set(folderRelPath, mapped.yessonId);
      registerEntityLookup(folderRelPath, folderTitle, mapped.yessonId);
      return mapped.yessonId;
    };

    // 2. Pass 1A: Import all regular .md pages (shallowest first so parent pages register before children)
    const sortedPageMds = [...pageMdFiles].sort(
      (a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path),
    );

    const parsedPageBodies = new Map<
      string,
      { yessonId: string; title: string; dirPath: string; body: string }
    >();

    for (const mf of sortedPageMds) {
      const dirPath = path.posix.dirname(mf.path);
      const stem = path.posix.basename(mf.path, path.posix.extname(mf.path));
      const relNoExt = dirPath === '.' ? stem : `${dirPath}/${stem}`;
      const rawText = mf.data.toString('utf8');
      const { frontmatter, body } = parseYamlFrontmatter(rawText);

      const title =
        typeof frontmatter['title'] === 'string' && frontmatter['title'].trim()
          ? frontmatter['title'].trim()
          : stem;
      const oldYessonId =
        typeof frontmatter['yesson_id'] === 'string'
          ? frontmatter['yesson_id']
          : typeof frontmatter['id'] === 'string'
            ? frontmatter['id']
            : null;

      // Determine parent page ID
      const isIndex = stem.toLowerCase() === 'index' && dirPath !== '.';
      const parentId = isIndex
        ? await ensureFolderPage(path.posix.dirname(dirPath))
        : await ensureFolderPage(dirPath);

      const mapped = await service.getOrCreateIdMap(jobId, workspaceId, `page:${mf.path}`, 'page');

      // Extract chrome & custom frontmatter properties
      const iconCover: Record<string, unknown> = {};
      if (typeof frontmatter['icon'] === 'string' && frontmatter['icon']) {
        iconCover['icon'] = frontmatter['icon'];
      }
      if (typeof frontmatter['cover'] === 'string' && frontmatter['cover']) {
        iconCover['cover'] = frontmatter['cover'];
      }

      const pageSettings: Record<string, unknown> = {};
      if (typeof frontmatter['font'] === 'string') pageSettings['font'] = frontmatter['font'];
      if (typeof frontmatter['small_text'] === 'boolean') {
        pageSettings['small_text'] = frontmatter['small_text'];
      }
      if (typeof frontmatter['full_width'] === 'boolean') {
        pageSettings['full_width'] = frontmatter['full_width'];
      }

      const customProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(frontmatter)) {
        if (!RESERVED_PAGE_FM_KEYS.has(k)) {
          customProps[k] = v;
        }
      }

      if (mapped.created) {
        sortKey = generateSortKeyBetween(sortKey, null);
        await service.db
          .insertInto('block')
          .values({
            id: mapped.yessonId,
            workspace_id: workspaceId,
            teamspace_id: null,
            parent_id: parentId,
            type: 'page',
            title,
            icon_cover: JSON.stringify(iconCover),
            page_settings: JSON.stringify(pageSettings),
            properties: JSON.stringify(customProps),
            sort_key: sortKey,
            is_locked: frontmatter['is_locked'] === true,
            restrict_access: false,
            created_by: options.actorId ?? null,
            updated_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();
        stats.pages_imported += 1;
      }

      // Register this page as the parent container if a matching folder exists (e.g., `Docs.md` + `Docs/`)
      if (isIndex) {
        folderToPageId.set(dirPath, mapped.yessonId);
      } else {
        folderToPageId.set(relNoExt, mapped.yessonId);
      }

      registerEntityLookup(relNoExt, title, mapped.yessonId, oldYessonId);
      parsedPageBodies.set(mf.path, {
        yessonId: mapped.yessonId,
        title,
        dirPath,
        body,
      });
    }

    stats.percent = 40;
    await updateJob('pass1_databases', 'running');

    // Track pending relation schemas & row relation links for Pass 2
    interface PendingRelationProp {
      collectionId: string;
      propertyId: string;
      propertyName: string;
      oldTargetCollectionId?: string;
      oldSyncedPropertyId?: string;
      relationType: 'single_property' | 'dual_property';
    }
    interface PendingRowRelation {
      collectionId: string;
      propertyId: string;
      sourceRowId: string;
      rawValue: unknown;
      relationType: 'single_property' | 'dual_property';
    }
    const pendingRelationProps: PendingRelationProp[] = [];
    const pendingRowRelations: PendingRowRelation[] = [];
    const parsedRowBodies: Array<{
      yessonId: string;
      title: string;
      dirPath: string;
      body: string;
      relPath: string;
    }> = [];

    // 3. Pass 1B: Import Database Folders (`<DB>/<DB>.csv` + optional `_schema.yesson.json` + per-row `.md`)
    const sortedDbFolders = [...dbFolderSet].sort(
      (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b),
    );

    for (const dbFolder of sortedDbFolders) {
      const schemaFile = schemaByFolder.get(dbFolder);
      const csvFile = csvByFolder.get(dbFolder);
      const rowMds = rowMdByDbFolder.get(dbFolder) ?? [];
      const parentFolder = path.posix.dirname(dbFolder);
      const parentId = await ensureFolderPage(parentFolder);
      const dbTitle = schemaFile?.title || path.posix.basename(dbFolder);

      const dbBlockMap = await service.getOrCreateIdMap(
        jobId,
        workspaceId,
        `db:${dbFolder}`,
        'database',
      );
      const colMap = await service.getOrCreateIdMap(
        jobId,
        workspaceId,
        `col:${dbFolder}`,
        'collection',
      );

      if (schemaFile?.yesson_collection_id) {
        oldCollectionToNew.set(schemaFile.yesson_collection_id.toLowerCase(), colMap.yessonId);
      }
      registerEntityLookup(
        dbFolder,
        dbTitle,
        dbBlockMap.yessonId,
        schemaFile?.yesson_block_id ?? null,
      );

      sortKey = generateSortKeyBetween(sortKey, null);
      await service.db
        .insertInto('block')
        .values({
          id: dbBlockMap.yessonId,
          workspace_id: workspaceId,
          teamspace_id: null,
          parent_id: parentId,
          type: 'database',
          title: dbTitle,
          icon_cover: JSON.stringify(schemaFile?.icon_cover ?? {}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          sort_key: sortKey,
          is_locked: Boolean(schemaFile?.is_locked),
          restrict_access: false,
          created_by: options.actorId ?? null,
          updated_by: options.actorId ?? null,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .execute();

      await service.db
        .insertInto('collection')
        .values({
          id: colMap.yessonId,
          workspace_id: workspaceId,
          block_id: dbBlockMap.yessonId,
          title: dbTitle,
          description: schemaFile?.description ?? '',
          icon_cover: JSON.stringify(schemaFile?.icon_cover ?? {}),
          is_inline: Boolean(schemaFile?.is_inline),
          is_locked: Boolean(schemaFile?.is_locked),
          created_by: options.actorId ?? null,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .execute();

      // Build property definitions (from _schema.yesson.json OR inferred from CSV)
      const propByName = new Map<
        string,
        { id: string; type: PropertyType; config: Record<string, unknown> }
      >();
      let propSortKey: string | null = null;

      if (schemaFile && schemaFile.properties.length > 0) {
        for (const sp of schemaFile.properties) {
          const newPropId = createUuidV7();
          oldPropertyToNew.set(sp.id.toLowerCase(), newPropId);
          propSortKey = generateSortKeyBetween(propSortKey, null);

          await service.db
            .insertInto('property_def')
            .values({
              id: newPropId,
              workspace_id: workspaceId,
              collection_id: colMap.yessonId,
              name: sp.name,
              type: sp.type,
              config: JSON.stringify(sp.config ?? {}),
              sort_key: propSortKey,
              is_primary: sp.is_primary,
              is_visible: sp.is_visible,
            })
            .execute();

          propByName.set(sp.name.toLowerCase(), {
            id: newPropId,
            type: sp.type,
            config: sp.config ?? {},
          });

          if (sp.type === 'relation') {
            const relType =
              sp.config['type'] === 'dual_property' ? 'dual_property' : 'single_property';
            pendingRelationProps.push({
              collectionId: colMap.yessonId,
              propertyId: newPropId,
              propertyName: sp.name,
              ...(typeof sp.config['target_collection_id'] === 'string'
                ? { oldTargetCollectionId: sp.config['target_collection_id'] }
                : {}),
              ...(typeof sp.config['synced_property_id'] === 'string'
                ? { oldSyncedPropertyId: sp.config['synced_property_id'] }
                : {}),
              relationType: relType,
            });
          }
        }
      } else if (csvFile) {
        const parsedCsv = parseCsv(csvFile.data.toString('utf8'));
        const inferred = inferCsvSchema(parsedCsv);
        for (let idx = 0; idx < inferred.length; idx += 1) {
          const col = inferred[idx]!;
          const newPropId = createUuidV7();
          propSortKey = generateSortKeyBetween(propSortKey, null);
          await service.db
            .insertInto('property_def')
            .values({
              id: newPropId,
              workspace_id: workspaceId,
              collection_id: colMap.yessonId,
              name: col.header,
              type: col.inferred_type,
              config: JSON.stringify(col.inferred_config ?? {}),
              sort_key: propSortKey,
              is_primary: idx === 0,
              is_visible: true,
            })
            .execute();
          propByName.set(col.header.toLowerCase(), {
            id: newPropId,
            type: col.inferred_type,
            config: (col.inferred_config ?? {}) as Record<string, unknown>,
          });
        }
      }

      // Views
      const viewsToCreate =
        schemaFile?.views && schemaFile.views.length > 0
          ? schemaFile.views
          : [{ name: 'Table', type: 'table' }];
      let viewSortKey: string | null = null;
      for (const v of viewsToCreate) {
        viewSortKey = generateSortKeyBetween(viewSortKey, null);
        await service.db
          .insertInto('collection_view')
          .values({
            id: createUuidV7(),
            workspace_id: workspaceId,
            collection_id: colMap.yessonId,
            name: v.name,
            type: v.type,
            sort_key: viewSortKey,
            filter: JSON.stringify(v.filter ?? {}),
            sorts: JSON.stringify(v.sorts ?? []),
            group_by: v.group_by ? JSON.stringify(v.group_by) : null,
            sub_group_by: v.sub_group_by ? JSON.stringify(v.sub_group_by) : null,
            properties_config: JSON.stringify(v.properties_config ?? []),
            view_settings: JSON.stringify(v.view_settings ?? {}),
          })
          .execute();
      }

      // Import Rows: prefer per-row .md files (which include frontmatter properties + full body!)
      let rowSortKey: string | null = null;
      if (rowMds.length > 0) {
        for (const rmf of rowMds) {
          const stem = path.posix.basename(rmf.path, path.posix.extname(rmf.path));
          const { frontmatter, body } = parseYamlFrontmatter(rmf.data.toString('utf8'));
          const rowTitle =
            typeof frontmatter['title'] === 'string' && frontmatter['title'].trim()
              ? frontmatter['title'].trim()
              : stem;
          const oldRowId =
            typeof frontmatter['yesson_id'] === 'string' ? frontmatter['yesson_id'] : null;

          const rowMap = await service.getOrCreateIdMap(
            jobId,
            workspaceId,
            `row:${rmf.path}`,
            'row',
          );
          const rowProps: Record<string, unknown> = {};

          for (const [fmKey, fmVal] of Object.entries(frontmatter)) {
            if (RESERVED_PAGE_FM_KEYS.has(fmKey)) continue;
            const propMeta = propByName.get(fmKey.toLowerCase());
            if (!propMeta) continue;
            if (propMeta.type === 'relation') {
              const relType =
                propMeta.config['type'] === 'dual_property' ? 'dual_property' : 'single_property';
              pendingRowRelations.push({
                collectionId: colMap.yessonId,
                propertyId: propMeta.id,
                sourceRowId: rowMap.yessonId,
                rawValue: fmVal,
                relationType: relType,
              });
            } else if (propMeta.type === 'number') {
              const n = typeof fmVal === 'number' ? fmVal : Number(String(fmVal));
              if (Number.isFinite(n)) rowProps[propMeta.id] = n;
            } else if (propMeta.type === 'checkbox') {
              rowProps[propMeta.id] = Boolean(fmVal);
            } else if (fmVal !== null && fmVal !== undefined) {
              rowProps[propMeta.id] = fmVal;
            }
          }

          rowSortKey = generateSortKeyBetween(rowSortKey, null);
          await service.db
            .insertInto('block')
            .values({
              id: rowMap.yessonId,
              workspace_id: workspaceId,
              teamspace_id: null,
              parent_id: dbBlockMap.yessonId,
              type: 'row',
              title: rowTitle,
              icon_cover: JSON.stringify({}),
              page_settings: JSON.stringify({}),
              properties: JSON.stringify(rowProps),
              sort_key: rowSortKey,
              is_locked: false,
              restrict_access: false,
              created_by: options.actorId ?? null,
              updated_by: options.actorId ?? null,
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute();

          const relNoExt = `${dbFolder}/${stem}`;
          registerEntityLookup(relNoExt, rowTitle, rowMap.yessonId, oldRowId);
          parsedRowBodies.push({
            yessonId: rowMap.yessonId,
            title: rowTitle,
            dirPath: dbFolder,
            body,
            relPath: rmf.path,
          });
          stats.rows_imported += 1;
        }
      } else if (csvFile) {
        // Fallback: rows from CSV only
        const parsedCsv = parseCsv(csvFile.data.toString('utf8'));
        for (let rIdx = 0; rIdx < parsedCsv.rows.length; rIdx += 1) {
          const cells = parsedCsv.rows[rIdx]!;
          const rowTitle = (cells[0] ?? '').trim() || `Row ${rIdx + 1}`;
          const rowMap = await service.getOrCreateIdMap(
            jobId,
            workspaceId,
            `row:${dbFolder}:${rIdx}`,
            'row',
          );
          const rowProps: Record<string, unknown> = {};
          for (let cIdx = 0; cIdx < parsedCsv.headers.length; cIdx += 1) {
            const header = parsedCsv.headers[cIdx]!;
            const propMeta = propByName.get(header.toLowerCase());
            const rawVal = (cells[cIdx] ?? '').trim();
            if (!propMeta || !rawVal) continue;
            if (propMeta.type === 'number') {
              const num = Number(rawVal.replace(/[$,%\s,]/g, ''));
              if (Number.isFinite(num)) rowProps[propMeta.id] = num;
            } else if (propMeta.type === 'checkbox') {
              rowProps[propMeta.id] = /^(true|yes|1|checked|x)$/i.test(rawVal);
            } else {
              rowProps[propMeta.id] = rawVal;
            }
          }

          rowSortKey = generateSortKeyBetween(rowSortKey, null);
          await service.db
            .insertInto('block')
            .values({
              id: rowMap.yessonId,
              workspace_id: workspaceId,
              teamspace_id: null,
              parent_id: dbBlockMap.yessonId,
              type: 'row',
              title: rowTitle,
              icon_cover: JSON.stringify({}),
              page_settings: JSON.stringify({}),
              properties: JSON.stringify(rowProps),
              sort_key: rowSortKey,
              is_locked: false,
              restrict_access: false,
              created_by: options.actorId ?? null,
              updated_by: options.actorId ?? null,
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute();
          await service.saveYjsDocAndProjections(
            workspaceId,
            rowMap.yessonId,
            rowTitle,
            new Y.Doc(),
          );
          registerEntityLookup(`${dbFolder}/${rowTitle}`, rowTitle, rowMap.yessonId);
          stats.rows_imported += 1;
        }
      }

      stats.databases_imported += 1;
      pageSummaries.push({
        external_id: dbFolder,
        yesson_id: dbBlockMap.yessonId,
        title: dbTitle,
        kind: 'database',
        blocks_imported: 0,
        files_rehosted: 0,
        comments_imported: 0,
        skipped_ai_blocks: 0,
        warnings_count: 0,
      });
    }

    // Also import any standalone CSV files outside database folders
    for (const scsv of standaloneCsvs) {
      const dirPath = path.posix.dirname(scsv.path);
      const dbTitle = path.posix.basename(scsv.path, path.posix.extname(scsv.path));
      const parentId = await ensureFolderPage(dirPath);
      const dbBlockMap = await service.getOrCreateIdMap(
        jobId,
        workspaceId,
        `db:${scsv.path}`,
        'database',
      );
      const colMap = await service.getOrCreateIdMap(
        jobId,
        workspaceId,
        `col:${scsv.path}`,
        'collection',
      );
      const parsedCsv = parseCsv(scsv.data.toString('utf8'));
      const inferred = inferCsvSchema(parsedCsv);

      sortKey = generateSortKeyBetween(sortKey, null);
      await service.db
        .insertInto('block')
        .values({
          id: dbBlockMap.yessonId,
          workspace_id: workspaceId,
          teamspace_id: null,
          parent_id: parentId,
          type: 'database',
          title: dbTitle,
          icon_cover: JSON.stringify({}),
          page_settings: JSON.stringify({}),
          properties: JSON.stringify({}),
          sort_key: sortKey,
          is_locked: false,
          restrict_access: false,
          created_by: options.actorId ?? null,
          updated_by: options.actorId ?? null,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .execute();

      await service.db
        .insertInto('collection')
        .values({
          id: colMap.yessonId,
          workspace_id: workspaceId,
          block_id: dbBlockMap.yessonId,
          title: dbTitle,
          description: '',
          icon_cover: JSON.stringify({}),
          is_inline: false,
          is_locked: false,
          created_by: options.actorId ?? null,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .execute();

      const propIds: string[] = [];
      let propSortKey: string | null = null;
      for (let cIdx = 0; cIdx < inferred.length; cIdx += 1) {
        const col = inferred[cIdx]!;
        const pid = createUuidV7();
        propIds.push(pid);
        propSortKey = generateSortKeyBetween(propSortKey, null);
        await service.db
          .insertInto('property_def')
          .values({
            id: pid,
            workspace_id: workspaceId,
            collection_id: colMap.yessonId,
            name: col.header,
            type: col.inferred_type,
            config: JSON.stringify(col.inferred_config ?? {}),
            sort_key: propSortKey,
            is_primary: cIdx === 0,
            is_visible: true,
          })
          .execute();
      }

      await service.db
        .insertInto('collection_view')
        .values({
          id: createUuidV7(),
          workspace_id: workspaceId,
          collection_id: colMap.yessonId,
          name: 'Table',
          type: 'table',
          sort_key: generateSortKeyBetween(null, null),
          filter: JSON.stringify({}),
          sorts: JSON.stringify([]),
          group_by: null,
          sub_group_by: null,
          properties_config: JSON.stringify([]),
          view_settings: JSON.stringify({}),
        })
        .execute();

      let rowSortKey: string | null = null;
      for (let rIdx = 0; rIdx < parsedCsv.rows.length; rIdx += 1) {
        const cells = parsedCsv.rows[rIdx]!;
        const rowTitle = (cells[0] ?? '').trim() || `Row ${rIdx + 1}`;
        const rowMap = await service.getOrCreateIdMap(
          jobId,
          workspaceId,
          `row:${scsv.path}:${rIdx}`,
          'row',
        );
        const rowProps: Record<string, unknown> = {};
        for (let cIdx = 0; cIdx < inferred.length; cIdx += 1) {
          const rawVal = (cells[cIdx] ?? '').trim();
          if (!rawVal) continue;
          const t = inferred[cIdx]!.inferred_type;
          if (t === 'number') {
            const n = Number(rawVal.replace(/[$,%\s,]/g, ''));
            if (Number.isFinite(n)) rowProps[propIds[cIdx]!] = n;
          } else if (t === 'checkbox') {
            rowProps[propIds[cIdx]!] = /^(true|yes|1|checked|x)$/i.test(rawVal);
          } else {
            rowProps[propIds[cIdx]!] = rawVal;
          }
        }
        rowSortKey = generateSortKeyBetween(rowSortKey, null);
        await service.db
          .insertInto('block')
          .values({
            id: rowMap.yessonId,
            workspace_id: workspaceId,
            teamspace_id: null,
            parent_id: dbBlockMap.yessonId,
            type: 'row',
            title: rowTitle,
            icon_cover: JSON.stringify({}),
            page_settings: JSON.stringify({}),
            properties: JSON.stringify(rowProps),
            sort_key: rowSortKey,
            is_locked: false,
            restrict_access: false,
            created_by: options.actorId ?? null,
            updated_by: options.actorId ?? null,
          })
          .onConflict((oc) => oc.column('id').doNothing())
          .execute();
        await service.saveYjsDocAndProjections(workspaceId, rowMap.yessonId, rowTitle, new Y.Doc());
        stats.rows_imported += 1;
      }
      stats.databases_imported += 1;
    }

    stats.percent = 65;
    await updateJob('pass2_links', 'running');

    // Helper to build a RichMarkdownContext scoped to a directory
    const makeMarkdownContext = (dirPath: string, onFileUsed: () => void): RichMarkdownContext => {
      const resolveImage = (rawSrc: string) => {
        const cleaned = safeDecodeURIComponent(rawSrc.trim()).split('#')[0]!.split('?')[0]!;
        if (/^https?:\/\//i.test(cleaned)) return null;
        const joined =
          dirPath === '.'
            ? normalizeRelPath(cleaned)
            : normalizeRelPath(path.posix.join(dirPath, cleaned));
        const direct =
          assetByPath.get(joined) ??
          assetByPath.get(normalizeRelPath(cleaned)) ??
          assetByBasename.get(path.posix.basename(cleaned).toLowerCase()) ??
          assetByStrippedName.get(path.posix.basename(cleaned).toLowerCase());
        if (direct) {
          onFileUsed();
          return direct;
        }
        return null;
      };

      const resolveWikilink = (rawTarget: string) => {
        const withoutAnchor = rawTarget.split('#')[0]!.trim();
        if (!withoutAnchor) return null;
        const lower = withoutAnchor.toLowerCase();
        const directOldId = entityByOldYessonId.get(lower);
        if (directOldId) return directOldId;

        const norm = normalizeRelPath(withoutAnchor).toLowerCase();
        const joined =
          dirPath === '.'
            ? norm
            : normalizeRelPath(path.posix.join(dirPath, withoutAnchor)).toLowerCase();

        return (
          pageByPath.get(joined) ??
          pageByPath.get(norm) ??
          pageByStem.get(path.posix.basename(norm, '.md')) ??
          pageByTitle.get(lower) ??
          null
        );
      };

      const resolveInternalLink = (rawHref: string) => {
        if (/^https?:\/\//i.test(rawHref) || rawHref.startsWith('mailto:')) return null;
        const decoded = safeDecodeURIComponent(rawHref.trim()).split('#')[0]!;
        const pageHrefMatch = /^\/pages\/([0-9a-f-]{36})$/i.exec(decoded);
        if (pageHrefMatch && pageHrefMatch[1]) {
          return entityByOldYessonId.get(pageHrefMatch[1].toLowerCase()) ?? null;
        }
        const joined =
          dirPath === '.'
            ? normalizeRelPath(decoded).toLowerCase()
            : normalizeRelPath(path.posix.join(dirPath, decoded)).toLowerCase();
        const norm = normalizeRelPath(decoded).toLowerCase();
        return (
          pageByPath.get(joined) ??
          pageByPath.get(norm) ??
          pageByStem.get(path.posix.basename(norm, '.md')) ??
          null
        );
      };

      return {
        resolveImage,
        resolveWikilink,
        resolveInternalLink,
        remapCollectionId: (oldId) => oldCollectionToNew.get(oldId.toLowerCase()) ?? null,
        remapPageId: (oldId) => entityByOldYessonId.get(oldId.toLowerCase())?.yessonId ?? null,
        remapBlobUrl: (rawSrc) => {
          const found = resolveImage(rawSrc);
          return found ? { url: found.url, blobId: found.blobId } : null;
        },
      };
    };

    // 4. Pass 2A: Build & persist Yjs bodies for all regular pages and database rows
    for (const [relPath, info] of parsedPageBodies.entries()) {
      let filesUsed = 0;
      const built = buildRichYDocFromMarkdown(
        info.body,
        makeMarkdownContext(info.dirPath, () => {
          filesUsed += 1;
        }),
      );
      await service.saveYjsDocAndProjections(workspaceId, info.yessonId, info.title, built.ydoc);
      stats.blocks_imported += built.blocksCount;
      stats.links_resolved += built.linksResolved;
      pageSummaries.push({
        external_id: relPath,
        yesson_id: info.yessonId,
        title: info.title,
        kind: 'page',
        blocks_imported: built.blocksCount,
        files_rehosted: filesUsed,
        comments_imported: 0,
        skipped_ai_blocks: 0,
        warnings_count: 0,
      });
    }

    for (const rowInfo of parsedRowBodies) {
      let filesUsed = 0;
      const built = buildRichYDocFromMarkdown(
        rowInfo.body,
        makeMarkdownContext(rowInfo.dirPath, () => {
          filesUsed += 1;
        }),
      );
      await service.saveYjsDocAndProjections(
        workspaceId,
        rowInfo.yessonId,
        rowInfo.title,
        built.ydoc,
      );
      stats.blocks_imported += built.blocksCount;
      stats.links_resolved += built.linksResolved;
      pageSummaries.push({
        external_id: rowInfo.relPath,
        yesson_id: rowInfo.yessonId,
        title: rowInfo.title,
        kind: 'row',
        blocks_imported: built.blocksCount,
        files_rehosted: filesUsed,
        comments_imported: 0,
        skipped_ai_blocks: 0,
        warnings_count: 0,
      });
    }

    // 5. Pass 2B: Wire database relations (configs + relation_edge + block.properties + link edges)
    stats.percent = 85;
    await updateJob('pass2_relations', 'running');

    for (const relProp of pendingRelationProps) {
      const targetColId = relProp.oldTargetCollectionId
        ? oldCollectionToNew.get(relProp.oldTargetCollectionId.toLowerCase())
        : undefined;
      const syncedPropId = relProp.oldSyncedPropertyId
        ? oldPropertyToNew.get(relProp.oldSyncedPropertyId.toLowerCase())
        : undefined;

      const updatedConfig: Record<string, unknown> = {
        type: relProp.relationType,
        ...(targetColId ? { target_collection_id: targetColId } : {}),
        ...(syncedPropId ? { synced_property_id: syncedPropId } : {}),
      };

      await service.db
        .updateTable('property_def')
        .set({ config: JSON.stringify(updatedConfig) })
        .where('id', '=', relProp.propertyId)
        .execute();
    }

    for (const pending of pendingRowRelations) {
      const targets = extractWikilinkTargets(pending.rawValue);
      const resolvedTargetIds: string[] = [];

      for (const rawTarget of targets) {
        const lower = rawTarget.toLowerCase();
        const found =
          entityByOldYessonId.get(lower) ??
          pageByPath.get(normalizeRelPath(rawTarget).toLowerCase()) ??
          pageByStem.get(path.posix.basename(normalizeRelPath(rawTarget), '.md').toLowerCase()) ??
          pageByTitle.get(lower);

        if (found && !resolvedTargetIds.includes(found.yessonId)) {
          resolvedTargetIds.push(found.yessonId);

          await service.db
            .insertInto('relation_edge')
            .values({
              workspace_id: workspaceId,
              property_id: pending.propertyId,
              source_row_id: pending.sourceRowId,
              target_row_id: found.yessonId,
            })
            .onConflict((oc) =>
              oc
                .columns(['workspace_id', 'property_id', 'source_row_id', 'target_row_id'])
                .doNothing(),
            )
            .execute();

          await service.db
            .insertInto('link')
            .values({
              id: createUuidV7(),
              workspace_id: workspaceId,
              source_block_id: pending.sourceRowId,
              source_inner_block_id: null,
              target_block_id: found.yessonId,
              kind: 'relation',
            })
            .onConflict((oc) => oc.doNothing())
            .execute();

          stats.relations_resolved += 1;
        }
      }

      if (resolvedTargetIds.length > 0) {
        const existingRow = await service.db
          .selectFrom('block')
          .select(['properties'])
          .where('id', '=', pending.sourceRowId)
          .executeTakeFirst();
        const currentProps =
          existingRow && typeof existingRow.properties === 'object' && existingRow.properties
            ? { ...(existingRow.properties as Record<string, unknown>) }
            : {};
        currentProps[pending.propertyId] = resolvedTargetIds;

        await service.db
          .updateTable('block')
          .set({ properties: JSON.stringify(currentProps), updated_at: new Date() })
          .where('id', '=', pending.sourceRowId)
          .execute();
      }
    }

    stats.percent = 100;
    const report: ParityReport = {
      job_id: jobId,
      workspace_id: workspaceId,
      source: 'markdown_vault',
      generated_at: new Date().toISOString(),
      summary: { ...stats },
      pages: pageSummaries,
      formula_checks: [],
      skipped_ai_blocks: [],
      warnings,
    };

    await updateJob('done', 'completed', report, null);
    return await service.getImportJob(workspaceId, jobId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateJob('discover', 'failed', null, message);
    throw err;
  }
}
