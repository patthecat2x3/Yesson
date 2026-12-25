import {
  type NotionBlock,
  type NotionParent,
  type NotionPartialUser,
  type NotionRichText,
  createUuidV7,
} from '@yesson/contracts';
import * as Y from 'yjs';
import type { BlockRow } from '../../../db/types.js';
import { NotionApiError } from '../errors.js';
import type { NegotiatedNotionVersion } from '../version.js';
import {
  extractPlainTextFromRichText,
  extractRichTextFromYjsElement,
  normalizeColor,
  normalizeRichTextInputs,
  plainTextToRichText,
  writeRichTextToYjsElement,
} from './rich-text.js';

const FORBIDDEN_AI_BLOCK_TYPES = new Set([
  'ai_block',
  'meeting_notes',
  'transcription',
  'ai_summary',
  'ai_action_items',
]);

export interface BlockMetadataContext {
  pageId: string;
  createdTime: string;
  lastEditedTime: string;
  createdById: string;
  lastEditedById: string;
  version: NegotiatedNotionVersion;
}

interface BaseNotionBlockMeta {
  object: 'block';
  id: string;
  parent: NotionParent;
  created_time: string;
  last_edited_time: string;
  created_by: NotionPartialUser;
  last_edited_by: NotionPartialUser;
  has_children: boolean;
  archived?: boolean;
  in_trash: boolean;
}

function buildBaseBlockMeta(
  id: string,
  parent: NotionParent,
  hasChildren: boolean,
  inTrash: boolean,
  ctx: BlockMetadataContext,
): BaseNotionBlockMeta {
  return {
    object: 'block',
    id,
    parent,
    created_time: ctx.createdTime,
    last_edited_time: ctx.lastEditedTime,
    created_by: { object: 'user', id: ctx.createdById },
    last_edited_by: { object: 'user', id: ctx.lastEditedById },
    has_children: hasChildren,
    ...(ctx.version.usesArchivedAlias ? { archived: inTrash } : {}),
    in_trash: inTrash,
  };
}

function getElementBlockId(el: Y.XmlElement): string {
  const attr = el.getAttribute('blockId');
  return typeof attr === 'string' && attr.length > 0 ? attr : createUuidV7();
}

function getFirstChildElementByName(el: Y.XmlElement, name: string): Y.XmlElement | null {
  for (let i = 0; i < el.length; i += 1) {
    const child = el.get(i);
    if (child instanceof Y.XmlElement && child.nodeName === name) {
      return child;
    }
  }
  return null;
}

/**
 * Unwraps list wrappers (`bulletList` / `orderedList` / `taskList`) so direct
 * child block iteration mirrors Notion's flat list-item block model.
 */
export function collectChildYjsBlockElements(
  container: Y.XmlFragment | Y.XmlElement,
): Array<{ element: Y.XmlElement; listKind?: 'bullet' | 'numbered' | 'todo' }> {
  const items: Array<{ element: Y.XmlElement; listKind?: 'bullet' | 'numbered' | 'todo' }> = [];

  for (let i = 0; i < container.length; i += 1) {
    const node = container.get(i);
    if (!(node instanceof Y.XmlElement)) continue;

    if (
      node.nodeName === 'bulletList' ||
      node.nodeName === 'orderedList' ||
      node.nodeName === 'taskList'
    ) {
      const listKind =
        node.nodeName === 'bulletList'
          ? 'bullet'
          : node.nodeName === 'orderedList'
            ? 'numbered'
            : 'todo';
      for (let j = 0; j < node.length; j += 1) {
        const li = node.get(j);
        if (li instanceof Y.XmlElement) {
          items.push({ element: li, listKind });
        }
      }
      continue;
    }

    items.push({ element: node });
  }

  return items;
}

/**
 * Returns child elements of a single block element (excluding its own primary paragraph text).
 */
