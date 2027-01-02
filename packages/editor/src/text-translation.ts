import { createUuidV7 } from '@yesson/contracts';
import type { JSONContent } from '@tiptap/core';
import { Fragment, type Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';

/**
 * Swaps the readable text of blocks for a translation while the blocks themselves stay as they
 * are. Text is handled in runs: the text between two inline objects, such as mentions.
 */
export interface TranslatableRun {
  /** Runs of the same paragraph, heading or other line of text share this number. */
  line: number;
  /** Node type of that line, such as `paragraph` or `heading`. */
  lineType: string;
  text: string;
  /** Formatting that covers only part of the run, such as one bold word, cannot be kept. */
  losesFormatting: boolean;
}

/** Not read or changed: code is not prose, and synced blocks are shared with other pages. */
const SKIPPED_NODE_TYPES = new Set(['codeBlock', 'syncedBlock']);
/** Marks that tie text to a comment or a suggested edit, which a copy must not repeat. */
const REVIEW_MARK_TYPES = new Set(['commentAnchor', 'suggestionInsert', 'suggestionDelete']);

type Mark = NonNullable<JSONContent['marks']>[number];

const hasMark = (node: JSONContent, type: string): boolean =>
  node.marks?.some((mark) => mark.type === type) ?? false;
const isRunText = (node: JSONContent): boolean =>
  node.type === 'text' && !hasMark(node, 'suggestionDelete');
const sameMark = (a: Mark, b: Mark): boolean => JSON.stringify(a) === JSON.stringify(b);

interface RunLocation extends TranslatableRun {
  nodes: JSONContent[];
  leading: string;
  trailing: string;
}

function toRun(nodes: JSONContent[], line: number, lineType: string): RunLocation | null {
  const full = nodes.map((node) => node.text ?? '').join('');
  const text = full.trim();
  // Numbers, dates and punctuation read the same in every language.
  if (!/\p{L}/u.test(text)) return null;
  const start = full.indexOf(text);
  const formatting = (node: JSONContent) =>
    JSON.stringify(node.marks?.filter((mark) => !REVIEW_MARK_TYPES.has(mark.type)) ?? []);
  return {
    nodes,
    line,
    lineType,
    text,
    leading: full.slice(0, start),
    trailing: full.slice(start + text.length),
    losesFormatting: nodes.some((node) => formatting(node) !== formatting(nodes[0]!)),
  };
}

/** Rebuilds `nodes`, passing every run to `replace`. The only place that decides what a run is. */
function mapRuns(
  nodes: readonly JSONContent[],
  replace: (run: RunLocation) => JSONContent[],
): JSONContent[] {
  let line = 0;
  const visit = (children: readonly JSONContent[], parentType: string): JSONContent[] => {
    if (!children.some((child) => child.type === 'text')) {
      return children.map((child) =>
        child.content && !SKIPPED_NODE_TYPES.has(child.type ?? '')
          ? { ...child, content: visit(child.content, child.type ?? '') }
          : child,
      );
    }
    const output: JSONContent[] = [];
    let pending: JSONContent[] = [];
    const flush = () => {
      const run = pending.length > 0 ? toRun(pending, line, parentType) : null;
      output.push(...(run ? replace(run) : pending));
      pending = [];
    };
    for (const child of children) {
      if (isRunText(child)) {
        pending.push(child);
      } else {
        flush();
        output.push(child);
      }
    }
    flush();
    line += 1;
    return output;
  };
  return visit(nodes, 'paragraph');
}

export function extractTranslatableRuns(nodes: readonly JSONContent[]): TranslatableRun[] {
  const runs: TranslatableRun[] = [];
  mapRuns(nodes, (run) => {
    const { line, lineType, text, losesFormatting } = run;
    runs.push({ line, lineType, text, losesFormatting });
    return run.nodes;
  });
  return runs;
}

/** `translations` holds one entry per run, in the order of `extractTranslatableRuns`. */
export function applyTranslations(
  nodes: readonly JSONContent[],
  translations: readonly string[],
): JSONContent[] {
  let index = 0;
  return mapRuns(nodes, (run) => {
    const translation = translations[index]?.trim();
    index += 1;
    if (!translation) return run.nodes;
    const [first, ...rest] = run.nodes;
    const marks = (first!.marks ?? []).filter((mark) =>
      rest.every((node) => node.marks?.some((other) => sameMark(mark, other))),
    );
    return [
      {
        type: 'text',
        text: `${run.leading}${translation}${run.trailing}`,
        ...(marks.length > 0 ? { marks } : {}),
      },
    ];
  });
}

/**
 * Makes blocks independent of the ones they were copied from: new block IDs, no comments, and
 * text that was suggested for deletion left out.
 */
export function detachCopiedBlocks(nodes: readonly JSONContent[]): JSONContent[] {
  return nodes
    .filter((node) => !hasMark(node, 'suggestionDelete'))
    .map((node) => {
      const copy: JSONContent = { ...node };
      if (node.attrs && 'blockId' in node.attrs) {
        copy.attrs = { ...node.attrs, blockId: createUuidV7() };
      }
      if (node.marks) {
        const marks = node.marks.filter((mark) => !REVIEW_MARK_TYPES.has(mark.type));
        if (marks.length > 0) copy.marks = marks;
        else delete copy.marks;
      }
      if (node.content) copy.content = detachCopiedBlocks(node.content);
      return copy;
    });
}

export type TranslationTarget =
  { kind: 'range'; from: number; to: number } | { kind: 'blocks'; blockIds: readonly string[] };

interface LocatedBlock {
  node: ProseMirrorNode;
  pos: number;
}

/** The chosen blocks in document order. A block inside another chosen block is not repeated. */
function locateBlocks(doc: ProseMirrorNode, blockIds: readonly string[]): LocatedBlock[] {
  const wanted = new Set(blockIds);
  const found: LocatedBlock[] = [];
  doc.descendants((node, pos) => {
    if (!wanted.has(node.attrs['blockId'] as string)) return true;
    found.push({ node, pos });
    return false;
  });
  return found;
}

const toJson = (fragment: Fragment): JSONContent[] => (fragment.toJSON() ?? []) as JSONContent[];

/** Current content of the target, or `null` when it is no longer in the document. */
export function readTranslationTarget(
  state: EditorState,
  target: TranslationTarget,
): JSONContent[] | null {
  if (target.kind === 'blocks') {
    const blocks = locateBlocks(state.doc, target.blockIds);
    return blocks.length > 0 ? blocks.map(({ node }) => node.toJSON() as JSONContent) : null;
  }
  const { from, to } = target;
  if (from >= to || to > state.doc.content.size) return null;
  return toJson(state.doc.slice(from, to).content);
}

/** Replaces the text of the target. Blocks keep their type, ID and position. */
export function replaceWithTranslation(
  state: EditorState,
  target: TranslationTarget,
  translations: readonly string[],
): Transaction | null {
  const current = readTranslationTarget(state, target);
  if (!current) return null;
  const translated = applyTranslations(current, translations);
  const { tr, schema } = state;
  if (target.kind === 'blocks') {
    const blocks = locateBlocks(state.doc, target.blockIds);
    // Last block first, so the positions of the blocks before it stay valid.
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const { node, pos } = blocks[i]!;
      tr.replaceWith(pos, pos + node.nodeSize, schema.nodeFromJSON(translated[i]));
    }
    return tr;
  }
  const { openStart, openEnd } = state.doc.slice(target.from, target.to);
  return tr.replace(
    target.from,
    target.to,
    new Slice(Fragment.fromJSON(schema, translated), openStart, openEnd),
  );
}

