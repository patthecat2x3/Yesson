// @vitest-environment happy-dom
import { hasActiveOverlay, pushEscapeHandler } from '@yesson/ui';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PAGE_SETTINGS } from '../types/page';
import { buildFilteredGraphData } from './link-graph';
import { matchShortcutEvent, type ShortcutMatchContext } from './shortcuts';

describe('MS-12 Unit Regressions (BUG-022, BUG-023, BUG-024)', () => {
  it('BUG-024: buildFilteredGraphData classifies full-page databases and row pages accurately', () => {
    const pages = [
      {
        id: 'p-doc',
        title: 'Doc Page',
        icon: null,
        cover: null,
        parentId: null,
        sortOrder: 1,
        settings: DEFAULT_PAGE_SETTINGS,
        isLocked: false,
        deletedAt: null,
      },
      {
        id: 'p-db',
        title: 'Tasks DB',
        icon: null,
        cover: null,
        parentId: null,
        sortOrder: 2,
        settings: DEFAULT_PAGE_SETTINGS,
        isLocked: false,
        deletedAt: null,
        databaseCollectionId: 'col-1',
      },
      {
        id: 'p-row',
        title: 'Task Item',
        icon: null,
        cover: null,
        parentId: 'p-db',
        sortOrder: 3,
        settings: DEFAULT_PAGE_SETTINGS,
        isLocked: false,
        deletedAt: null,
        databaseRowMeta: { collectionId: 'col-1', rowId: 'row-1' },
      },
    ];

    const dbOnly = buildFilteredGraphData(pages, [], new Map(), { nodeTypes: ['database'] });
    expect(dbOnly.nodes).toHaveLength(1);
    expect(dbOnly.nodes[0]).toMatchObject({ id: 'p-db', type: 'database' });

    const rowOnly = buildFilteredGraphData(pages, [], new Map(), { nodeTypes: ['row'] });
    expect(rowOnly.nodes).toHaveLength(1);
    expect(rowOnly.nodes[0]).toMatchObject({ id: 'p-row', type: 'row' });
  });

  it('BUG-022: non-modal Escape handlers do not flag hasActiveOverlay() while preserving LIFO Escape', () => {
    const onDrawerEsc = vi.fn();
    const unsub = pushEscapeHandler('test-non-modal-drawer', onDrawerEsc, { modal: false });
    try {
      expect(hasActiveOverlay()).toBe(false);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(onDrawerEsc).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('BUG-023: matchShortcutEvent routes Ctrl+F to find_in_page and guards it when a modal is open', () => {
    const baseCtx: ShortcutMatchContext = {
      hasOpenModal: false,
      quickSearchOpen: false,
      hasOpenMenu: false,
      inTextInput: false,
      inEditor: true,
      hasNonCollapsedSelection: false,
    };

    expect(
      matchShortcutEvent(
        { key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        baseCtx,
      ),
    ).toEqual({ id: 'find_in_page' });

    expect(
      matchShortcutEvent(
        { key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false },
        { ...baseCtx, hasOpenModal: true },
      ),
    ).toBeNull();
  });
});
