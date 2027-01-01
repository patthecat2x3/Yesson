import path from 'node:path';
import { Readable } from 'node:stream';
import {
  type ImportJob,
  type ImportProgressStats,
  type ParityReport,
  createEmptyImportStats,
  createUuidV7,
  generateSortKeyBetween,
} from '@yesson/contracts';
import * as Y from 'yjs';
import type { PortabilityImportService } from './notion-importer.js';
import { safeHref } from './yjs-html-renderer.js';

const MAX_HTML_NESTING_DEPTH = 64;
const SAFE_DATA_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

interface HtmlNode {
  kind: 'element' | 'text';
  tag?: string;
  attrs?: Record<string, string>;
  children?: HtmlNode[];
  text?: string;
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const SKIP_CONTENT_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&amp;/gi, '&');
}

function parseAttributes(rawAttrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null = attrRe.exec(rawAttrStr);
  while (match !== null) {
    const key = match[1]?.toLowerCase();
    if (key) {
      const val = match[2] ?? match[3] ?? match[4] ?? '';
      attrs[key] = decodeHtmlEntities(val);
    }
    match = attrRe.exec(rawAttrStr);
  }
  return attrs;
}

function stripHtmlCommentsAndDoctype(input: string): string {
  let out = '';
  let i = 0;
  const len = input.length;
  while (i < len) {
    if (input.startsWith('<!--', i)) {
      const end = input.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (input[i] === '<' && input.slice(i, i + 9).toLowerCase() === '<!doctype') {
      const end = input.indexOf('>', i + 9);
      i = end === -1 ? len : end + 1;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}

/**
 * Lightweight, zero-dependency HTML5 tree parser for standalone HTML imports.
 */
export function parseHtmlTree(html: string): HtmlNode {
  const cleaned = stripHtmlCommentsAndDoctype(html);

  const root: HtmlNode = { kind: 'element', tag: 'document', attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];

  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let skipTag: string | null = null;
  let match: RegExpExecArray | null = tokenRe.exec(cleaned);

  while (match !== null) {
    const isClose = match[1] === '/';
    const tag = (match[2] ?? '').toLowerCase();
    const rawAttrs = match[3] ?? '';
    const isSelfClosing = match[4] === '/' || VOID_TAGS.has(tag);

    if (skipTag) {
      if (isClose && tag === skipTag) {
        skipTag = null;
      }
      lastIndex = match.index + match[0].length;
      match = tokenRe.exec(cleaned);
      continue;
    }

    if (match.index > lastIndex) {
      const rawText = cleaned.slice(lastIndex, match.index);
      const parent = stack[stack.length - 1]!;
      parent.children!.push({ kind: 'text', text: decodeHtmlEntities(rawText) });
    }

    if (!isClose && SKIP_CONTENT_TAGS.has(tag)) {
      if (!isSelfClosing) {
        skipTag = tag;
      }
      lastIndex = match.index + match[0].length;
      match = tokenRe.exec(cleaned);
      continue;
    }

    if (isClose) {
      for (let idx = stack.length - 1; idx >= 1; idx -= 1) {
        if (stack[idx]!.tag === tag) {
          stack.length = idx;
          break;
        }
      }
    } else {
      const node: HtmlNode = {
        kind: 'element',
        tag,
        attrs: parseAttributes(rawAttrs),
        children: [],
      };
      stack[stack.length - 1]!.children!.push(node);
      // Cap DOM tree nesting depth to prevent stack overflow on pathological HTML (BUG-033)
      if (!isSelfClosing && stack.length < MAX_HTML_NESTING_DEPTH) {
        stack.push(node);
      }
    }

    lastIndex = match.index + match[0].length;
    match = tokenRe.exec(cleaned);
  }

  if (!skipTag && lastIndex < cleaned.length) {
    const rawText = cleaned.slice(lastIndex);
    stack[stack.length - 1]!.children!.push({ kind: 'text', text: decodeHtmlEntities(rawText) });
  }

  return root;
}

function getTextContent(node: HtmlNode, depth = 0): string {
  if (depth > MAX_HTML_NESTING_DEPTH) return '';
  if (node.kind === 'text') return node.text ?? '';
  if (node.tag === 'br') return '\n';
  return (node.children ?? []).map((child) => getTextContent(child, depth + 1)).join('');
}

function findFirstElement(node: HtmlNode, tag: string, depth = 0): HtmlNode | null {
  if (depth > MAX_HTML_NESTING_DEPTH) return null;
  if (node.kind === 'element' && node.tag === tag) return node;
  for (const child of node.children ?? []) {
    const found = findFirstElement(child, tag, depth + 1);
    if (found) return found;
  }
  return null;
}

function normalizeInlineWhitespace(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
}

function appendInlineNodes(
  parentEl: Y.XmlElement,
  nodes: readonly HtmlNode[],
  activeMarks: Record<string, unknown> = {},
  state: { xmlText: Y.XmlText | null } = { xmlText: null },
  depth = 0,
): void {
  if (depth > MAX_HTML_NESTING_DEPTH) {
    return;
  }
  const ensureText = (): Y.XmlText => {
    if (!state.xmlText) {
      state.xmlText = new Y.XmlText();
      parentEl.insert(parentEl.length, [state.xmlText]);
    }
    return state.xmlText;
  };

  for (const node of nodes) {
    if (node.kind === 'text') {
      const normalized = normalizeInlineWhitespace(node.text ?? '');
      if (!normalized) continue;
      const t = ensureText();
      if (Object.keys(activeMarks).length > 0) {
        t.insert(t.length, normalized, activeMarks);
      } else {
        t.insert(t.length, normalized);
      }
      continue;
    }

    const tag = node.tag ?? '';
    if (tag === 'br') {
      const t = ensureText();
      t.insert(t.length, '\n');
      continue;
    }
    if (tag === 'input' && node.attrs?.['type'] === 'checkbox') {
      continue;
    }

    const nextMarks = { ...activeMarks };
    if (tag === 'strong' || tag === 'b') nextMarks['bold'] = {};
    else if (tag === 'em' || tag === 'i') nextMarks['italic'] = {};
    else if (tag === 'u') nextMarks['underline'] = {};
    else if (tag === 's' || tag === 'del' || tag === 'strike') nextMarks['strike'] = {};
    else if (tag === 'code') nextMarks['code'] = {};
    else if (tag === 'mark') nextMarks['highlight'] = { color: 'yellow_background' };
    else if (tag === 'a' && node.attrs?.['href']) {
      const sanitized = safeHref(node.attrs['href']);
      if (sanitized) {
        nextMarks['link'] = { href: sanitized };
      }
    }

    appendInlineNodes(parentEl, node.children ?? [], nextMarks, state, depth + 1);
  }
}

export interface HtmlImportOptions {
  workspaceId: string;
  parentId?: string | null;
  actorId?: string | null;
  filename?: string;
  title?: string;
  html: string;
}

/**
 * Converts a standalone HTML document into a Yjs `Y.Doc` of Yesson blocks,
 * uploading any inline `data:` base64 images into `BlobStore`.
 */
export async function buildYDocFromHtml(
  html: string,
  options: {
    uploadDataUriImage?: (
      data: Buffer,
      mimeType: string,
      filename: string,
    ) => Promise<{ url: string; blobId: string; filename: string }>;
  } = {},
): Promise<{
  title: string | null;
  ydoc: Y.Doc;
  blocksCount: number;
  filesRehosted: number;
}> {
  const tree = parseHtmlTree(html);
  const titleEl = findFirstElement(tree, 'title');
  const h1El = findFirstElement(tree, 'h1');
  const extractedTitle =
    (titleEl ? getTextContent(titleEl).trim() : '') ||
    (h1El ? getTextContent(h1El).trim() : '') ||
    null;

  const bodyEl = findFirstElement(tree, 'body') ?? tree;

  const ydoc = new Y.Doc();
  const fragment = ydoc.getXmlFragment('prosemirror');
  let blocksCount = 0;
  let filesRehosted = 0;
  let imageCounter = 0;

  const convertChildren = async (
    target: Y.XmlFragment | Y.XmlElement,
    nodes: readonly HtmlNode[],
    depth = 0,
  ): Promise<void> => {
    if (depth > MAX_HTML_NESTING_DEPTH) {
      return;
    }
    for (const node of nodes) {
      if (node.kind === 'text') {
        const text = normalizeInlineWhitespace(node.text ?? '').trim();
        if (!text) continue;
        const pEl = new Y.XmlElement('paragraph');
        target.insert(target.length, [pEl]);
        pEl.setAttribute('blockId', createUuidV7());
        const t = new Y.XmlText();
        pEl.insert(0, [t]);
        t.insert(0, text);
        blocksCount += 1;
        continue;
      }

      const tag = node.tag ?? '';
      if (tag === 'head' || tag === 'title' || tag === 'meta' || tag === 'link') {
        continue;
      }

      if (
        tag === 'h1' ||
        tag === 'h2' ||
        tag === 'h3' ||
        tag === 'h4' ||
        tag === 'h5' ||
        tag === 'h6'
      ) {
        const level = Math.min(4, Number(tag.slice(1)));
        const el = new Y.XmlElement('heading');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        el.setAttribute('level', String(level));
        appendInlineNodes(el, node.children ?? []);
        blocksCount += 1;
        continue;
      }

      if (tag === 'p') {
        // If paragraph wraps only an <img>, emit imageBlock directly
        const nonEmpty = (node.children ?? []).filter(
          (c) => c.kind === 'element' || (c.text ?? '').trim().length > 0,
        );
        if (nonEmpty.length === 1 && nonEmpty[0]!.tag === 'img') {
          await convertChildren(target, nonEmpty, depth + 1);
          continue;
        }
        const el = new Y.XmlElement('paragraph');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        appendInlineNodes(el, node.children ?? []);
        blocksCount += 1;
        continue;
      }

      if (tag === 'hr') {
        const el = new Y.XmlElement('horizontalRule');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        blocksCount += 1;
        continue;
      }

      if (tag === 'pre') {
        const codeChild = findFirstElement(node, 'code');
        const classAttr = (codeChild?.attrs?.['class'] ?? node.attrs?.['class'] ?? '').trim();
        const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(classAttr);
        const language = langMatch?.[1] ?? 'plain text';
        const rawCode = getTextContent(codeChild ?? node)
          .replace(/^\n/, '')
          .replace(/\n$/, '');

        const el = new Y.XmlElement('codeBlock');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        el.setAttribute('language', language);
        const t = new Y.XmlText();
        el.insert(0, [t]);
        t.insert(0, rawCode);
        blocksCount += 1;
        continue;
      }

      if (tag === 'blockquote' || tag === 'aside') {
        const isCallout =
          tag === 'aside' ||
          Boolean(node.attrs?.['data-callout']) ||
          (node.attrs?.['class'] ?? '').toLowerCase().includes('callout');

        if (isCallout) {
          const el = new Y.XmlElement('callout');
          target.insert(target.length, [el]);
          el.setAttribute('blockId', createUuidV7());
          el.setAttribute('icon', node.attrs?.['data-icon'] ?? '💡');
          el.setAttribute('color', node.attrs?.['data-color'] ?? 'default');
          const pEl = new Y.XmlElement('paragraph');
          el.insert(el.length, [pEl]);
          appendInlineNodes(pEl, node.children ?? []);
          blocksCount += 1;
        } else {
          const el = new Y.XmlElement('blockquote');
          target.insert(target.length, [el]);
          el.setAttribute('blockId', createUuidV7());
          const pEl = new Y.XmlElement('paragraph');
          el.insert(el.length, [pEl]);
          appendInlineNodes(pEl, node.children ?? []);
          blocksCount += 1;
        }
        continue;
      }

      if (tag === 'details') {
        const summaryNode = findFirstElement(node, 'summary');
        const summary = summaryNode ? getTextContent(summaryNode).trim() : 'Toggle';
        const restChildren = (node.children ?? []).filter((c) => c !== summaryNode);
        const el = new Y.XmlElement('toggle');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        el.setAttribute('summary', summary);
        el.setAttribute('open', node.attrs?.['open'] !== undefined ? 'true' : 'false');
        await convertChildren(el, restChildren, depth + 1);
        blocksCount += 1;
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        const liNodes = (node.children ?? []).filter((c) => c.kind === 'element' && c.tag === 'li');
        const isTaskList =
          tag === 'ul' &&
          liNodes.some((li) => {
            const input = findFirstElement(li, 'input');
            return input?.attrs?.['type'] === 'checkbox';
          });

        const listEl = new Y.XmlElement(
          isTaskList ? 'taskList' : tag === 'ol' ? 'orderedList' : 'bulletList',
        );
        target.insert(target.length, [listEl]);

        for (const li of liNodes) {
          const itemEl = new Y.XmlElement(isTaskList ? 'taskItem' : 'listItem');
          listEl.insert(listEl.length, [itemEl]);
          itemEl.setAttribute('blockId', createUuidV7());
          if (isTaskList) {
            const cb = findFirstElement(li, 'input');
            const isChecked =
              cb?.attrs !== undefined && 'checked' in cb.attrs && cb.attrs['checked'] !== 'false';
            itemEl.setAttribute('checked', isChecked ? 'true' : 'false');
          }

          const inlineChildren: HtmlNode[] = [];
          const nestedLists: HtmlNode[] = [];
          for (const child of li.children ?? []) {
            if (child.kind === 'element' && (child.tag === 'ul' || child.tag === 'ol')) {
              nestedLists.push(child);
            } else {
              inlineChildren.push(child);
            }
          }
          const pEl = new Y.XmlElement('paragraph');
          itemEl.insert(itemEl.length, [pEl]);
          appendInlineNodes(pEl, inlineChildren);
          if (nestedLists.length > 0) {
            await convertChildren(itemEl, nestedLists, depth + 1);
          }
          blocksCount += 1;
        }
        continue;
      }

      if (tag === 'table') {
        const rows: HtmlNode[] = [];
        const collectRows = (n: HtmlNode): void => {
          for (const c of n.children ?? []) {
            if (c.kind === 'element' && c.tag === 'tr') {
              rows.push(c);
            } else if (
              c.kind === 'element' &&
              (c.tag === 'thead' || c.tag === 'tbody' || c.tag === 'tfoot')
            ) {
              collectRows(c);
            }
          }
        };
        collectRows(node);

        if (rows.length > 0) {
          const tableEl = new Y.XmlElement('table');
          target.insert(target.length, [tableEl]);
          tableEl.setAttribute('blockId', createUuidV7());
          tableEl.setAttribute('hasColumnHeader', 'true');
          tableEl.setAttribute('hasRowHeader', 'false');

          for (const trNode of rows) {
            const trEl = new Y.XmlElement('tableRow');
            tableEl.insert(tableEl.length, [trEl]);
            const cells = (trNode.children ?? []).filter(
              (c) => c.kind === 'element' && (c.tag === 'th' || c.tag === 'td'),
            );
            for (const cell of cells) {
              const cellEl = new Y.XmlElement(cell.tag === 'th' ? 'tableHeader' : 'tableCell');
              trEl.insert(trEl.length, [cellEl]);
              const pEl = new Y.XmlElement('paragraph');
              cellEl.insert(cellEl.length, [pEl]);
              appendInlineNodes(pEl, cell.children ?? []);
            }
          }
          blocksCount += 1;
        }
        continue;
      }

      if (tag === 'img') {
        const rawSrc = (node.attrs?.['src'] ?? '').trim();
        const alt = (node.attrs?.['alt'] ?? '').trim();
        let finalSrc: string | null = null;
        let blobId: string | null = null;
        let filename: string | null = null;

        const dataUriMatch = /^data:([^;,]+);base64,(.+)$/i.exec(rawSrc);
        if (dataUriMatch && dataUriMatch[1] && dataUriMatch[2]) {
          const mime = dataUriMatch[1].trim().toLowerCase();
          if (SAFE_DATA_IMAGE_MIME_TYPES.has(mime) && options.uploadDataUriImage) {
            imageCounter += 1;
            const ext = mime.includes('png')
              ? '.png'
              : mime.includes('jpeg') || mime.includes('jpg')
                ? '.jpg'
                : mime.includes('webp')
                  ? '.webp'
                  : mime.includes('gif')
                    ? '.gif'
                    : mime.includes('avif')
                      ? '.avif'
                      : '.bin';
            const buf = Buffer.from(dataUriMatch[2], 'base64');
            const uploaded = await options.uploadDataUriImage(
              buf,
              mime,
              `html-image-${imageCounter}${ext}`,
            );
            finalSrc = uploaded.url;
            blobId = uploaded.blobId;
            filename = uploaded.filename;
            filesRehosted += 1;
          }
          // Reject raw `data:` URIs (including `data:image/svg+xml` / `data:text/html`) when not safely rehosted
        } else {
          finalSrc = safeHref(rawSrc);
        }

        if (!finalSrc) {
          continue;
        }

        const el = new Y.XmlElement('imageBlock');
        target.insert(target.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        el.setAttribute('src', finalSrc);
        if (blobId) el.setAttribute('blobId', blobId);
        if (alt) el.setAttribute('caption', alt);
        if (filename) el.setAttribute('filename', filename);
        blocksCount += 1;
        continue;
      }

      // Container tags: div, section, article, main, header, footer, figure, span, etc.
      const hasBlockChildren = (node.children ?? []).some(
        (c) =>
          c.kind === 'element' &&
          [
            'p',
            'div',
            'section',
            'article',
            'main',
            'header',
            'footer',
            'h1',
            'h2',
            'h3',
            'h4',
            'h5',
            'h6',
            'ul',
            'ol',
            'table',
            'blockquote',
            'aside',
            'pre',
            'hr',
            'details',
            'figure',
            'img',
          ].includes(c.tag ?? ''),
      );

      if (hasBlockChildren) {
        await convertChildren(target, node.children ?? [], depth + 1);
      } else {
        const text = normalizeInlineWhitespace(getTextContent(node)).trim();
        if (text) {
          const pEl = new Y.XmlElement('paragraph');
          target.insert(target.length, [pEl]);
          pEl.setAttribute('blockId', createUuidV7());
          appendInlineNodes(pEl, node.children ?? []);
          blocksCount += 1;
        }
      }
    }
  };

  await convertChildren(fragment, bodyEl.children ?? []);

  return { title: extractedTitle, ydoc, blocksCount, filesRehosted };
}

/**
 * Imports a standalone HTML file into a Yesson page with full `import_job`
 * tracking, `BlobStore` inline image re-hosting, and Yjs projection indexing.
 */
export async function runHtmlImport(
  service: PortabilityImportService,
  options: HtmlImportOptions,
): Promise<ImportJob> {
  const job = await service.createImportJob({
    workspaceId: options.workspaceId,
    source: 'html',
    actorId: options.actorId ?? null,
    includeComments: false,
  });

  const jobId = job.id;
  const workspaceId = options.workspaceId;
  const stats: ImportProgressStats = createEmptyImportStats();

  const updateJob = async (
    phase: string,
    status: 'running' | 'completed' | 'failed',
    parityReport: ParityReport | null = null,
    errorMessage: string | null = null,
  ): Promise<void> => {
    const now = new Date();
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
    stats.discovered_pages = 1;
    stats.percent = 20;
    await updateJob('pass1_blocks', 'running');

    const built = await buildYDocFromHtml(options.html, {
      uploadDataUriImage: async (data, mimeType, filename) => {
        const blob = await service.blobService.uploadStream({
          workspaceId,
          originalFilename: filename,
          mimeType,
          createdBy: options.actorId ?? null,
          stream: Readable.from([data]),
        });
        return {
          url: `/internal/blobs/${blob.id}`,
          blobId: blob.id,
          filename,
        };
      },
    });

    const fallbackTitle = options.filename
      ? path.basename(options.filename, path.extname(options.filename))
      : 'Imported HTML';
    const pageTitle = options.title?.trim() || built.title || fallbackTitle;
    const pageId = createUuidV7();

    await service.db
      .insertInto('block')
      .values({
        id: pageId,
        workspace_id: workspaceId,
        teamspace_id: null,
        parent_id: options.parentId ?? null,
        type: 'page',
        title: pageTitle,
        icon_cover: JSON.stringify({}),
        page_settings: JSON.stringify({}),
        properties: JSON.stringify({}),
        sort_key: generateSortKeyBetween(null, null),
        is_locked: false,
        restrict_access: false,
        created_by: options.actorId ?? null,
        updated_by: options.actorId ?? null,
      })
      .execute();

    await service.saveYjsDocAndProjections(workspaceId, pageId, pageTitle, built.ydoc);

    stats.pages_imported = 1;
    stats.blocks_imported = built.blocksCount;
    stats.files_rehosted = built.filesRehosted;
    stats.percent = 100;

    const report: ParityReport = {
      job_id: jobId,
      workspace_id: workspaceId,
      source: 'html',
      generated_at: new Date().toISOString(),
      summary: { ...stats },
      pages: [
        {
          external_id: options.filename ?? 'imported.html',
          yesson_id: pageId,
          title: pageTitle,
          kind: 'page',
          blocks_imported: built.blocksCount,
          files_rehosted: built.filesRehosted,
          comments_imported: 0,
          skipped_ai_blocks: 0,
          warnings_count: 0,
        },
      ],
      formula_checks: [],
      skipped_ai_blocks: [],
      warnings: [],
    };

    await updateJob('done', 'completed', report, null);
    return await service.getImportJob(workspaceId, jobId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateJob('pass1_blocks', 'failed', null, message);
    throw err;
  }
}
