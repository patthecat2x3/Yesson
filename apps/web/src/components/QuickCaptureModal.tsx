import { PenLine, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';

export interface QuickCaptureModalProps {
  open: boolean;
  initialTitle?: string;
  initialBody?: string;
  pages: readonly WorkspacePageRecord[];
  onClose: () => void;
  onCapture: (payload: { title: string; body: string; parentId: string | null }) => void;
}

export function QuickCaptureModal({
  open,
  initialTitle = '',
  initialBody = '',
  pages,
  onClose,
  onCapture,
}: QuickCaptureModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [parentId, setParentId] = useState<string>('');
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    setBody(initialBody);
    setParentId('');
    const timer = window.setTimeout(() => {
      titleRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [open, initialTitle, initialBody]);

  if (!open) return null;

  const activePages = pages.filter((p) => p.deletedAt === null);

  const handleSubmit = () => {
    const cleanTitle = title.trim() || 'Quick note';
    onCapture({
      title: cleanTitle,
      body: body.trim(),
      parentId: parentId || null,
    });
    onClose();
  };

  return (
    <div
      data-testid="quick-capture-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Capture"
      className="fixed inset-0 z-[var(--yesson-z-modal,55)] flex items-start justify-center bg-black/45 pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-[12px] border p-4 shadow-2xl"
        style={{
          backgroundColor: 'var(--yesson-bg)',
          borderColor: 'var(--yesson-border)',
          color: 'var(--yesson-text)',
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            handleSubmit();
          }
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold">
            <PenLine size={15} className="text-[#2383e2]" />
            <span>Quick Capture</span>
          </div>
          <button
            type="button"
            aria-label="Close quick capture"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <input
          ref={titleRef}
          data-testid="quick-capture-title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Page title..."
          className="mb-2.5 w-full rounded-[7px] border bg-transparent px-3 py-2 text-[14px] font-medium outline-none focus:border-[#2383e2]"
          style={{ borderColor: 'var(--yesson-border)' }}
        />

        <textarea
          data-testid="quick-capture-body"
          rows={5}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write a note, task, or link..."
          className="mb-3 w-full resize-none rounded-[7px] border bg-transparent px-3 py-2 text-[13px] outline-none focus:border-[#2383e2]"
          style={{ borderColor: 'var(--yesson-border)' }}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="quick-capture-destination"
              className="text-[11.5px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              Save to:
            </label>
            <select
              id="quick-capture-destination"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="h-8 max-w-[200px] rounded-[6px] border bg-transparent px-2 text-[12px] outline-none"
              style={{
                borderColor: 'var(--yesson-border)',
                color: 'var(--yesson-text)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              <option value="">Private (root)</option>
              {activePages.slice(0, 50).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || 'New page'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Ctrl+Enter
            </span>
            <button
              type="button"
              data-testid="quick-capture-submit"
              onClick={handleSubmit}
              className="rounded-[7px] bg-[#2383e2] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#1a73cc] cursor-pointer"
            >
              Capture
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
