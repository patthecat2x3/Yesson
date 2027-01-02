import { Button, Callout, EmptyState, IconButton, Input, Tooltip } from '@yesson/ui';
import { ImagePlus, Search, SmilePlus, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addCustomEmoji,
  type CustomWorkspaceEmoji,
  deleteCustomEmoji,
  normalizeEmojiShortcode,
  useCustomEmojis,
} from '../lib/custom-emoji';
import { useI18n } from '../lib/i18n/I18nProvider';
import { localizeNotice } from '../lib/i18n/translate';
import { IdentityApiError } from '../lib/identity-api';
import { useResolvedMediaUrl } from '../lib/local-blob-store';

function CustomEmojiThumb({ url, alt }: { url: string; alt: string }) {
  const resolved = useResolvedMediaUrl(url);
  if (!resolved) {
    return (
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--yesson-radius-xs,4px)] text-xs"
        style={{ backgroundColor: 'var(--yesson-bg-subtle)', color: 'var(--yesson-text-muted)' }}
      >
        …
      </span>
    );
  }
  return <img src={resolved} alt={alt} className="h-7 w-7 shrink-0 rounded-[4px] object-contain" />;
}

export interface WorkspaceEmojiSettingsPanelProps {
  workspaceId: string;
  currentUserName?: string | undefined;
}

