import { Button, Dialog, Select } from '@yesson/ui';
import { PenLine, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WorkspacePageRecord } from '../types/page';
import { useI18n } from '../lib/i18n/I18nProvider';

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
  const { t } = useI18n();
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [parentId, setParentId] = useState<string>('');
  const titleRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    setBody(initialBody);
    setParentId('');
  }, [open, initialTitle, initialBody]);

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
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
      title={t('settings.quickCapture')}
      initialFocusRef={titleRef}
      data-testid="quick-capture-modal"
      className="w-full max-w-lg p-4"
    >
      <div
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            handleSubmit();
          }
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <PenLine size={15} style={{ color: 'var(--yesson-accent)' }} />
            <span>{t('settings.quickCapture')}</span>
          </div>
          <button
            type="button"
            aria-label={t('desktop.closeQuickCapture')}
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] opacity-70 hover:opacity-100 yesson-hover cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>

        <div
          className="yesson-input-shell mb-2.5 flex items-center rounded-[7px] border px-3 py-2"
          style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
        >
          <input
            ref={titleRef}
            data-testid="quick-capture-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('desktop.pageTitle')}
            className="w-full bg-transparent text-[14px] font-medium outline-none placeholder:opacity-45"
          />
        </div>

        <div
          className="yesson-input-shell mb-3 rounded-[7px] border px-3 py-2"
          style={{ borderColor: 'var(--yesson-border)', backgroundColor: 'var(--yesson-bg)' }}
        >
          <textarea
            data-testid="quick-capture-body"
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t('desktop.writeANoteTaskOrLink')}
            className="w-full resize-none bg-transparent text-[13px] outline-none placeholder:opacity-45"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="quick-capture-destination"
              className="text-[11.5px]"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {t('desktop.saveTo')}
            </label>
            <Select
              id="quick-capture-destination"
              ariaLabel={t('desktop.saveDestination')}
              value={parentId}
              onValueChange={setParentId}
              className="h-8 min-w-[160px] max-w-[220px] text-[12px]"
              options={[
                { value: '', label: t('desktop.privateRoot') },
                ...activePages.slice(0, 50).map((p) => ({
                  value: p.id,
                  label: p.title || t('common.newPage'),
                })),
              ]}
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
              Ctrl+Enter
            </span>
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="quick-capture-submit"
              onClick={handleSubmit}
            >
              {t('desktop.capture')}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