export function collectNestedChildrenOfBlockElement(
  el: Y.XmlElement,
  listKind?: 'bullet' | 'numbered' | 'todo',
): Array<{ element: Y.XmlElement; listKind?: 'bullet' | 'numbered' | 'todo' }> {
  if (listKind) {
    // First paragraph inside listItem/taskItem is the item's own rich_text; subsequent elements are children
    const nested: Array<{ element: Y.XmlElement; listKind?: 'bullet' | 'numbered' | 'todo' }> = [];
    let skippedFirstParagraph = false;
    for (let i = 0; i < el.length; i += 1) {
      const child = el.get(i);
      if (!(child instanceof Y.XmlElement)) continue;
      if (!skippedFirstParagraph && child.nodeName === 'paragraph') {
        skippedFirstParagraph = true;
        continue;
      }
      if (
        child.nodeName === 'bulletList' ||
        child.nodeName === 'orderedList' ||
        child.nodeName === 'taskList'
      ) {
        nested.push(...collectChildYjsBlockElements(child));
      } else {
        nested.push({ element: child });
      }
    }
    return nested;
  }

  if (
    el.nodeName === 'toggle' ||
    el.nodeName === 'toggleHeading' ||
    el.nodeName === 'callout' ||
    el.nodeName === 'blockquote' ||
    el.nodeName === 'syncedBlock' ||
    el.nodeName === 'columnList' ||
    el.nodeName === 'column' ||
    el.nodeName === 'table'
  ) {
    return collectChildYjsBlockElements(el);
  }

  return [];
}

function formatFilePayload(
  url: string,
  caption: NotionRichText[] = [],
  name?: string,
): Record<string, unknown> {
  return {
    type: 'external',
    external: { url },
    caption,
    ...(name ? { name } : {}),
  };
}

