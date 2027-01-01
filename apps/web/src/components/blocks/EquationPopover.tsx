import { MAX_EQUATION_LATEX_LENGTH, renderLatexToHtml } from '@yesson/editor';
import { Popover } from '@yesson/ui';
import { CornerDownLeft } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n/I18nProvider';

export interface EquationAnchorRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface EquationPopoverProps {
  open: boolean;
  initialLatex: string;
  displayMode: boolean;
  anchorRect: EquationAnchorRect | null;
  onSave: (latex: string) => void;
  onClose: () => void;
}

const QUICK_SYMBOLS = [
  { label: 'x²', snippet: 'x^2' },
  { label: 'a/b', snippet: '\\frac{a}{b}' },
  { label: '√x', snippet: '\\sqrt{x}' },
  { label: '∑', snippet: '\\sum_{i=1}^{n}' },
  { label: '∫', snippet: '\\int_{a}^{b}' },
  { label: 'π', snippet: '\\pi' },
] as const;

/**
 * Anchored inline KaTeX Equation popover positioned directly beneath the clicked
 * equation (`Done ↵`, `Escape` cancel, `Ctrl+Enter` save, live KaTeX preview).
 */
export function EquationPopover({
  open,
  initialLatex,
  displayMode,
  anchorRect,
  onSave,
  onClose,
}: EquationPopoverProps) {
  const { t } = useI18n();
  const [value, setValue] = useState(initialLatex);
  const virtualAnchorRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setValue(initialLatex);
  }, [initialLatex, open]);

  if (!open || !anchorRect) return null;

  const previewHtml = renderLatexToHtml(value || 'E = mc^2', displayMode);

  const handleSave = () => {
    const clamped = value.slice(0, MAX_EQUATION_LATEX_LENGTH).trim();
    onSave(clamped || 'E = mc^2');
  };

  return (
    <>
      <div
        ref={virtualAnchorRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: `${anchorRect.top}px`,
          left: `${anchorRect.left}px`,
          width: `${Math.max(1, anchorRect.width)}px`,
          height: `${Math.max(1, anchorRect.height)}px`,
          pointerEvents: 'none',
          zIndex: -1,
        }}
      />
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        anchorRef={virtualAnchorRef}
        side="bottom"
        align="start"
        sideOffset={8}
        data-testid="equation-editor-popover"
        ariaLabel={displayMode ? t('editor.editBlockEquation') : t('editor.editInlineEquation')}
        className="w-[380px] max-w-[92vw] p-3"
      >
        <div className="space-y-2.5">
          <div className="flex items-start gap-2">
            <textarea
              ref={inputRef}
              autoFocus
              rows={2}
              maxLength={MAX_EQUATION_LATEX_LENGTH}
              value={value}
              onChange={(e) => setValue(e.target.value.slice(0, MAX_EQUATION_LATEX_LENGTH))}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSave();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onClose();
                }
              }}
              data-testid="equation-latex-input"
              placeholder={t('editor.eGInt0InftyE')}
              className="yesson-input-shell flex-1 resize-none rounded-[6px] border px-2.5 py-1.5 font-mono text-xs outline-none"
              style={{
                backgroundColor: 'var(--yesson-bg)',
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
              }}
            />
            <button
              type="button"
              data-testid="equation-save-btn"
              onClick={handleSave}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[6px] px-3 text-xs font-medium transition-[filter,opacity] hover:brightness-95 cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              <span>{t('editor.done')}</span>
              <CornerDownLeft className="h-3 w-3" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {QUICK_SYMBOLS.map((sym) => (
              <button
                key={sym.label}
                type="button"
                onClick={() => {
                  setValue((prev) => (prev ? `${prev} ${sym.snippet}` : sym.snippet));
                  inputRef.current?.focus();
                }}
                className="rounded-[5px] border px-1.5 py-0.5 font-mono text-[11px] yesson-hover cursor-pointer"
                style={{
                  borderColor: 'var(--yesson-border)',
                  color: 'var(--yesson-text-muted)',
                }}
              >
                {sym.label}
              </button>
            ))}
            <span className="ml-auto text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Ctrl+Enter · Esc
            </span>
          </div>

          <div
            data-testid="equation-live-preview"
            className="flex min-h-[44px] items-center justify-center overflow-x-auto rounded-[6px] border px-3 py-2"
            style={{
              backgroundColor: 'var(--yesson-bg-subtle)',
              borderColor: 'var(--yesson-border)',
            }}
            dangerouslySetInnerHTML={{ __html: previewHtml }}
          />
        </div>
      </Popover>
    </>
  );
}