export function WorkspaceEmojiSettingsPanel({
  workspaceId,
  currentUserName = 'Local User',
}: WorkspaceEmojiSettingsPanelProps) {
  const { t, locale } = useI18n();
  const emojis = useCustomEmojis(workspaceId);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [shortcodeDraft, setShortcodeDraft] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return emojis;
    return emojis.filter(
      (e) => e.shortcode.toLowerCase().includes(q) || e.createdBy.toLowerCase().includes(q),
    );
  }, [emojis, query]);

  const handlePickFile = (file: File | null) => {
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (!file.type.startsWith('image/')) {
      setError(t('emoji.pleaseSelectAPngWebPGif'));
      return;
    }
    if (file.size > 512 * 1024) {
      setError(t('emoji.customEmojiImagesMustBe512'));
      return;
    }
    setSelectedFile(file);
    if (!shortcodeDraft.trim()) {
      const base = file.name.replace(/\.[^.]+$/, '');
      setShortcodeDraft(normalizeEmojiShortcode(base));
    }
  };

  const resetForm = () => {
    setAdding(false);
    setSelectedFile(null);
    setShortcodeDraft('');
    setError(null);
  };

  const handleSave = async () => {
    if (!selectedFile) {
      setError(t('emoji.chooseAnImageFileFirst'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await addCustomEmoji({
        workspaceId,
        shortcode: shortcodeDraft,
        file: selectedFile,
        createdBy: currentUserName,
      });
      resetForm();
    } catch (err) {
      setError(
        err instanceof IdentityApiError && err.status === 409
          ? t('emoji.nameAlreadyTaken')
          : err instanceof Error
            ? localizeNotice(locale, err.message)
            : t('emoji.couldNotSaveCustomEmoji'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (item: CustomWorkspaceEmoji) => {
    setDeleteError(null);
    deleteCustomEmoji(workspaceId, item.id).catch((err: unknown) =>
      setDeleteError(
        err instanceof IdentityApiError && err.status === 403
          ? t('emoji.onlyCreatorOrAdminCanDelete')
          : t('emoji.couldNotDeleteCustomEmoji'),
      ),
    );
  };

  return (
    <div data-testid="settings-emoji-panel" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs leading-relaxed" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('emoji.uploadCustomEmojiToUseAs')}{' '}
          <code className="font-mono text-[11px]">:shortcode:</code>{' '}
          {t('emoji.picksAcrossYourWorkspace')}
        </p>
        <Button
          size="md"
          variant="primary"
          data-testid="emoji-add-open-btn"
          onClick={() => {
            setAdding((v) => !v);
            setError(null);
          }}
        >
          <SmilePlus size={14} />
          <span>{t('emoji.addEmoji')}</span>
        </Button>
      </div>

      {adding && (
        <div
          data-testid="emoji-add-form"
          className="space-y-4 rounded-[var(--yesson-radius-md,8px)] border p-4"
          style={{
            borderColor: 'var(--yesson-border)',
            backgroundColor: 'var(--yesson-bg-subtle)',
          }}
        >
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              data-testid="emoji-upload-trigger"
              onClick={() => fileInputRef.current?.click()}
              className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[var(--yesson-radius-sm,6px)] border border-dashed yesson-hover cursor-pointer transition-colors"
              style={{
                borderColor: 'var(--yesson-border-strong)',
                backgroundColor: 'var(--yesson-bg)',
              }}
            >
              {previewUrl && previewUrl.startsWith('blob:') ? (
                <img
                  src={previewUrl}
                  alt={t('history.preview')}
                  className="h-10 w-10 rounded-[4px] object-contain"
                />
              ) : (
                <ImagePlus size={18} style={{ color: 'var(--yesson-text-muted)' }} />
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/webp,image/gif,image/svg+xml"
              data-testid="emoji-file-input"
              className="hidden"
              onChange={(e) => handlePickFile(e.target.files?.[0] ?? null)}
            />

            <div className="min-w-[200px] flex-1 space-y-1.5">
              <label
                htmlFor="custom-emoji-shortcode"
                className="block text-xs font-medium"
                style={{ color: 'var(--yesson-text)' }}
              >
                {t('emoji.emojiName')}
              </label>
              <Input
                id="custom-emoji-shortcode"
                data-testid="emoji-shortcode-input"
                inputSize="md"
                value={shortcodeDraft}
                onChange={(e) => setShortcodeDraft(e.target.value)}
                placeholder="party_parrot"
              />
              <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {t('search.type')}{' '}
                <code className="font-mono">
                  :{normalizeEmojiShortcode(shortcodeDraft) || 'name'}:
                </code>{' '}
                {t('emoji.inAnyPagePngWebPGif')}
              </div>
            </div>
          </div>

          {error && (
            <Callout variant="critical" data-testid="emoji-form-error">
              {error}
            </Callout>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={resetForm}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} />
              <span>{selectedFile ? t('emoji.changeImage') : t('emoji.uploadImage')}</span>
            </Button>
            <Button
              size="sm"
              variant="primary"
              data-testid="emoji-save-btn"
              disabled={
                saving || !selectedFile || normalizeEmojiShortcode(shortcodeDraft).length < 2
              }
              onClick={() => void handleSave()}
            >
              {saving ? t('automations.saving') : t('emoji.saveEmoji')}
            </Button>
          </div>
        </div>
      )}

      {deleteError && (
        <Callout variant="critical" data-testid="emoji-delete-error">
          {deleteError}
        </Callout>
      )}

      {emojis.length > 0 && (
        <div
          className="yesson-input-shell flex h-8 max-w-xs items-center gap-2 rounded-[var(--yesson-radius-sm,6px)] border px-2.5"
          style={{
            borderColor: 'var(--yesson-control-border, var(--yesson-border))',
            backgroundColor: 'var(--yesson-bg)',
          }}
        >
          <Search size={13} className="shrink-0 opacity-60" aria-hidden="true" />
          <input
            type="text"
            aria-label={t('emoji.searchCustomEmoji')}
            data-testid="emoji-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('emoji.filterCustomEmoji')}
            className="w-full min-w-0 bg-transparent text-xs outline-none placeholder:opacity-50"
          />
        </div>
      )}

      {emojis.length === 0 ? (
        <EmptyState
          data-testid="emoji-empty-state"
          icon={<SmilePlus size={24} />}
          title={t('emoji.noCustomEmojiYet')}
          description={t('emoji.uploadImagesToBuildACustom')}
          action={
            !adding ? (
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Upload size={13} />
                <span>{t('emoji.uploadYourFirstEmoji')}</span>
              </Button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <div className="py-8 text-center text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('emoji.noCustomEmojiMatchQuery', { query })}
        </div>
      ) : (
        <div
          data-testid="emoji-list"
          className="divide-y divide-[var(--yesson-border-subtle)] border-t border-b"
          style={{ borderColor: 'var(--yesson-border-subtle)' }}
        >
          {filtered.map((item) => (
            <div
              key={item.id}
              data-testid={`custom-emoji-row-${item.shortcode}`}
              className="flex items-center justify-between gap-3 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <CustomEmojiThumb url={item.url} alt={`:${item.shortcode}:`} />
                <div className="min-w-0">
                  <div className="truncate font-mono text-[13px] font-medium">
                    :{item.shortcode}:
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {item.createdBy
                      ? t('emoji.addedByCreatedBy', { createdBy: item.createdBy })
                      : t('emoji.addedByFormerMember')}
                  </div>
                </div>
              </div>
              <Tooltip content={t('emoji.deleteShortcode', { shortcode: item.shortcode })} asChild>
                <IconButton
                  variant="destructive"
                  size="md"
                  data-testid={`custom-emoji-delete-${item.shortcode}`}
                  aria-label={t('emoji.deleteCustomEmojiShortcode', { shortcode: item.shortcode })}
                  onClick={() => handleDelete(item)}
                >
                  <Trash2 size={14} />
                </IconButton>
              </Tooltip>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
