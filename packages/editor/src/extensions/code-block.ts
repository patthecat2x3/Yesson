import { mergeAttributes, Node, textblockTypeInputRule } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { createUuidV7 } from '@yesson/contracts';
import { common, createLowlight } from 'lowlight';

export type MermaidViewMode = 'code' | 'preview' | 'split';

export const CODE_BLOCK_LANGUAGES = [
  'plain',
  'typescript',
  'javascript',
  'python',
  'sql',
  'bash',
  'json',
  'html',
  'css',
  'rust',
  'go',
  'yaml',
  'markdown',
  'mermaid',
] as const;

export type CodeBlockLanguage = (typeof CODE_BLOCK_LANGUAGES)[number];

export interface CodeBlockAttributes {
  language: string;
  wrap: boolean;
  caption: string;
  mermaidMode: MermaidViewMode;
}

const lowlight = createLowlight(common);
export const codeHighlightPluginKey = new PluginKey<DecorationSet>('yessonCodeHighlight');

interface HastNode {
  type: string;
  value?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function collectHighlightDecorations(
  nodes: readonly HastNode[],
  startOffset: number,
  decos: Decoration[],
  inheritedClasses: string[] = [],
): number {
  let cursor = startOffset;
  for (const child of nodes) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const len = child.value.length;
      if (len > 0 && inheritedClasses.length > 0) {
        decos.push(
          Decoration.inline(cursor, cursor + len, {
            class: inheritedClasses.join(' '),
          }),
        );
      }
      cursor += len;
    } else if (child.type === 'element' && Array.isArray(child.children)) {
      const classes = [...inheritedClasses, ...(child.properties?.className ?? [])];
      cursor = collectHighlightDecorations(child.children, cursor, decos, classes);
    }
  }
  return cursor;
}

function buildCodeDecorations(doc: ProseMirrorNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') {
      return true;
    }
    const language = String(node.attrs['language'] ?? 'plain').toLowerCase();
    const code = node.textContent;
    if (!code || language === 'plain' || language === 'mermaid') {
      return false;
    }
    try {
      const tree = lowlight.registered(language)
        ? lowlight.highlight(language, code)
        : lowlight.highlightAuto(code);
      collectHighlightDecorations(tree.children as unknown as HastNode[], pos + 1, decos);
    } catch {
      // Fallback gracefully on unknown language
    }
    return false;
  });
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    yessonCodeBlock: {
      setCodeBlock: (attributes?: Partial<CodeBlockAttributes>) => ReturnType;
      toggleCodeBlock: (attributes?: Partial<CodeBlockAttributes>) => ReturnType;
      setCodeBlockLanguage: (pos: number, language: string) => ReturnType;
      toggleCodeBlockWrap: (pos: number) => ReturnType;
      setCodeBlockCaption: (pos: number, caption: string) => ReturnType;
      setCodeBlockMermaidMode: (pos: number, mode: MermaidViewMode) => ReturnType;
      insertMermaidBlock: (diagram?: string) => ReturnType;
    };
  }
}

const BACKTICK_FENCE_RE = /^```([a-z0-9_+-]*)?[\s\n]$/i;
const TILDE_FENCE_RE = /^~~~([a-z0-9_+-]*)?[\s\n]$/i;

/**
 * Rich Notion-parity Code Block (SDD-01 §2.4):
 * - Lowlight syntax highlighting decorations
 * - Language picker, copy button, line-wrap toggle, caption
 * - Mermaid `code` / `preview` / `split` mode
 * Keeps node name `codeBlock` for full backward compatibility with StarterKit & Markdown codec.
 */
export const CodeBlockNode = Node.create({
  name: 'codeBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,

  addAttributes() {
    return {
      language: {
        default: 'plain',
        parseHTML: (el) =>
          el.getAttribute('data-language') ??
          el.querySelector('code')?.className.replace(/^language-/, '') ??
          'plain',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-language': String(attrs['language'] ?? 'plain'),
        }),
      },
      wrap: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-wrap') === 'true',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-wrap': String(Boolean(attrs['wrap'])),
        }),
      },
      caption: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-caption') ?? '',
        renderHTML: (attrs: Record<string, unknown>) => {
          const cap = String(attrs['caption'] ?? '');
          return cap.length > 0 ? { 'data-caption': cap } : {};
        },
      },
      mermaidMode: {
        default: 'split',
        parseHTML: (el) => (el.getAttribute('data-mermaid-mode') as MermaidViewMode) ?? 'split',
        renderHTML: (attrs: Record<string, unknown>) => ({
          'data-mermaid-mode': String(attrs['mermaidMode'] ?? 'split'),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'pre', preserveWhitespace: 'full' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const lang = String(node.attrs['language'] ?? 'plain');
    return [
      'pre',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'code-block',
        class: `yesson-code-block ${node.attrs['wrap'] ? 'yesson-code-wrap' : ''}`.trim(),
      }),
      ['code', { class: lang ? `language-${lang}` : undefined }, 0],
    ];
  },

  addCommands() {
    return {
      setCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.setNode(this.name, attributes),

      toggleCodeBlock:
        (attributes) =>
        ({ commands }) =>
          commands.toggleNode(this.name, 'paragraph', attributes),

      setCodeBlockLanguage:
        (pos, language) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                language,
              }),
            );
          }
          return true;
        },

      toggleCodeBlockWrap:
        (pos) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                wrap: !node.attrs['wrap'],
              }),
            );
          }
          return true;
        },

      setCodeBlockCaption:
        (pos, caption) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                caption,
              }),
            );
          }
          return true;
        },

      setCodeBlockMermaidMode:
        (pos, mode) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node || node.type.name !== this.name) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                mermaidMode: mode,
              }),
            );
          }
          return true;
        },

      insertMermaidBlock:
        (diagram = 'graph TD\n  A[Start] --> B[End]') =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: {
              blockId: createUuidV7(),
              language: 'mermaid',
              mermaidMode: 'split',
            },
            content: [{ type: 'text', text: diagram }],
          }),
    };
  },

  addInputRules() {
    return [
      textblockTypeInputRule({
        find: BACKTICK_FENCE_RE,
        type: this.type,
        getAttributes: (match) => ({
          language: match[1] ? match[1].toLowerCase() : 'plain',
        }),
      }),
      textblockTypeInputRule({
        find: TILDE_FENCE_RE,
        type: this.type,
        getAttributes: (match) => ({
          language: match[1] ? match[1].toLowerCase() : 'plain',
        }),
      }),
    ];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: codeHighlightPluginKey,
        state: {
          init: (_config, state) => buildCodeDecorations(state.doc),
          apply(tr, prev, oldState, newState) {
            if (!tr.docChanged) {
              return prev;
            }
            // Fast path: if cursor edit is strictly inside a non-code textblock and childCount unchanged,
            // map existing decorations in O(1) instead of re-highlighting all code blocks.
            const { $from } = newState.selection;
            if (
              oldState.doc.childCount === newState.doc.childCount &&
              $from.parent.isTextblock &&
              $from.parent.type.name !== 'codeBlock' &&
              oldState.selection.$from.parent.type.name !== 'codeBlock'
            ) {
              return prev.map(tr.mapping, tr.doc);
            }
            return buildCodeDecorations(newState.doc);
          },
        },
        props: {
          decorations(state) {
            return codeHighlightPluginKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
