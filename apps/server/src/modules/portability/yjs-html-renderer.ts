import { isUuidV7 } from '@yesson/contracts';
import type { BlobStore } from '@yesson/storage';
import type { Kysely } from 'kysely';
import * as Y from 'yjs';
import type { BlockRow, Database } from '../../db/types.js';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Reject control chars (including CR/LF/NUL) and protocol-relative URLs (`//...` or `/\...`) (BUG-033)
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('#')
  ) {
    return trimmed;
  }
  return null;
}

const SAFE_INLINE_COVER_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;

function safeCoverSrc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SAFE_INLINE_COVER_DATA_URI_RE.test(trimmed)) {
    return trimmed;
  }
  return safeHref(trimmed);
}

const WINDOWS_RESERVED_SEGMENT = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * Sanitizes a single path segment for ZIP archives and filenames across Windows & POSIX.
 * Strips path traversal tokens, control chars, forbidden chars, and Windows reserved device names.
 */
export function sanitizeExportSegment(raw: string, fallback = 'Untitled'): string {
  const withoutControls = Array.from(raw, (ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch)).join('');
  const cleaned = withoutControls
    .replace(/\.\./g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
  const base = cleaned.slice(0, 120) || fallback;
  return WINDOWS_RESERVED_SEGMENT.test(base) ? `${base}_` : base;
}

/**
 * Sanitizes a relative POSIX ZIP entry path so it never starts with `/`, never contains `..`,
 * and every segment is safe on Windows and POSIX filesystems.
 */
export function sanitizeZipEntryPath(rawPath: string): string {
  const rawSegments = rawPath.replace(/\\/g, '/').split('/');
  const safeSegments: string[] = [];
  for (const seg of rawSegments) {
    const trimmed = seg.trim();
    if (!trimmed || trimmed === '.' || trimmed === '..') continue;
    const extIdx = trimmed.lastIndexOf('.');
    if (extIdx > 0 && extIdx < trimmed.length - 1) {
      const stem = sanitizeExportSegment(trimmed.slice(0, extIdx), 'file');
      const ext = trimmed
        .slice(extIdx + 1)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 16);
      safeSegments.push(ext ? `${stem}.${ext}` : stem);
    } else {
      safeSegments.push(sanitizeExportSegment(trimmed, 'item'));
    }
  }
  return safeSegments.length > 0 ? safeSegments.join('/') : 'Untitled';
}

export interface HtmlRenderOptions {
  /** Resolves an internal page reference (`/pages/<id>`, mention, or linkToPage). Return null to redact/strip link. */
  resolvePageLink?: (
    targetBlockId: string,
    label: string,
  ) => { href: string; label?: string } | null;
  /** When true, out-of-subtree internal page links are redacted to generic text so unpublished titles never leak. */
  redactUnpublishedLinks?: boolean;
  /** Resolves a blob asset reference to a relative path or inline `data:` URI. */
  resolveBlobSrc?: (blobId: string, originalSrc: string) => string | null;
  /** Resolves an embedded inline/linked database (`collectionId`) to a read-only HTML table snapshot. */
  resolveDatabaseHtml?: (collectionId: string) => string | null;
}

export interface SnapshotPropertyColumn {
  id: string;
  name: string;
  type: string;
  config?: Record<string, unknown>;
}

export interface SnapshotDatabaseRow {
  id: string;
  title: string;
  properties: Record<string, unknown>;
}

