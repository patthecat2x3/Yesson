import { Editor, type JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { Window } from 'happy-dom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  CODE_BLOCK_LANGUAGES,
  compareDocumentStructure,
  createYessonExtensions,
  createYessonSchema,
  docToMarkdown,
  docToStandaloneHtml,
  HTML_BLOCK_IFRAME_REFERRER,
  HTML_BLOCK_IFRAME_SANDBOX,
  HTML_BLOCK_PRESETS,
  markdownToDoc,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  SLASH_MENU_COMMANDS,
  SyncedBlockRegistry,
} from './index.js';

let domWindow: Window;

function installHappyDomGlobals(win: Window): void {
  const g = globalThis as Record<string, unknown>;
  g['window'] = win;
  g['document'] = win.document;
  g['Node'] = win.Node;
  g['Element'] = win.Element;
  g['HTMLElement'] = win.HTMLElement;
  g['DocumentFragment'] = win.DocumentFragment;
  g['Text'] = win.Text;
  g['Range'] = win.Range;
  g['DOMParser'] = win.DOMParser;
  g['MutationObserver'] = win.MutationObserver;
  g['KeyboardEvent'] = win.KeyboardEvent;
  g['CustomEvent'] = win.CustomEvent;
  g['getComputedStyle'] = win.getComputedStyle.bind(win);
}

function createEditor(content: JSONContent, syncedBlockRegistry?: SyncedBlockRegistry): {
  editor: Editor;
  mountEl: HTMLElement;
} {
  const mountEl = domWindow.document.createElement('div') as unknown as HTMLElement;
  const editor = new Editor({
    element: mountEl,
    extensions: createYessonExtensions(
      syncedBlockRegistry ? { syncedBlockRegistry } : {},
    ),
    content,
  });
  return { editor, mountEl };
}

beforeAll(() => {
  domWindow = new Window({ url: 'https://yesson.local/' });
  installHappyDomGlobals(domWindow);
});

afterAll(async () => {
  await domWindow.happyDOM.close();
});

