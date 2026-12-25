/**
 * P-M00-03 Spike 1 — Editor & Yjs (`5,000`-Block Benchmark)
 *
 * Benchmarks:
 *   1. Warm open time from persisted Yjs binary snapshot (1,000 blocks < 200 ms budget + 5,000 blocks)
 *   2. Keystroke latency on a 5,000-block Yjs-bound ProseMirror/Tiptap document (A/B):
 *      - Baseline (`syncMode: 'stock'`): unmodified `y-prosemirror` `ySyncPlugin` (O(N) fragment diff)
 *      - Optimized (`syncMode: 'targeted'`): Yesson O(1) UUID-indexed block-scoped Yjs sync
 *        with verified remote peer CRDT convergence (budget: < 16.67 ms P95 for >= 60 FPS)
 *   3. Stable UUIDv7 preservation across Yjs sync + drag-handle reorder
 *   4. Slash-menu trigger latency on a 5,000-block document
 *   5. Markdown round-trip structural & text accuracy across all 5,000 mixed blocks
 *
 * Run: pnpm bench:editor
 */
import { performance } from 'node:perf_hooks';
import { Window } from 'happy-dom';
import {
  compareDocumentStructure,
  createYessonExtensions,
  createYessonSchema,
  defaultSyncedBlockRegistry,
  docToMarkdown,
  Editor,
  getSlashMenuState,
  isUuidV7,
  markdownToDoc,
  populateYDocFromJson,
  readProseMirrorDocFromYDoc,
  seedSyntheticDocument,
  TextSelection,
  Y,
  ySyncPluginKey,
} from '../packages/editor/src/index.js';

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function summarize(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    min: Number((sorted[0] ?? 0).toFixed(2)),
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    mean: Number((sum / Math.max(1, sorted.length)).toFixed(2)),
  };
}

function installDom(): Window {
  const win = new Window({ url: 'https://yesson.local/' });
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
  g['getComputedStyle'] = win.getComputedStyle.bind(win);
  return win;
}

function findMiddleHeadingPos(editor: Editor): { blockIndex: number; pos: number } {
  // Find a plain top-level heading near the middle of the 5,000-block document
  const startIdx = Math.floor(editor.state.doc.childCount / 2);
  let pos = 0;
  for (let i = 0; i < editor.state.doc.childCount; i += 1) {
    const child = editor.state.doc.child(i);
    if (i >= startIdx && child.type.name === 'heading') {
      return { blockIndex: i, pos: pos + 1 };
    }
    pos += child.nodeSize;
  }
  return { blockIndex: 0, pos: 1 };
}

function benchmarkStockYProsemirror(snapshot: Uint8Array, win: Window, keystrokeCount: number) {
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, snapshot);
  const el = win.document.createElement('div') as unknown as HTMLElement;
  const editor = new Editor({
    element: el,
    extensions: createYessonExtensions({
      ydoc,
      yjsSyncMode: 'stock',
      fastPathInlineEdits: false,
    }),
  });

  try {
    const { pos } = findMiddleHeadingPos(editor);
    let state = editor.state.apply(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)),
    );
    const syncState = ySyncPluginKey.getState(state) as {
      binding?: { _prosemirrorChanged: (doc: typeof state.doc) => void };
    } | null;
    const binding = syncState?.binding;
    if (!binding) throw new Error('stock ySyncPlugin binding missing');

    // Warmup
    for (let i = 0; i < 5; i += 1) {
      state = state.apply(state.tr.insertText('w', state.selection.from));
      binding._prosemirrorChanged(state.doc);
    }

    const latencies: number[] = [];
    const chars = 'Stock y-prosemirror O(N) diff benchmark ';
    for (let i = 0; i < keystrokeCount; i += 1) {
      const ch = chars[i % chars.length] ?? 'a';
      const t0 = performance.now();
      state = state.apply(state.tr.insertText(ch, state.selection.from));
      binding._prosemirrorChanged(state.doc);
      latencies.push(performance.now() - t0);
    }

    return summarize(latencies);
  } finally {
    editor.destroy();
    ydoc.destroy();
  }
}

