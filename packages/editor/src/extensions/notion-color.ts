import { Extension, Mark, mergeAttributes } from '@tiptap/core';

export const NOTION_COLOR_HUES = [
  'default',
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
] as const;

export type NotionColorHue = (typeof NOTION_COLOR_HUES)[number];

export const NOTION_BACKGROUND_COLORS = [
  'default_background',
  'gray_background',
  'brown_background',
  'orange_background',
  'yellow_background',
  'green_background',
  'blue_background',
  'purple_background',
  'pink_background',
  'red_background',
] as const;

export type NotionBackgroundColor = (typeof NOTION_BACKGROUND_COLORS)[number];

export interface NotionColorEntry {
  hue: NotionColorHue;
  label: string;
  backgroundKey: NotionBackgroundColor;
  lightText: string;
  darkText: string;
  lightBg: string;
  darkBg: string;
}

/**
 * Full 10-hue Notion text & background highlight palette for light and dark modes (SDD-01 §2.2).
 */
export const NOTION_COLOR_PALETTE: readonly NotionColorEntry[] = [
  {
    hue: 'default',
    label: 'Default',
    backgroundKey: 'default_background',
    lightText: 'inherit',
    darkText: 'inherit',
    lightBg: 'transparent',
    darkBg: 'transparent',
  },
  {
    hue: 'gray',
    label: 'Gray',
    backgroundKey: 'gray_background',
    lightText: '#787774',
    darkText: '#9b9b9b',
    lightBg: '#f1f1ef',
    darkBg: '#2f2f2f',
  },
  {
    hue: 'brown',
    label: 'Brown',
    backgroundKey: 'brown_background',
    lightText: '#9f6b53',
    darkText: '#ba856f',
    lightBg: '#f4eeee',
    darkBg: '#4a3228',
  },
  {
    hue: 'orange',
    label: 'Orange',
    backgroundKey: 'orange_background',
    lightText: '#d9730d',
    darkText: '#c77d48',
    lightBg: '#fbecdd',
    darkBg: '#5c3b23',
  },
  {
    hue: 'yellow',
    label: 'Yellow',
    backgroundKey: 'yellow_background',
    lightText: '#cb912f',
    darkText: '#ca9849',
    lightBg: '#fbf3db',
    darkBg: '#564328',
  },
  {
    hue: 'green',
    label: 'Green',
    backgroundKey: 'green_background',
    lightText: '#448361',
    darkText: '#529e72',
    lightBg: '#edf3ec',
    darkBg: '#243d30',
  },
  {
    hue: 'blue',
    label: 'Blue',
    backgroundKey: 'blue_background',
    lightText: '#337ea9',
    darkText: '#5e87c9',
    lightBg: '#e7f3f8',
    darkBg: '#1d282e',
  },
  {
    hue: 'purple',
    label: 'Purple',
    backgroundKey: 'purple_background',
    lightText: '#9065b0',
    darkText: '#9d68d3',
    lightBg: '#f4f0f7',
    darkBg: '#3c2d49',
  },
  {
    hue: 'pink',
    label: 'Pink',
    backgroundKey: 'pink_background',
    lightText: '#c14c8a',
    darkText: '#d15796',
    lightBg: '#f9f0f5',
    darkBg: '#4e2c3c',
  },
  {
    hue: 'red',
    label: 'Red',
    backgroundKey: 'red_background',
    lightText: '#d44c47',
    darkText: '#df5452',
    lightBg: '#fdebec',
    darkBg: '#522e2a',
  },
] as const;

export const COLORABLE_BLOCK_TYPES = [
  'paragraph',
  'heading',
  'toggleHeading',
  'taskItem',
  'blockquote',
  'callout',
  'toggle',
  'bulletList',
  'orderedList',
  'listItem',
  'blockEquation',
  'tableOfContents',
  'syncedBlock',
  'tabsBlock',
] as const;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    notionColor: {
      setTextColor: (color: NotionColorHue) => ReturnType;
      setBackgroundColor: (color: NotionBackgroundColor) => ReturnType;
      unsetNotionColor: () => ReturnType;
    };
    blockColor: {
      setBlockTextColor: (color: NotionColorHue) => ReturnType;
      setBlockBackgroundColor: (color: NotionBackgroundColor) => ReturnType;
    };
  }
}

