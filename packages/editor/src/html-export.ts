import type { JSONContent } from '@tiptap/core';
import { HTML_BLOCK_IFRAME_REFERRER, HTML_BLOCK_IFRAME_SANDBOX } from './extensions/html-block.js';
import { renderLatexToHtml } from './extensions/inline-equation.js';

export interface HtmlExportOptions {
  title?: string;
  icon?: { type: 'emoji' | 'lucide' | 'url'; value: string } | null;
  cover?: {
    type: 'color' | 'gradient' | 'gallery' | 'url';
    value: string;
    position?: number;
  } | null;
  font?: 'default' | 'serif' | 'mono';
  smallText?: boolean;
  fullWidth?: boolean;
  theme?: 'light' | 'dark';
  assetMode?: 'linked' | 'bundled';
  /** Optional map of original asset URL -> bundled data URI or relative path. */
  assetMap?: Record<string, string>;
}

export interface ExportedAssetRef {
  originalUrl: string;
  resolvedUrl: string;
  kind: 'image' | 'video' | 'audio' | 'file' | 'pdf' | 'cover' | 'icon';
}

export interface HtmlExportResult {
  html: string;
  assets: ExportedAssetRef[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_RASTER_DATA_IMAGE_RE =
  /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i;

function safeHref(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('//')) {
    return '#';
  }
  if (/^data:/i.test(trimmed)) {
    return SAFE_RASTER_DATA_IMAGE_RE.test(trimmed) ? escapeHtml(trimmed) : '#';
  }
  if (/^(https?:|mailto:|yesson:|\/|\.)/i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '#';
}

const SAFE_CSS_HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_CSS_COLOR_FN_RE = /^(?:rgba?|hsla?)\(\s*[0-9.%\s,/+-]+\)$/i;
const SAFE_CSS_KEYWORD_RE = /^[a-z]{3,20}$/i;
const SAFE_CSS_GRADIENT_RE =
  /^(?:repeating-)?(?:linear|radial|conic)-gradient\(\s*[#a-z0-9.,%\s()/+-]+\)$/i;
const FORBIDDEN_CSS_TOKENS_RE =
  /[;{}\\"'`<>]|url\s*\(|expression\s*\(|var\s*\(|@import|behavior\s*:/i;

export function sanitizeCssBackground(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 512 || FORBIDDEN_CSS_TOKENS_RE.test(trimmed)) {
    return '#f1f1ef';
  }
  if (
    SAFE_CSS_HEX_RE.test(trimmed) ||
    SAFE_CSS_COLOR_FN_RE.test(trimmed) ||
    SAFE_CSS_KEYWORD_RE.test(trimmed) ||
    SAFE_CSS_GRADIENT_RE.test(trimmed)
  ) {
    return escapeHtml(trimmed);
  }
  return '#f1f1ef';
}

function resolveAsset(
  url: string,
  kind: ExportedAssetRef['kind'],
  options: HtmlExportOptions,
  assets: ExportedAssetRef[],
): string {
  if (!url) return '';
  const mapped =
    options.assetMode === 'bundled' && options.assetMap && options.assetMap[url]
      ? options.assetMap[url]!
      : url;
  assets.push({ originalUrl: url, resolvedUrl: mapped, kind });
  return mapped;
}

function renderInlineHtml(nodes: JSONContent[] | undefined): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return '<br />';
      if (node.type === 'inlineEquation') {
        const latex = String(node.attrs?.['latex'] ?? '');
        return `<span class="yesson-inline-eq">${renderLatexToHtml(latex, false)}</span>`;
      }
      if (node.type === 'mention') {
        const kind = escapeHtml(String(node.attrs?.['kind'] ?? 'page'));
        const label = escapeHtml(String(node.attrs?.['label'] ?? ''));
        const prefix =
          kind === 'person' ? '@' : kind === 'reminder' ? '⏰ ' : kind === 'date' ? '📅 ' : '📄 ';
        return `<span class="yesson-mention yesson-mention-${kind}">${prefix}${label}</span>`;
      }
      if (node.type !== 'text') return '';
      let out = escapeHtml(node.text ?? '');
      for (const mark of node.marks ?? []) {
        if (mark.type === 'code') out = `<code>${out}</code>`;
        else if (mark.type === 'bold') out = `<strong>${out}</strong>`;
        else if (mark.type === 'italic') out = `<em>${out}</em>`;
        else if (mark.type === 'strike') out = `<s>${out}</s>`;
        else if (mark.type === 'underline') out = `<u>${out}</u>`;
        else if (mark.type === 'link') {
          const href = safeHref(String(mark.attrs?.['href'] ?? '#'));
          out = `<a href="${href}" target="_blank" rel="noopener noreferrer">${out}</a>`;
        } else if (mark.type === 'notionColor') {
          const tc = mark.attrs?.['textColor'] as string | undefined;
          const bg = mark.attrs?.['backgroundColor'] as string | undefined;
          const attrs = [
            tc ? `data-text-color="${escapeHtml(tc)}"` : '',
            bg ? `data-bg-color="${escapeHtml(bg)}"` : '',
          ]
            .filter(Boolean)
            .join(' ');
          if (attrs) out = `<span ${attrs}>${out}</span>`;
        }
      }
      return out;
    })
    .join('');
}

function renderBlockHtml(
  node: JSONContent,
  options: HtmlExportOptions,
  assets: ExportedAssetRef[],
): string {
  const childrenHtml = () =>
    (node.content ?? []).map((c) => renderBlockHtml(c, options, assets)).join('\n');

  switch (node.type) {
    case 'heading': {
      const level = Math.min(4, Math.max(1, Number(node.attrs?.['level'] ?? 1)));
      return `<h${level}>${renderInlineHtml(node.content)}</h${level}>`;
    }
    case 'paragraph': {
      const inner = renderInlineHtml(node.content);
      return `<p>${inner || '&nbsp;'}</p>`;
    }
    case 'bulletList':
      return `<ul>${(node.content ?? [])
        .map(
          (li) =>
            `<li>${(li.content ?? []).map((c) => renderBlockHtml(c, options, assets)).join('')}</li>`,
        )
        .join('')}</ul>`;
    case 'orderedList': {
      const rawStart = Number(node.attrs?.['start'] ?? 1);
      const start = Number.isFinite(rawStart) ? Math.max(1, Math.floor(rawStart)) : 1;
      const startAttr = start !== 1 ? ` start="${start}"` : '';
      return `<ol${startAttr}>${(node.content ?? [])
        .map(
          (li) =>
            `<li>${(li.content ?? []).map((c) => renderBlockHtml(c, options, assets)).join('')}</li>`,
        )
        .join('')}</ol>`;
    }
    case 'taskList':
      return `<ul class="yesson-task-list">${(node.content ?? [])
        .map((ti) => {
          const checked = Boolean(ti.attrs?.['checked']);
          const text = renderInlineHtml(ti.content?.[0]?.content);
          return `<li class="yesson-task-item${checked ? ' is-checked' : ''}"><input type="checkbox" disabled${checked ? ' checked' : ''} /> <span>${text}</span></li>`;
        })
        .join('')}</ul>`;
    case 'blockquote': {
      const size = String(node.attrs?.['size'] ?? 'standard');
      return `<blockquote class="yesson-quote${size === 'large' ? ' is-large' : ''}">${childrenHtml()}</blockquote>`;
    }
    case 'callout': {
      const icon = escapeHtml(String(node.attrs?.['icon'] ?? '💡'));
      const color = escapeHtml(String(node.attrs?.['color'] ?? 'default'));
      return `<div class="yesson-callout" data-color="${color}"><span class="yesson-callout-icon">${icon}</span><div class="yesson-callout-body">${childrenHtml()}</div></div>`;
    }
    case 'toggle': {
      const rawChildren = node.content ?? [];
      const hasSummaryNode = rawChildren[0]?.type === 'toggleSummary';
      const summary = hasSummaryNode
        ? renderInlineHtml(rawChildren[0]?.content) ||
          escapeHtml(String(node.attrs?.['summary'] ?? 'Toggle'))
        : escapeHtml(String(node.attrs?.['summary'] ?? 'Toggle'));
      const bodyNodes = hasSummaryNode ? rawChildren.slice(1) : rawChildren;
      const bodyHtml = bodyNodes.map((child) => renderBlockHtml(child, options, assets)).join('\n');
      const open = node.attrs?.['open'] ? ' open' : '';
      return `<details class="yesson-toggle"${open}><summary>${summary}</summary><div class="yesson-toggle-body">${bodyHtml}</div></details>`;
    }
    case 'toggleHeading': {
      const rawLevel = Number(node.attrs?.['level'] ?? 1);
      const level = Number.isFinite(rawLevel) ? Math.min(4, Math.max(1, Math.floor(rawLevel))) : 1;
      const rawChildren = node.content ?? [];
      const hasSummaryNode = rawChildren[0]?.type === 'toggleSummary';
      const summary = hasSummaryNode
        ? renderInlineHtml(rawChildren[0]?.content) ||
          escapeHtml(String(node.attrs?.['summary'] ?? 'Toggle Heading'))
        : escapeHtml(String(node.attrs?.['summary'] ?? 'Toggle Heading'));
      const bodyNodes = hasSummaryNode ? rawChildren.slice(1) : rawChildren;
      const bodyHtml = bodyNodes.map((child) => renderBlockHtml(child, options, assets)).join('\n');
      const open = node.attrs?.['open'] ? ' open' : '';
      return `<details class="yesson-toggle-heading level-${level}"${open}><summary>${summary}</summary><div class="yesson-toggle-body">${bodyHtml}</div></details>`;
    }
    case 'tabsBlock': {
      const panels = (node.content ?? [])
        .map((panel) => {
          const icon = escapeHtml(String(panel.attrs?.['icon'] ?? ''));
          const label = escapeHtml(String(panel.attrs?.['label'] ?? 'Tab'));
          const body = (panel.content ?? [])
            .map((c) => renderBlockHtml(c, options, assets))
            .join('\n');
          return `<div class="yesson-tab-section"><h4 class="yesson-tab-heading">${icon ? `${icon} ` : ''}${label}</h4><div class="yesson-tab-body">${body}</div></div>`;
        })
        .join('\n');
      return `<section class="yesson-tabs">${panels}</section>`;
    }
    case 'htmlBlock': {
      const rawHtml = String(node.attrs?.['html'] ?? '');
      const title = escapeHtml(String(node.attrs?.['title'] ?? 'HTML Block'));
      const rawHeight = Number(node.attrs?.['height'] ?? 360);
      const height = Number.isFinite(rawHeight)
        ? Math.max(160, Math.min(1200, Math.round(rawHeight)))
        : 360;
      if (!rawHtml.trim()) {
        return `<div class="yesson-html-block"></div>`;
      }
      return `<div class="yesson-html-block"><iframe title="${title}" sandbox="${HTML_BLOCK_IFRAME_SANDBOX}" referrerpolicy="${HTML_BLOCK_IFRAME_REFERRER}" srcdoc="${escapeHtml(rawHtml)}" style="width: 100%; height: ${height}px; border: 1px solid var(--border); border-radius: 6px;"></iframe></div>`;
    }
    case 'nestedBlock':
      return `<div class="yesson-nested-block">${childrenHtml()}</div>`;
    case 'nestedChildren':
      return `<div class="yesson-nested-children" style="margin-left: 1.5rem;">${childrenHtml()}</div>`;
    case 'horizontalRule':
      return '<hr />';
    case 'codeBlock': {
      const lang = escapeHtml(String(node.attrs?.['language'] ?? ''));
      const code = escapeHtml((node.content ?? []).map((n) => n.text ?? '').join(''));
      return `<pre><code${lang ? ` class="language-${lang}"` : ''}>${code}</code></pre>`;
    }
    case 'simpleTable': {
      const headerRow = node.attrs?.['headerRow'] !== false;
      const headerCol = Boolean(node.attrs?.['headerColumn']);
      const rows = (node.content ?? [])
        .map((row, rIdx) => {
          const cells = (row.content ?? [])
            .map((cell, cIdx) => {
              const isHeader = (headerRow && rIdx === 0) || (headerCol && cIdx === 0);
              const tag = isHeader ? 'th' : 'td';
              return `<${tag}>${renderInlineHtml(cell.content?.[0]?.content)}</${tag}>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');
      return `<table class="yesson-table"><tbody>${rows}</tbody></table>`;
    }
    case 'columnList': {
      const cols = (node.content ?? [])
        .map((col) => {
          const rawWidth = Number(col.attrs?.['width'] ?? 50);
          const width = Number.isFinite(rawWidth) ? Math.max(5, Math.min(100, rawWidth)) : 50;
          const body = (col.content ?? [])
            .map((c) => renderBlockHtml(c, options, assets))
            .join('\n');
          return `<div class="yesson-column" style="flex: 0 0 ${width}%;">${body}</div>`;
        })
        .join('');
      return `<div class="yesson-columns">${cols}</div>`;
    }
    case 'blockEquation': {
      const latex = String(node.attrs?.['latex'] ?? '');
      return `<div class="yesson-block-eq">${renderLatexToHtml(latex, true)}</div>`;
    }
    case 'syncedBlock':
      return `<div class="yesson-synced-block">${childrenHtml()}</div>`;
    case 'tableOfContents':
      return `<nav class="yesson-toc"><strong>Table of Contents</strong></nav>`;
    case 'breadcrumb':
      return `<nav class="yesson-breadcrumb">Workspace</nav>`;
    case 'childPage': {
      const icon = escapeHtml(String(node.attrs?.['icon'] ?? '📄'));
      const title = escapeHtml(String(node.attrs?.['title'] ?? 'Untitled'));
      return `<div class="yesson-page-link">${icon} <span>${title}</span></div>`;
    }
    case 'linkToPage': {
      const title = escapeHtml(String(node.attrs?.['title'] ?? 'Untitled'));
      return `<div class="yesson-page-link">↗ <span>${title}</span></div>`;
    }
    case 'inlineDatabase': {
      const title = escapeHtml(String(node.attrs?.['title'] ?? 'Untitled Database'));
      return `<div class="yesson-page-link">▦ <span>${title}</span></div>`;
    }
    case 'buttonBlock': {
      const label = escapeHtml(String(node.attrs?.['label'] ?? 'Click me'));
      const icon = escapeHtml(String(node.attrs?.['icon'] ?? '⚡'));
      return `<div class="yesson-button-block"><button type="button">${icon} ${label}</button></div>`;
    }
    case 'linkedDatabase': {
      const title = escapeHtml(String(node.attrs?.['title'] ?? 'Linked Database'));
      return `<div class="yesson-page-link">↗▦ <span>${title}</span></div>`;
    }
    case 'imageBlock': {
      const rawSrc = String(node.attrs?.['src'] ?? '');
      const src = safeHref(resolveAsset(rawSrc, 'image', options, assets));
      const caption = escapeHtml(String(node.attrs?.['caption'] ?? ''));
      const align = escapeHtml(String(node.attrs?.['alignment'] ?? 'center'));
      return `<figure class="yesson-image align-${align}"><img src="${src}" alt="${caption}" />${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
    }
    case 'videoBlock': {
      const src = safeHref(
        resolveAsset(String(node.attrs?.['src'] ?? ''), 'video', options, assets),
      );
      const caption = escapeHtml(String(node.attrs?.['caption'] ?? ''));
      return `<figure class="yesson-video"><video controls src="${src}"></video>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
    }
    case 'audioBlock': {
      const src = safeHref(
        resolveAsset(String(node.attrs?.['src'] ?? ''), 'audio', options, assets),
      );
      const caption = escapeHtml(String(node.attrs?.['caption'] ?? ''));
      return `<figure class="yesson-audio"><audio controls src="${src}"></audio>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
    }
    case 'fileBlock': {
      const src = safeHref(
        resolveAsset(String(node.attrs?.['src'] ?? ''), 'file', options, assets),
      );
      const filename = escapeHtml(String(node.attrs?.['filename'] ?? 'Attachment'));
      return `<div class="yesson-file"><a href="${src}" download="${filename}">📎 ${filename}</a></div>`;
    }
    case 'pdfBlock': {
      const src = safeHref(resolveAsset(String(node.attrs?.['src'] ?? ''), 'pdf', options, assets));
      const filename = escapeHtml(String(node.attrs?.['filename'] ?? 'Document.pdf'));
      return `<div class="yesson-pdf"><a href="${src}" target="_blank" rel="noopener noreferrer">📄 ${filename}</a></div>`;
    }
    case 'bookmarkBlock': {
      const url = safeHref(String(node.attrs?.['url'] ?? '#'));
      const title = escapeHtml(String(node.attrs?.['title'] || node.attrs?.['url'] || 'Bookmark'));
      const desc = escapeHtml(String(node.attrs?.['description'] ?? ''));
      return `<a class="yesson-bookmark" href="${url}" target="_blank" rel="noopener noreferrer"><strong>${title}</strong>${desc ? `<p>${desc}</p>` : ''}</a>`;
    }
    case 'embedBlock': {
      const url = safeHref(String(node.attrs?.['url'] ?? '#'));
      return `<div class="yesson-embed"><a href="${url}" target="_blank" rel="noopener noreferrer">Embedded content: ${url}</a></div>`;
    }
    default:
      return childrenHtml();
  }
}

/**
 * Exports a Yesson document to a standalone, self-contained HTML5 page
 * with bundled or linked assets and clean Notion-accurate typography.
 */
export function docToStandaloneHtml(
  doc: JSONContent,
  options: HtmlExportOptions = {},
): HtmlExportResult {
  const assets: ExportedAssetRef[] = [];
  const title = options.title ?? 'Untitled Page';
  const font = options.font ?? 'default';
  const fontFamily =
    font === 'serif'
      ? 'Georgia, Cambria, "Times New Roman", Times, serif'
      : font === 'mono'
        ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
        : 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif';
  const fontSize = options.smallText ? '14px' : '16px';
  const maxWidth = options.fullWidth ? '100%' : '840px';
  const isDark = options.theme === 'dark';

  let coverHtml = '';
  if (options.cover) {
    const rawPos = Number(options.cover.position ?? 50);
    const pos = Number.isFinite(rawPos) ? Math.max(0, Math.min(100, rawPos)) : 50;
    if (options.cover.type === 'url') {
      const src = safeHref(resolveAsset(options.cover.value, 'cover', options, assets));
      coverHtml = `<div class="yesson-cover"><img src="${src}" alt="Page cover" style="object-position: 50% ${pos}%;" /></div>`;
    } else {
      coverHtml = `<div class="yesson-cover" style="background: ${sanitizeCssBackground(options.cover.value)};"></div>`;
    }
  }

  let iconHtml = '';
  if (options.icon) {
    if (options.icon.type === 'url') {
      const src = safeHref(resolveAsset(options.icon.value, 'icon', options, assets));
      iconHtml = `<img class="yesson-page-icon-img" src="${src}" alt="Page icon" />`;
    } else if (options.icon.type === 'emoji') {
      iconHtml = `<div class="yesson-page-icon">${escapeHtml(options.icon.value)}</div>`;
    } else {
      iconHtml = `<div class="yesson-page-icon" data-lucide-icon="${escapeHtml(options.icon.value)}">◆</div>`;
    }
  }

  const bodyHtml = (doc.content ?? [])
    .map((block) => renderBlockHtml(block, options, assets))
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en" data-theme="${isDark ? 'dark' : 'light'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="generator" content="Yesson" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --bg: ${isDark ? '#191919' : '#ffffff'};
      --bg-subtle: ${isDark ? '#202020' : '#f7f7f5'};
      --border: ${isDark ? '#333333' : '#e5e5e3'};
      --text: ${isDark ? '#e6e6e4' : '#37352f'};
      --muted: ${isDark ? '#9b9b9b' : '#787774'};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: ${fontFamily};
      font-size: ${fontSize};
      line-height: 1.65;
    }
    .yesson-cover { width: 100%; height: 220px; overflow: hidden; }
    .yesson-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
    main { max-width: ${maxWidth}; margin: 0 auto; padding: 2.5rem 2rem 4rem; }
    .yesson-page-icon { font-size: 3rem; line-height: 1; margin-bottom: 0.75rem; }
    .yesson-page-icon-img { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; margin-bottom: 0.75rem; }
    h1.page-title { font-size: 2.25rem; font-weight: 700; margin: 0 0 1.5rem; letter-spacing: -0.02em; }
    pre { background: var(--bg-subtle); border: 1px solid var(--border); border-radius: 6px; padding: 0.85rem 1rem; overflow-x: auto; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em; }
    blockquote.yesson-quote { border-left: 3px solid var(--text); padding-left: 1rem; margin: 0.75rem 0; }
    blockquote.yesson-quote.is-large { font-size: 1.25rem; }
    .yesson-callout { display: flex; gap: 0.75rem; padding: 0.85rem 1rem; border-radius: 6px; background: var(--bg-subtle); margin: 0.75rem 0; }
    .yesson-table { border-collapse: collapse; width: 100%; margin: 1rem 0; }
    .yesson-table th, .yesson-table td { border: 1px solid var(--border); padding: 0.45rem 0.65rem; text-align: left; }
    .yesson-table th { background: var(--bg-subtle); font-weight: 600; }
    .yesson-task-list { list-style: none; padding-left: 0; }
    .yesson-task-item.is-checked span { text-decoration: line-through; color: var(--muted); }
    .yesson-columns { display: flex; gap: 1rem; margin: 0.75rem 0; }
    .yesson-image img { max-width: 100%; border-radius: 6px; }
    .yesson-bookmark { display: block; border: 1px solid var(--border); border-radius: 6px; padding: 0.75rem 1rem; text-decoration: none; color: inherit; margin: 0.75rem 0; }
    hr { border: none; border-top: 1px solid var(--border); margin: 1.25rem 0; }
  </style>
</head>
<body>
  ${coverHtml}
  <main>
    ${iconHtml}
    <h1 class="page-title">${escapeHtml(title)}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;

  return { html, assets };
}
