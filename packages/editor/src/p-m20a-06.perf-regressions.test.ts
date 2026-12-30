// @vitest-environment happy-dom
import { performance } from 'node:perf_hooks';
import { createUuidV7 } from '@yesson/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  blockVirtualizeKey,
  createYessonExtensions,
  createYessonSchema,
  Editor,
  inspectCsvForSimpleTable,
  MAX_SMART_PASTE_CSV_CELLS,
  MAX_SMART_PASTE_CSV_ROWS,
  parseCsvToSimpleTable,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  seedSyntheticDocument,
  SyncedBlockRegistry,
  TextSelection,
  Y,
} from './index.js';

function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
}

describe('P-M20A-06 (PERF-002, PERF-003, PERF-004): Editor Incremental Yjs Sync, CSV Cap, Fast Rebind & SyncedBlock LRU', () => {
  it('PERF-002: typing 50 chars inside nested bulletList, simpleTable cell, and after bold text on a 5,000-block doc uses incremental CRDT deltas (< 16.7 ms P95)', () => {
    const schema = createYessonSchema();
    const docJson = seedSyntheticDocument(4_998);
    const tableBlockId = createUuidV7();
    const boldParaId = createUuidV7();
    docJson.content!.push(
      {
        type: 'simpleTable',
        attrs: {
          blockId: tableBlockId,
          hasHeaderRow: true,
          hasHeaderColumn: false,
          fitToWidth: true,
        },
        content: [
          {
            type: 'simpleTableRow',
            attrs: { blockId: createUuidV7() },
            content: [
              {
                type: 'simpleTableCell',
                attrs: { blockId: createUuidV7(), backgroundColor: null },
                content: [
                  {
                    type: 'paragraph',
                    attrs: { blockId: createUuidV7() },
                    content: [{ type: 'text', text: 'CellInit' }],
                  },
                ],
              },
              {
                type: 'simpleTableCell',
                attrs: { blockId: createUuidV7(), backgroundColor: null },
                content: [
                  {
                    type: 'paragraph',
                    attrs: { blockId: createUuidV7() },
                    content: [{ type: 'text', text: 'Col2' }],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: 'paragraph',
        attrs: { blockId: boldParaId },
        content: [{ type: 'text', text: 'BoldHead', marks: [{ type: 'bold' }] }],
      },
    );

    const ydocLocal = new Y.Doc();
    populateYDocFromJson(ydocLocal, schema, docJson);
    const ydocPeer = new Y.Doc();
    Y.applyUpdate(ydocPeer, Y.encodeStateAsUpdate(ydocLocal));

    const deltaBytes: number[] = [];
    ydocLocal.on('update', (u: Uint8Array) => {
      deltaBytes.push(u.byteLength);
      Y.applyUpdate(ydocPeer, u);
    });

    const el = document.createElement('div');
    document.body.appendChild(el);
    const editor = new Editor({
      element: el,
      extensions: createYessonExtensions({ ydoc: ydocLocal, yjsSyncMode: 'targeted' }),
    });

    try {
      expect(editor.state.doc.childCount).toBe(5_000);
      deltaBytes.length = 0;

      // 1. Find a nested bulletList paragraph near block 2,500 and type 50 chars
      let listTextPos = -1;
      let offset = 0;
      for (let i = 0; i < editor.state.doc.childCount; i += 1) {
        const child = editor.state.doc.child(i);
        if (i >= 2_500 && child.type.name === 'bulletList') {
          // bulletList(+1) -> listItem(+1) -> paragraph(+1) + text length
          const firstItem = child.child(0);
          const firstPara = firstItem.child(0);
          listTextPos = offset + 3 + firstPara.content.size;
          break;
        }
        offset += child.nodeSize;
      }
      expect(listTextPos).toBeGreaterThan(0);

      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, listTextPos)),
      );
      const listLatencies: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const t0 = performance.now();
        editor.view.dispatch(editor.state.tr.insertText('a', editor.state.selection.from));
        listLatencies.push(performance.now() - t0);
      }

      // 2. Type 50 chars inside the nested simpleTableCell paragraph at block 4,998
      let tablePos = 0;
      for (let i = 0; i < 4_998; i += 1) {
        tablePos += editor.state.doc.child(i).nodeSize;
      }
      // simpleTable(+1) -> row(+1) -> cell(+1) -> paragraph(+1) + 'CellInit'.length
      const tableCellEndPos = tablePos + 4 + 'CellInit'.length;
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, tableCellEndPos)),
      );
      const tableLatencies: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const t0 = performance.now();
        editor.view.dispatch(editor.state.tr.insertText('b', editor.state.selection.from));
        tableLatencies.push(performance.now() - t0);
      }

      // 3. Type 50 unmarked chars immediately after bold text at block 4,999
      const boldBlockEndPos = editor.state.doc.content.size - 1;
      editor.view.dispatch(
        editor.state.tr
          .setSelection(TextSelection.create(editor.state.doc, boldBlockEndPos))
          .setStoredMarks([]),
      );
      const boldLatencies: number[] = [];
      for (let i = 0; i < 50; i += 1) {
        const t0 = performance.now();
        editor.view.dispatch(
          editor.state.tr.setStoredMarks([]).insertText('c', editor.state.selection.from),
        );
        boldLatencies.push(performance.now() - t0);
      }

      // Every scenario must stay well below 16.7 ms P95 and emit tiny incremental CRDT deltas (never MBs!)
      expect(p95(listLatencies)).toBeLessThan(16.7);
      expect(p95(tableLatencies)).toBeLessThan(16.7);
      expect(p95(boldLatencies)).toBeLessThan(16.7);
      const maxDeltaBytes = Math.max(...deltaBytes);
      expect(maxDeltaBytes).toBeLessThan(2_048);

      // Remote peer must converge identically across all 5,000 blocks including nested & marked edits
      const peerDoc = readProseMirrorDocFromYDoc(ydocPeer, schema);
      expect(peerDoc.childCount).toBe(5_000);
      expect(peerDoc.child(4_998).textContent).toContain(`CellInit${'b'.repeat(50)}`);
      const peerBoldJson = peerDoc.child(4_999).toJSON() as {
        content?: Array<{ text?: string; marks?: Array<{ type: string }> }>;
      };
      expect(peerBoldJson.content).toEqual([
        { type: 'text', text: 'BoldHead', marks: [{ type: 'bold' }] },
        { type: 'text', text: 'c'.repeat(50) },
      ]);

      // 4. Incremental remote change on 1 block of 5,000 blocks patches ONLY the dirty block (preserving untouched node references)
      const prevFirstBlockRef = editor.state.doc.child(0);
      const peerFrag = ydocPeer.getXmlFragment('prosemirror');
      const peerLast = peerFrag.get(4_999) as Y.XmlElement;
      const peerLastText = peerLast.get(0) as Y.XmlText;
      ydocPeer.transact(() => {
        peerLastText.insert(peerLastText.length, 'REMOTE');
      }, 'remote-peer');
      const remoteUpdate = Y.encodeStateAsUpdate(ydocPeer, Y.encodeStateVector(ydocLocal));
      const tRemote0 = performance.now();
      Y.applyUpdate(ydocLocal, remoteUpdate, 'remote-peer');
      const remoteElapsed = performance.now() - tRemote0;
      expect(editor.state.doc.child(4_999).textContent).toContain('REMOTE');
      // Untouched sibling block 0 MUST keep identical ProseMirror Node identity (zero full-doc replaceWith!)
      expect(editor.state.doc.child(0)).toBe(prevFirstBlockRef);
      expect(remoteElapsed).toBeLessThan(100);
    } finally {
      editor.destroy();
      ydocLocal.destroy();
      ydocPeer.destroy();
      el.remove();
    }
  });

  it('PERF-002: caps CSV SmartPaste at <= 200 rows / <= 2,000 cells, fires toast notice, and rejects 3-column prose', () => {
    // 5,000-line CSV (3 cols = 15,000 cells) MUST be capped and NOT turned into a giant SimpleTable
    const lines = ['col1,col2,col3'];
    for (let i = 0; i < 5_000; i += 1) {
      lines.push(`v${i},m${i},r${i}`);
    }
    const hugeCsv = lines.join('\n');
    expect(parseCsvToSimpleTable(hugeCsv)).toBeNull();
    expect(inspectCsvForSimpleTable(hugeCsv)).toMatchObject({ kind: 'too_large' });

    // Cell cap test: 150 rows x 20 cols = 3,000 cells (> 2,000 MAX_SMART_PASTE_CSV_CELLS)
    const wideHeader = Array.from({ length: 20 }, (_, i) => `c${i}`).join(',');
    const wideCsv = [wideHeader, ...Array.from({ length: 149 }, () => wideHeader)].join('\n');
    expect(parseCsvToSimpleTable(wideCsv)).toBeNull();
    expect(inspectCsvForSimpleTable(wideCsv)).toMatchObject({ kind: 'too_large' });

    // Within cap (<= 200 rows, <= 2,000 cells) still parses cleanly
    const okCsv = [
      'Name,Role,City',
      ...Array.from({ length: MAX_SMART_PASTE_CSV_ROWS - 1 }, (_, i) => `User${i},Eng,City${i}`),
    ].join('\n');
    const okTable = parseCsvToSimpleTable(okCsv);
    expect(okTable?.type).toBe('simpleTable');
    expect(okTable?.content).toHaveLength(MAX_SMART_PASTE_CSV_ROWS);
    expect(MAX_SMART_PASTE_CSV_CELLS).toBe(2_000);

    // 3-column comma-bearing prose must be rejected as non-CSV
    const prose3Col = [
      'On Monday morning we reviewed the entire architecture plan, then we tested the migration script carefully, and finally we published the release notes.',
      'On Tuesday afternoon the team verified every database index, then they audited the backup workflow completely, and afterwards everyone signed off cleanly.',
    ].join('\n');
    expect(parseCsvToSimpleTable(prose3Col)).toBeNull();
    expect(inspectCsvForSimpleTable(prose3Col)).toEqual({ kind: 'not_csv' });

    // SmartPasteExtension handlePaste fires onPasteNotice and returns false (falls back to plain text)
    const onPasteNotice = vi.fn();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const editor = new Editor({
      element: el,
      extensions: createYessonExtensions({ onPasteNotice }),
      content: { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
    });
    try {
      const pasteEvent = {
        clipboardData: {
          files: [],
          items: [],
          getData: (mime: string) => (mime === 'text/plain' ? hugeCsv : ''),
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;

      const handled = editor.view.someProp('handlePaste', (fn) =>
        fn(editor.view, pasteEvent, editor.state.selection.content()),
      );
      expect(Boolean(handled)).toBe(false);
      expect(onPasteNotice).toHaveBeenCalledTimes(1);
      expect(onPasteNotice.mock.calls[0]?.[0]).toContain('200-row');
    } finally {
      editor.destroy();
      el.remove();
    }
  });

  it('PERF-003: rebindYjsDocument reuses mounted Editor + warm hydrated cache across 3,000-block switches with O(visible window) DOM', () => {
    const schema = createYessonSchema();
    const ydocLarge = new Y.Doc();
    populateYDocFromJson(ydocLarge, schema, seedSyntheticDocument(3_000));
    const ydocSmall = new Y.Doc();
    populateYDocFromJson(ydocSmall, schema, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { blockId: createUuidV7() },
          content: [{ type: 'text', text: 'Small page' }],
        },
      ],
    });

    const el = document.createElement('div');
    document.body.appendChild(el);
    const editor = new Editor({
      element: el,
      extensions: createYessonExtensions({ ydoc: ydocLarge, yjsSyncMode: 'targeted' }),
    });

    try {
      expect(editor.state.doc.childCount).toBe(3_000);
      expect(el.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.children.length).toBeLessThanOrEqual(130);
      expect(blockVirtualizeKey.getState(editor.state)?.enabled).toBe(true);

      // Switch away to small page
      const tAway0 = performance.now();
      expect(editor.commands.rebindYjsDocument(ydocSmall)).toBe(true);
      const awayMs = performance.now() - tAway0;
      expect(editor.state.doc.childCount).toBe(1);
      expect(editor.state.doc.textContent).toBe('Small page');
      expect(awayMs).toBeLessThan(100);

      // Warm switch back to 3,000-block page hits cached ProseMirror doc
      const tBack0 = performance.now();
      expect(editor.commands.rebindYjsDocument(ydocLarge)).toBe(true);
      const backMs = performance.now() - tBack0;
      expect(editor.state.doc.childCount).toBe(3_000);
      expect(el.querySelectorAll('[data-yesson-virt="true"]').length).toBe(0);
      expect(editor.view.dom.children.length).toBeLessThanOrEqual(130);
      expect(backMs).toBeLessThan(150);
    } finally {
      editor.destroy();
      ydocLarge.destroy();
      ydocSmall.destroy();
      el.remove();
    }
  });

  it('PERF-004: SyncedBlockRegistry evicts 0-subscriber groups under bounded LRU and prunes idle docs cleanly', () => {
    const registry = new SyncedBlockRegistry(`perf004-${Date.now()}`, { maxIdleGroups: 4 });
    try {
      const unsubs: Array<() => void> = [];
      for (let i = 0; i < 20; i += 1) {
        const gid = `group-${i}`;
        const unsub = registry.subscribe(gid, {
          editorId: `ed-${i}`,
          onRemoteContent: () => {},
          onUnsyncAll: () => {},
        });
        registry.publishContent(gid, `ed-${i}`, [
          { type: 'paragraph', content: [{ type: 'text', text: gid }] },
        ]);
        unsubs.push(unsub);
      }
      expect(registry.getGroupCount()).toBe(20);

      // Unsubscribe all 20 -> LRU cap (4) immediately destroys 16 idle Y.Docs
      for (const unsub of unsubs) unsub();
      expect(registry.getGroupCount()).toBe(4);

      // pruneIdleGroups keeps only pinned clipboard syncGroupId
      const pruned = registry.pruneIdleGroups(new Set(['group-19']));
      expect(pruned).toBe(3);
      expect(registry.getGroupCount()).toBe(1);
      expect(registry.getContent('group-19')).not.toBeNull();
    } finally {
      registry.destroy();
    }
  });
});
