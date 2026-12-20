import {
  CODE_BLOCK_LANGUAGES,
  type Editor,
  type MermaidViewMode,
  NOTION_COLOR_PALETTE,
  type NotionBackgroundColor,
  renderLatexToHtml,
  type SyncedBlockRegistry,
} from '@yesson/editor';
import mermaid from 'mermaid';
import { memo, useEffect, useMemo, useState } from 'react';

let mermaidInitialized = false;
function ensureMermaidInit(theme: 'light' | 'dark') {
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: theme === 'dark' ? 'dark' : 'default',
  });
  mermaidInitialized = true;
}

interface MermaidPreviewProps {
  code: string;
  blockId: string;
  theme: 'light' | 'dark';
}

function MermaidPreview({ code, blockId, theme }: MermaidPreviewProps) {
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!mermaidInitialized) {
      ensureMermaidInit(theme);
    } else {
      ensureMermaidInit(theme);
    }

    const renderId = `yesson-mermaid-${blockId.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now()}`;
    const trimmed = code.trim();
    if (!trimmed) {
      setSvg('');
      setError(null);
      return;
    }

    void mermaid
      .render(renderId, trimmed)
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Invalid Mermaid syntax');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [code, blockId, theme]);

  if (error) {
    return (
      <div
        data-testid="mermaid-preview-error"
        className="rounded border border-red-400/50 bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-400"
      >
        Mermaid error: {error}
      </div>
    );
  }

  return (
    <div
      data-testid="mermaid-preview-svg"
      className="flex items-center justify-center overflow-x-auto rounded border p-3"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

interface EquationModalProps {
  initialLatex: string;
  displayMode: boolean;
  onSave: (latex: string) => void;
  onClose: () => void;
}

export function EquationEditorModal({
  initialLatex,
  displayMode,
  onSave,
  onClose,
}: EquationModalProps) {
  const [latex, setLatex] = useState(initialLatex);
  const previewHtml = useMemo(
    () => renderLatexToHtml(latex, displayMode),
    [latex, displayMode],
  );

  return (
    <div
      data-testid="equation-editor-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border p-4 shadow-2xl space-y-3"
        style={{
          backgroundColor: 'var(--yesson-bg-elevated)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            {displayMode ? 'Block Equation (KaTeX)' : 'Inline Equation (KaTeX)'}
          </h3>
          <button
            type="button"
            className="text-xs opacity-60 hover:opacity-100 cursor-pointer"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <textarea
          data-testid="equation-latex-input"
          value={latex}
          onChange={(e) => setLatex(e.target.value)}
          rows={3}
          placeholder="E = mc^2"
          className="w-full rounded border px-2.5 py-2 font-mono text-xs outline-none"
          style={{
            backgroundColor: 'var(--yesson-bg)',
            borderColor: 'var(--yesson-border)',
          }}
          autoFocus
        />

        <div className="space-y-1">
          <div className="text-[10px] font-semibold uppercase opacity-60">Live Preview</div>
          <div
            data-testid="equation-live-preview"
            className="min-h-12 flex items-center justify-center rounded border p-3 overflow-x-auto"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="rounded border px-3 py-1 text-xs hover:bg-neutral-500/10 cursor-pointer"
            style={{ borderColor: 'var(--yesson-border)' }}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="equation-save-btn"
            className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 cursor-pointer"
            onClick={() => {
              onSave(latex);
              onClose();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface AdvancedBlockControlsProps {
  editor: Editor;
  theme: 'light' | 'dark';
  registry: SyncedBlockRegistry;
  onCopyAndSync: (syncGroupId: string) => void;
  onToast: (message: string) => void;
}

/**
 * Renders live interactive controls for Code/Mermaid blocks, Simple Tables, and Synced Blocks
 * present in the active document (SDD-01 §2.4).
 */
export const AdvancedBlockControls = memo(function AdvancedBlockControls({
  editor,
  theme,
  registry,
  onCopyAndSync,
  onToast,
}: AdvancedBlockControlsProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const doc = editor.state.doc;
  const isLargeDoc = doc.childCount >= 200;

  // On normal pages (< 200 blocks), scan all advanced blocks directly.
  // On very large pages (>= 200 blocks), only render controls for the active block
  // around the cursor so typing never pays for hundreds of off-screen form controls (BUG-004).
  const { codeBlocks, syncedBlocks, tables } = useMemo(() => {
    const nextCodeBlocks: Array<{
      pos: number;
      blockId: string;
      language: string;
      wrap: boolean;
      caption: string;
      mermaidMode: MermaidViewMode;
      code: string;
    }> = [];
    const nextSyncedBlocks: Array<{
      pos: number;
      blockId: string;
      syncGroupId: string;
      isOriginal: boolean;
      refCount: number;
    }> = [];
    const nextTables: Array<{
      pos: number;
      blockId: string;
      hasHeaderRow: boolean;
      hasHeaderColumn: boolean;
      fitToWidth: boolean;
      rowCount: number;
      colCount: number;
    }> = [];

    const visitNode = (node: typeof doc, pos: number) => {
      if (node.type.name === 'codeBlock') {
        nextCodeBlocks.push({
          pos,
          blockId: String(node.attrs['blockId'] ?? pos),
          language: String(node.attrs['language'] ?? 'plain'),
          wrap: Boolean(node.attrs['wrap']),
          caption: String(node.attrs['caption'] ?? ''),
          mermaidMode: (node.attrs['mermaidMode'] as MermaidViewMode) ?? 'split',
          code: node.textContent,
        });
      } else if (node.type.name === 'syncedBlock') {
        const syncGroupId = String(node.attrs['syncGroupId'] ?? '');
        nextSyncedBlocks.push({
          pos,
          blockId: String(node.attrs['blockId'] ?? pos),
          syncGroupId,
          isOriginal: Boolean(node.attrs['isOriginal']),
          refCount: registry.getReferenceCount(syncGroupId),
        });
      } else if (node.type.name === 'simpleTable') {
        nextTables.push({
          pos,
          blockId: String(node.attrs['blockId'] ?? pos),
          hasHeaderRow: Boolean(node.attrs['hasHeaderRow']),
          hasHeaderColumn: Boolean(node.attrs['hasHeaderColumn']),
          fitToWidth: Boolean(node.attrs['fitToWidth']),
          rowCount: node.childCount,
          colCount: node.firstChild?.childCount ?? 0,
        });
      }
    };

    if (isLargeDoc) {
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d >= 1; d -= 1) {
        const n = $from.node(d);
        if (
          n.type.name === 'codeBlock' ||
          n.type.name === 'syncedBlock' ||
          n.type.name === 'simpleTable'
        ) {
          visitNode(n, $from.before(d));
        }
      }
    } else {
      doc.descendants((node, pos) => {
        visitNode(node, pos);
        return true;
      });
    }

    return {
      codeBlocks: nextCodeBlocks,
      syncedBlocks: nextSyncedBlocks,
      tables: nextTables,
    };
  }, [doc, editor, isLargeDoc, registry]);

  // Find active cell if cursor is inside a simpleTableCell
  let activeCellPos: number | null = null;
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d >= 1; d -= 1) {
    if ($from.node(d).type.name === 'simpleTableCell') {
      activeCellPos = $from.before(d);
      break;
    }
  }

  if (codeBlocks.length === 0 && syncedBlocks.length === 0 && tables.length === 0) {
    return null;
  }

  return (
    <div className="mt-4 space-y-3" data-testid="advanced-block-controls">
      {/* Simple Table Controls */}
      {tables.map((tbl, idx) => (
        <div
          key={`tbl-${tbl.blockId}`}
          data-testid={`table-controls-${idx}`}
          className="rounded-lg border p-2.5 text-xs space-y-2"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold opacity-70">
              Table ({tbl.rowCount}×{tbl.colCount})
            </span>
            <button
              type="button"
              data-testid="table-toggle-header-row"
              className={`rounded border px-2 py-0.5 cursor-pointer ${
                tbl.hasHeaderRow ? 'bg-blue-500/15 text-blue-600' : ''
              }`}
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.toggleTableHeaderRow(tbl.pos)}
            >
              Header row
            </button>
            <button
              type="button"
              data-testid="table-toggle-header-col"
              className={`rounded border px-2 py-0.5 cursor-pointer ${
                tbl.hasHeaderColumn ? 'bg-blue-500/15 text-blue-600' : ''
              }`}
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.toggleTableHeaderColumn(tbl.pos)}
            >
              Header col
            </button>
            <button
              type="button"
              data-testid="table-toggle-fit-width"
              className={`rounded border px-2 py-0.5 cursor-pointer ${
                tbl.fitToWidth ? 'bg-blue-500/15 text-blue-600' : ''
              }`}
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.toggleTableFitToWidth(tbl.pos)}
            >
              Fit width
            </button>
            <button
              type="button"
              data-testid="table-add-row"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.addTableRow(tbl.pos)}
            >
              + Row
            </button>
            <button
              type="button"
              data-testid="table-del-row"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.deleteTableRow(tbl.pos, tbl.rowCount - 1)}
            >
              − Row
            </button>
            <button
              type="button"
              data-testid="table-reorder-row"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.reorderTableRow(tbl.pos, tbl.rowCount - 1, 0)}
              title="Move last row to top"
            >
              ⇅ Reorder rows
            </button>
            <button
              type="button"
              data-testid="table-add-col"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.addTableColumn(tbl.pos)}
            >
              + Col
            </button>
            <button
              type="button"
              data-testid="table-del-col"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.deleteTableColumn(tbl.pos, tbl.colCount - 1)}
            >
              − Col
            </button>
            <button
              type="button"
              data-testid="table-reorder-col"
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.reorderTableColumn(tbl.pos, tbl.colCount - 1, 0)}
              title="Move last column to first"
            >
              ⇄ Reorder cols
            </button>
          </div>

          {activeCellPos !== null && (
            <div className="flex items-center gap-1">
              <span className="text-[11px] opacity-60 mr-1">Cell tint:</span>
              {NOTION_COLOR_PALETTE.map((c) => (
                <button
                  key={`cell-${c.backgroundKey}`}
                  type="button"
                  data-testid={`table-cell-tint-${c.backgroundKey}`}
                  title={c.label}
                  className="h-5 w-5 rounded border cursor-pointer"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: theme === 'dark' ? c.darkBg : c.lightBg,
                  }}
                  onClick={() =>
                    editor.commands.setTableCellColor(activeCellPos, {
                      backgroundColor: c.backgroundKey as NotionBackgroundColor,
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      ))}

      {/* Code Block & Mermaid Controls */}
      {codeBlocks.map((cb, idx) => (
        <div
          key={`cb-${cb.blockId}`}
          data-testid={`code-block-controls-${idx}`}
          className="rounded-lg border p-2.5 text-xs space-y-2"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <select
              data-testid={`code-lang-select-${idx}`}
              value={cb.language}
              onChange={(e) => editor.commands.setCodeBlockLanguage(cb.pos, e.target.value)}
              className="rounded border px-2 py-0.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            >
              {CODE_BLOCK_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid={`code-copy-${idx}`}
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => {
                void navigator.clipboard?.writeText(cb.code);
                setCopiedId(cb.blockId);
                onToast('Code copied to clipboard');
                window.setTimeout(() => setCopiedId(null), 1500);
              }}
            >
              {copiedId === cb.blockId ? 'Copied ✓' : 'Copy'}
            </button>

            <button
              type="button"
              data-testid={`code-wrap-${idx}`}
              className={`rounded border px-2 py-0.5 cursor-pointer ${
                cb.wrap ? 'bg-blue-500/15 text-blue-600' : ''
              }`}
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.toggleCodeBlockWrap(cb.pos)}
            >
              Wrap {cb.wrap ? 'On' : 'Off'}
            </button>

            <input
              type="text"
              data-testid={`code-caption-${idx}`}
              value={cb.caption}
              onChange={(e) => editor.commands.setCodeBlockCaption(cb.pos, e.target.value)}
              placeholder="Add caption…"
              className="min-w-32 flex-1 rounded border px-2 py-0.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
              }}
            />

            {cb.language === 'mermaid' && (
              <div className="flex items-center gap-0.5 rounded border p-0.5" style={{ borderColor: 'var(--yesson-border)' }}>
                {(['code', 'preview', 'split'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`mermaid-mode-${mode}`}
                    className={`rounded px-2 py-0.5 capitalize cursor-pointer ${
                      cb.mermaidMode === mode ? 'bg-blue-600 text-white' : 'hover:bg-neutral-500/10'
                    }`}
                    onClick={() => editor.commands.setCodeBlockMermaidMode(cb.pos, mode)}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </div>

          {cb.language === 'mermaid' &&
            (cb.mermaidMode === 'preview' || cb.mermaidMode === 'split') && (
              <MermaidPreview code={cb.code} blockId={cb.blockId} theme={theme} />
            )}
        </div>
      ))}

      {/* Synced Block Controls */}
      {syncedBlocks.map((sb, idx) => (
        <div
          key={`sb-${sb.blockId}`}
          data-testid={`synced-block-controls-${idx}`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/60 bg-red-500/5 px-3 py-1.5 text-xs"
        >
          <span className="font-medium text-red-600 dark:text-red-400">
            ⇄ {sb.isOriginal ? 'Synced block (Original)' : 'Synced block (Copy)'} ·{' '}
            {Math.max(1, sb.refCount)} synced instance{sb.refCount === 1 ? '' : 's'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid={`synced-copy-and-sync-${idx}`}
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => onCopyAndSync(sb.syncGroupId)}
            >
              Copy and sync
            </button>
            <button
              type="button"
              data-testid={`synced-unsync-${idx}`}
              className="rounded border px-2 py-0.5 hover:bg-neutral-500/10 cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
              onClick={() => editor.commands.unsyncBlockAt(sb.pos)}
            >
              Unsync
            </button>
            <button
              type="button"
              data-testid={`synced-unsync-all-${idx}`}
              className="rounded border border-red-400/60 px-2 py-0.5 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
              onClick={() => editor.commands.unsyncAllByGroupId(sb.syncGroupId)}
            >
              Unsync all
            </button>
          </div>
        </div>
      ))}
    </div>
  );
});
