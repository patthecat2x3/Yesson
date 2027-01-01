import { type Editor, type SyncedBlockRegistry } from '@yesson/editor';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@yesson/ui';
import { ChevronDown, Copy, MoreHorizontal, RefreshCw, Unlink } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';

interface SingleSyncedBlockPillProps {
  editor: Editor;
  blockId: string;
  index: number;
  slot: HTMLElement;
  registry?: SyncedBlockRegistry | undefined;
  onCopyAndSync?: ((syncGroupId: string) => void) | undefined;
  onToast?: ((msg: string) => void) | undefined;
}

function SingleSyncedBlockPill({
  editor,
  blockId,
  index,
  slot,
  registry,
  onCopyAndSync,
  onToast,
}: SingleSyncedBlockPillProps) {
  const { t } = useI18n();
  const [statusOpen, setStatusOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const statusBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  const loc = findBlockPosById(editor, 'syncedBlock', blockId);
  if (!loc) return null;

  const syncGroupId = String(loc.node.attrs['syncGroupId'] ?? '');
  const isOriginal = Boolean(loc.node.attrs['isOriginal'] ?? true);
  const refCount = Math.max(1, registry?.getReferenceCount(syncGroupId) ?? 1);

  return createPortal(
    <div
      data-testid={`synced-block-pill-${index}`}
      className="inline-flex items-center gap-0.5 rounded-[6px] border px-1 py-0.5 text-[11px] shadow-sm"
      style={{
        backgroundColor: 'var(--yesson-bg-elevated)',
        borderColor: 'rgba(235, 87, 87, 0.35)',
        color: 'var(--yesson-text)',
      }}
    >
      <button
        ref={statusBtnRef}
        type="button"
        data-testid={`synced-status-btn-${index}`}
        onClick={() => setStatusOpen((v) => !v)}
        className="inline-flex h-5 items-center gap-1 rounded-[4px] px-1.5 font-medium yesson-hover cursor-pointer"
        style={{ color: '#eb5757' }}
      >
        <RefreshCw className="h-3 w-3" />
        <span>
          {isOriginal
            ? refCount > 1
              ? t('editor.editingOriginalRefCount', { refCount })
              : t('editor.editingOriginal')
            : t('editor.syncedCopyRefCount', { refCount })}
        </span>
        <ChevronDown className="h-3 w-3 opacity-75" />
      </button>

      <button
        type="button"
        data-testid={`synced-copy-and-sync-${index}`}
        onClick={() => {
          onCopyAndSync?.(syncGroupId);
          void navigator.clipboard?.writeText(`yesson-sync://${syncGroupId}`).catch(() => {});
          onToast?.(t('editor.copiedSyncedBlockReference'));
        }}
        className="inline-flex h-5 items-center gap-1 rounded-[4px] px-1.5 yesson-hover cursor-pointer"
        style={{ color: 'var(--yesson-text-muted)' }}
        title={t('editor.copyAndSyncToAnotherPage')}
      >
        <Copy className="h-3 w-3" />
        <span>{t('editor.copyAndSync')}</span>
      </button>

      <button
        ref={moreBtnRef}
        type="button"
        data-testid={`synced-more-btn-${index}`}
        onClick={() => setMoreOpen((v) => !v)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] yesson-hover cursor-pointer"
        style={{ color: 'var(--yesson-text-muted)' }}
        title={t('editor.syncedBlockOptions')}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>

      <DropdownMenu
        open={statusOpen}
        onOpenChange={setStatusOpen}
        anchorRef={statusBtnRef}
        side="bottom"
        align="end"
        ariaLabel={t('editor.syncedBlockInstances')}
      >
        <DropdownMenuLabel>{t('editor.syncedInCountCount', { count: refCount })}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          icon={<Unlink className="h-3.5 w-3.5" />}
          onClick={() => {
            const latest = findBlockPosById(editor, 'syncedBlock', blockId);
            if (latest) editor.commands.unsyncBlockAt(latest.pos);
            setStatusOpen(false);
          }}
        >
          {t('editor.unsyncThisCopy')}
        </DropdownMenuItem>
        <DropdownMenuItem
          destructive
          data-testid={`synced-unsync-all-${index}`}
          icon={<Unlink className="h-3.5 w-3.5" />}
          onClick={() => {
            editor.commands.unsyncAllByGroupId(syncGroupId);
            setStatusOpen(false);
          }}
        >
          {t('editor.unsyncAll')}
        </DropdownMenuItem>
      </DropdownMenu>

      <DropdownMenu
        open={moreOpen}
        onOpenChange={setMoreOpen}
        anchorRef={moreBtnRef}
        side="bottom"
        align="end"
        ariaLabel={t('editor.moreSyncedBlockActions')}
      >
        <DropdownMenuItem
          icon={<Copy className="h-3.5 w-3.5" />}
          onClick={() => {
            onCopyAndSync?.(syncGroupId);
            setMoreOpen(false);
          }}
        >
          {t('editor.copyAndSync')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Unlink className="h-3.5 w-3.5" />}
          onClick={() => {
            const latest = findBlockPosById(editor, 'syncedBlock', blockId);
            if (latest) editor.commands.unsyncBlockAt(latest.pos);
            setMoreOpen(false);
          }}
        >
          {t('editor.unsync')}
        </DropdownMenuItem>
        <DropdownMenuItem
          destructive
          icon={<Unlink className="h-3.5 w-3.5" />}
          onClick={() => {
            editor.commands.unsyncAllByGroupId(syncGroupId);
            setMoreOpen(false);
          }}
        >
          {t('editor.unsyncAll')}
        </DropdownMenuItem>
      </DropdownMenu>
    </div>,
    slot,
    `synced-pill-${blockId}`,
  );
}

export interface SyncedBlockPortalsProps {
  editor: Editor;
  registry?: SyncedBlockRegistry | undefined;
  onCopyAndSync?: ((syncGroupId: string) => void) | undefined;
  onToast?: ((msg: string) => void) | undefined;
}

export function SyncedBlockPortals({
  editor,
  registry,
  onCopyAndSync,
  onToast,
}: SyncedBlockPortalsProps) {
  const { hosts } = useBlockPortalHosts(
    editor,
    'data-synced-portal-id',
    '.yesson-synced-pill-slot',
  );

  return (
    <>
      {hosts.map((host, idx) => (
        <SingleSyncedBlockPill
          key={host.portalId}
          editor={editor}
          blockId={host.blockId}
          index={idx}
          slot={host.target}
          registry={registry}
          onCopyAndSync={onCopyAndSync}
          onToast={onToast}
        />
      ))}
    </>
  );
}