export function yjsElementToNotionBlock(
  el: Y.XmlElement,
  parent: NotionParent,
  ctx: BlockMetadataContext,
  listKind?: 'bullet' | 'numbered' | 'todo',
  inTrash = false,
): NotionBlock {
  const id = getElementBlockId(el);
  const nested = collectNestedChildrenOfBlockElement(el, listKind);
  const hasChildren = nested.length > 0;
  const base = buildBaseBlockMeta(id, parent, hasChildren, inTrash, ctx);
  const color = normalizeColor(el.getAttribute('color') ?? el.getAttribute('bgColor'));

  if (listKind === 'bullet') {
    const p = getFirstChildElementByName(el, 'paragraph');
    const richText = p ? extractRichTextFromYjsElement(p) : extractRichTextFromYjsElement(el);
    return {
      ...base,
      type: 'bulleted_list_item',
      bulleted_list_item: { rich_text: richText, color },
    };
  }

  if (listKind === 'numbered') {
    const p = getFirstChildElementByName(el, 'paragraph');
    const richText = p ? extractRichTextFromYjsElement(p) : extractRichTextFromYjsElement(el);
    return {
      ...base,
      type: 'numbered_list_item',
      numbered_list_item: { rich_text: richText, color },
    };
  }

  if (listKind === 'todo' || el.nodeName === 'taskItem') {
    const p = getFirstChildElementByName(el, 'paragraph');
    const richText = p ? extractRichTextFromYjsElement(p) : extractRichTextFromYjsElement(el);
    const checkedAttr = el.getAttribute('checked');
    const checked = String(checkedAttr) === 'true';
    return {
      ...base,
      type: 'to_do',
      to_do: { rich_text: richText, checked, color },
    };
  }

  switch (el.nodeName) {
    case 'paragraph':
      return {
        ...base,
        type: 'paragraph',
        paragraph: { rich_text: extractRichTextFromYjsElement(el), color },
      };

    case 'heading': {
      const level = Math.min(4, Math.max(1, Number(el.getAttribute('level') ?? 1)));
      const key = `heading_${level}` as 'heading_1' | 'heading_2' | 'heading_3' | 'heading_4';
      return {
        ...base,
        type: key,
        [key]: {
          rich_text: extractRichTextFromYjsElement(el),
          color,
          is_toggleable: false,
        },
      };
    }

    case 'toggleHeading': {
      const level = Math.min(4, Math.max(1, Number(el.getAttribute('level') ?? 1)));
      const key = `heading_${level}` as 'heading_1' | 'heading_2' | 'heading_3' | 'heading_4';
      const summary = String(el.getAttribute('summary') ?? '');
      return {
        ...base,
        type: key,
        [key]: {
          rich_text: plainTextToRichText(summary),
          color,
          is_toggleable: true,
        },
      };
    }

    case 'toggle': {
      const summary = String(el.getAttribute('summary') ?? '');
      return {
        ...base,
        type: 'toggle',
        toggle: {
          rich_text: plainTextToRichText(summary),
          color,
        },
      };
    }

    case 'blockquote': {
      const firstP = getFirstChildElementByName(el, 'paragraph');
      const rt = firstP ? extractRichTextFromYjsElement(firstP) : extractRichTextFromYjsElement(el);
      return {
        ...base,
        type: 'quote',
        quote: { rich_text: rt, color },
      };
    }

    case 'callout': {
      const firstP = getFirstChildElementByName(el, 'paragraph');
      const rt = firstP ? extractRichTextFromYjsElement(firstP) : extractRichTextFromYjsElement(el);
      const emoji = String(el.getAttribute('icon') ?? '💡');
      return {
        ...base,
        type: 'callout',
        callout: {
          rich_text: rt,
          icon: { type: 'emoji', emoji },
          color,
        },
      };
    }

    case 'horizontalRule':
      return {
        ...base,
        type: 'divider',
        divider: {},
      };

    case 'codeBlock': {
      const language = String(el.getAttribute('language') ?? 'plain text');
      const caption = String(el.getAttribute('caption') ?? '');
      return {
        ...base,
        type: 'code',
        code: {
          rich_text: extractRichTextFromYjsElement(el),
          caption: plainTextToRichText(caption),
          language,
        },
      };
    }

    case 'blockEquation': {
      const expression = String(el.getAttribute('expression') ?? '');
      return {
        ...base,
        type: 'equation',
        equation: { expression },
      };
    }

    case 'imageBlock':
    case 'videoBlock':
    case 'audioBlock':
    case 'fileBlock':
    case 'pdfBlock': {
      const typeMap: Record<string, string> = {
        imageBlock: 'image',
        videoBlock: 'video',
        audioBlock: 'audio',
        fileBlock: 'file',
        pdfBlock: 'pdf',
      };
      const notionType = typeMap[el.nodeName] ?? 'file';
      const url = String(el.getAttribute('src') ?? el.getAttribute('url') ?? '');
      const caption = String(el.getAttribute('caption') ?? '');
      const name = el.getAttribute('filename') ? String(el.getAttribute('filename')) : undefined;
      return {
        ...base,
        type: notionType,
        [notionType]: formatFilePayload(url, plainTextToRichText(caption), name),
      };
    }

    case 'bookmarkBlock': {
      const url = String(el.getAttribute('url') ?? '');
      const caption = String(el.getAttribute('caption') ?? '');
      return {
        ...base,
        type: 'bookmark',
        bookmark: { url, caption: plainTextToRichText(caption) },
      };
    }

    case 'embedBlock': {
      const url = String(el.getAttribute('url') ?? '');
      const caption = String(el.getAttribute('caption') ?? '');
      return {
        ...base,
        type: 'embed',
        embed: { url, caption: plainTextToRichText(caption) },
      };
    }

    case 'childPage': {
      const title = String(el.getAttribute('title') ?? 'Untitled');
      return {
        ...base,
        type: 'child_page',
        child_page: { title },
      };
    }

    case 'childDatabase': {
      const title = String(el.getAttribute('title') ?? 'Untitled Database');
      return {
        ...base,
        type: 'child_database',
        child_database: { title },
      };
    }

    case 'linkToPage': {
      const targetId = String(el.getAttribute('targetPageId') ?? el.getAttribute('targetId') ?? '');
      return {
        ...base,
        type: 'link_to_page',
        link_to_page: { type: 'page_id', page_id: targetId },
      };
    }

    case 'syncedBlock': {
      const sourceBlockId = el.getAttribute('sourceBlockId');
      return {
        ...base,
        type: 'synced_block',
        synced_block: {
          synced_from: sourceBlockId ? { type: 'block_id', block_id: String(sourceBlockId) } : null,
        },
      };
    }

    case 'columnList':
      return { ...base, type: 'column_list', column_list: {} };

    case 'column':
      return { ...base, type: 'column', column: {} };

    case 'table': {
      const tableWidth = Number(el.getAttribute('tableWidth') ?? 2);
      const hasColumnHeader = String(el.getAttribute('hasColumnHeader')) === 'true';
      const hasRowHeader = String(el.getAttribute('hasRowHeader')) === 'true';
      return {
        ...base,
        type: 'table',
        table: {
          table_width: tableWidth,
          has_column_header: hasColumnHeader,
          has_row_header: hasRowHeader,
        },
      };
    }

    case 'tableRow': {
      const cells: NotionRichText[][] = [];
      for (let i = 0; i < el.length; i += 1) {
        const cell = el.get(i);
        if (cell instanceof Y.XmlElement) {
          const p = getFirstChildElementByName(cell, 'paragraph');
          cells.push(p ? extractRichTextFromYjsElement(p) : extractRichTextFromYjsElement(cell));
        }
      }
      return {
        ...base,
        type: 'table_row',
        table_row: { cells },
      };
    }

    case 'tableOfContents':
      return { ...base, type: 'table_of_contents', table_of_contents: { color } };

    case 'breadcrumb':
      return { ...base, type: 'breadcrumb', breadcrumb: {} };

    default:
      return {
        ...base,
        type: 'unsupported',
        unsupported: { block_type: el.nodeName },
      };
  }
}