function formatSnapshotCellValue(prop: SnapshotPropertyColumn, row: SnapshotDatabaseRow): string {
  if (prop.type === 'title') {
    return row.title || 'Untitled';
  }
  const raw = row.properties[prop.id];
  if (raw === null || raw === undefined || raw === '') return '';
  if (prop.type === 'checkbox') {
    return raw === true ? '✓' : '';
  }
  if (prop.type === 'select' || prop.type === 'status') {
    const opts = Array.isArray(prop.config?.['options'])
      ? (prop.config?.['options'] as Array<{ id?: string; name?: string }>)
      : [];
    const str = String(raw);
    const match = opts.find((o) => o.id === str || o.name === str);
    return match?.name ?? str;
  }
  if (prop.type === 'multi_select') {
    const opts = Array.isArray(prop.config?.['options'])
      ? (prop.config?.['options'] as Array<{ id?: string; name?: string }>)
      : [];
    const arr = Array.isArray(raw) ? raw : [raw];
    return arr
      .map((item) => {
        const s = String(item);
        const match = opts.find((o) => o.id === s || o.name === s);
        return match?.name ?? s;
      })
      .filter((s) => s.length > 0)
      .join(', ');
  }
  if (prop.type === 'date' && typeof raw === 'object') {
    const d = raw as { start?: string; end?: string | null };
    if (d.start && d.end) return `${d.start} → ${d.end}`;
    return d.start ?? '';
  }
  if (Array.isArray(raw)) {
    return raw
      .map((v) =>
        typeof v === 'object' && v !== null && 'name' in v
          ? String((v as { name?: unknown }).name ?? '')
          : String(v),
      )
      .filter((s) => s.length > 0)
      .join(', ');
  }
  if (typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (typeof rec['name'] === 'string') return rec['name'];
    if (typeof rec['title'] === 'string') return rec['title'];
    if (typeof rec['value'] === 'string' || typeof rec['value'] === 'number') {
      return String(rec['value']);
    }
    return JSON.stringify(raw);
  }
  return String(raw);
}

/**
 * Renders a read-only, XSS-escaped HTML table snapshot for a published database
 * (full-page database or embedded inline/linked database block).
 */
