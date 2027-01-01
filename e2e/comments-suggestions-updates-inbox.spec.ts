import { expect, test } from '@playwright/test';

test.describe('P-M04-03: Comments, Suggested Edits, Reactions, Updates Feed & Inbox Delivery', () => {
  test('can_comment user creates inline comment, replies, reacts, resolves/reopens without edit rights, and delivers Inbox notification', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await expect(pm).toBeVisible();

    // Full-access user writes initial content
    await pm.click();
    await page.keyboard.type('Launch readiness checklist for cutover.');

    // Switch active collaborator to `can_comment` (Linh Nguyễn) via Settings -> Developer
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-developer').click();
    await page.getByTestId('role-option-can_comment').click();
    await page.getByTestId('close-settings-modal').click();

    // Verify `can_comment` user CANNOT directly edit title or editor body
    await expect(page.getByTestId('page-title-input')).toBeDisabled();
    await expect(pm).toHaveAttribute('contenteditable', 'false');

    // Select text "cutover" inside read-only editor via DOM Selection + mouseup
    await pm.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let textNode: Text | null = null;
      while (walker.nextNode()) {
        if ((walker.currentNode.textContent ?? '').includes('cutover')) {
          textNode = walker.currentNode as Text;
          break;
        }
      }
      if (!textNode) throw new Error('Text node not found');
      const idx = textNode.textContent!.indexOf('cutover');
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + 'cutover'.length);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    // Selection toolbar shows ONLY Comment button for `can_comment` user
    await expect(page.getByTestId('selection-toolbar')).toBeVisible();
    await expect(page.getByTestId('selection-comment-btn')).toBeVisible();
    await expect(page.getByTestId('toolbar-bold')).toHaveCount(0);

    // Click Comment -> opens Comments sidebar with inline draft composer
    await page.getByTestId('selection-comment-btn').click();
    await expect(page.getByTestId('comments-sidebar-panel')).toBeVisible();
    await expect(page.getByTestId('comment-draft-composer')).toBeVisible();

    // Create inline comment with @alex mention
    await page.getByTestId('comment-draft-input').fill('Please double check @alex before Friday');
    await page.getByTestId('comment-draft-submit').click();

    // Verify inline highlight mark is rendered inside the editor
    const anchorSpan = pm.locator('span.yesson-comment-anchor[data-comment-id]').first();
    await expect(anchorSpan).toBeVisible();
    await expect(anchorSpan).toContainText('cutover');

    // Reply in the thread
    const threadCard = page.locator('[data-testid^="comment-thread-"]').first();
    await expect(threadCard).toBeVisible();
    const threadId = (await threadCard.getAttribute('data-testid'))!.replace('comment-thread-', '');

    await page.getByTestId(`comment-reply-input-${threadId}`).fill('Added verification notes');
    await page.getByTestId(`comment-reply-submit-${threadId}`).click();
    await expect(threadCard).toContainText('Added verification notes');

    // React with 👍 on the first message
    const firstMsg = threadCard.locator('[data-testid^="comment-message-"]').first();
    const msgId = (await firstMsg.getAttribute('data-testid'))!.replace('comment-message-', '');
    await page.getByTestId(`comment-react-trigger-${msgId}`).click();
    await page.getByTestId('comment-react-emoji-👍').click();
    await expect(page.getByTestId(`comment-reaction-chip-${msgId}-👍`)).toContainText('1');

    // Resolve thread -> moves to Resolved tab
    await page.getByTestId(`comment-thread-status-btn-${threadId}`).click();
    await expect(page.getByTestId('comments-tab-open')).toContainText('Open (0)');
    await expect(page.getByTestId('comments-tab-resolved')).toContainText('Resolved (1)');

    // Switch to Resolved tab and Reopen
    await page.getByTestId('comments-tab-resolved').click();
    await expect(page.getByTestId(`comment-thread-${threadId}`)).toBeVisible();
    await page.getByTestId(`comment-thread-status-btn-${threadId}`).click();
    await expect(page.getByTestId('comments-tab-open')).toContainText('Open (1)');

    // Close comments sidebar & verify Inbox received the @mention / reply notifications
    await page.getByTestId('right-panel-collapse-btn').click();
    await expect(page.getByTestId('sidebar-inbox-badge')).toBeVisible();
    await page.getByTestId('sidebar-nav-inbox').click();
    await expect(page.getByTestId('view-inbox')).toBeVisible();
    await expect(page.getByTestId('inbox-list')).toContainText('mentioned you in a comment');
  });

  test('Suggested Edits (Track Changes) accept/reject enforced for can_edit+ & Updates drawer + Follow toggle', async ({
    page,
  }) => {
    await page.goto('/');
    const pm = page.getByTestId('yesson-editor').locator('.ProseMirror');
    await expect(pm).toBeVisible();

    // Write initial text
    await pm.click();
    await page.keyboard.type('Release version 1');

    // Switch to `can_comment` user via Settings -> Developer and enable Suggesting mode via PageMenu
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-developer').click();
    await page.getByTestId('role-option-can_comment').click();
    await page.getByTestId('close-settings-modal').click();

    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-suggest-edits').click();
    await expect(page.getByTestId('suggesting-mode-banner')).toBeVisible();

    // Type a suggested insertion
    await pm.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' beta');

    // Right-margin suggestion card appears, but `can_comment` user sees read-only note (no Accept/Reject buttons)
    const margin = page.getByTestId('suggestions-margin');
    await expect(margin).toBeVisible();
    await expect(margin).toContainText('+  beta');
    await expect(margin.locator('[data-action="accept-suggestion"]')).toHaveCount(0);

    // Switch to `can_edit` user via Settings -> Developer -> Accept & Reject buttons become available
    await page.getByTestId('sidebar-more-btn').click();
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('settings-tab-developer').click();
    await page.getByTestId('role-option-can_edit').click();
    await page.getByTestId('close-settings-modal').click();

    const acceptBtn = margin.locator('[data-action="accept-suggestion"]').first();
    await expect(acceptBtn).toBeVisible();
    await acceptBtn.click();

    // Suggestion card disappears and text is accepted cleanly
    await expect(margin).toHaveCount(0);
    await expect(pm).toContainText('Release version 1 beta');

    // Create a second suggestion and Reject it
    await pm.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' DRAFT');
    await expect(margin).toBeVisible();
    await margin.locator('[data-action="reject-suggestion"]').first().click();
    await expect(margin).toHaveCount(0);
    await expect(pm).not.toContainText('DRAFT');

    // Open Updates Drawer via PageMenu -> verify edits, suggestions, permission changes & Follow toggle
    await page.getByTestId('page-menu-trigger').click();
    await page.getByTestId('page-action-updates').click();
    const drawer = page.getByTestId('updates-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('Accepted suggested edit');
    await expect(drawer).toContainText('Rejected suggested edit');
    await expect(drawer).toContainText('Switched active role');

    // Toggle Follow -> Following -> Follow (Notion icon-only bell toggle with aria-pressed)
    const followBtn = page.getByTestId('page-follow-toggle');
    await expect(followBtn).toHaveAttribute('aria-pressed', 'false');
    await followBtn.click();
    await expect(followBtn).toHaveAttribute('aria-pressed', 'true');
    await followBtn.click();
    await expect(followBtn).toHaveAttribute('aria-pressed', 'false');
  });
});
