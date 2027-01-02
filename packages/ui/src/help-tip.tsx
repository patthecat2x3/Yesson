import { type ReactNode, useId, useRef, useState } from 'react';
import { type OverlayAlign, type OverlaySide } from './overlay.js';
import { Popover } from './popover.js';
import { Tooltip } from './tooltip.js';
import { cn } from './utils.js';
import { useUiLabels } from './labels.js';

export interface HelpTipProps {
  /** Compact 1-sentence hint (tooltip mode) or custom body (popover mode). */
  content?: ReactNode | undefined;
  /** Optional heading rendered at the top of a popover card. Automatically uses popover mode when set. */
  title?: ReactNode | undefined;
  /** Optional bullet list of plain-language items rendered in a popover. Automatically uses popover mode when set. */
  items?: readonly ReactNode[] | undefined;
  /** Force `'tooltip'` (hover/focus hint) or `'popover'` (click popup). Defaults to `'popover'` when `title` or `items` is provided, otherwise `'tooltip'`. */
  mode?: 'tooltip' | 'popover' | undefined;
  side?: OverlaySide | undefined;
  align?: OverlayAlign | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
  popoverClassName?: string | undefined;
  'data-testid'?: string | undefined;
  popoverTestId?: string | undefined;
}

function QuestionMarkIcon({ className }: { className?: string }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  );
}

/**
 * Subtle inline `?` help trigger for Calm UX explanations.
 * - Hover/focus `tooltip` mode keeps prose terse while exposing detail on demand.
 * - Click `popover` mode renders structured lists (e.g. Security Preset measures).
 */
export function HelpTip({
  content,
  title,
  items,
  mode,
  side,
  align = 'start',
  ariaLabel: ariaLabelProp,
  className,
  popoverClassName,
  'data-testid': testId,
  popoverTestId,
}: HelpTipProps) {
  const labels = useUiLabels();
  const ariaLabel = ariaLabelProp ?? labels.moreInformation;
  const resolvedMode =
    mode ?? (title !== undefined || (items && items.length > 0) ? 'popover' : 'tooltip');
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverId = useId();

  if (resolvedMode === 'tooltip') {
    if (!content) return null;
    return (
      <Tooltip content={content} side={side ?? 'top'} delayMs={180} asChild>
        <button
          ref={triggerRef}
          type="button"
          data-testid={testId}
          aria-label={ariaLabel}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          className={cn(
            'inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full opacity-55 transition-opacity hover:opacity-100 focus-visible:opacity-100 cursor-help',
            className,
          )}
          style={{ color: 'var(--yesson-text-muted)' }}
        >
          <QuestionMarkIcon />
        </button>
      </Tooltip>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={cn(
          'inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full transition-colors yesson-hover cursor-pointer',
          open ? 'opacity-100' : 'opacity-65 hover:opacity-100',
          className,
        )}
        style={{
          color: open ? 'var(--yesson-text)' : 'var(--yesson-text-muted)',
          backgroundColor: open ? 'var(--yesson-bg-hover)' : undefined,
        }}
      >
        <QuestionMarkIcon />
      </button>

      {open && (
        <Popover
          id={popoverId}
          open={open}
          onOpenChange={setOpen}
          anchorRef={triggerRef}
          side={side ?? 'bottom'}
          align={align}
          sideOffset={6}
          data-testid={popoverTestId ?? (testId ? `${testId}-popover` : undefined)}
          ariaLabel={typeof title === 'string' ? title : ariaLabel}
          className={cn(
            'w-[310px] max-w-[calc(100vw-24px)] p-3 space-y-2 text-xs',
            popoverClassName,
          )}
        >
          {title && (
            <div
              className="text-[12.5px] font-semibold leading-snug"
              style={{ color: 'var(--yesson-text)' }}
            >
              {title}
            </div>
          )}
          {content && (
            <div className="leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
              {content}
            </div>
          )}
          {items && items.length > 0 && (
            <ul className="space-y-1.5 pt-0.5">
              {items.map((item, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2 leading-snug"
                  style={{ color: 'var(--yesson-text)' }}
                >
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-1 w-1 shrink-0 rounded-full"
                    style={{ backgroundColor: 'var(--yesson-text-muted)' }}
                  />
                  <span className="min-w-0 flex-1">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </Popover>
      )}
    </>
  );
}
