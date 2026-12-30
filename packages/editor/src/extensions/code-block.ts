import { mergeAttributes, Node, textblockTypeInputRule } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { createUuidV7 } from '@yesson/contracts';
import { common, createLowlight } from 'lowlight';
import { blockVirtualizeKey } from './block-virtualization.js';

export type MermaidViewMode = 'code' | 'preview' | 'split';

/**
 * Full 65+ Notion-parity language catalog for searchable Code Block language picker.
 */
export const CODE_BLOCK_LANGUAGES = [
  'plain',
  'abap',
  'arduino',
  'bash',
  'basic',
  'c',
  'clojure',
  'coffeescript',
  'cpp',
  'csharp',
  'css',
  'dart',
  'diff',
  'docker',
  'elixir',
  'elm',
  'erlang',
  'fortran',
  'fsharp',
  'gherkin',
  'glsl',
  'go',
  'graphql',
  'groovy',
  'haskell',
  'html',
  'ini',
  'java',
  'javascript',
  'json',
  'julia',
  'kotlin',
  'latex',
  'less',
  'lisp',
  'lua',
  'makefile',
  'markdown',
  'matlab',
  'mermaid',
  'nix',
  'objectivec',
  'ocaml',
  'pascal',
  'perl',
  'php',
  'powershell',
  'prolog',
  'protobuf',
  'python',
  'r',
  'ruby',
  'rust',
  'scala',
  'scheme',
  'scss',
  'shell',
  'solidity',
  'sql',
  'swift',
  'toml',
  'typescript',
  'vbnet',
  'verilog',
  'vhdl',
  'wasm',
  'xml',
  'yaml',
  'zig',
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
const CODE_REHIGHLIGHT_META = 'yessonCodeRehighlightPos';

const LANGUAGE_ALIASES: Record<string, string> = {
  html: 'xml',
  docker: 'bash',
  shell: 'bash',
  powershell: 'bash',
  toml: 'ini',
  tsx: 'typescript',
  jsx: 'javascript',
  sh: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  cs: 'csharp',
  kt: 'kotlin',
  js: 'javascript',
  ts: 'typescript',
};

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

function buildDecorationsForSingleCodeBlock(node: ProseMirrorNode, pos: number): Decoration[] {
  const decos: Decoration[] = [];
  if (node.type.name !== 'codeBlock') return decos;
  const rawLang = String(node.attrs['language'] ?? 'plain').toLowerCase();
  const code = node.textContent;
  if (!code || rawLang === 'plain' || rawLang === 'mermaid') {
    return decos;
  }
  const resolvedLang = LANGUAGE_ALIASES[rawLang] ?? rawLang;
  try {
    const tree = lowlight.registered(resolvedLang)
      ? lowlight.highlight(resolvedLang, code)
      : lowlight.highlightAuto(code);
    collectHighlightDecorations(tree.children as unknown as HastNode[], pos + 1, decos);
  } catch {
    // Fallback gracefully on unknown language
  }
  return decos;
}

const CODE_WINDOW_THRESHOLD = 200;
const CODE_WINDOW_RADIUS = 70;

function buildCodeDecorationsForRange(
  doc: ProseMirrorNode,
  startIndex: number,
  endIndex: number,
): DecorationSet {
  const count = doc.childCount;
  if (count === 0) return DecorationSet.empty;
  const clampedStart = Math.max(0, Math.min(count - 1, startIndex));
  const clampedEnd = Math.max(clampedStart, Math.min(count - 1, endIndex));
  const decos: Decoration[] = [];
  let pos = 0;
  for (let i = 0; i <= clampedEnd; i += 1) {
    const child = doc.child(i);
    if (i >= clampedStart) {
      if (child.type.name === 'codeBlock') {
        const blockDecos = buildDecorationsForSingleCodeBlock(child, pos);
        for (const d of blockDecos) decos.push(d);
      } else if (!child.isTextblock && child.content.size > 0) {
        const basePos = pos + 1;
        child.descendants((nested, relPos) => {
          if (nested.type.name !== 'codeBlock') return true;
          const blockDecos = buildDecorationsForSingleCodeBlock(nested, basePos + relPos);
          for (const d of blockDecos) decos.push(d);
          return false;
        });
      }
    }
    pos += child.nodeSize;
  }
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

function buildCodeDecorations(doc: ProseMirrorNode, centerIndex = 0): DecorationSet {
  // On large virtualized documents (>= 200 blocks), highlight ONLY code blocks inside the
  // active visible window so hydrating/switching to a 3k-5k block page never runs Lowlight
  // synchronously across hundreds of off-screen code blocks (PERF-003).
  if (doc.childCount >= CODE_WINDOW_THRESHOLD) {
    return buildCodeDecorationsForRange(
      doc,
      centerIndex - CODE_WINDOW_RADIUS,
      centerIndex + CODE_WINDOW_RADIUS,
    );
  }
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') {
      return true;
    }
    const blockDecos = buildDecorationsForSingleCodeBlock(node, pos);
    for (const d of blockDecos) decos.push(d);
    return false;
  });
  return decos.length > 0 ? DecorationSet.create(doc, decos) : DecorationSet.empty;
}