export function renderCollectionSnapshotHtml(input: {
  title: string;
  properties: readonly SnapshotPropertyColumn[];
  rows: readonly SnapshotDatabaseRow[];
}): string {
  const columns =
    input.properties.length > 0
      ? input.properties
      : [{ id: '__title', name: 'Name', type: 'title' }];
  const headerCells = columns.map((col) => `<th>${escapeHtml(col.name)}</th>`).join('');
  const bodyRows =
    input.rows.length > 0
      ? input.rows
          .map((row) => {
            const cells = columns
              .map((col) => `<td>${escapeHtml(formatSnapshotCellValue(col, row))}</td>`)
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('')
      : `<tr><td colspan="${columns.length}" style="color:#787774;font-style:italic;">No rows yet</td></tr>`;
  const heading = input.title.trim()
    ? `<h2 class="yesson-public-db-title" style="font-size:1.05rem;font-weight:600;margin:0 0 8px;">${escapeHtml(input.title)}</h2>`
    : '';
  return `<section class="yesson-public-db" data-collection-title="${escapeHtml(input.title)}" style="margin:14px 0;overflow-x:auto;">${heading}<table class="yesson-table" style="width:100%;border-collapse:collapse;"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></section>`;
}

/**
 * Scans a Yjs ProseMirror XML fragment and returns all distinct valid UUIDv7
 * `collectionId` attributes referenced by `inlineDatabase` or `linkedDatabase` blocks.
 */
export function collectEmbeddedCollectionIdsFromYDoc(ydoc: Y.Doc): string[] {
  const ids = new Set<string>();
  const walk = (node: Y.XmlElement | Y.XmlFragment) => {
    for (let i = 0; i < node.length; i += 1) {
      const child = node.get(i);
      if (!(child instanceof Y.XmlElement)) continue;
      if (child.nodeName === 'inlineDatabase' || child.nodeName === 'linkedDatabase') {
        const raw = child.getAttribute('collectionId');
        if (typeof raw === 'string' && isUuidV7(raw)) {
          ids.add(raw);
        }
      }
      walk(child);
    }
  };
  const pmFragment = ydoc.getXmlFragment('prosemirror');
  walk(pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default'));
  return Array.from(ids);
}

export interface PrintDocumentOptions {
  title: string;
  icon?: string | null;
  coverSrc?: string | null;
  bodyHtml: string;
  font?: 'sans' | 'serif' | 'mono';
  fullWidth?: boolean;
  smallText?: boolean;
  pdfPageFormat?: 'A4' | 'Letter';
  robotsMeta?: 'index, follow' | 'noindex, nofollow';
  extraHeaderHtml?: string;
  footerHtml?: string;
}

function renderXmlTextHtml(xmlText: Y.XmlText, opts: HtmlRenderOptions): string {
  const delta = xmlText.toDelta() as Array<{
    insert?: unknown;
    attributes?: Record<string, unknown>;
  }>;
  let out = '';
  for (const op of delta) {
    if (typeof op.insert !== 'string') continue;
    let html = escapeHtml(op.insert);
    const attrs = op.attributes ?? {};

    if (attrs['code']) html = `<code>${html}</code>`;
    if (attrs['bold']) html = `<strong>${html}</strong>`;
    if (attrs['italic']) html = `<em>${html}</em>`;
    if (attrs['underline']) html = `<u>${html}</u>`;
    if (attrs['strike']) html = `<s>${html}</s>`;
    if (attrs['highlight']) html = `<mark>${html}</mark>`;

    const linkAttr = attrs['link'];
    if (linkAttr && typeof linkAttr === 'object') {
      const href = String((linkAttr as Record<string, unknown>)['href'] ?? '');
      const pageMatch = /^\/pages\/([0-9a-f-]{36})$/i.exec(href);
      if (pageMatch && pageMatch[1]) {
        const resolved = opts.resolvePageLink?.(pageMatch[1].toLowerCase(), op.insert) ?? null;
        if (resolved) {
          const linkText = resolved.label ? escapeHtml(resolved.label) : html;
          html = `<a href="${escapeHtml(resolved.href)}" class="yesson-page-link">${linkText}</a>`;
        } else if (opts.redactUnpublishedLinks) {
          html = `<span class="yesson-redacted-link">Private page</span>`;
        }
      } else {
        const safe = safeHref(href);
        if (safe) {
          html = `<a href="${escapeHtml(safe)}" rel="noopener noreferrer">${html}</a>`;
        }
      }
    }

    out += html;
  }
  return out;
}

function renderInlineChildrenHtml(el: Y.XmlElement, opts: HtmlRenderOptions): string {
  let out = '';
  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlText) {
      out += renderXmlTextHtml(child, opts);
    } else if (child instanceof Y.XmlElement) {
      const attrs = child.getAttributes() as Record<string, unknown>;
      if (child.nodeName === 'mention') {
        const kind = String(attrs['kind'] ?? 'page');
        const targetId = String(attrs['targetId'] ?? '');
        const label = String(attrs['label'] ?? '');
        if (kind === 'page' && targetId) {
          const resolved = opts.resolvePageLink?.(targetId.toLowerCase(), label) ?? null;
          if (resolved) {
            out += `<a href="${escapeHtml(resolved.href)}" class="yesson-mention-page">${escapeHtml(resolved.label ?? (label || 'Page'))}</a>`;
          } else if (opts.redactUnpublishedLinks) {
            out += `<span class="yesson-redacted-link">Private page</span>`;
          } else {
            out += `<span class="yesson-mention">${escapeHtml(label || 'Untitled')}</span>`;
          }
        } else {
          out += `<span class="yesson-mention">@${escapeHtml(label || targetId)}</span>`;
        }
      } else if (child.nodeName === 'inlineEquation') {
        const expr = String(attrs['expression'] ?? attrs['latex'] ?? '');
        out += `<code class="yesson-equation-inline">${escapeHtml(expr)}</code>`;
      } else if (child.nodeName === 'hardBreak') {
        out += '<br />';
      } else {
        out += renderInlineChildrenHtml(child, opts);
      }
    }
  }
  return out;
}

function renderXmlBlockHtml(el: Y.XmlElement, opts: HtmlRenderOptions): string {
  const attrs = el.getAttributes() as Record<string, unknown>;

  switch (el.nodeName) {
    case 'paragraph': {
      const inner = renderInlineChildrenHtml(el, opts);
      return inner ? `<p>${inner}</p>` : '<p class="yesson-empty-p"></p>';
    }

    case 'heading': {
      const level = Math.min(4, Math.max(1, Number(attrs['level'] ?? 1)));
      const inner = renderInlineChildrenHtml(el, opts);
      return `<h${level}>${inner}</h${level}>`;
    }

    case 'bulletList': {
      const items: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const li = el.get(i);
        if (li instanceof Y.XmlElement) {
          const parts: string[] = [];
          for (let j = 0; j < li.length; j += 1) {
            const sub = li.get(j);
            if (sub instanceof Y.XmlElement) {
              parts.push(
                sub.nodeName === 'paragraph'
                  ? renderInlineChildrenHtml(sub, opts)
                  : renderXmlBlockHtml(sub, opts),
              );
            } else if (sub instanceof Y.XmlText) {
              parts.push(renderXmlTextHtml(sub, opts));
            }
          }
          items.push(`<li>${parts.join('')}</li>`);
        }
      }
      return `<ul>${items.join('')}</ul>`;
    }

    case 'orderedList': {
      const start = Number(attrs['start'] ?? 1);
      const startAttr = start !== 1 ? ` start="${start}"` : '';
      const items: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const li = el.get(i);
        if (li instanceof Y.XmlElement) {
          const parts: string[] = [];
          for (let j = 0; j < li.length; j += 1) {
            const sub = li.get(j);
            if (sub instanceof Y.XmlElement) {
              parts.push(
                sub.nodeName === 'paragraph'
                  ? renderInlineChildrenHtml(sub, opts)
                  : renderXmlBlockHtml(sub, opts),
              );
            } else if (sub instanceof Y.XmlText) {
              parts.push(renderXmlTextHtml(sub, opts));
            }
          }
          items.push(`<li>${parts.join('')}</li>`);
        }
      }
      return `<ol${startAttr}>${items.join('')}</ol>`;
    }

    case 'taskList': {
      const items: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const ti = el.get(i);
        if (ti instanceof Y.XmlElement) {
          const tiAttrs = ti.getAttributes() as Record<string, unknown>;
          const checked = tiAttrs['checked'] === true || tiAttrs['checked'] === 'true';
          const parts: string[] = [];
          for (let j = 0; j < ti.length; j += 1) {
            const sub = ti.get(j);
            if (sub instanceof Y.XmlElement) {
              parts.push(renderInlineChildrenHtml(sub, opts));
            } else if (sub instanceof Y.XmlText) {
              parts.push(renderXmlTextHtml(sub, opts));
            }
          }
          items.push(
            `<li class="yesson-task-item${checked ? ' checked' : ''}"><span class="yesson-checkbox">${checked ? '☑' : '☐'}</span><span>${parts.join('')}</span></li>`,
          );
        }
      }
      return `<ul class="yesson-task-list">${items.join('')}</ul>`;
    }

    case 'blockquote': {
      const inner: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          inner.push(renderXmlBlockHtml(child, opts));
        }
      }
      return `<blockquote>${inner.join('')}</blockquote>`;
    }

    case 'callout': {
      const icon = escapeHtml(String(attrs['icon'] ?? '💡'));
      const inner: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          inner.push(renderXmlBlockHtml(child, opts));
        }
      }
      return `<aside class="yesson-callout"><span class="yesson-callout-icon">${icon}</span><div class="yesson-callout-body">${inner.join('')}</div></aside>`;
    }

    case 'codeBlock': {
      const lang = escapeHtml(String(attrs['language'] ?? ''));
      let code = '';
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlText) code += child.toString();
      }
      return `<pre class="yesson-code"><code${lang ? ` data-language="${lang}"` : ''}>${escapeHtml(code)}</code></pre>`;
    }

    case 'blockEquation': {
      const expr = String(attrs['expression'] ?? attrs['latex'] ?? '');
      return `<div class="yesson-equation-block"><code>${escapeHtml(expr)}</code></div>`;
    }

    case 'horizontalRule':
      return '<hr />';

    case 'toggle': {
      const summary = escapeHtml(String(attrs['summary'] ?? 'Toggle'));
      const openAttr = attrs['open'] === true || attrs['open'] === 'true' ? ' open' : '';
      const inner: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          inner.push(renderXmlBlockHtml(child, opts));
        }
      }
      return `<details class="yesson-toggle"${openAttr}><summary>${summary}</summary><div class="yesson-toggle-body">${inner.join('')}</div></details>`;
    }

    case 'table':
    case 'simpleTable': {
      const rowsHtml: string[] = [];
      for (let r = 0; r < el.length; r += 1) {
        const tr = el.get(r);
        if (!(tr instanceof Y.XmlElement)) continue;
        const cells: string[] = [];
        for (let c = 0; c < tr.length; c += 1) {
          const cell = tr.get(c);
          if (!(cell instanceof Y.XmlElement)) continue;
          const tag = cell.nodeName === 'tableHeader' || r === 0 ? 'th' : 'td';
          cells.push(`<${tag}>${renderInlineChildrenHtml(cell, opts)}</${tag}>`);
        }
        rowsHtml.push(`<tr>${cells.join('')}</tr>`);
      }
      return rowsHtml.length > 0
        ? `<table class="yesson-table"><tbody>${rowsHtml.join('')}</tbody></table>`
        : '';
    }

    case 'imageBlock': {
      const caption = String(attrs['caption'] ?? '');
      const rawSrc = String(attrs['src'] ?? '');
      const blobId =
        typeof attrs['blobId'] === 'string' && isUuidV7(attrs['blobId'])
          ? attrs['blobId']
          : (/^\/internal\/blobs\/([0-9a-f-]{36})$/i.exec(rawSrc)?.[1] ?? null);
      const resolvedSrc = blobId
        ? (opts.resolveBlobSrc?.(blobId, rawSrc) ?? null)
        : safeHref(rawSrc);
      if (!resolvedSrc) {
        return caption
          ? `<figure class="yesson-figure"><figcaption>${escapeHtml(caption)}</figcaption></figure>`
          : '';
      }
      const capHtml = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
      return `<figure class="yesson-figure"><img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(caption)}" />${capHtml}</figure>`;
    }

    case 'bookmarkBlock': {
      const url = safeHref(String(attrs['url'] ?? ''));
      const title = escapeHtml(String(attrs['title'] ?? attrs['url'] ?? 'Bookmark'));
      const desc = attrs['description']
        ? `<p class="yesson-bookmark-desc">${escapeHtml(String(attrs['description']))}</p>`
        : '';
      if (!url) return `<div class="yesson-bookmark"><strong>${title}</strong>${desc}</div>`;
      return `<a class="yesson-bookmark" href="${escapeHtml(url)}" rel="noopener noreferrer"><strong>${title}</strong>${desc}</a>`;
    }

    case 'linkToPage': {
      const targetId = String(attrs['targetPageId'] ?? '');
      const title = String(attrs['title'] ?? 'Untitled');
      const resolved = targetId
        ? (opts.resolvePageLink?.(targetId.toLowerCase(), title) ?? null)
        : null;
      if (resolved) {
        return `<p class="yesson-link-to-page"><a href="${escapeHtml(resolved.href)}">📄 ${escapeHtml(resolved.label ?? title)}</a></p>`;
      }
      if (opts.redactUnpublishedLinks) {
        return `<p class="yesson-link-to-page"><span class="yesson-redacted-link">🔒 Private page</span></p>`;
      }
      return `<p class="yesson-link-to-page"><span>📄 ${escapeHtml(title)}</span></p>`;
    }

    case 'inlineDatabase':
    case 'linkedDatabase': {
      const collectionId = String(attrs['collectionId'] ?? '').trim();
      if (collectionId && opts.resolveDatabaseHtml) {
        const rendered = opts.resolveDatabaseHtml(collectionId);
        if (rendered) return rendered;
      }
      const fallbackTitle = String(attrs['title'] ?? 'Database');
      return `<section class="yesson-public-db"><p class="yesson-public-db-fallback">📊 ${escapeHtml(fallbackTitle)}</p></section>`;
    }

    default: {
      const children: string[] = [];
      for (let i = 0; i < el.length; i += 1) {
        const child = el.get(i);
        if (child instanceof Y.XmlElement) {
          children.push(renderXmlBlockHtml(child, opts));
        } else if (child instanceof Y.XmlText) {
          children.push(renderXmlTextHtml(child, opts));
        }
      }
      return children.length > 0 ? `<div class="yesson-block">${children.join('')}</div>` : '';
    }
  }
}

