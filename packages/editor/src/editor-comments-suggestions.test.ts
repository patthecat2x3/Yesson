// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it } from 'vitest';
import {
  createYessonExtensions,
  extractSuggestionsFromDoc,
} from './index.js';

function createTestEditor(initialText: string): Editor {
  return new Editor({
    extensions: createYessonExtensions({
      suggestionAuthor: { id: 'user-alice', name: 'Alice' },
    }),
    content: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: initialText }],
        },
      ],
    },
  });
}

describe('P-M04-03 — CommentAnchorMark & SuggestedEditsExtension', () => {
  it('applies, resolves, reopens, and removes inline comment anchors', () => {
    const editor = createTestEditor('Hello collaborative world');
    const threadId = createUuidV7();

    // Select "collaborative" (positions 7..20 in paragraph starting at 1)
    const applied = editor.commands.setCommentAnchor(threadId, { from: 7, to: 20 });
    expect(applied).toBe(true);
    expect(editor.getHTML()).toContain(`data-comment-id="${threadId}"`);
    expect(editor.getHTML()).toContain('data-comment-resolved="false"');

    // Resolve anchor
    expect(editor.commands.setCommentAnchorResolved(threadId, true)).toBe(true);
    expect(editor.getHTML()).toContain('data-comment-resolved="true"');

    // Reopen anchor
    expect(editor.commands.setCommentAnchorResolved(threadId, false)).toBe(true);
    expect(editor.getHTML()).toContain('data-comment-resolved="false"');

    // Unset anchor
    expect(editor.commands.unsetCommentAnchor(threadId)).toBe(true);
    expect(editor.getHTML()).not.toContain(`data-comment-id="${threadId}"`);

    editor.destroy();
  });

  it('tracks insertions and deletions in Suggesting mode and supports 1-click Accept / Reject', () => {
    const editor = createTestEditor('Ship v1 today');
    editor.commands.setSuggestingMode(true);

    // Replace "v1" (positions 6..8) with "v2" via ProseMirror handleTextInput
    const handleTextInput = editor.view.someProp('handleTextInput', (f) =>
      f(editor.view, 6, 8, 'v2', () => editor.state.tr),
    );
    expect(handleTextInput).toBe(true);

    const cards = extractSuggestionsFromDoc(editor.state.doc);
    expect(cards).toHaveLength(1);
    const suggestion = cards[0]!;
    expect(suggestion.authorId).toBe('user-alice');
    expect(suggestion.authorName).toBe('Alice');
    expect(suggestion.deletedText).toBe('v1');
    expect(suggestion.insertedText).toBe('v2');
    expect(editor.getHTML()).toContain('yesson-suggestion-delete');
    expect(editor.getHTML()).toContain('yesson-suggestion-insert');

    // Accept suggestion -> keeps "v2", removes "v1"
    expect(editor.commands.acceptSuggestion(suggestion.id)).toBe(true);
    expect(editor.state.doc.textContent).toBe('Ship v2 today');
    expect(extractSuggestionsFromDoc(editor.state.doc)).toHaveLength(0);

    // Now test Reject: replace "today" (positions 9..14) with "tomorrow"
    editor.view.someProp('handleTextInput', (f) =>
      f(editor.view, 9, 14, 'tomorrow', () => editor.state.tr),
    );
    const cards2 = extractSuggestionsFromDoc(editor.state.doc);
    expect(cards2).toHaveLength(1);
    expect(cards2[0]!.deletedText).toBe('today');
    expect(cards2[0]!.insertedText).toBe('tomorrow');

    expect(editor.commands.rejectSuggestion(cards2[0]!.id)).toBe(true);
    expect(editor.state.doc.textContent).toBe('Ship v2 today');
    expect(extractSuggestionsFromDoc(editor.state.doc)).toHaveLength(0);

    editor.destroy();
  });
});
