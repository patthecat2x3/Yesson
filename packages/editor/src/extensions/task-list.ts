import { InputRule, mergeAttributes, Node } from '@tiptap/core';

export interface TaskItemAttributes {
  checked: boolean;
  blockId?: string | null;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    taskList: {
      toggleTaskList: () => ReturnType;
    };
    taskItem: {
      toggleTaskItemChecked: (pos?: number) => ReturnType;
      setTaskItemChecked: (checked: boolean, pos?: number) => ReturnType;
    };
  }
}

/**
 * Notion-style To-do list container (`ul[data-type="task-list"]`).
 */
export const TaskListNode = Node.create({
  name: 'taskList',
  group: 'block list',
  content: 'taskItem+',

  parseHTML() {
    return [{ tag: 'ul[data-type="task-list"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'ul',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'task-list',
        class: 'yesson-task-list',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      toggleTaskList:
        () =>
        ({ commands }) =>
          commands.toggleList(this.name, 'taskItem'),
    };
  },

  addKeyboardShortcuts() {
    return {
      'Mod-Shift-9': () => this.editor.commands.toggleTaskList(),
    };
  },
});

const TODO_INPUT_RULE_RE = /^\s*\[([ xX]?)\]\s$/;

/**
 * Notion-style To-do item with checkbox + strikethrough on checked (`li[data-type="task-item"]`).
 * Supports Markdown shortcuts `[] `, `[ ] `, `[x] `, `[X] `.
 */
export const TaskItemNode = Node.create({
  name: 'taskItem',
  content: 'paragraph block*',
  defining: true,

  addAttributes() {
    return {
      checked: {
        default: false,
        keepOnSplit: false,
        parseHTML: (element) => element.getAttribute('data-checked') === 'true',
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-checked': attributes['checked'] ? 'true' : 'false',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'li[data-type="task-item"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'li',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'task-item',
        class: 'yesson-task-item',
      }),
      0,
    ];
  },

  addCommands() {
    return {
      toggleTaskItemChecked:
        (targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  checked: !node.attrs['checked'],
                }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    checked: !node.attrs['checked'],
                  }),
                );
              }
              return true;
            }
          }
          return false;
        },
      setTaskItemChecked:
        (checked: boolean, targetPos?: number) =>
        ({ state, dispatch }) => {
          if (typeof targetPos === 'number') {
            const node = state.doc.nodeAt(targetPos);
            if (!node || node.type.name !== this.name) return false;
            if (dispatch) {
              dispatch(
                state.tr.setNodeMarkup(targetPos, undefined, {
                  ...node.attrs,
                  checked,
                }),
              );
            }
            return true;
          }
          const { $from } = state.selection;
          for (let d = $from.depth; d >= 1; d -= 1) {
            const node = $from.node(d);
            if (node.type.name === this.name) {
              const pos = $from.before(d);
              if (dispatch) {
                dispatch(
                  state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    checked,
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

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      'Shift-Tab': () => this.editor.commands.liftListItem(this.name),
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: TODO_INPUT_RULE_RE,
        handler: ({ state, range, match }) => {
          const checked = (match[1] ?? '').toLowerCase() === 'x';
          const taskListType = state.schema.nodes['taskList'];
          const taskItemType = state.schema.nodes['taskItem'];
          const paragraphType = state.schema.nodes['paragraph'];
          if (!taskListType || !taskItemType || !paragraphType) {
            return null;
          }
          const $start = state.doc.resolve(range.from);
          if ($start.parent.type.name !== 'paragraph') {
            return null;
          }
          const blockPos = $start.before($start.depth);
          const blockEnd = $start.after($start.depth);
          const remainingContent = $start.parent.content.cut(
            Math.max(0, range.to - $start.start($start.depth)),
          );
          const newTaskList = taskListType.create(null, [
            taskItemType.create({ checked }, [paragraphType.create(null, remainingContent)]),
          ]);
          state.tr.replaceWith(blockPos, blockEnd, newTaskList);
        },
      }),
    ];
  },
});
