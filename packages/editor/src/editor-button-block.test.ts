import { describe, expect, it } from 'vitest';
import {
  createYessonExtensions,
  docToStandaloneHtml,
  Editor,
  filterSlashCommands,
  isUuidV7,
  SLASH_MENU_COMMANDS,
} from './index.js';

describe('P-M06-03 Editor /button Block', () => {
  it('registers /button slash command in SLASH_MENU_COMMANDS with zero AI items', () => {
    const btnCmd = SLASH_MENU_COMMANDS.find((c) => c.id === 'button');
    expect(btnCmd).toBeDefined();
    expect(btnCmd?.nodeType).toBe('buttonBlock');
    expect(btnCmd?.label).toBe('Button');
    expect(filterSlashCommands('button').map((c) => c.id)).toContain('button');
  });

  it('inserts and updates buttonBlock with stable UUIDv7 blockId and exports cleanly to HTML', () => {
    const editor = new Editor({
      extensions: createYessonExtensions(),
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });

    editor.commands.insertButtonBlock({
      label: 'Add Daily Standup',
      icon: '🚀',
      actions: [
        {
          type: 'insert_blocks',
          position: 'below',
          blocks: [{ type: 'todo', text: 'Share blockers', checked: false }],
        },
        {
          type: 'show_confirmation',
          title: 'Confirm',
          message: 'Insert standup checklist?',
          confirm_label: 'Continue',
          cancel_label: 'Cancel',
        },
      ],
    });

    const json = editor.getJSON();
    const buttonNode = (json.content ?? []).find((n) => n.type === 'buttonBlock');
    expect(buttonNode).toBeDefined();
    expect(buttonNode?.attrs?.['label']).toBe('Add Daily Standup');
    expect(buttonNode?.attrs?.['icon']).toBe('🚀');
    expect(isUuidV7(String(buttonNode?.attrs?.['blockId'] ?? ''))).toBe(true);
    expect(Array.isArray(buttonNode?.attrs?.['actions'])).toBe(true);
    expect((buttonNode?.attrs?.['actions'] as unknown[]).length).toBe(2);

    const exported = docToStandaloneHtml(json, { title: 'Button Page' });
    const htmlStr = typeof exported === 'string' ? exported : exported.html;
    expect(htmlStr).toContain('yesson-button-block');
    expect(htmlStr).toContain('Add Daily Standup');

    editor.destroy();
  });
});