/**
 * Inline rich-text color & background highlight mark supporting all 10 Notion hues
 * in light and dark modes via semantic `data-text-color` / `data-bg-color` attributes.
 */
export const NotionColorMark = Mark.create({
  name: 'notionColor',

  addAttributes() {
    return {
      textColor: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-text-color'),
        renderHTML: (attributes: Record<string, unknown>) => {
          const val = attributes['textColor'];
          if (typeof val !== 'string' || val === 'default' || val.length === 0) {
            return {};
          }
          return { 'data-text-color': val };
        },
      },
      backgroundColor: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-bg-color'),
        renderHTML: (attributes: Record<string, unknown>) => {
          const val = attributes['backgroundColor'];
          if (typeof val !== 'string' || val === 'default_background' || val.length === 0) {
            return {};
          }
          return { 'data-bg-color': val };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-text-color]' }, { tag: 'span[data-bg-color]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'yesson-inline-color' }), 0];
  },

  addCommands() {
    return {
      setTextColor:
        (color: NotionColorHue) =>
        ({ commands, editor }) => {
          const currentBg =
            (editor.getAttributes(this.name)['backgroundColor'] as string | null) ?? null;
          if (color === 'default' && !currentBg) {
            return commands.unsetMark(this.name);
          }
          return commands.setMark(this.name, {
            textColor: color === 'default' ? null : color,
            backgroundColor: currentBg,
          });
        },
      setBackgroundColor:
        (color: NotionBackgroundColor) =>
        ({ commands, editor }) => {
          const currentText =
            (editor.getAttributes(this.name)['textColor'] as string | null) ?? null;
          if (color === 'default_background' && !currentText) {
            return commands.unsetMark(this.name);
          }
          return commands.setMark(this.name, {
            textColor: currentText,
            backgroundColor: color === 'default_background' ? null : color,
          });
        },
      unsetNotionColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

/**
 * Block-level text & background color attributes across structural Notion blocks.
 */
export const BlockColorExtension = Extension.create({
  name: 'blockColor',

  addGlobalAttributes() {
    return [
      {
        types: [...COLORABLE_BLOCK_TYPES],
        attributes: {
          blockTextColor: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-text-color'),
            renderHTML: (attributes: Record<string, unknown>) => {
              const val = attributes['blockTextColor'];
              if (typeof val !== 'string' || val === 'default' || val.length === 0) {
                return {};
              }
              return { 'data-block-text-color': val };
            },
          },
          blockBackgroundColor: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-block-bg-color'),
            renderHTML: (attributes: Record<string, unknown>) => {
              const val = attributes['blockBackgroundColor'];
              if (typeof val !== 'string' || val === 'default_background' || val.length === 0) {
                return {};
              }
              return { 'data-block-bg-color': val };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setBlockTextColor:
        (color: NotionColorHue) =>
        ({ tr, dispatch }) => {
          const { $from } = tr.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if ((COLORABLE_BLOCK_TYPES as readonly string[]).includes(node.type.name)) {
              const pos = $from.before(d);
              const nextVal = color === 'default' ? null : color;
              if (dispatch) {
                dispatch(
                  tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    blockTextColor: nextVal,
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
      setBlockBackgroundColor:
        (color: NotionBackgroundColor) =>
        ({ tr, dispatch }) => {
          const { $from } = tr.selection;
          // Prefer an enclosing callout block when setting background color from inside a callout
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === 'callout') {
              const pos = $from.before(d);
              const nextVal = color === 'default_background' ? null : color;
              if (dispatch) {
                const unifiedHue =
                  nextVal && nextVal.endsWith('_background')
                    ? nextVal.slice(0, -'_background'.length)
                    : 'default';
                dispatch(
                  tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    color: unifiedHue,
                    blockBackgroundColor: null,
                  }),
                );
              }
              return true;
            }
          }
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if ((COLORABLE_BLOCK_TYPES as readonly string[]).includes(node.type.name)) {
              const pos = $from.before(d);
              const nextVal = color === 'default_background' ? null : color;
              if (dispatch) {
                dispatch(
                  tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    blockBackgroundColor: nextVal,
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
    };
  },
});