export function topLevelBlockRowToNotionBlock(
  row: BlockRow,
  hasChildren: boolean,
  version: NegotiatedNotionVersion,
): NotionBlock {
  const createdTime =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : new Date(row.created_at).toISOString();
  const lastEditedTime =
    row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : new Date(row.updated_at).toISOString();
  const inTrash = row.deleted_at !== null || row.archived_at !== null;
  const parent: NotionParent = row.parent_id
    ? { type: 'page_id', page_id: row.parent_id }
    : { type: 'workspace', workspace: true };
  const actorId = row.created_by ?? row.workspace_id;
  const editorId = row.updated_by ?? actorId;

  const base = {
    object: 'block' as const,
    id: row.id,
    parent,
    created_time: createdTime,
    last_edited_time: lastEditedTime,
    created_by: { object: 'user' as const, id: actorId },
    last_edited_by: { object: 'user' as const, id: editorId },
    has_children: hasChildren,
    ...(version.usesArchivedAlias ? { archived: inTrash } : {}),
    in_trash: inTrash,
  };

  if (row.type === 'database') {
    return {
      ...base,
      type: 'child_database',
      child_database: { title: row.title },
    };
  }

  return {
    ...base,
    type: 'child_page',
    child_page: { title: row.title },
  };
}

function extractFileUrl(payload: Record<string, unknown>): string {
  const ext = payload['external'] as { url?: unknown } | undefined;
  if (ext && typeof ext.url === 'string') return ext.url;
  const file = payload['file'] as { url?: unknown } | undefined;
  if (file && typeof file.url === 'string') return file.url;
  if (typeof payload['url'] === 'string') return payload['url'];
  return '';
}

/**
 * Converts a Notion input block object into a Yjs `Y.XmlElement` (or list wrapper)
 * and inserts it into `target` at `insertIndex`. Returns the created block element
 * and listKind metadata.
 */