export function renderYDocToHtmlBody(ydoc: Y.Doc, opts: HtmlRenderOptions = {}): string {
  const pmFragment = ydoc.getXmlFragment('prosemirror');
  const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');
  const parts: string[] = [];
  for (let i = 0; i < fragment.length; i += 1) {
    const child = fragment.get(i);
    if (child instanceof Y.XmlElement) {
      const html = renderXmlBlockHtml(child, opts);
      if (html) parts.push(html);
    }
  }
  return parts.join('\n');
}

export async function loadHydratedYDoc(
  db: Kysely<Database>,
  workspaceId: string,
  blockId: string,
): Promise<Y.Doc> {
  const ydoc = new Y.Doc();
  const snapshotRow = await db
    .selectFrom('yjs_doc')
    .select('snapshot')
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', blockId)
    .executeTakeFirst();

  if (snapshotRow?.snapshot && snapshotRow.snapshot.length > 0) {
    Y.applyUpdate(ydoc, new Uint8Array(snapshotRow.snapshot));
  }

  const updates = await db
    .selectFrom('yjs_update')
    .select('update_blob')
    .where('workspace_id', '=', workspaceId)
    .where('block_id', '=', blockId)
    .where('compacted', '=', false)
    .orderBy('id', 'asc')
    .execute();

  for (const row of updates) {
    if (row.update_blob && row.update_blob.length > 0) {
      Y.applyUpdate(ydoc, new Uint8Array(row.update_blob));
    }
  }

  return ydoc;
}