function patchSingleCodeBlockDecorations(
  prev: DecorationSet,
  doc: ProseMirrorNode,
  blockPos: number,
): DecorationSet {
  const node = doc.nodeAt(blockPos);
  if (!node || node.type.name !== 'codeBlock') {
    return prev;
  }
  const existing = prev.find(blockPos, blockPos + node.nodeSize);
  const cleaned = existing.length > 0 ? prev.remove(existing) : prev;
  const fresh = buildDecorationsForSingleCodeBlock(node, blockPos);
  return fresh.length > 0 ? cleaned.add(doc, fresh) : cleaned;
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
 * Rich Notion-parity Code Block (SDD-01 §2.4, P-M07-03):
 * - Interactive NodeView with hover portal chrome (65+ searchable language picker,
 *   Copy / Caption / Wrap / `...`, inline Mermaid `Code | Preview | Split`)
 * - Keyboard ergonomics: `Tab` indent, `Shift+Tab` outdent, `Enter` auto-indent, `Mod+Enter` exit
 * - Debounced single-block Lowlight highlighting (never re-highlights untouched code blocks)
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

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'yesson-code-block-wrap';
      const fallbackPortalId = `code:${String(node.attrs['blockId'] || createUuidV7())}`;
      dom.setAttribute('data-code-portal-id', fallbackPortalId);

      const topChrome = document.createElement('div');
      topChrome.className = 'yesson-code-chrome-top';
      topChrome.contentEditable = 'false';

      const pre = document.createElement('pre');
      pre.setAttribute('data-type', 'code-block');

      const codeEl = document.createElement('code');
      pre.appendChild(codeEl);

      // Clicking anywhere in empty <pre> padding reliably focuses inside the code block
      pre.addEventListener('click', (e) => {
        if (e.target === pre) {
          const pos = typeof getPos === 'function' ? getPos() : undefined;
          if (typeof pos === 'number') {
            editor.commands.focus(pos + 1);
          }
        }
      });

      const bottomChrome = document.createElement('div');
      bottomChrome.className = 'yesson-code-chrome-bottom';
      bottomChrome.contentEditable = 'false';

      dom.appendChild(topChrome);
      dom.appendChild(pre);
      dom.appendChild(bottomChrome);

      const syncDom = (n: ProseMirrorNode) => {
        const blockId = n.attrs['blockId'] as string | null | undefined;
        const lang = String(n.attrs['language'] ?? 'plain');
        const wrap = Boolean(n.attrs['wrap']);
        const caption = String(n.attrs['caption'] ?? '');
        const mermaidMode = String(n.attrs['mermaidMode'] ?? 'split');

        if (blockId) {
          dom.setAttribute('data-block-id', blockId);
          dom.setAttribute('data-code-portal-id', `code:${blockId}`);
        }
        dom.setAttribute('data-language', lang);
        dom.setAttribute('data-wrap', String(wrap));
        dom.setAttribute('data-mermaid-mode', mermaidMode);
        if (caption) dom.setAttribute('data-caption', caption);
        else dom.removeAttribute('data-caption');

        pre.setAttribute('data-language', lang);
        pre.setAttribute('data-wrap', String(wrap));
        pre.setAttribute('data-mermaid-mode', mermaidMode);
        pre.className = `yesson-code-block ${wrap ? 'yesson-code-wrap' : ''}`.trim();
        pre.style.display = lang === 'mermaid' && mermaidMode === 'preview' ? 'none' : '';
        codeEl.className = lang ? `language-${lang}` : '';
      };

      syncDom(node);

      return {
        dom,
        contentDOM: codeEl,
        update(updatedNode) {
          if (updatedNode.type.name !== 'codeBlock') return false;
          syncDom(updatedNode);
          return true;
        },
        ignoreMutation(mutation) {
          if (
            mutation.target === topChrome ||
            topChrome.contains(mutation.target) ||
            mutation.target === bottomChrome ||
            bottomChrome.contains(mutation.target)
          ) {
            return true;
          }
          if (
            mutation.type === 'attributes' &&
            (mutation.target === dom || mutation.target === pre || mutation.target === codeEl)
          ) {
            return true;
          }
          return false;
        },
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => {
        const { state, view } = this.editor;
        const { $from, $to } = state.selection;
        if ($from.parent.type.name !== this.name) return false;
        if ($from.pos === $to.pos) {
          view.dispatch(state.tr.insertText('  ', $from.pos, $to.pos));
          return true;
        }
        // Multi-line indent inside the same code block
        if ($from.sameParent($to)) {
          const text = state.doc.textBetween($from.pos, $to.pos, '\n');
          const indented = text
            .split('\n')
            .map((line) => `  ${line}`)
            .join('\n');
          view.dispatch(state.tr.insertText(indented, $from.pos, $to.pos));
          return true;
        }
        return false;
      },

      'Shift-Tab': () => {
        const { state, view } = this.editor;
        const { $from } = state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const blockStart = $from.start();
        const textBefore = state.doc.textBetween(blockStart, $from.pos, '\n');
        const lastNewline = textBefore.lastIndexOf('\n');
        const lineStart = blockStart + lastNewline + 1;
        const linePrefix = state.doc.textBetween(
          lineStart,
          Math.min(lineStart + 2, $from.end()),
          '',
        );
        const removeLen = linePrefix.startsWith('  ')
          ? 2
          : linePrefix.startsWith(' ') || linePrefix.startsWith('\t')
            ? 1
            : 0;
        if (removeLen > 0) {
          view.dispatch(state.tr.delete(lineStart, lineStart + removeLen));
        }
        return true;
      },

      Enter: () => {
        const { state, view } = this.editor;
        const { $from, empty } = state.selection;
        if (!empty || $from.parent.type.name !== this.name) return false;
        const blockStart = $from.start();
        const textBefore = state.doc.textBetween(blockStart, $from.pos, '\n');
        const lastNewline = textBefore.lastIndexOf('\n');
        const currentLine = lastNewline >= 0 ? textBefore.slice(lastNewline + 1) : textBefore;
        const indentMatch = /^([ \t]+)/.exec(currentLine);
        const indent = indentMatch?.[1] ?? '';
        view.dispatch(state.tr.insertText(`\n${indent}`, $from.pos, $from.pos));
        return true;
      },

      'Mod-Enter': () => {
        const { state, view } = this.editor;
        const { $from } = state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const paraType = state.schema.nodes['paragraph'];
        if (!paraType) return false;
        const afterPos = $from.after();
        const tr = state.tr.insert(afterPos, paraType.create({ blockId: createUuidV7() }));
        tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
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
            const tr = state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              language,
            });
            tr.setMeta(CODE_REHIGHLIGHT_META, pos);
            dispatch(tr);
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
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingBlockPos: number | null = null;

    return [
      new Plugin<DecorationSet>({
        key: codeHighlightPluginKey,
        state: {
          init: (_config, state) => {
            const centerIdx = state.selection.$from.depth >= 0 ? state.selection.$from.index(0) : 0;
            return buildCodeDecorations(state.doc, centerIdx);
          },
          apply(tr, prev, oldState, newState) {
            const explicitPos = tr.getMeta(CODE_REHIGHLIGHT_META) as number | undefined;
            if (typeof explicitPos === 'number') {
              const mapped = tr.docChanged ? prev.map(tr.mapping, tr.doc) : prev;
              return patchSingleCodeBlockDecorations(mapped, newState.doc, explicitPos);
            }

            if (!tr.docChanged) {
              // When the virtualization window shifts on a large document, re-highlight only the
              // newly visible window's code blocks.
              const virtMeta = tr.getMeta(blockVirtualizeKey) as
                { centerIndex?: number } | undefined;
              if (
                typeof virtMeta?.centerIndex === 'number' &&
                newState.doc.childCount >= CODE_WINDOW_THRESHOLD
              ) {
                return buildCodeDecorations(newState.doc, virtMeta.centerIndex);
              }
              if (
                tr.selectionSet &&
                newState.doc.childCount >= CODE_WINDOW_THRESHOLD &&
                Math.abs(newState.selection.$from.index(0) - oldState.selection.$from.index(0)) >=
                  Math.floor(CODE_WINDOW_RADIUS / 2)
              ) {
                return buildCodeDecorations(newState.doc, newState.selection.$from.index(0));
              }
              return prev;
            }

            const mapped = prev.map(tr.mapping, tr.doc);
            const { $from } = newState.selection;

            // Fast path 1: pure inline edit outside any codeBlock -> O(1) mapped decorations only
            if (
              oldState.doc.childCount === newState.doc.childCount &&
              $from.parent.isTextblock &&
              $from.parent.type.name !== 'codeBlock' &&
              oldState.selection.$from.parent.type.name !== 'codeBlock'
            ) {
              return mapped;
            }

            // Fast path 2: inline edit INSIDE a single codeBlock -> keep mapped decorations
            // synchronously and let the plugin view debounce single-block re-highlighting (80ms)
            // so we NEVER re-highlight all code blocks in the doc on every keystroke!
            if (
              oldState.doc.childCount === newState.doc.childCount &&
              $from.parent.type.name === 'codeBlock' &&
              oldState.selection.$from.parent.type.name === 'codeBlock'
            ) {
              pendingBlockPos = $from.before();
              return mapped;
            }

            // Structural change (new/pasted/deleted codeBlock): rebuild decorations cleanly
            return buildCodeDecorations(newState.doc, $from.index(0));
          },
        },
        view(editorView) {
          return {
            update(view) {
              if (pendingBlockPos === null) return;
              const targetPos = pendingBlockPos;
              pendingBlockPos = null;
              if (pendingTimer !== null) {
                clearTimeout(pendingTimer);
              }
              pendingTimer = setTimeout(() => {
                pendingTimer = null;
                if (view.isDestroyed) return;
                const node = view.state.doc.nodeAt(targetPos);
                if (!node || node.type.name !== 'codeBlock') return;
                const tr = view.state.tr
                  .setMeta(CODE_REHIGHLIGHT_META, targetPos)
                  .setMeta('addToHistory', false);
                view.dispatch(tr);
              }, 80);
            },
            destroy() {
              if (pendingTimer !== null) {
                clearTimeout(pendingTimer);
                pendingTimer = null;
              }
              pendingBlockPos = null;
              void editorView;
            },
          };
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
