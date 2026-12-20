import { describe, expect, it } from 'vitest';
import {
  createYessonExtensions,
  Editor,
  filterSlashCommands,
  isUuidV7,
  SLASH_MENU_COMMANDS,
} from './index.js';

describe('@yesson/editor database blocks & slash commands (P-M03-04)', () => {
  it('registers /database - inline, /database - full page, and /linked view of database with zero AI commands', () => {
    const dbCommands = SLASH_MENU_COMMANDS.filter((c) => c.category === 'Databases');
    expect(dbCommands.map((c) => c.id)).toEqual([
      'database_inline',
      'database_full_page',
      'linked_database',
      'db_view_table',
      'db_view_board',
      'db_view_gallery',
      'db_view_list',
      'db_view_calendar',
      'db_view_timeline',
      'db_view_chart',
      'db_view_feed',
      'db_view_map',
      'db_view_form',
      'db_view_dashboard',
      'db_view_custom',
    ]);

    // Fuzzy filtering works for Notion-style slash queries
    expect(filterSlashCommands('database - inline').map((c) => c.id)).toContain('database_inline');
    expect(filterSlashCommands('database - full page').map((c) => c.id)).toContain(
      'database_full_page',
    );
    expect(filterSlashCommands('linked view').map((c) => c.id)).toContain('linked_database');

    // R1: strictly zero AI commands
    expect(
      SLASH_MENU_COMMANDS.some((c) => /\bAI\b|Ask AI/i.test(`${c.label} ${c.description}`)),
    ).toBe(false);
  });

  it('inserts inlineDatabase and linkedDatabase blocks with stable UUIDv7 blockIds', () => {
    const editor = new Editor({
      extensions: createYessonExtensions(),
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });

    editor.commands.insertInlineDatabase({
      collectionId: 'col-inline-1',
      title: 'Inline Roadmap',
    });
    editor.commands.insertLinkedDatabase({
      collectionId: 'col-inline-1',
      title: 'Inline Roadmap',
    });

    const json = editor.getJSON();
    const inlineNode = json.content?.find((n) => n.type === 'inlineDatabase');
    const linkedNode = json.content?.find((n) => n.type === 'linkedDatabase');

    expect(inlineNode).toBeDefined();
    expect(inlineNode?.attrs?.['collectionId']).toBe('col-inline-1');
    expect(inlineNode?.attrs?.['title']).toBe('Inline Roadmap');
    expect(isUuidV7(String(inlineNode?.attrs?.['blockId'] ?? ''))).toBe(true);

    expect(linkedNode).toBeDefined();
    expect(linkedNode?.attrs?.['collectionId']).toBe('col-inline-1');
    expect(isUuidV7(String(linkedNode?.attrs?.['linkedBlockId'] ?? ''))).toBe(true);
    expect(isUuidV7(String(linkedNode?.attrs?.['blockId'] ?? ''))).toBe(true);

    editor.destroy();
  });
});
