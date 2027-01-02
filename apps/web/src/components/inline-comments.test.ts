// @vitest-environment happy-dom
import type { Block } from '@yesson/contracts';
import { PageSettingsSchema } from '@yesson/contracts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../lib/i18n/I18nProvider';
import { blockToWorkspacePageRecord, pageSettingsToContract } from '../lib/workspace-adapter';
import type { ClientCommentThread } from '../types/collaboration';
import { DEFAULT_PAGE_SETTINGS } from '../types/page';
import { InlineCommentsMargin, resolveInlineCommentsLayout } from './CommentsPanel';

const thread = (
  id: string,
  blockId: string,
  messages: string[],
  patch: Partial<ClientCommentThread> = {},
): ClientCommentThread => ({
  id,
  pageId: 'page-1',
  anchorType: 'inline',
  blockId,
  inlineMarkId: id,
  propertyId: null,
  quotedText: '',
  status: 'open',
  createdBy: 'u1',
  resolvedBy: null,
  resolvedAt: null,
  createdAt: '2027-01-02T00:00:00.000Z',
  updatedAt: '2027-01-02T00:00:00.000Z',
  messages: messages.map((body, i) => ({
    id: `${id}-m${i}`,
    threadId: id,
    authorId: 'u1',
    authorName: 'Linh',
    authorAvatar: 'L',
    body,
    mentions: [],
    attachments: [],
    reactions: [],
    createdAt: '2027-01-02T00:00:00.000Z',
    editedAt: null,
  })),
  ...patch,
});

describe('inline comments setting', () => {
  it.each(['expanded', 'minimal', 'off'] as const)('saves and loads %s', (inlineCommentsMode) => {
    const saved = PageSettingsSchema.parse(
      pageSettingsToContract({
        ...DEFAULT_PAGE_SETTINGS,
        inlineCommentsMode,
        showPageDiscussions: true,
        showTableOfContents: true,
      }),
    );
    expect(saved).toMatchObject({
      inline_comments_mode: inlineCommentsMode,
      show_page_discussions: true,
      show_toc: true,
    });
    const loaded = blockToWorkspacePageRecord({
      id: 'p',
      type: 'page',
      title: 'Page',
      icon_cover: {},
      page_settings: saved,
    } as Block);
    expect(loaded.settings).toMatchObject({
      inlineCommentsMode,
      showPageDiscussions: true,
      showTableOfContents: true,
    });
  });

  it('rejects an unknown mode', () => {
    expect(PageSettingsSchema.safeParse({ inline_comments_mode: 'loud' }).success).toBe(false);
  });

  it('uses cards only where there is room beside the text', () => {
    expect(resolveInlineCommentsLayout(undefined, true)).toBe('cards');
    expect(resolveInlineCommentsLayout('expanded', false)).toBe('pills');
    expect(resolveInlineCommentsLayout('minimal', true)).toBe('pills');
    expect(resolveInlineCommentsLayout('off', true)).toBe('none');
  });
});

describe('inline comments beside the text', () => {
  let root: Root;
  let host: HTMLElement;
  let text: HTMLElement;
  const onOpenThread = vi.fn();

  const ids = (prefix: string) =>
    [...host.querySelectorAll<HTMLElement>(`[data-testid^="${prefix}"]`)].map(
      (el) => el.dataset['testid'],
    );

  async function render(layout: 'cards' | 'pills', threads: ClientCommentThread[]) {
    await act(async () => {
      root.render(
        createElement(
          I18nProvider,
          null,
          createElement(InlineCommentsMargin, {
            layout,
            threads,
            editor: null,
            editorContainerRef: { current: text },
            currentUserId: 'u1',
            canComment: true,
            people: [],
            onOpenThread,
            onReply: () => {},
            onToggleReaction: () => {},
            onSetStatus: () => {},
          }),
        ),
      );
    });
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    text = document.createElement('div');
    text.innerHTML =
      '<p data-block-id="b1"><span data-comment-id="t1">one</span> <span data-comment-id="t2">two</span></p>' +
      '<p data-block-id="b2">three</p>';
    for (const el of text.querySelectorAll<HTMLElement>('*')) {
      el.getClientRects = () => [{}] as unknown as DOMRectList;
    }
    host = document.createElement('div');
    document.body.append(text, host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    onOpenThread.mockReset();
  });

  const threads = [
    thread('t1', 'b1', ['first', 'reply']),
    thread('t2', 'b1', ['second']),
    thread('t3', 'b2', ['on a block'], { anchorType: 'block', inlineMarkId: null }),
    thread('t4', 'b2', ['done'], { status: 'resolved' }),
    thread('t5', 'gone', ['its text was deleted']),
    thread('t6', 'b2', ['whole page'], { anchorType: 'page' }),
  ];

  it('shows a card for each open comment whose text is on the page', async () => {
    await render('cards', threads);
    expect(ids('inline-comment-card-').sort()).toEqual([
      'inline-comment-card-t1',
      'inline-comment-card-t2',
      'inline-comment-card-t3',
    ]);
    expect(host.textContent).toContain('first');
    expect(host.textContent).not.toContain('its text was deleted');
  });

  it('offers a reply box on the selected card only', async () => {
    await render('cards', threads);
    expect(ids('comment-reply-input-')).toEqual([]);
    await act(async () =>
      host.querySelector<HTMLElement>('[data-testid="comment-thread-t2"]')!.click(),
    );
    expect(ids('comment-reply-input-')).toEqual(['comment-reply-input-t2']);
  });

  it('shows one pill with the comment count per block and opens the thread', async () => {
    await render('pills', threads);
    const pills = [...host.querySelectorAll<HTMLElement>('button')];
    expect(pills.map((p) => p.textContent)).toEqual(['3', '1']);
    expect(host.textContent).not.toContain('first');
    await act(async () => pills[0]!.click());
    expect(onOpenThread).toHaveBeenCalledWith('t1');
  });
});