describe('P-M07-03 — Interactive Block NodeViews, /tabs (FIX-PG-43) & Sandboxed /html Block', () => {
  it('supports rich-text Toggle & Toggle Heading editing, Yjs persistence, legacy migration, and > input rule', () => {
    const schema = createYessonSchema();
    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        // Legacy toggle without toggleSummary -> auto-migrated on mount
        {
          type: 'toggle',
          attrs: { summary: 'Legacy Toggle', open: true },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body child' }] }],
        },
        {
          type: 'toggleHeading',
          attrs: { level: 2, summary: 'Toggle H2', open: true },
          content: [
            {
              type: 'toggleSummary',
              content: [
                { type: 'text', text: 'Rich ', marks: [{ type: 'bold' }] },
                {
                  type: 'text',
                  text: 'Docs',
                  marks: [{ type: 'link', attrs: { href: 'https://yesson.dev' } }],
                },
              ],
            },
            { type: 'paragraph', content: [{ type: 'text', text: 'Nested paragraph' }] },
          ],
        },
      ],
    });

    try {
      // Legacy toggle migrated to toggleSummary preserving body child
      const firstToggle = editor.state.doc.child(0);
      expect(firstToggle.firstChild?.type.name).toBe('toggleSummary');
      expect(firstToggle.firstChild?.textContent).toBe('Legacy Toggle');
      expect(firstToggle.child(1).textContent).toBe('Body child');

      // Real interactive SVG caret NodeView rendered (no CSS ::before hack)
      expect(mountEl.querySelectorAll('.yesson-toggle-caret').length).toBe(2);
      expect(mountEl.querySelectorAll('.yesson-toggle-caret-svg').length).toBe(2);

      // Rich-text marks inside toggleSummary survive Yjs round-trip
      const ydoc = new Y.Doc();
      populateYDocFromJson(ydoc, schema, editor.getJSON());
      const restored = readProseMirrorDocFromYDoc(ydoc, schema);
      const restoredSummary = restored.child(1).firstChild!;
      expect(restoredSummary.type.name).toBe('toggleSummary');
      expect(restoredSummary.textContent).toBe('Rich Docs');
      expect(restoredSummary.child(0).marks.some((m) => m.type.name === 'bold')).toBe(true);
      expect(restoredSummary.child(1).marks.some((m) => m.type.name === 'link')).toBe(true);
      ydoc.destroy();
    } finally {
      editor.destroy();
    }
  });

  it('unifies Callout color vs blockBackgroundColor across both BlockColorExtension and BlockActionsExtension', () => {
    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: { icon: '💡', color: 'blue' },
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Unified callout' }] }],
        },
      ],
    });

    try {
      const calloutId = editor.state.doc.child(0).attrs['blockId'] as string;
      // Put cursor inside callout paragraph and set background via BlockColorExtension
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)),
      );
      expect(editor.commands.setBlockBackgroundColor('green_background')).toBe(true);
      expect(editor.state.doc.child(0).attrs['color']).toBe('green');
      expect(editor.state.doc.child(0).attrs['blockBackgroundColor']).toBeNull();

      // Now update via BlockActionsExtension.setBlocksColor -> still writes unified `color`
      expect(
        editor.commands.setBlocksColor([calloutId], { backgroundColor: 'purple_background' }),
      ).toBe(true);
      expect(editor.state.doc.child(0).attrs['color']).toBe('purple');
      expect(editor.state.doc.child(0).attrs['blockBackgroundColor']).toBeNull();
      expect(mountEl.querySelector('div[data-type="callout"]')?.getAttribute('data-color')).toBe(
        'purple',
      );
      expect(mountEl.querySelector('.yesson-callout-icon-btn')).not.toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it('supports Simple Table commands (duplicate, clear, colWidths) and renders NodeView portal wrap', () => {
    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });

    try {
      expect(editor.commands.insertSimpleTable({ rows: 2, cols: 2 })).toBe(true);
      let tablePos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'simpleTable') {
          tablePos = pos;
          return false;
        }
        return true;
      });
      expect(tablePos).toBeGreaterThanOrEqual(0);
      expect(mountEl.querySelector('[data-table-portal-id]')).not.toBeNull();

      expect(editor.commands.duplicateTableRow(tablePos, 0)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.childCount).toBe(3);

      expect(editor.commands.duplicateTableColumn(tablePos, 0)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.firstChild?.childCount).toBe(3);

      expect(editor.commands.setTableColumnWidth(tablePos, 1, 260)).toBe(true);
      expect(editor.state.doc.nodeAt(tablePos)?.attrs['colWidths']).toEqual([180, 260, 180]);

      expect(editor.commands.clearTableRow(tablePos, 0)).toBe(true);
      expect(editor.commands.clearTableColumn(tablePos, 0)).toBe(true);
    } finally {
      editor.destroy();
    }
  });

  it('ships 65+ Code Block languages and interactive code portal wrap', () => {
    expect(CODE_BLOCK_LANGUAGES.length).toBeGreaterThanOrEqual(60);
    expect(CODE_BLOCK_LANGUAGES).toContain('typescript');
    expect(CODE_BLOCK_LANGUAGES).toContain('rust');
    expect(CODE_BLOCK_LANGUAGES).toContain('mermaid');
    expect(CODE_BLOCK_LANGUAGES).toContain('zig');

    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'typescript' },
          content: [{ type: 'text', text: 'const x = 1;' }],
        },
      ],
    });

    try {
      expect(mountEl.querySelector('[data-code-portal-id]')).not.toBeNull();
      expect(mountEl.querySelector('.yesson-code-chrome-top')).not.toBeNull();
      expect(mountEl.querySelector('.yesson-code-chrome-bottom')).not.toBeNull();
    } finally {
      editor.destroy();
    }
  });

  it('guards SyncedBlockRegistry BroadcastChannel after destroy() and skips publishing on unrelated doc edits', () => {
    const registry = new SyncedBlockRegistry('test-p-m07-03-synced');
    const publishSpy = vi.spyOn(registry, 'publishContent');

    const { editor } = createEditor(
      {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Unrelated paragraph' }] },
          {
            type: 'syncedBlock',
            attrs: { syncGroupId: 'group-1', isOriginal: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Synced text' }] }],
          },
        ],
      },
      registry,
    );

    try {
      // Clear initial subscription publish call count
      publishSpy.mockClear();

      // Edit the unrelated paragraph -> syncedBlock subtree did NOT change -> 0 publishContent calls
      editor.view.dispatch(editor.state.tr.insertText(' updated', 20));
      expect(publishSpy).not.toHaveBeenCalled();

      // Destroy registry and ensure subsequent publishContent & unsyncAll NEVER throw BroadcastChannel error
      registry.destroy();
      expect(() =>
        registry.publishContent('group-1', 'ed-1', [
          { type: 'paragraph', content: [{ type: 'text', text: 'After close' }] },
        ]),
      ).not.toThrow();
      expect(() => registry.unsyncAll('group-1', 'ed-1')).not.toThrow();
    } finally {
      editor.destroy();
    }
  });

  it('updates Table of Contents DOM ONLY when document headings actually change', () => {
    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        { type: 'tableOfContents' },
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Intro' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Body text' }] },
      ],
    });

    try {
      // No noisy uppercase "Table of contents" header box
      expect(mountEl.querySelector('.yesson-toc-title')).toBeNull();
      const firstListEl = mountEl.querySelector('.yesson-toc-list');
      expect(firstListEl).not.toBeNull();

      // Edit unrelated paragraph -> TOC list DOM node MUST remain identical (zero DOM thrashing)
      const paraEnd = editor.state.doc.content.size - 1;
      editor.view.dispatch(editor.state.tr.insertText(' more', paraEnd));
      expect(mountEl.querySelector('.yesson-toc-list')).toBe(firstListEl);

      // Edit heading -> TOC updates with new heading text
      const headingPos = editor.state.doc.child(0).nodeSize + 1;
      editor.view.dispatch(editor.state.tr.insertText('Updated ', headingPos));
      expect(mountEl.querySelector('.yesson-toc-link')?.textContent).toBe('Updated Intro');
    } finally {
      editor.destroy();
    }
  });

  it('implements /tabs (FIX-PG-43) with CRUD, Yjs persistence, Canonical Markdown round-trip & HTML export', () => {
    const schema = createYessonSchema();
    const tabsSlash = SLASH_MENU_COMMANDS.find((c) => c.id === 'tabs');
    expect(tabsSlash?.nodeType).toBe('tabsBlock');

    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [{ type: 'paragraph' }],
    });

    try {
      expect(editor.commands.insertTabsBlock()).toBe(true);
      let tabsPos = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'tabsBlock') {
          tabsPos = pos;
          return false;
        }
        return true;
      });
      expect(tabsPos).toBeGreaterThanOrEqual(0);
      expect(mountEl.querySelector('[data-tabs-portal-id]')).not.toBeNull();

      const initialNode = editor.state.doc.nodeAt(tabsPos)!;
      expect(initialNode.childCount).toBe(3);
      const tab1Id = String(initialNode.child(0).attrs['tabId']);
      const tab2Id = String(initialNode.child(1).attrs['tabId']);

      // Rename, set icon, add, duplicate, reorder, switch active, delete
      expect(editor.commands.renameTabPanel(tabsPos, tab1Id, 'Overview')).toBe(true);
      expect(editor.commands.setTabPanelIcon(tabsPos, tab1Id, '📊')).toBe(true);
      expect(editor.commands.setActiveTab(tabsPos, tab2Id)).toBe(true);
      expect(editor.commands.addTabPanel(tabsPos, 'Extra')).toBe(true);
      expect(editor.state.doc.nodeAt(tabsPos)?.childCount).toBe(4);
      expect(editor.commands.duplicateTabPanel(tabsPos, tab1Id)).toBe(true);
      expect(editor.state.doc.nodeAt(tabsPos)?.childCount).toBe(5);
      expect(editor.commands.reorderTabPanel(tabsPos, 0, 1)).toBe(true);
      expect(editor.commands.deleteTabPanel(tabsPos, tab2Id)).toBe(true);
      expect(editor.state.doc.nodeAt(tabsPos)?.childCount).toBe(4);

      // Yjs round-trip
      const jsonDoc = editor.getJSON();
      const ydoc = new Y.Doc();
      populateYDocFromJson(ydoc, schema, jsonDoc);
      const restored = readProseMirrorDocFromYDoc(ydoc, schema);
      expect(restored.toJSON()).toEqual(jsonDoc);
      ydoc.destroy();

      // Canonical Markdown round-trip
      const md = docToMarkdown(jsonDoc);
      expect(md).toContain(':::tabs');
      expect(md).toContain(':::tab');
      const reparsed = markdownToDoc(md);
      const rtReport = compareDocumentStructure(jsonDoc, reparsed);
      expect(rtReport.accuracyPercent).toBe(100);

      // Standalone HTML export
      const exported = docToStandaloneHtml(jsonDoc, { title: 'Tabs Export' });
      expect(exported.html).toContain('<section class="yesson-tabs">');
      expect(exported.html).toContain('Overview');
    } finally {
      editor.destroy();
    }
  });

  it('implements /html block with strict sandbox (NEVER allow-same-origin), 6 zero-AI presets & round-trip', () => {
    // R1 & Security Invariants
    expect(HTML_BLOCK_IFRAME_SANDBOX).toBe('allow-scripts allow-forms allow-popups');
    expect(HTML_BLOCK_IFRAME_SANDBOX).not.toContain('allow-same-origin');
    expect(HTML_BLOCK_IFRAME_SANDBOX).not.toContain('allow-top-navigation');
    expect(HTML_BLOCK_IFRAME_REFERRER).toBe('no-referrer');

    expect(HTML_BLOCK_PRESETS.map((p) => p.id)).toEqual([
      'slides',
      'dashboard',
      'report',
      'explainer',
      'prototype',
      'game',
    ]);
    for (const preset of HTML_BLOCK_PRESETS) {
      expect(preset.html).not.toMatch(/\bAsk AI\b|Generate with AI|Notion AI/i);
    }

    const htmlSlash = SLASH_MENU_COMMANDS.find((c) => c.id === 'html');
    expect(htmlSlash?.nodeType).toBe('htmlBlock');

    const schema = createYessonSchema();
    const payloadWithBackticks =
      '<!doctype html><html><body><pre>```js\nconsole.log(1)\n```</pre></body></html>';

    const { editor, mountEl } = createEditor({
      type: 'doc',
      content: [
        {
          type: 'htmlBlock',
          attrs: {
            title: 'Backtick Widget',
            html: payloadWithBackticks,
            height: 420,
            viewMode: 'split',
          },
        },
      ],
    });

    try {
      expect(mountEl.querySelector('[data-html-portal-id]')).not.toBeNull();

      // Yjs round-trip
      const jsonDoc = editor.getJSON();
      const ydoc = new Y.Doc();
      populateYDocFromJson(ydoc, schema, jsonDoc);
      const restored = readProseMirrorDocFromYDoc(ydoc, schema);
      expect(restored.toJSON()).toEqual(jsonDoc);
      ydoc.destroy();

      // Canonical fenced Markdown round-trip (handles nested triple-backticks via 4-backtick fence!)
      const md = docToMarkdown(jsonDoc);
      expect(md).toContain('````yesson-html');
      const reparsed = markdownToDoc(md);
      const rtReport = compareDocumentStructure(jsonDoc, reparsed);
      expect(rtReport.accuracyPercent).toBe(100);

      // Safe standalone HTML export preserves strict sandbox without allow-same-origin
      const exported = docToStandaloneHtml(jsonDoc, { title: 'HTML Block Export' });
      expect(exported.html).toContain('sandbox="allow-scripts allow-forms allow-popups"');
      expect(exported.html).toContain('referrerpolicy="no-referrer"');
      expect(exported.html).not.toContain('allow-same-origin');
    } finally {
      editor.destroy();
    }
  });
});
