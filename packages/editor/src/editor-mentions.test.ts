// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  createYessonExtensions,
  docToMarkdown,
  docToStandaloneHtml,
  Editor,
  getMentionSuggestionState,
} from './index.js';

function createTestEditor(initialText = ''): Editor {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return new Editor({
    element: el,
    extensions: createYessonExtensions(),
    content: initialText
      ? {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: initialText }] }],
        }
      : { type: 'doc', content: [{ type: 'paragraph' }] },
  });
}

describe('P-M02-02: @ and [[ Mentions & @remind Editor Extensions', () => {
  it('activates @ suggestion state and detects @remind mode', () => {
    const editor = createTestEditor('Ping @al');
    editor.commands.focus('end');

    let state = getMentionSuggestionState(editor.state);
    expect(state.active).toBe(true);
    expect(state.trigger).toBe('@');
    expect(state.query).toBe('al');
    expect(state.isRemindMode).toBe(false);

    editor.commands.setContent('<p>Follow up @remind tomorrow</p>');
    editor.commands.focus('end');
    state = getMentionSuggestionState(editor.state);
    expect(state.active).toBe(true);
    expect(state.trigger).toBe('@');
    expect(state.isRemindMode).toBe(true);

    editor.destroy();
  });

  it('activates [[ wikilink suggestion state and supports create-and-link insertion', () => {
    const editor = createTestEditor('See [[New Architecture Spec');
    editor.commands.focus('end');

    const state = getMentionSuggestionState(editor.state);
    expect(state.active).toBe(true);
    expect(state.trigger).toBe('[[');
    expect(state.query).toBe('New Architecture Spec');

    editor.commands.insertMention({
      kind: 'page',
      label: 'New Architecture Spec',
      targetId: 'page-new-123',
      icon: '📄',
      trigger: '[[',
    });

    const afterState = getMentionSuggestionState(editor.state);
    expect(afterState.active).toBe(false);

    const json = editor.getJSON();
    const md = docToMarkdown(json);
    expect(md).toContain('[[New Architecture Spec]]');

    const html = docToStandaloneHtml(json, { title: 'Test' }).html;
    expect(html).toContain('yesson-mention-page');
    expect(html).toContain('New Architecture Spec');

    editor.destroy();
  });

  it('inserts @person, @date, and @remind mentions and serializes cleanly', () => {
    const editor = createTestEditor('Owner @');
    editor.commands.focus('end');

    editor.commands.insertMention({
      kind: 'person',
      label: 'Alex Rivera',
      targetId: 'person-alex',
      trigger: '@',
    });
    editor.commands.insertMention(
      {
        kind: 'reminder',
        label: 'Dec 20, 09:00 AM',
        remindAt: '2026-12-20T09:00:00.000Z',
        reminderId: 'rem-1',
        trigger: '@',
      },
      false,
    );

    const md = docToMarkdown(editor.getJSON());
    expect(md).toContain('@Alex Rivera');
    expect(md).toContain('@Remind Dec 20, 09:00 AM');

    editor.destroy();
  });
});