export async function readBlobToBuffer(
  blobStore: BlobStore,
  storageKey: string,
): Promise<Buffer | null> {
  try {
    const stream = await blobStore.get(storageKey);
    const reader = stream.getReader();
    const chunks: Buffer[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

export function extractBlockIconAndCover(block: BlockRow): {
  icon: string | null;
  coverSrc: string | null;
  font: 'sans' | 'serif' | 'mono';
  fullWidth: boolean;
  smallText: boolean;
} {
  const iconCover =
    block.icon_cover && typeof block.icon_cover === 'object'
      ? (block.icon_cover as Record<string, unknown>)
      : {};
  const settings =
    block.page_settings && typeof block.page_settings === 'object'
      ? (block.page_settings as Record<string, unknown>)
      : {};

  const icon =
    typeof iconCover['icon'] === 'string' && iconCover['icon'].trim() ? iconCover['icon'] : null;
  const coverSrc =
    typeof iconCover['cover'] === 'string' && iconCover['cover'].trim()
      ? iconCover['cover']
      : typeof iconCover['cover_url'] === 'string' && iconCover['cover_url'].trim()
        ? iconCover['cover_url']
        : null;
  const rawFont = settings['font'];
  const font: 'sans' | 'serif' | 'mono' =
    rawFont === 'serif' || rawFont === 'mono' ? rawFont : 'sans';

  return {
    icon,
    coverSrc,
    font,
    fullWidth: settings['full_width'] === true,
    smallText: settings['small_text'] === true,
  };
}

export function renderPrintHtmlDocument(opts: PrintDocumentOptions): string {
  const fontFamily =
    opts.font === 'serif'
      ? 'Georgia, "Times New Roman", serif'
      : opts.font === 'mono'
        ? '"JetBrains Mono", Consolas, monospace'
        : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif';
  const maxWidth = opts.fullWidth ? '100%' : '760px';
  const fontSize = opts.smallText ? '14px' : '15.5px';
  const pageSize = opts.pdfPageFormat ?? 'A4';
  const robotsTag = opts.robotsMeta
    ? `\n  <meta name="robots" content="${escapeHtml(opts.robotsMeta)}" />`
    : '';
  const validatedCoverSrc = safeCoverSrc(opts.coverSrc);
  const coverHtml = validatedCoverSrc
    ? `<div class="yesson-cover"><img src="${escapeHtml(validatedCoverSrc)}" alt="" /></div>`
    : '';
  const iconHtml = opts.icon ? `<div class="yesson-page-icon">${escapeHtml(opts.icon)}</div>` : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />${robotsTag}
  <title>${escapeHtml(opts.title)}</title>
  <style>
    @page { size: ${pageSize}; margin: 18mm 16mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #2f3437;
      font-family: ${fontFamily};
      font-size: ${fontSize};
      line-height: 1.65;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .yesson-cover img {
      width: 100%;
      max-height: 200px;
      object-fit: cover;
      display: block;
    }
    .yesson-doc {
      max-width: ${maxWidth};
      margin: 0 auto;
      padding: 36px 28px 64px;
    }
    .yesson-page-icon {
      font-size: 40px;
      line-height: 1.1;
      margin-bottom: 10px;
    }
    h1.yesson-page-title {
      font-size: 2.1em;
      font-weight: 700;
      line-height: 1.2;
      margin: 0 0 20px;
      color: #1f2326;
      page-break-after: avoid;
    }
    h1, h2, h3, h4 {
      color: #1f2326;
      margin: 1.35em 0 0.45em;
      line-height: 1.3;
      page-break-after: avoid;
    }
    p { margin: 0.45em 0; }
    p.yesson-empty-p { min-height: 0.9em; }
    a { color: #2383e2; text-decoration: underline; text-underline-offset: 2px; }
    code {
      font-family: "JetBrains Mono", Consolas, monospace;
      font-size: 0.88em;
      background: #f3f4f6;
      padding: 0.15em 0.35em;
      border-radius: 4px;
    }
    pre.yesson-code {
      background: #f6f8fa;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      padding: 12px 14px;
      overflow-x: auto;
      page-break-inside: avoid;
    }
    pre.yesson-code code { background: transparent; padding: 0; }
    blockquote {
      margin: 0.8em 0;
      padding: 4px 0 4px 14px;
      border-left: 3px solid #d1d5db;
      color: #4b5563;
    }
    .yesson-callout {
      display: flex;
      gap: 10px;
      padding: 12px 14px;
      margin: 0.9em 0;
      border-radius: 6px;
      background: #f7f6f3;
      border: 1px solid #e7e5e0;
      page-break-inside: avoid;
    }
    .yesson-callout-icon { font-size: 1.2em; flex-shrink: 0; }
    .yesson-task-list { list-style: none; padding-left: 4px; }
    .yesson-task-item { display: flex; gap: 8px; align-items: baseline; margin: 4px 0; }
    .yesson-task-item.checked span:last-child { text-decoration: line-through; color: #6b7280; }
    table.yesson-table {
      width: 100%;
      border-collapse: collapse;
      margin: 1em 0;
      font-size: 0.92em;
      page-break-inside: auto;
    }
    table.yesson-table th, table.yesson-table td {
      border: 1px solid #e5e7eb;
      padding: 6px 10px;
      text-align: left;
      vertical-align: top;
    }
    table.yesson-table th { background: #f7f6f3; font-weight: 600; }
    .yesson-figure { margin: 1em 0; page-break-inside: avoid; }
    .yesson-figure img { max-width: 100%; height: auto; border-radius: 4px; }
    .yesson-figure figcaption { font-size: 0.85em; color: #6b7280; margin-top: 4px; }
    .yesson-redacted-link { color: #9ca3af; font-style: italic; }
    .yesson-bookmark {
      display: block;
      padding: 10px 12px;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      text-decoration: none;
      color: inherit;
      margin: 0.8em 0;
    }
    .yesson-bookmark-desc { font-size: 0.85em; color: #6b7280; margin: 4px 0 0; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.4em 0; }
    .yesson-footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #ececec; font-size: 12px; color: #787774; }
  </style>
</head>
<body>
  ${opts.extraHeaderHtml ?? ''}
  ${coverHtml}
  <main class="yesson-doc">
    ${iconHtml}
    <h1 class="yesson-page-title">${escapeHtml(opts.title)}</h1>
    <article class="yesson-content">
      ${opts.bodyHtml}
    </article>
    ${opts.footerHtml ?? ''}
  </main>
</body>
</html>`;
}