function benchmarkTargetedYjsSync(
  snapshot: Uint8Array,
  schema: ReturnType<typeof createYessonSchema>,
  win: Window,
  keystrokeCount: number,
) {
  const ydocLocal = new Y.Doc();
  Y.applyUpdate(ydocLocal, snapshot);

  const ydocPeer = new Y.Doc();
  Y.applyUpdate(ydocPeer, snapshot);

  let yUpdatesEmitted = 0;
  let totalDeltaBytes = 0;
  ydocLocal.on('update', (update: Uint8Array) => {
    yUpdatesEmitted += 1;
    totalDeltaBytes += update.byteLength;
    Y.applyUpdate(ydocPeer, update);
  });

  const el = win.document.createElement('div') as unknown as HTMLElement;
  const editor = new Editor({
    element: el,
    extensions: createYessonExtensions({
      ydoc: ydocLocal,
      yjsSyncMode: 'targeted',
      fastPathInlineEdits: true,
    }),
  });

  try {
    const { blockIndex, pos } = findMiddleHeadingPos(editor);
    let state = editor.state.apply(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)),
    );

    // Warmup 10 keystrokes
    for (let i = 0; i < 10; i += 1) {
      state = state.apply(state.tr.insertText('w', state.selection.from));
    }

    yUpdatesEmitted = 0;
    totalDeltaBytes = 0;
    const latencies: number[] = [];
    const chars = 'Yesson O(1) UUID-indexed CRDT keystroke! ';
    for (let i = 0; i < keystrokeCount; i += 1) {
      const ch = chars[i % chars.length] ?? 'a';
      const t0 = performance.now();
      state = state.apply(state.tr.insertText(ch, state.selection.from));
      latencies.push(performance.now() - t0);
    }

    // Verify remote peer CRDT convergence on the edited block
    const peerDoc = readProseMirrorDocFromYDoc(ydocPeer, schema);
    const localBlockText = state.doc.child(blockIndex).textContent;
    const peerBlockText = peerDoc.child(blockIndex).textContent;
    const peerConverged = localBlockText === peerBlockText && peerDoc.childCount === 5_000;

    return {
      ...summarize(latencies),
      yUpdatesEmitted,
      avgDeltaBytes: Number((totalDeltaBytes / Math.max(1, yUpdatesEmitted)).toFixed(1)),
      peerConverged,
    };
  } finally {
    editor.destroy();
    ydocLocal.destroy();
    ydocPeer.destroy();
  }
}

