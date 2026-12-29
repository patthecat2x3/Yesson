import { createUuidV7 } from '@yesson/contracts';
import * as Y from 'yjs';
import {
  type NotionBlock,
  type NotionFileObject,
  type NotionRichText,
  extractRichTextPlain,
  getNotionAiBlockSkipReason,
  normalizeNotionId,
} from './notion-types.js';
import { safeHref } from './yjs-html-renderer.js';

export interface RehostFileCallback {
  (
    fileObj: NotionFileObject,
    fallbackName?: string,
  ): Promise<{
    url: string;
    blobId: string | null;
    filename: string;
    rehosted: boolean;
  }>;
}

export interface BlockBuildContext {
  externalPageId: string;
  yessonPageId: string;
  pageTitle: string;
  resolveOrAllocateBlockId: (externalBlockId: string) => Promise<string>;
  lookupYessonId: (externalId: string, entityType?: string) => string | null;
  rehostFile: RehostFileCallback;
  onSkipAiBlock: (info: { externalBlockId: string; notionType: string; reason: string }) => void;
  onWarning: (code: string, message: string, externalId: string | null) => void;
  onBlockImported: () => void;
  fetchChildren?: (externalBlockId: string) => Promise<NotionBlock[]>;
}

const DEFERRED_NOTION_PREFIX = 'notion-ref://';