function fitsAt(parent: ProseMirrorNode, index: number, nodes: readonly ProseMirrorNode[]) {
  try {
    for (const node of nodes) node.check();
  } catch {
    return false;
  }
  return parent.canReplace(index, index, Fragment.from(nodes));
}

/** Inserts translated copies under the target, which stays as it is. */
export function insertTranslationBelow(
  state: EditorState,
  target: TranslationTarget,
  translations: readonly string[],
): Transaction | null {
  const { doc, schema, tr } = state;
  const paragraph = schema.nodes['paragraph']!;

  let source: JSONContent[];
  let pos: number;
  if (target.kind === 'blocks') {
    const blocks = locateBlocks(doc, target.blockIds);
    const last = blocks[blocks.length - 1];
    if (!last) return null;
    source = blocks.map(({ node }) => node.toJSON() as JSONContent);
    pos = last.pos + last.node.nodeSize;
    // An indented group is one wrapper: its first child is the block, the rest is nested below it.
    const $last = doc.resolve(last.pos);
    if ($last.parent.type.name === 'nestedBlock' && $last.index() === 0) pos = $last.after();
  } else {
    if (!readTranslationTarget(state, target)) return null;
    const $to = doc.resolve(target.to);
    let depth = doc.resolve(target.from).sharedDepth(target.to);
    if ($to.node(depth).isTextblock) depth -= 1;
    // Go up until a new paragraph fits, for example out of a list or a table row.
    while (depth > 0) {
      const index = $to.indexAfter(depth);
      if ($to.node(depth).canReplaceWith(index, index, paragraph)) break;
      depth -= 1;
    }
    pos = $to.depth > depth ? $to.after(depth + 1) : target.to;
    let content = doc.slice(target.from, target.to, true).content;
    for (let level = 0; level < depth; level += 1) content = content.firstChild!.content;
    source = toJson(content);
  }

  const copies = detachCopiedBlocks(applyTranslations(source, translations));
  const $pos = doc.resolve(pos);
  let nodes = copies.map((json) => schema.nodeFromJSON(json));
  if (!fitsAt($pos.parent, $pos.index(), nodes)) {
    // Part of a structure, such as one table cell: keep the text as plain paragraphs.
    nodes = [];
    for (const json of copies) {
      const node = schema.nodeFromJSON(json);
      const addLine = (line: ProseMirrorNode) => {
        if (line.content.size > 0) {
          nodes.push(paragraph.create({ blockId: createUuidV7() }, line.content));
        }
      };
      if (node.isTextblock) addLine(node);
      else {
        node.descendants((child) => {
          if (child.isTextblock) addLine(child);
          return !child.isTextblock;
        });
      }
    }
  }
  return nodes.length > 0 ? tr.insert(pos, nodes).scrollIntoView() : null;
}