async function main(): Promise<void> {
  const win = installDom();
  const schema = createYessonSchema();

  console.log('=== P-M00-03 Spike 1: Editor & Yjs (5,000-Block Benchmark) ===\n');

  // 1. Seed 1,000-block and 5,000-block Yjs binary snapshots
  const doc1kJson = seedSyntheticDocument(1_000);
  const ydoc1kSeed = new Y.Doc();
  populateYDocFromJson(ydoc1kSeed, schema, doc1kJson);
  const snapshot1k = Y.encodeStateAsUpdate(ydoc1kSeed);
  ydoc1kSeed.destroy();

  const doc5kJson = seedSyntheticDocument(5_000);
  const ydoc5kSeed = new Y.Doc();
  populateYDocFromJson(ydoc5kSeed, schema, doc5kJson);
  const snapshot5k = Y.encodeStateAsUpdate(ydoc5kSeed);
  ydoc5kSeed.destroy();

  console.log(
    `Snapshots prepared: 1k blocks = ${(snapshot1k.byteLength / 1024).toFixed(1)} KB | 5k blocks = ${(snapshot5k.byteLength / 1024).toFixed(1)} KB`,
  );

  // 2. Warm open benchmark (1,000 blocks: decode + ProseMirror hydration, 5 runs)
  const warmOpen1kHydrateSamples: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const t0 = performance.now();
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, snapshot1k);
    const pmDoc = readProseMirrorDocFromYDoc(ydoc, schema);
    warmOpen1kHydrateSamples.push(performance.now() - t0);
    if (pmDoc.childCount !== 1_000)
      throw new Error(`Expected 1000 blocks, got ${pmDoc.childCount}`);
    ydoc.destroy();
  }

  // 3. Warm open benchmark (5,000 blocks: decode + ProseMirror hydration, 3 runs)
  const warmOpen5kHydrateSamples: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const t0 = performance.now();
    const ydoc = new Y.Doc();
    Y.applyUpdate(ydoc, snapshot5k);
    const pmDoc = readProseMirrorDocFromYDoc(ydoc, schema);
    warmOpen5kHydrateSamples.push(performance.now() - t0);
    if (pmDoc.childCount !== 5_000)
      throw new Error(`Expected 5000 blocks, got ${pmDoc.childCount}`);
    ydoc.destroy();
  }

  // 4. Keystroke latency A/B on 5,000 blocks:
  //    (a) Stock y-prosemirror (O(N) full-fragment diff — 30 keystrokes)
  //    (b) Yesson Targeted UUID-Indexed Block Sync (O(1) Y.XmlText patch — 100 keystrokes)
  const keystrokeStock = benchmarkStockYProsemirror(snapshot5k, win, 30);
  const keystrokeTargeted = benchmarkTargetedYjsSync(snapshot5k, schema, win, 100);

  // 5. Block UUID stability, drag reorder & slash menu on 5,000-block doc
  const ydocOps = new Y.Doc();
  Y.applyUpdate(ydocOps, snapshot5k);
  const opsEl = win.document.createElement('div') as unknown as HTMLElement;
  const opsEditor = new Editor({
    element: opsEl,
    extensions: createYessonExtensions({ ydoc: ydocOps, yjsSyncMode: 'targeted' }),
  });

  let validUuidCount = 0;
  for (let i = 0; i < opsEditor.state.doc.childCount; i += 1) {
    const id = opsEditor.state.doc.child(i).attrs['blockId'];
    if (typeof id === 'string' && isUuidV7(id)) {
      validUuidCount += 1;
    }
  }

  const firstId = opsEditor.state.doc.child(0).attrs['blockId'] as string;
  const lastId = opsEditor.state.doc.child(4999).attrs['blockId'] as string;
  const tReorder0 = performance.now();
  const reordered = opsEditor.commands.moveBlockById(lastId, firstId, 'before');
  const reorderMs = performance.now() - tReorder0;
  const reorderPreservedUuid =
    reordered &&
    opsEditor.state.doc.child(0).attrs['blockId'] === lastId &&
    opsEditor.state.doc.child(1).attrs['blockId'] === firstId;

  const tSlash0 = performance.now();
  const secondParaPos =
    opsEditor.state.doc.child(0).nodeSize + opsEditor.state.doc.child(1).nodeSize + 1;
  let slashStateEval = opsEditor.state.apply(opsEditor.state.tr.insertText('/tog', secondParaPos));
  slashStateEval = slashStateEval.apply(
    slashStateEval.tr.setSelection(TextSelection.create(slashStateEval.doc, secondParaPos + 4)),
  );
  const slashState = getSlashMenuState(slashStateEval);
  const slashMs = performance.now() - tSlash0;

  opsEditor.destroy();
  ydocOps.destroy();

  // 6. Markdown round-trip accuracy across all 5,000 mixed blocks
  const tMd0 = performance.now();
  const markdown = docToMarkdown(doc5kJson);
  const parsedDoc = markdownToDoc(markdown);
  const mdReport = compareDocumentStructure(doc5kJson, parsedDoc);
  const mdRoundTripMs = performance.now() - tMd0;

  const warm1kHydrate = summarize(warmOpen1kHydrateSamples);
  const warm5kHydrate = summarize(warmOpen5kHydrateSamples);

  const summary = {
    warmOpen1kHydrateMs: warm1kHydrate,
    warmOpen5kHydrateMs: warm5kHydrate,
    keystroke5kStockYProsemirrorMs: keystrokeStock,
    keystroke5kYessonTargetedSyncMs: keystrokeTargeted,
    speedupFactorP95: Number(
      (keystrokeStock.p95 / Math.max(0.01, keystrokeTargeted.p95)).toFixed(1),
    ),
    stableUuidV7Count: `${validUuidCount}/5000`,
    dragReorderPreservedUuid: reorderPreservedUuid,
    dragReorderElapsedMs: Number(reorderMs.toFixed(2)),
    slashMenuTriggerMs: Number(slashMs.toFixed(2)),
    slashMenuMatched: slashState.active ? slashState.items.map((i) => i.id) : [],
    markdownRoundTrip: {
      blocks: mdReport.totalBlocks,
      exactMatches: mdReport.exactMatches,
      accuracyPercent: mdReport.accuracyPercent,
      elapsedMs: Number(mdRoundTripMs.toFixed(2)),
      markdownSizeKb: Number((Buffer.byteLength(markdown, 'utf8') / 1024).toFixed(1)),
    },
  };

  console.log('\n--- Spike 1 Results ---');
  console.log(JSON.stringify(summary, null, 2));

  await win.happyDOM.close();
  defaultSyncedBlockRegistry.destroy();

  // Enforce hard MS-00 budgets
  const failures: string[] = [];
  if (warm1kHydrate.p95 >= 200) {
    failures.push(`1k warm open hydrate P95 ${warm1kHydrate.p95} ms >= 200 ms budget`);
  }
  if (keystrokeTargeted.p95 >= 16.67) {
    failures.push(
      `5k targeted CRDT keystroke P95 ${keystrokeTargeted.p95} ms >= 16.67 ms (60 FPS) budget`,
    );
  }
  if (!keystrokeTargeted.peerConverged || keystrokeTargeted.yUpdatesEmitted !== 100) {
    failures.push('Yjs CRDT peer convergence or delta emission check failed');
  }
  if (validUuidCount !== 5000 || !reorderPreservedUuid) {
    failures.push('UUIDv7 block stability or drag reorder failed');
  }
  if (!slashState.active || !slashState.items.some((i) => i.id === 'toggle')) {
    failures.push('Slash menu trigger failed on 5k doc');
  }
  if (mdReport.accuracyPercent !== 100) {
    failures.push(`Markdown round-trip accuracy ${mdReport.accuracyPercent}% !== 100%`);
  }

  if (failures.length > 0) {
    console.error('\nSPIKE 1 FAILED BUDGETS:\n - ' + failures.join('\n - '));
    process.exit(1);
  }

  console.log('\nSPIKE 1 PASS: All MS-00 editor & Yjs budgets met.');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