function buildTextAttributes(seg: NotionRichText): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  const ann = seg.annotations;
  if (ann?.bold) attrs['bold'] = {};
  if (ann?.italic) attrs['italic'] = {};
  if (ann?.strikethrough) attrs['strike'] = {};
  if (ann?.underline) attrs['underline'] = {};
  if (ann?.code) attrs['code'] = {};
  if (ann?.color && ann.color !== 'default') {
    if (ann.color.endsWith('_background')) {
      attrs['highlight'] = { color: ann.color };
    } else {
      attrs['textStyle'] = { color: ann.color };
    }
  }
  const linkUrl = seg.text?.link?.url ?? seg.href;
  if (linkUrl) {
    // Detect internal Notion page URLs so Pass 2 can rewrite them to Yesson page links
    const notionIdMatch = /notion\.so\/(?:[^/]*-)?([0-9a-f]{32})(?:[?#]|$)/i.exec(linkUrl);
    if (notionIdMatch && notionIdMatch[1]) {
      const norm = normalizeNotionId(notionIdMatch[1]);
      attrs['link'] = { href: `${DEFERRED_NOTION_PREFIX}${norm}` };
    } else {
      const sanitized = safeHref(linkUrl);
      if (sanitized) {
        attrs['link'] = { href: sanitized };
      }
    }
  }
  return attrs;
}

function appendRichTextToElement(
  parentEl: Y.XmlElement,
  richText: readonly NotionRichText[] | undefined,
  _ctx: BlockBuildContext,
): void {
  if (!Array.isArray(richText) || richText.length === 0) return;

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

  for (const seg of richText) {
    if (seg.type === 'mention' && seg.mention) {
      const m = seg.mention;
      if (m.type === 'agent') {
        // R1: Skip Notion AI agent mentions
        continue;
      }
      if (m.type === 'page' && m.page?.id) {
        closeText();
        const extId = normalizeNotionId(m.page.id);
        const mentionEl = new Y.XmlElement('mention');
        parentEl.insert(parentEl.length, [mentionEl]);
        mentionEl.setAttribute('kind', 'page');
        mentionEl.setAttribute('trigger', '@');
        mentionEl.setAttribute('label', seg.plain_text || 'Untitled');
        mentionEl.setAttribute('targetId', `${DEFERRED_NOTION_PREFIX}${extId}`);
      } else if (m.type === 'database' && m.database?.id) {
        closeText();
        const extId = normalizeNotionId(m.database.id);
        const mentionEl = new Y.XmlElement('mention');
        parentEl.insert(parentEl.length, [mentionEl]);
        mentionEl.setAttribute('kind', 'page');
        mentionEl.setAttribute('trigger', '@');
        mentionEl.setAttribute('label', seg.plain_text || 'Database');
        mentionEl.setAttribute('targetId', `${DEFERRED_NOTION_PREFIX}${extId}`);
      } else if (m.type === 'date' && m.date?.start) {
        closeText();
        const mentionEl = new Y.XmlElement('mention');
        parentEl.insert(parentEl.length, [mentionEl]);
        mentionEl.setAttribute('kind', 'date');
        mentionEl.setAttribute('trigger', '@');
        mentionEl.setAttribute('label', m.date.start);
        mentionEl.setAttribute('targetId', m.date.start);
      } else if (m.type === 'user' && m.user?.id) {
        closeText();
        const mentionEl = new Y.XmlElement('mention');
        parentEl.insert(parentEl.length, [mentionEl]);
        mentionEl.setAttribute('kind', 'person');
        mentionEl.setAttribute('trigger', '@');
        mentionEl.setAttribute('label', m.user.name ?? seg.plain_text ?? 'User');
        mentionEl.setAttribute('targetId', normalizeNotionId(m.user.id));
      } else {
        const textVal = seg.plain_text || m.link_preview?.url || m.link_mention?.href || '';
        if (textVal) {
          const t = ensureText();
          t.insert(t.length, textVal, buildTextAttributes(seg));
        }
      }
    } else if (seg.type === 'equation' && seg.equation?.expression) {
      closeText();
      const eqEl = new Y.XmlElement('inlineEquation');
      parentEl.insert(parentEl.length, [eqEl]);
      eqEl.setAttribute('expression', seg.equation.expression);
    } else {
      const content = seg.text?.content ?? seg.plain_text ?? '';
      if (content.length > 0) {
        const t = ensureText();
        t.insert(t.length, content, buildTextAttributes(seg));
      }
    }
  }
}

function getBlockPayload(block: NotionBlock): Record<string, unknown> {
  const payload = block[block.type];
  return payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
}

function getBlockRichText(block: NotionBlock): NotionRichText[] {
  const payload = getBlockPayload(block);
  const rt = payload['rich_text'];
  return Array.isArray(rt) ? (rt as NotionRichText[]) : [];
}

/**
 * Recursively converts Notion blocks into Yjs `Y.XmlElement` nodes appended into `targetContainer`.
 * Skips Notion-AI-only blocks per R1 and logs them via `ctx.onSkipAiBlock`.
 */
export async function appendNotionBlocksToYjs(
  targetContainer: Y.XmlFragment | Y.XmlElement,
  blocks: readonly NotionBlock[],
  ctx: BlockBuildContext,
): Promise<void> {
  for (const block of blocks) {
    if (block.in_trash || block.archived) continue;

    const aiReason = getNotionAiBlockSkipReason(block);
    if (aiReason) {
      ctx.onSkipAiBlock({
        externalBlockId: normalizeNotionId(block.id),
        notionType: block.type,
        reason: aiReason,
      });
      continue;
    }

    const blockUuid = await ctx.resolveOrAllocateBlockId(normalizeNotionId(block.id));
    const payload = getBlockPayload(block);
    const richText = getBlockRichText(block);

    let children: NotionBlock[] = [];
    if (block.has_children && ctx.fetchChildren) {
      children = await ctx.fetchChildren(block.id);
    } else if (Array.isArray(payload['children'])) {
      children = payload['children'] as NotionBlock[];
    }

    switch (block.type) {
      case 'paragraph': {
        const el = new Y.XmlElement('paragraph');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        appendRichTextToElement(el, richText, ctx);
        ctx.onBlockImported();
        if (children.length > 0) {
          await appendNotionBlocksToYjs(targetContainer, children, ctx);
        }
        break;
      }

      case 'heading_1':
      case 'heading_2':
      case 'heading_3':
      case 'heading_4': {
        const level = Number(block.type.slice(-1));
        const isToggleable = Boolean(payload['is_toggleable']);
        if (isToggleable) {
          const el = new Y.XmlElement('toggleHeading');
          targetContainer.insert(targetContainer.length, [el]);
          el.setAttribute('blockId', blockUuid);
          el.setAttribute('level', String(level));
          el.setAttribute('summary', extractRichTextPlain(richText));
          el.setAttribute('open', 'false');
          ctx.onBlockImported();
          if (children.length > 0) {
            await appendNotionBlocksToYjs(el, children, ctx);
          }
        } else {
          const el = new Y.XmlElement('heading');
          targetContainer.insert(targetContainer.length, [el]);
          el.setAttribute('blockId', blockUuid);
          el.setAttribute('level', String(level));
          appendRichTextToElement(el, richText, ctx);
          ctx.onBlockImported();
        }
        break;
      }

      case 'bulleted_list_item': {
        const listEl = new Y.XmlElement('bulletList');
        targetContainer.insert(targetContainer.length, [listEl]);
        const itemEl = new Y.XmlElement('listItem');
        listEl.insert(listEl.length, [itemEl]);
        itemEl.setAttribute('blockId', blockUuid);
        const pEl = new Y.XmlElement('paragraph');
        itemEl.insert(itemEl.length, [pEl]);
        appendRichTextToElement(pEl, richText, ctx);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(itemEl, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'numbered_list_item': {
        const listEl = new Y.XmlElement('orderedList');
        targetContainer.insert(targetContainer.length, [listEl]);
        const itemEl = new Y.XmlElement('listItem');
        listEl.insert(listEl.length, [itemEl]);
        itemEl.setAttribute('blockId', blockUuid);
        const pEl = new Y.XmlElement('paragraph');
        itemEl.insert(itemEl.length, [pEl]);
        appendRichTextToElement(pEl, richText, ctx);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(itemEl, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'to_do': {
        const listEl = new Y.XmlElement('taskList');
        targetContainer.insert(targetContainer.length, [listEl]);
        const itemEl = new Y.XmlElement('taskItem');
        listEl.insert(listEl.length, [itemEl]);
        itemEl.setAttribute('blockId', blockUuid);
        itemEl.setAttribute('checked', payload['checked'] ? 'true' : 'false');
        const pEl = new Y.XmlElement('paragraph');
        itemEl.insert(itemEl.length, [pEl]);
        appendRichTextToElement(pEl, richText, ctx);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(itemEl, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'toggle': {
        const el = new Y.XmlElement('toggle');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('summary', extractRichTextPlain(richText));
        el.setAttribute('open', 'false');
        ctx.onBlockImported();
        if (children.length > 0) {
          await appendNotionBlocksToYjs(el, children, ctx);
        }
        break;
      }

      case 'quote': {
        const el = new Y.XmlElement('blockquote');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        const pEl = new Y.XmlElement('paragraph');
        el.insert(el.length, [pEl]);
        appendRichTextToElement(pEl, richText, ctx);
        ctx.onBlockImported();
        break;
      }

      case 'callout': {
        const el = new Y.XmlElement('callout');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        const iconObj = payload['icon'] as { type?: string; emoji?: string } | undefined;
        el.setAttribute('icon', iconObj?.emoji ?? '💡');
        const pEl = new Y.XmlElement('paragraph');
        el.insert(el.length, [pEl]);
        appendRichTextToElement(pEl, richText, ctx);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(el, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'divider': {
        const el = new Y.XmlElement('horizontalRule');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        ctx.onBlockImported();
        break;
      }

      case 'code': {
        const el = new Y.XmlElement('codeBlock');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute(
          'language',
          typeof payload['language'] === 'string' ? payload['language'] : 'plain text',
        );
        const codeText = new Y.XmlText();
        el.insert(0, [codeText]);
        codeText.insert(0, extractRichTextPlain(richText));
        ctx.onBlockImported();
        break;
      }

      case 'equation': {
        const el = new Y.XmlElement('blockEquation');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute(
          'expression',
          typeof payload['expression'] === 'string' ? payload['expression'] : '',
        );
        ctx.onBlockImported();
        break;
      }

      case 'table_of_contents': {
        const el = new Y.XmlElement('tableOfContents');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        ctx.onBlockImported();
        break;
      }

      case 'breadcrumb': {
        const el = new Y.XmlElement('breadcrumb');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        ctx.onBlockImported();
        break;
      }

      case 'child_page': {
        const extId = normalizeNotionId(block.id);
        const el = new Y.XmlElement('childPage');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('pageId', `${DEFERRED_NOTION_PREFIX}${extId}`);
        el.setAttribute(
          'title',
          typeof payload['title'] === 'string' ? payload['title'] : 'Untitled',
        );
        el.setAttribute('icon', '📄');
        ctx.onBlockImported();
        break;
      }

      case 'child_database': {
        const extId = normalizeNotionId(block.id);
        const el = new Y.XmlElement('inlineDatabase');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('collectionId', `${DEFERRED_NOTION_PREFIX}${extId}`);
        el.setAttribute(
          'title',
          typeof payload['title'] === 'string' ? payload['title'] : 'Untitled Database',
        );
        ctx.onBlockImported();
        break;
      }

      case 'link_to_page': {
        const targetExtId =
          typeof payload['page_id'] === 'string'
            ? normalizeNotionId(payload['page_id'])
            : typeof payload['database_id'] === 'string'
              ? normalizeNotionId(payload['database_id'])
              : '';
        const el = new Y.XmlElement('linkToPage');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute(
          'targetPageId',
          targetExtId ? `${DEFERRED_NOTION_PREFIX}${targetExtId}` : '',
        );
        el.setAttribute('targetType', payload['database_id'] ? 'database' : 'page');
        el.setAttribute('title', 'Linked Page');
        el.setAttribute('icon', '↗️');
        ctx.onBlockImported();
        break;
      }

      case 'synced_block': {
        const syncedFrom = payload['synced_from'] as
          { type?: string; block_id?: string } | null | undefined;
        const isOriginal = !syncedFrom || !syncedFrom.block_id;
        const originExtId = isOriginal
          ? normalizeNotionId(block.id)
          : normalizeNotionId(syncedFrom.block_id!);
        const el = new Y.XmlElement('syncedBlock');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('isOriginal', isOriginal ? 'true' : 'false');
        el.setAttribute('syncGroupId', `${DEFERRED_NOTION_PREFIX}sync:${originExtId}`);
        el.setAttribute(
          'sourcePageId',
          isOriginal ? ctx.yessonPageId : `${DEFERRED_NOTION_PREFIX}sync-page:${originExtId}`,
        );
        if (children.length > 0) {
          await appendNotionBlocksToYjs(el, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'column_list': {
        const el = new Y.XmlElement('columnList');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(el, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'column': {
        const el = new Y.XmlElement('column');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        if (children.length > 0) {
          await appendNotionBlocksToYjs(el, children, ctx);
        }
        ctx.onBlockImported();
        break;
      }

      case 'table': {
        const el = new Y.XmlElement('table');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('hasColumnHeader', payload['has_column_header'] ? 'true' : 'false');
        el.setAttribute('hasRowHeader', payload['has_row_header'] ? 'true' : 'false');
        for (let rIdx = 0; rIdx < children.length; rIdx += 1) {
          const rowBlock = children[rIdx]!;
          const rowPayload = getBlockPayload(rowBlock);
          const cells = Array.isArray(rowPayload['cells'])
            ? (rowPayload['cells'] as NotionRichText[][])
            : [];
          const tr = new Y.XmlElement('tableRow');
          el.insert(el.length, [tr]);
          for (const cellRt of cells) {
            const cellTag =
              rIdx === 0 && payload['has_column_header'] ? 'tableHeader' : 'tableCell';
            const cellEl = new Y.XmlElement(cellTag);
            tr.insert(tr.length, [cellEl]);
            const pEl = new Y.XmlElement('paragraph');
            cellEl.insert(cellEl.length, [pEl]);
            appendRichTextToElement(pEl, cellRt, ctx);
          }
        }
        ctx.onBlockImported();
        break;
      }

      case 'image':
      case 'video':
      case 'audio':
      case 'file':
      case 'pdf': {
        const fileObj = payload as unknown as NotionFileObject;
        const caption = extractRichTextPlain(
          Array.isArray(payload['caption']) ? (payload['caption'] as NotionRichText[]) : undefined,
        );
        const rehosted = await ctx.rehostFile(fileObj, `${block.type}-${block.id.slice(0, 8)}`);
        const safeSrc = rehosted.rehosted ? rehosted.url : safeHref(rehosted.url);
        if (!safeSrc) {
          ctx.onWarning(
            'unsafe_url_stripped',
            `Stripped unsafe ${block.type} URL on page "${ctx.pageTitle}"`,
            normalizeNotionId(block.id),
          );
          break;
        }
        const nodeNameMap: Record<string, string> = {
          image: 'imageBlock',
          video: 'videoBlock',
          audio: 'audioBlock',
          file: 'fileBlock',
          pdf: 'pdfBlock',
        };
        const el = new Y.XmlElement(nodeNameMap[block.type] ?? 'fileBlock');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('src', safeSrc);
        if (rehosted.blobId) el.setAttribute('blobId', rehosted.blobId);
        if (caption) el.setAttribute('caption', caption);
        if (rehosted.filename) el.setAttribute('filename', rehosted.filename);
        ctx.onBlockImported();
        break;
      }

      case 'bookmark': {
        const rawUrl = typeof payload['url'] === 'string' ? payload['url'] : '';
        const sanitizedUrl = safeHref(rawUrl);
        if (!sanitizedUrl) {
          ctx.onWarning(
            'unsafe_url_stripped',
            `Stripped unsafe bookmark URL on page "${ctx.pageTitle}"`,
            normalizeNotionId(block.id),
          );
          break;
        }
        const el = new Y.XmlElement('bookmarkBlock');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('url', sanitizedUrl);
        const caption = extractRichTextPlain(
          Array.isArray(payload['caption']) ? (payload['caption'] as NotionRichText[]) : undefined,
        );
        if (caption) el.setAttribute('caption', caption);
        ctx.onBlockImported();
        break;
      }

      case 'embed':
      case 'link_preview': {
        const rawUrl = typeof payload['url'] === 'string' ? payload['url'] : '';
        const sanitizedUrl = safeHref(rawUrl);
        if (!sanitizedUrl) {
          ctx.onWarning(
            'unsafe_url_stripped',
            `Stripped unsafe ${block.type} URL on page "${ctx.pageTitle}"`,
            normalizeNotionId(block.id),
          );
          break;
        }
        const el = new Y.XmlElement('embedBlock');
        targetContainer.insert(targetContainer.length, [el]);
        el.setAttribute('blockId', blockUuid);
        el.setAttribute('url', sanitizedUrl);
        ctx.onBlockImported();
        break;
      }

      default: {
        ctx.onWarning(
          'unsupported_block_type',
          `Downgraded unsupported Notion block type "${block.type}" on page "${ctx.pageTitle}"`,
          normalizeNotionId(block.id),
        );
        const fallbackText = extractRichTextPlain(richText);
        if (fallbackText) {
          const el = new Y.XmlElement('paragraph');
          targetContainer.insert(targetContainer.length, [el]);
          el.setAttribute('blockId', blockUuid);
          const t = new Y.XmlText();
          el.insert(0, [t]);
          t.insert(0, fallbackText);
        }
        ctx.onBlockImported();
        break;
      }
    }
  }
}

export interface DeferredRefResolver {
  resolvePageOrBlock: (externalId: string) => { yessonId: string; title?: string } | null;
  resolveCollection: (externalId: string) => string | null;
  resolveSyncedGroup: (
    originExternalBlockId: string,
  ) => { syncGroupId: string; sourcePageId: string } | null;
}

/**
 * Pass 2 resolver: rewrites all `notion-ref://...` deferred references inside a Yjs `Y.Doc`
 * (internal page links, `@` mentions, childPage, linkToPage, inlineDatabase, syncedBlock)
 * into canonical Yesson UUIDv7 IDs.
 */
export function rewriteYDocDeferredReferences(
  ydoc: Y.Doc,
  resolver: DeferredRefResolver,
): { linksResolved: number; syncedBlocksResolved: number; changed: boolean } {
  let linksResolved = 0;
  let syncedBlocksResolved = 0;
  let changed = false;

  const fragment = ydoc.getXmlFragment('prosemirror');

  const walk = (node: Y.XmlElement | Y.XmlText): void => {
    if (node instanceof Y.XmlText) {
      const delta = node.toDelta() as Array<{
        insert?: unknown;
        attributes?: Record<string, unknown>;
      }>;
      let index = 0;
      for (const op of delta) {
        const len = typeof op.insert === 'string' ? op.insert.length : 1;
        const linkAttr = op.attributes?.['link'];
        if (linkAttr && typeof linkAttr === 'object') {
          const href = (linkAttr as Record<string, unknown>)['href'];
          if (typeof href === 'string' && href.startsWith(DEFERRED_NOTION_PREFIX)) {
            const extId = href.slice(DEFERRED_NOTION_PREFIX.length);
            const resolved = resolver.resolvePageOrBlock(extId);
            if (resolved) {
              node.format(index, len, {
                link: { href: `/pages/${resolved.yessonId}` },
              });
              linksResolved += 1;
              changed = true;
            }
          }
        }
        index += len;
      }
      return;
    }

    const attrs = node.getAttributes() as Record<string, unknown>;

    if (node.nodeName === 'mention') {
      const targetId = attrs['targetId'];
      if (typeof targetId === 'string' && targetId.startsWith(DEFERRED_NOTION_PREFIX)) {
        const extId = targetId.slice(DEFERRED_NOTION_PREFIX.length);
        const resolved = resolver.resolvePageOrBlock(extId);
        if (resolved) {
          node.setAttribute('targetId', resolved.yessonId);
          if (resolved.title && (!attrs['label'] || attrs['label'] === 'Untitled')) {
            node.setAttribute('label', resolved.title);
          }
          linksResolved += 1;
          changed = true;
        }
      }
    } else if (node.nodeName === 'linkToPage') {
      const targetPageId = attrs['targetPageId'];
      if (typeof targetPageId === 'string' && targetPageId.startsWith(DEFERRED_NOTION_PREFIX)) {
        const extId = targetPageId.slice(DEFERRED_NOTION_PREFIX.length);
        const resolved = resolver.resolvePageOrBlock(extId);
        if (resolved) {
          node.setAttribute('targetPageId', resolved.yessonId);
          if (resolved.title) node.setAttribute('title', resolved.title);
          linksResolved += 1;
          changed = true;
        }
      }
    } else if (node.nodeName === 'childPage') {
      const pageId = attrs['pageId'];
      if (typeof pageId === 'string' && pageId.startsWith(DEFERRED_NOTION_PREFIX)) {
        const extId = pageId.slice(DEFERRED_NOTION_PREFIX.length);
        const resolved = resolver.resolvePageOrBlock(extId);
        if (resolved) {
          node.setAttribute('pageId', resolved.yessonId);
          linksResolved += 1;
          changed = true;
        }
      }
    } else if (node.nodeName === 'inlineDatabase') {
      const colId = attrs['collectionId'];
      if (typeof colId === 'string' && colId.startsWith(DEFERRED_NOTION_PREFIX)) {
        const extId = colId.slice(DEFERRED_NOTION_PREFIX.length);
        const resolvedColId = resolver.resolveCollection(extId);
        if (resolvedColId) {
          node.setAttribute('collectionId', resolvedColId);
          changed = true;
        }
      }
    } else if (node.nodeName === 'syncedBlock') {
      const syncGroupId = attrs['syncGroupId'];
      if (
        typeof syncGroupId === 'string' &&
        syncGroupId.startsWith(`${DEFERRED_NOTION_PREFIX}sync:`)
      ) {
        const originExtId = syncGroupId.slice(`${DEFERRED_NOTION_PREFIX}sync:`.length);
        const resolvedSync = resolver.resolveSyncedGroup(originExtId);
        if (resolvedSync) {
          node.setAttribute('syncGroupId', resolvedSync.syncGroupId);
          node.setAttribute('sourcePageId', resolvedSync.sourcePageId);
          syncedBlocksResolved += 1;
          changed = true;
        }
      }
    }

    for (let i = 0; i < node.length; i += 1) {
      const child = node.get(i);
      if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
        walk(child);
      }
    }
  };

  for (let i = 0; i < fragment.length; i += 1) {
    const child = fragment.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      walk(child);
    }
  }

  return { linksResolved, syncedBlocksResolved, changed };
}

/**
 * Simple Markdown-to-Yjs converter used for the Notion Markdown & CSV ZIP offline fallback.
 * Recognizes headings, checklists, bullet/ordered lists, quotes, code fences, images, and links.
 */
export function buildYDocFromMarkdown(
  markdown: string,
  options: {
    resolveImage?: (
      rawSrc: string,
    ) => { url: string; blobId: string | null; filename: string } | null;
    resolveInternalLink?: (rawHref: string) => { yessonId: string; title?: string } | null;
  } = {},
): { ydoc: Y.Doc; blocksCount: number; linksResolved: number } {
  const ydoc = new Y.Doc();
  const fragment = ydoc.getXmlFragment('prosemirror');
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let blocksCount = 0;
  let linksResolved = 0;

  let inCodeFence = false;
  let codeLang = 'plain text';
  let codeLines: string[] = [];

  const appendInlineMarkdown = (el: Y.XmlElement, text: string): void => {
    const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g;
    const xmlText = new Y.XmlText();
    el.insert(el.length, [xmlText]);
    let lastIndex = 0;
    let match: RegExpExecArray | null = linkRe.exec(text);
    while (match !== null) {
      if (match.index > lastIndex) {
        xmlText.insert(xmlText.length, text.slice(lastIndex, match.index));
      }
      const label = match[1] ?? '';
      const rawHref = match[2] ?? '';
      const resolved = options.resolveInternalLink?.(rawHref);
      if (resolved) {
        linksResolved += 1;
        xmlText.insert(xmlText.length, label, {
          link: { href: `/pages/${resolved.yessonId}` },
        });
      } else {
        const sanitized = safeHref(rawHref);
        if (sanitized) {
          xmlText.insert(xmlText.length, label, {
            link: { href: sanitized },
          });
        } else {
          xmlText.insert(xmlText.length, label);
        }
      }
      lastIndex = match.index + match[0].length;
      match = linkRe.exec(text);
    }
    if (lastIndex < text.length) {
      xmlText.insert(xmlText.length, text.slice(lastIndex));
    }
  };

  for (const rawLine of lines) {
    if (rawLine.startsWith('```')) {
      if (!inCodeFence) {
        inCodeFence = true;
        codeLang = rawLine.slice(3).trim() || 'plain text';
        codeLines = [];
      } else {
        inCodeFence = false;
        const el = new Y.XmlElement('codeBlock');
        fragment.insert(fragment.length, [el]);
        el.setAttribute('blockId', createUuidV7());
        el.setAttribute('language', codeLang);
        const t = new Y.XmlText();
        el.insert(0, [t]);
        t.insert(0, codeLines.join('\n'));
        blocksCount += 1;
      }
      continue;
    }

    if (inCodeFence) {
      codeLines.push(rawLine);
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Image syntax ![alt](src)
    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch) {
      const alt = imgMatch[1] ?? '';
      const rawSrc = imgMatch[2] ?? '';
      const resolved = options.resolveImage?.(rawSrc);
      const safeImgSrc = resolved?.url ?? safeHref(rawSrc);
      if (!safeImgSrc) continue;
      const el = new Y.XmlElement('imageBlock');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      el.setAttribute('src', safeImgSrc);
      if (resolved?.blobId) el.setAttribute('blobId', resolved.blobId);
      if (alt) el.setAttribute('caption', alt);
      blocksCount += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const el = new Y.XmlElement('heading');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      el.setAttribute('level', String(headingMatch[1]!.length));
      appendInlineMarkdown(el, headingMatch[2]!);
      blocksCount += 1;
      continue;
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      const el = new Y.XmlElement('horizontalRule');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      blocksCount += 1;
      continue;
    }

    // Task item
    const taskMatch = /^[-*]\s+\[([ xX])\]\s+(.*)$/.exec(trimmed);
    if (taskMatch) {
      const listEl = new Y.XmlElement('taskList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('taskItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', createUuidV7());
      itemEl.setAttribute('checked', taskMatch[1]!.toLowerCase() === 'x' ? 'true' : 'false');
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendInlineMarkdown(pEl, taskMatch[2]!);
      blocksCount += 1;
      continue;
    }

    // Bullet item
    const bulletMatch = /^[-*+]\s+(.*)$/.exec(trimmed);
    if (bulletMatch) {
      const listEl = new Y.XmlElement('bulletList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendInlineMarkdown(pEl, bulletMatch[1]!);
      blocksCount += 1;
      continue;
    }

    // Ordered list item
    const orderedMatch = /^\d+\.\s+(.*)$/.exec(trimmed);
    if (orderedMatch) {
      const listEl = new Y.XmlElement('orderedList');
      fragment.insert(fragment.length, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(listEl.length, [itemEl]);
      itemEl.setAttribute('blockId', createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(itemEl.length, [pEl]);
      appendInlineMarkdown(pEl, orderedMatch[1]!);
      blocksCount += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const el = new Y.XmlElement('blockquote');
      fragment.insert(fragment.length, [el]);
      el.setAttribute('blockId', createUuidV7());
      const pEl = new Y.XmlElement('paragraph');
      el.insert(el.length, [pEl]);
      appendInlineMarkdown(pEl, trimmed.replace(/^>\s?/, ''));
      blocksCount += 1;
      continue;
    }

    // Default paragraph
    const el = new Y.XmlElement('paragraph');
    fragment.insert(fragment.length, [el]);
    el.setAttribute('blockId', createUuidV7());
    appendInlineMarkdown(el, trimmed);
    blocksCount += 1;
  }

  return { ydoc, blocksCount, linksResolved };
}
