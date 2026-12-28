import { type LinkKind, isUuidV7 } from '@yesson/contracts';
import * as Y from 'yjs';

export interface ExtractedBlockProjection {
  blockUuid: string;
  blockType: string;
  position: number;
  plainText: string;
}

export interface ExtractedLink {
  sourceInnerBlockId: string | null;
  targetBlockId: string;
  kind: LinkKind;
}

export interface ExtractedPageProjections {
  projections: ExtractedBlockProjection[];
  links: ExtractedLink[];
}

const UUID_V7_IN_TEXT_REGEX =
  /\[\[([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]\]/gi;

const HREF_UUID_V7_REGEX =
  /(?:\/(?:pages|blocks)\/|yesson:\/\/block\/)([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})/i;

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function getUuidAttr(attrs: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = attrs[key];
    if (typeof val === 'string' && isUuidV7(val)) {
      return val.toLowerCase();
    }
  }
  return null;
}

function extractTargetFromHref(href: unknown): string | null {
  if (typeof href !== 'string') {
    return null;
  }
  const match = HREF_UUID_V7_REGEX.exec(href);
  if (match && match[1] && isUuidV7(match[1])) {
    return match[1].toLowerCase();
  }
  return null;
}

/**
 * Deterministically extracts searchable `block_projection` rows and outgoing
 * `link` edges from a Yjs document's ProseMirror/Tiptap `Y.XmlFragment`.
 */
export function extractProjectionsFromYDoc(
  ydoc: Y.Doc,
  pageBlockId: string,
  pageTitle: string,
): ExtractedPageProjections {
  const projections: ExtractedBlockProjection[] = [];
  const seenBlocks = new Set<string>();
  const linkMap = new Map<string, ExtractedLink>();

  const addLink = (
    sourceInnerBlockId: string | null,
    targetBlockId: string,
    kind: LinkKind,
  ): void => {
    const normalizedTarget = targetBlockId.toLowerCase();
    const normalizedSource = sourceInnerBlockId ? sourceInnerBlockId.toLowerCase() : null;
    const dedupeKey = `${normalizedSource ?? ''}|${normalizedTarget}|${kind}`;
    if (!linkMap.has(dedupeKey)) {
      linkMap.set(dedupeKey, {
        sourceInnerBlockId: normalizedSource,
        targetBlockId: normalizedTarget,
        kind,
      });
    }
  };

  // Position 0: Page root title projection so page titles are always FTS-searchable
  const normalizedPageId = pageBlockId.toLowerCase();
  seenBlocks.add(normalizedPageId);
  projections.push({
    blockUuid: normalizedPageId,
    blockType: 'page',
    position: 0,
    plainText: normalizeText(pageTitle),
  });

  const pmFragment = ydoc.getXmlFragment('prosemirror');
  const fragment = pmFragment.length > 0 ? pmFragment : ydoc.getXmlFragment('default');

  const inspectXmlText = (xmlText: Y.XmlText, enclosingBlockId: string | null): string => {
    const delta = xmlText.toDelta() as Array<{
      insert?: unknown;
      attributes?: Record<string, unknown>;
    }>;

    let textAcc = '';
    for (const op of delta) {
      if (typeof op.insert === 'string') {
        textAcc += op.insert;

        // Extract inline [[uuidv7]] wikilinks
        UUID_V7_IN_TEXT_REGEX.lastIndex = 0;
        let match: RegExpExecArray | null = UUID_V7_IN_TEXT_REGEX.exec(op.insert);
        while (match !== null) {
          if (match[1]) {
            addLink(enclosingBlockId, match[1], 'wikilink');
          }
          match = UUID_V7_IN_TEXT_REGEX.exec(op.insert);
        }
      }

      if (op.attributes) {
        const linkAttr = op.attributes['link'];
        if (linkAttr && typeof linkAttr === 'object') {
          const hrefTarget = extractTargetFromHref((linkAttr as Record<string, unknown>)['href']);
          if (hrefTarget) {
            addLink(enclosingBlockId, hrefTarget, 'wikilink');
          }
        }
        const mentionAttr = op.attributes['mention'];
        if (mentionAttr && typeof mentionAttr === 'object') {
          const mentionRec = mentionAttr as Record<string, unknown>;
          const mentionKind = mentionRec['kind'];
          if (mentionKind === undefined || mentionKind === 'page') {
            const target = getUuidAttr(mentionRec, [
              'targetId',
              'targetBlockId',
              'blockId',
              'pageId',
              'id',
            ]);
            if (target) {
              const linkKind: LinkKind = mentionRec['trigger'] === '[[' ? 'wikilink' : 'mention';
              addLink(enclosingBlockId, target, linkKind);
            }
          }
        }
      }
    }

    return textAcc;
  };

  const walkNode = (node: Y.XmlElement | Y.XmlText, enclosingBlockId: string | null): void => {
    if (node instanceof Y.XmlText) {
      inspectXmlText(node, enclosingBlockId);
      return;
    }

    const attrs = node.getAttributes() as Record<string, unknown>;
    const ownBlockId = getUuidAttr(attrs, ['blockId']);
    const activeBlockId = ownBlockId ?? enclosingBlockId;

    // Extract element-level link edges
    if (
      node.nodeName === 'childPage' ||
      node.nodeName === 'pageLink' ||
      node.nodeName === 'linkToPage'
    ) {
      const target = getUuidAttr(attrs, ['targetPageId', 'targetBlockId', 'pageId', 'targetId']);
      if (target && target !== normalizedPageId) {
        addLink(activeBlockId, target, 'wikilink');
      }
    } else if (node.nodeName === 'mention') {
      const mentionKind = attrs['kind'];
      if (mentionKind === undefined || mentionKind === 'page') {
        const target = getUuidAttr(attrs, ['targetId', 'targetBlockId', 'pageId', 'id']);
        if (target && target !== normalizedPageId) {
          const linkKind: LinkKind = attrs['trigger'] === '[[' ? 'wikilink' : 'mention';
          addLink(activeBlockId, target, linkKind);
        }
      }
    } else if (node.nodeName === 'syncedBlock') {
      const target = getUuidAttr(attrs, [
        'sourcePageId',
        'syncedFromBlockId',
        'sourceBlockId',
        'targetBlockId',
      ]);
      if (target && target !== normalizedPageId) {
        addLink(activeBlockId, target, 'synced_block');
      }
    } else if (node.nodeName === 'embed' || node.nodeName === 'embedBlock') {
      const target = getUuidAttr(attrs, ['targetBlockId', 'pageId']);
      if (target && target !== normalizedPageId) {
        addLink(activeBlockId, target, 'embed');
      }
    }

    // Collect direct text owned by this element (e.g. summary attr + direct XmlText children)
    const directTextParts: string[] = [];
    if (typeof attrs['summary'] === 'string' && attrs['summary'].trim().length > 0) {
      directTextParts.push(attrs['summary']);
    }

    const childElements: Y.XmlElement[] = [];
    for (let i = 0; i < node.length; i += 1) {
      const child = node.get(i);
      if (child instanceof Y.XmlText) {
        const chunk = inspectXmlText(child, activeBlockId);
        if (chunk.length > 0) {
          directTextParts.push(chunk);
        }
      } else if (child instanceof Y.XmlElement) {
        childElements.push(child);
      }
    }

    if (ownBlockId && !seenBlocks.has(ownBlockId)) {
      seenBlocks.add(ownBlockId);
      projections.push({
        blockUuid: ownBlockId,
        blockType: node.nodeName,
        position: projections.length,
        plainText: normalizeText(directTextParts.join(' ')),
      });
    }

    for (const childEl of childElements) {
      walkNode(childEl, activeBlockId);
    }
  };

  for (let i = 0; i < fragment.length; i += 1) {
    const child = fragment.get(i);
    if (child instanceof Y.XmlElement || child instanceof Y.XmlText) {
      walkNode(child, null);
    }
  }

  const links = Array.from(linkMap.values()).sort((a, b) => {
    const aKey = `${a.sourceInnerBlockId ?? ''}|${a.targetBlockId}|${a.kind}`;
    const bKey = `${b.sourceInnerBlockId ?? ''}|${b.targetBlockId}|${b.kind}`;
    return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
  });

  return { projections, links };
}

/**
 * Encodes plain-text paragraph blocks into a valid Yjs `prosemirror` `Y.XmlFragment`
 * binary snapshot (round-trips identically through `extractProjectionsFromYDoc`).
 */
export function encodeParagraphBlocksToYjsSnapshot(
  blocks: readonly { blockUuid: string; text: string }[],
): Buffer {
  const ydoc = new Y.Doc();
  try {
    const frag = ydoc.getXmlFragment('prosemirror');
    for (const blk of blocks) {
      const para = new Y.XmlElement('paragraph');
      para.setAttribute('blockId', blk.blockUuid);
      const txt = new Y.XmlText();
      txt.insert(0, blk.text);
      para.insert(0, [txt]);
      frag.push([para]);
    }
    return Buffer.from(Y.encodeStateAsUpdate(ydoc));
  } finally {
    ydoc.destroy();
  }
}
