import { describe, expect, it } from 'vitest';
import {
  matchShortcutEvent,
  SHORTCUT_REGISTRY,
  type KeyEventLike,
  type ShortcutMatchContext,
} from './shortcuts';

const BASE_CTX: ShortcutMatchContext = {
  hasOpenModal: false,
  quickSearchOpen: false,
  hasOpenMenu: false,
  inTextInput: false,
  inEditor: true,
  hasNonCollapsedSelection: false,
};

function ev(partial: Partial<KeyEventLike> & { key: string }): KeyEventLike {
  return {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...partial,
  };
}

describe('Centralized Keyboard Shortcut Registry (P-M02-04)', () => {
  it('contains zero AI or billing shortcuts (R1)', () => {
    for (const def of SHORTCUT_REGISTRY) {
      expect(def.label.toLowerCase()).not.toContain('ai');
      expect(def.description.toLowerCase()).not.toContain('notion ai');
      expect(def.label.toLowerCase()).not.toContain('upgrade');
    }
  });

  it('matches all core Notion navigation shortcuts', () => {
    expect(matchShortcutEvent(ev({ key: 'k', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'quick_search',
    });
    expect(matchShortcutEvent(ev({ key: 'p', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'quick_search',
    });
    expect(matchShortcutEvent(ev({ key: '\\', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'toggle_sidebar',
    });
    expect(matchShortcutEvent(ev({ key: 'L', ctrlKey: true, shiftKey: true }), BASE_CTX)).toEqual({
      id: 'toggle_theme',
    });
    expect(matchShortcutEvent(ev({ key: '[', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'nav_back',
    });
    expect(matchShortcutEvent(ev({ key: ']', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'nav_forward',
    });
    expect(matchShortcutEvent(ev({ key: 'U', ctrlKey: true, shiftKey: true }), BASE_CTX)).toEqual({
      id: 'go_parent_page',
    });
  });

  it('routes Ctrl+K to inline_link when text is selected in editor, and quick_search otherwise', () => {
    expect(
      matchShortcutEvent(ev({ key: 'k', ctrlKey: true }), {
        ...BASE_CTX,
        inEditor: true,
        hasNonCollapsedSelection: true,
      }),
    ).toEqual({ id: 'inline_link' });

    expect(
      matchShortcutEvent(ev({ key: 'p', ctrlKey: true }), {
        ...BASE_CTX,
        inEditor: true,
        hasNonCollapsedSelection: true,
      }),
    ).toEqual({ id: 'quick_search' });
  });

  it('matches Ctrl+Alt+0..9 and Ctrl+Shift+0..9 turn-block shortcuts including shifted symbols', () => {
    expect(
      matchShortcutEvent(ev({ key: '1', code: 'Digit1', ctrlKey: true, altKey: true }), BASE_CTX),
    ).toEqual({ id: 'turn_h1', digit: 1, target: 'heading_1' });

    expect(
      matchShortcutEvent(ev({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }), BASE_CTX),
    ).toEqual({ id: 'turn_h1', digit: 1, target: 'heading_1' });

    expect(
      matchShortcutEvent(ev({ key: '4', code: 'Digit4', ctrlKey: true, altKey: true }), BASE_CTX),
    ).toEqual({ id: 'turn_todo', digit: 4, target: 'todo' });

    expect(
      matchShortcutEvent(ev({ key: '8', code: 'Digit8', ctrlKey: true, altKey: true }), BASE_CTX),
    ).toEqual({ id: 'turn_code', digit: 8, target: 'code_block' });

    expect(
      matchShortcutEvent(ev({ key: '9', code: 'Digit9', ctrlKey: true, altKey: true }), BASE_CTX),
    ).toEqual({ id: 'turn_page', digit: 9, target: 'turn_into_page' });
  });

  it('matches Ctrl+D, Ctrl+Shift+P, Ctrl+Shift+H, and Ctrl+Alt+T', () => {
    expect(matchShortcutEvent(ev({ key: 'd', ctrlKey: true }), BASE_CTX)).toEqual({
      id: 'duplicate_block',
    });
    expect(matchShortcutEvent(ev({ key: 'P', ctrlKey: true, shiftKey: true }), BASE_CTX)).toEqual({
      id: 'move_to',
    });
    expect(matchShortcutEvent(ev({ key: 'H', ctrlKey: true, shiftKey: true }), BASE_CTX)).toEqual({
      id: 'apply_last_color',
    });
    expect(matchShortcutEvent(ev({ key: 't', ctrlKey: true, altKey: true }), BASE_CTX)).toEqual({
      id: 'toggle_all_toggles',
    });
  });

  it('guards shortcuts cleanly when modals, inputs, or menus are focused', () => {
    // Modal open blocks background shortcuts but allows Escape and toggling Quick Search
    const modalCtx: ShortcutMatchContext = {
      ...BASE_CTX,
      hasOpenModal: true,
      quickSearchOpen: false,
    };
    expect(matchShortcutEvent(ev({ key: 'd', ctrlKey: true }), modalCtx)).toBeNull();
    expect(matchShortcutEvent(ev({ key: '\\', ctrlKey: true }), modalCtx)).toBeNull();
    expect(matchShortcutEvent(ev({ key: 'Escape' }), modalCtx)).toEqual({ id: 'escape_stack' });

    // Quick Search modal can toggle itself off with Ctrl+K
    expect(
      matchShortcutEvent(ev({ key: 'k', ctrlKey: true }), {
        ...modalCtx,
        quickSearchOpen: true,
      }),
    ).toEqual({ id: 'quick_search' });

    // Text input blocks block shortcuts & '?'
    const inputCtx: ShortcutMatchContext = {
      ...BASE_CTX,
      inTextInput: true,
      inEditor: false,
    };
    expect(matchShortcutEvent(ev({ key: 'd', ctrlKey: true }), inputCtx)).toBeNull();
    expect(matchShortcutEvent(ev({ key: '?' }), inputCtx)).toBeNull();
    expect(matchShortcutEvent(ev({ key: '1', ctrlKey: true, altKey: true }), inputCtx)).toBeNull();

    // Open menu blocks block shortcuts & '?'
    const menuCtx: ShortcutMatchContext = { ...BASE_CTX, hasOpenMenu: true };
    expect(matchShortcutEvent(ev({ key: 'd', ctrlKey: true }), menuCtx)).toBeNull();
    expect(matchShortcutEvent(ev({ key: '?' }), menuCtx)).toBeNull();

    // '?' opens help only when outside editor & inputs
    expect(matchShortcutEvent(ev({ key: '?' }), BASE_CTX)).toBeNull();
    expect(
      matchShortcutEvent(ev({ key: '?' }), { ...BASE_CTX, inEditor: false }),
    ).toEqual({ id: 'shortcuts_help' });
  });
});