export function insertNotionBlockIntoYjs(
  target: Y.XmlFragment | Y.XmlElement,
  insertIndex: number,
  rawBlock: Record<string, unknown>,
): { element: Y.XmlElement; blockId: string; listKind?: 'bullet' | 'numbered' | 'todo' } {
  const rawType =
    typeof rawBlock['type'] === 'string' ? rawBlock['type'] : inferBlockType(rawBlock);
  if (!rawType) {
    throw new NotionApiError(400, 'validation_error', 'Block object must specify a valid "type"');
  }
  if (FORBIDDEN_AI_BLOCK_TYPES.has(rawType)) {
    throw new NotionApiError(
      400,
      'validation_error',
      `Block type "${rawType}" is not supported (R1: zero AI blocks)`,
    );
  }

  const payload =
    rawBlock[rawType] && typeof rawBlock[rawType] === 'object'
      ? (rawBlock[rawType] as Record<string, unknown>)
      : {};
  const blockId = createUuidV7();
  const rawChildren = Array.isArray(payload['children'])
    ? (payload['children'] as Record<string, unknown>[])
    : [];

  const appendNested = (parentEl: Y.XmlElement): void => {
    for (const child of rawChildren) {
      insertNotionBlockIntoYjs(parentEl, parentEl.length, child);
    }
  };

  switch (rawType) {
    case 'paragraph': {
      const el = new Y.XmlElement('paragraph');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      writeRichTextToYjsElement(el, normalizeRichTextInputs(payload['rich_text']));
      return { element: el, blockId };
    }

    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
    case 'heading_4': {
      const level = rawType.slice(-1);
      const isToggleable = Boolean(payload['is_toggleable']);
      const rt = normalizeRichTextInputs(payload['rich_text']);
      if (isToggleable) {
        const el = new Y.XmlElement('toggleHeading');
        target.insert(insertIndex, [el]);
        el.setAttribute('blockId', blockId);
        el.setAttribute('level', level);
        el.setAttribute('summary', extractPlainTextFromRichText(rt));
        el.setAttribute('open', 'false');
        if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
        appendNested(el);
        return { element: el, blockId };
      }
      const el = new Y.XmlElement('heading');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute('level', level);
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      writeRichTextToYjsElement(el, rt);
      return { element: el, blockId };
    }

    case 'bulleted_list_item': {
      const listEl = new Y.XmlElement('bulletList');
      target.insert(insertIndex, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(0, [itemEl]);
      itemEl.setAttribute('blockId', blockId);
      if (payload['color']) itemEl.setAttribute('color', normalizeColor(payload['color']));
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(0, [pEl]);
      writeRichTextToYjsElement(pEl, normalizeRichTextInputs(payload['rich_text']));
      appendNested(itemEl);
      return { element: itemEl, blockId, listKind: 'bullet' };
    }

    case 'numbered_list_item': {
      const listEl = new Y.XmlElement('orderedList');
      target.insert(insertIndex, [listEl]);
      const itemEl = new Y.XmlElement('listItem');
      listEl.insert(0, [itemEl]);
      itemEl.setAttribute('blockId', blockId);
      if (payload['color']) itemEl.setAttribute('color', normalizeColor(payload['color']));
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(0, [pEl]);
      writeRichTextToYjsElement(pEl, normalizeRichTextInputs(payload['rich_text']));
      appendNested(itemEl);
      return { element: itemEl, blockId, listKind: 'numbered' };
    }

    case 'to_do': {
      const listEl = new Y.XmlElement('taskList');
      target.insert(insertIndex, [listEl]);
      const itemEl = new Y.XmlElement('taskItem');
      listEl.insert(0, [itemEl]);
      itemEl.setAttribute('blockId', blockId);
      itemEl.setAttribute('checked', payload['checked'] ? 'true' : 'false');
      if (payload['color']) itemEl.setAttribute('color', normalizeColor(payload['color']));
      const pEl = new Y.XmlElement('paragraph');
      itemEl.insert(0, [pEl]);
      writeRichTextToYjsElement(pEl, normalizeRichTextInputs(payload['rich_text']));
      appendNested(itemEl);
      return { element: itemEl, blockId, listKind: 'todo' };
    }

    case 'toggle': {
      const el = new Y.XmlElement('toggle');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute(
        'summary',
        extractPlainTextFromRichText(normalizeRichTextInputs(payload['rich_text'])),
      );
      el.setAttribute('open', 'false');
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      appendNested(el);
      return { element: el, blockId };
    }

    case 'quote': {
      const el = new Y.XmlElement('blockquote');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      const pEl = new Y.XmlElement('paragraph');
      el.insert(0, [pEl]);
      writeRichTextToYjsElement(pEl, normalizeRichTextInputs(payload['rich_text']));
      appendNested(el);
      return { element: el, blockId };
    }

    case 'callout': {
      const el = new Y.XmlElement('callout');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      const icon = payload['icon'] as { emoji?: unknown } | undefined;
      el.setAttribute('icon', typeof icon?.emoji === 'string' ? icon.emoji : '💡');
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      const pEl = new Y.XmlElement('paragraph');
      el.insert(0, [pEl]);
      writeRichTextToYjsElement(pEl, normalizeRichTextInputs(payload['rich_text']));
      appendNested(el);
      return { element: el, blockId };
    }

    case 'divider': {
      const el = new Y.XmlElement('horizontalRule');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      return { element: el, blockId };
    }

    case 'code': {
      const el = new Y.XmlElement('codeBlock');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute(
        'language',
        typeof payload['language'] === 'string' ? payload['language'] : 'plain text',
      );
      if (payload['caption']) {
        el.setAttribute(
          'caption',
          extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
        );
      }
      writeRichTextToYjsElement(el, normalizeRichTextInputs(payload['rich_text']));
      return { element: el, blockId };
    }

    case 'equation': {
      const el = new Y.XmlElement('blockEquation');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute(
        'expression',
        typeof payload['expression'] === 'string' ? payload['expression'] : '',
      );
      return { element: el, blockId };
    }

    case 'image':
    case 'video':
    case 'audio':
    case 'file':
    case 'pdf': {
      const nodeMap: Record<string, string> = {
        image: 'imageBlock',
        video: 'videoBlock',
        audio: 'audioBlock',
        file: 'fileBlock',
        pdf: 'pdfBlock',
      };
      const el = new Y.XmlElement(nodeMap[rawType] ?? 'fileBlock');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute('src', extractFileUrl(payload));
      if (typeof payload['name'] === 'string') el.setAttribute('filename', payload['name']);
      if (payload['caption']) {
        el.setAttribute(
          'caption',
          extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
        );
      }
      return { element: el, blockId };
    }

    case 'bookmark': {
      const el = new Y.XmlElement('bookmarkBlock');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute('url', typeof payload['url'] === 'string' ? payload['url'] : '');
      if (payload['caption']) {
        el.setAttribute(
          'caption',
          extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
        );
      }
      return { element: el, blockId };
    }

    case 'embed': {
      const el = new Y.XmlElement('embedBlock');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute('url', typeof payload['url'] === 'string' ? payload['url'] : '');
      if (payload['caption']) {
        el.setAttribute(
          'caption',
          extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
        );
      }
      return { element: el, blockId };
    }

    case 'table_of_contents': {
      const el = new Y.XmlElement('tableOfContents');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      if (payload['color']) el.setAttribute('color', normalizeColor(payload['color']));
      return { element: el, blockId };
    }

    case 'breadcrumb': {
      const el = new Y.XmlElement('breadcrumb');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      return { element: el, blockId };
    }

    case 'column_list': {
      const el = new Y.XmlElement('columnList');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      appendNested(el);
      return { element: el, blockId };
    }

    case 'column': {
      const el = new Y.XmlElement('column');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      appendNested(el);
      return { element: el, blockId };
    }

    case 'table': {
      const el = new Y.XmlElement('table');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      el.setAttribute('tableWidth', String(Number(payload['table_width'] ?? 2)));
      el.setAttribute('hasColumnHeader', payload['has_column_header'] ? 'true' : 'false');
      el.setAttribute('hasRowHeader', payload['has_row_header'] ? 'true' : 'false');
      appendNested(el);
      return { element: el, blockId };
    }

    case 'table_row': {
      const el = new Y.XmlElement('tableRow');
      target.insert(insertIndex, [el]);
      el.setAttribute('blockId', blockId);
      const cells = Array.isArray(payload['cells']) ? payload['cells'] : [];
      for (const cellRichText of cells) {
        const cellEl = new Y.XmlElement('tableCell');
        el.insert(el.length, [cellEl]);
        const pEl = new Y.XmlElement('paragraph');
        cellEl.insert(0, [pEl]);
        writeRichTextToYjsElement(pEl, normalizeRichTextInputs(cellRichText));
      }
      return { element: el, blockId };
    }

    default:
      throw new NotionApiError(400, 'validation_error', `Unsupported block type "${rawType}"`);
  }
}

export function applyPatchToYjsElement(
  el: Y.XmlElement,
  patchBody: Record<string, unknown>,
  listKind?: 'bullet' | 'numbered' | 'todo',
): void {
  const payloadKey =
    listKind === 'bullet'
      ? 'bulleted_list_item'
      : listKind === 'numbered'
        ? 'numbered_list_item'
        : listKind === 'todo'
          ? 'to_do'
          : inferPatchKeyForYjsElement(el);

  const payload =
    payloadKey && patchBody[payloadKey] && typeof patchBody[payloadKey] === 'object'
      ? (patchBody[payloadKey] as Record<string, unknown>)
      : null;

  if (!payload) return;

  if (payload['color'] !== undefined) {
    el.setAttribute('color', normalizeColor(payload['color']));
  }

  if (listKind === 'todo' && payload['checked'] !== undefined) {
    el.setAttribute('checked', payload['checked'] ? 'true' : 'false');
  }

  if (el.nodeName === 'callout' && payload['icon'] && typeof payload['icon'] === 'object') {
    const iconObj = payload['icon'] as { emoji?: unknown };
    if (typeof iconObj.emoji === 'string' && iconObj.emoji.length > 0) {
      el.setAttribute('icon', iconObj.emoji);
    }
  }

  if (el.nodeName === 'toggle' || el.nodeName === 'toggleHeading') {
    if (payload['rich_text'] !== undefined) {
      el.setAttribute(
        'summary',
        extractPlainTextFromRichText(normalizeRichTextInputs(payload['rich_text'])),
      );
    }
    return;
  }

  if (el.nodeName === 'codeBlock') {
    if (typeof payload['language'] === 'string') {
      el.setAttribute('language', payload['language']);
    }
    if (payload['caption'] !== undefined) {
      el.setAttribute(
        'caption',
        extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
      );
    }
    if (payload['rich_text'] !== undefined) {
      while (el.length > 0) el.delete(0, 1);
      writeRichTextToYjsElement(el, normalizeRichTextInputs(payload['rich_text']));
    }
    return;
  }

  if (el.nodeName === 'blockEquation') {
    if (typeof payload['expression'] === 'string') {
      el.setAttribute('expression', payload['expression']);
    }
    return;
  }

  if (el.nodeName === 'bookmarkBlock' || el.nodeName === 'embedBlock') {
    if (typeof payload['url'] === 'string') el.setAttribute('url', payload['url']);
    if (payload['caption'] !== undefined) {
      el.setAttribute(
        'caption',
        extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
      );
    }
    return;
  }

  if (
    el.nodeName === 'imageBlock' ||
    el.nodeName === 'videoBlock' ||
    el.nodeName === 'audioBlock' ||
    el.nodeName === 'fileBlock' ||
    el.nodeName === 'pdfBlock'
  ) {
    const url = extractFileUrl(payload);
    if (url) el.setAttribute('src', url);
    if (payload['caption'] !== undefined) {
      el.setAttribute(
        'caption',
        extractPlainTextFromRichText(normalizeRichTextInputs(payload['caption'])),
      );
    }
    return;
  }

  if (payload['rich_text'] !== undefined) {
    const rt = normalizeRichTextInputs(payload['rich_text']);
    if (listKind || el.nodeName === 'blockquote' || el.nodeName === 'callout') {
      let p = getFirstChildElementByName(el, 'paragraph');
      if (!p) {
        p = new Y.XmlElement('paragraph');
        el.insert(0, [p]);
      } else {
        while (p.length > 0) p.delete(0, 1);
      }
      writeRichTextToYjsElement(p, rt);
    } else {
      while (el.length > 0) el.delete(0, 1);
      writeRichTextToYjsElement(el, rt);
    }
  }
}

function inferPatchKeyForYjsElement(el: Y.XmlElement): string | null {
  switch (el.nodeName) {
    case 'paragraph':
      return 'paragraph';
    case 'heading':
    case 'toggleHeading':
      return `heading_${Math.min(4, Math.max(1, Number(el.getAttribute('level') ?? 1)))}`;
    case 'toggle':
      return 'toggle';
    case 'blockquote':
      return 'quote';
    case 'callout':
      return 'callout';
    case 'codeBlock':
      return 'code';
    case 'blockEquation':
      return 'equation';
    case 'imageBlock':
      return 'image';
    case 'videoBlock':
      return 'video';
    case 'audioBlock':
      return 'audio';
    case 'fileBlock':
      return 'file';
    case 'pdfBlock':
      return 'pdf';
    case 'bookmarkBlock':
      return 'bookmark';
    case 'embedBlock':
      return 'embed';
    case 'tableOfContents':
      return 'table_of_contents';
    default:
      return null;
  }
}

function inferBlockType(rawBlock: Record<string, unknown>): string | null {
  const known = [
    'paragraph',
    'heading_1',
    'heading_2',
    'heading_3',
    'heading_4',
    'bulleted_list_item',
    'numbered_list_item',
    'to_do',
    'toggle',
    'quote',
    'callout',
    'divider',
    'code',
    'equation',
    'image',
    'video',
    'audio',
    'file',
    'pdf',
    'bookmark',
    'embed',
    'table_of_contents',
    'breadcrumb',
    'column_list',
    'column',
    'table',
    'table_row',
  ];
  for (const key of known) {
    if (key in rawBlock) return key;
  }
  return null;
}
