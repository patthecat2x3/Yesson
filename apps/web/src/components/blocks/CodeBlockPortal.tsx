import { CODE_BLOCK_LANGUAGES, type Editor, type MermaidViewMode } from '@yesson/editor';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Popover,
  Tooltip,
} from '@yesson/ui';
import {
  Check,
  ChevronDown,
  Copy,
  CopyPlus,
  MoreHorizontal,
  Search,
  Trash2,
  Type,
  WrapText,
} from 'lucide-react';
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { findBlockPosById, useBlockPortalHosts } from './useBlockPortals';
import { useI18n } from '../../lib/i18n/I18nProvider';

interface MermaidPreviewInlineProps {
  code: string;
  theme: 'light' | 'dark';
}

function MermaidPreviewInline({ code, theme }: MermaidPreviewInlineProps) {
  const { t } = useI18n();
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        const trimmed = code.trim();
        if (!trimmed) {
          setSvg('');
          setError(null);
          return;
        }
        try {
          const mermaidMod = await import('mermaid');
          const mermaid = mermaidMod.default;
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: theme === 'dark' ? 'dark' : 'default',
          });
          const renderId = `yesson-mermaid-${rawId}-${Date.now()}`;
          const rendered = await mermaid.render(renderId, trimmed);
          if (!cancelled) {
            setSvg(rendered.svg);
            setError(null);
          }
        } catch (err) {
          if (!cancelled) {
            setSvg('');
            setError(err instanceof Error ? err.message : t('editor.invalidMermaidSyntax'));
          }
        }
      })();
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, theme, rawId, t]);

  if (error) {
    return (
      <div
        data-testid="mermaid-preview-error"
        className="rounded-b-[6px] border-t px-3 py-2 font-mono text-xs"
        style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-danger)' }}
      >
        {t('editor.mermaidErrorError', { error })}
      </div>
    );
  }
  if (!svg) {
    return (
      <div
        className="rounded-b-[6px] border-t px-3 py-4 text-center text-xs"
        style={{ borderColor: 'var(--yesson-border)', color: 'var(--yesson-text-muted)' }}
      >
        {t('editor.renderingMermaidDiagram')}
      </div>
    );
  }
  return (
    <div
      data-testid="mermaid-preview-svg"
      className="flex justify-center overflow-x-auto rounded-b-[6px] border-t p-3"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

interface SingleCodeBlockChromeProps {
  editor: Editor;
  blockId: string;
  hostElement: HTMLElement;
  index: number;
  revision: number;
  theme: 'light' | 'dark';
  topSlot: HTMLElement;
  bottomSlot: HTMLElement;
  onToast?: ((msg: string) => void) | undefined;
}

const SingleCodeBlockChrome = memo(function SingleCodeBlockChrome({
  editor,
  blockId,
  hostElement,
  index,
  revision,
  theme,
  topSlot,
  bottomSlot,
  onToast,
}: SingleCodeBlockChromeProps) {
  const { t } = useI18n();
  void revision;
  const [langOpen, setLangOpen] = useState(false);
  const [langSearch, setLangSearch] = useState('');
  const [moreOpen, setMoreOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editingCaption, setEditingCaption] = useState(false);
  const [liveCode, setLiveCode] = useState('');

  const langBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  const loc = findBlockPosById(editor, 'codeBlock', blockId, hostElement);
  const language = String(loc?.node.attrs['language'] ?? 'plain');
  const wrap = Boolean(loc?.node.attrs['wrap']);
  const caption = String(loc?.node.attrs['caption'] ?? '');
  const mermaidMode = (loc?.node.attrs['mermaidMode'] as MermaidViewMode | undefined) ?? 'split';
  const nodeText = loc?.node.textContent ?? '';

  // Subscribe specifically to code text changes ONLY for Mermaid blocks so preview stays live
  useEffect(() => {
    setLiveCode(nodeText);
    if (language !== 'mermaid') return;
    const onUpdate = () => {
      if (editor.isDestroyed) return;
      const latest = findBlockPosById(editor, 'codeBlock', blockId);
      if (latest) {
        setLiveCode(latest.node.textContent);
      }
    };
    editor.on('update', onUpdate);
    return () => {
      editor.off('update', onUpdate);
    };
  }, [editor, blockId, language, nodeText]);

  const filteredLanguages = useMemo(() => {
    const q = langSearch.trim().toLowerCase();
    if (!q) return CODE_BLOCK_LANGUAGES;
    return CODE_BLOCK_LANGUAGES.filter((l) => l.includes(q));
  }, [langSearch]);

  if (!loc) return null;

  const handleCopy = () => {
    const latest = findBlockPosById(editor, 'codeBlock', blockId);
    const codeText = latest?.node.textContent ?? '';
    void navigator.clipboard?.writeText(codeText).catch(() => {});
    setCopied(true);
    onToast?.(t('editor.codeCopiedToClipboard'));
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <>
      {createPortal(
        <div
          data-testid={`code-block-toolbar-${index}`}
          data-menu-open={langOpen || moreOpen ? 'true' : undefined}
          className="yesson-code-toolbar flex items-center justify-between gap-2 px-2.5 py-1.5"
        >
          {/* Top-left searchable 65+ language picker */}
          <div className="flex items-center gap-1.5">
            <button
              ref={langBtnRef}
              type="button"
              data-testid={`code-lang-trigger-${index}`}
              onClick={() => setLangOpen((v) => !v)}
              className="inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] font-medium yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <span>{language}</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>

            <Popover
              open={langOpen}
              onOpenChange={(next) => {
                if (!next) setLangSearch('');
                setLangOpen(next);
              }}
              anchorRef={langBtnRef}
              side="bottom"
              align="start"
              sideOffset={4}
              data-testid={`code-lang-popover-${index}`}
              ariaLabel={t('editor.selectCodeLanguage')}
              className="w-[210px] p-1.5"
            >
              <div
                className="yesson-input-shell mb-1.5 flex items-center gap-1.5 rounded-[5px] border px-2 py-1"
                style={{
                  backgroundColor: 'var(--yesson-bg)',
                  borderColor: 'var(--yesson-border)',
                }}
              >
                <Search className="h-3 w-3 shrink-0 opacity-55" />
                <input
                  type="text"
                  autoFocus
                  value={langSearch}
                  onChange={(e) => setLangSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && filteredLanguages[0]) {
                      e.preventDefault();
                      const latest = findBlockPosById(editor, 'codeBlock', blockId);
                      if (latest) {
                        editor
                          .chain()
                          .setCodeBlockLanguage(latest.pos, filteredLanguages[0])
                          .focus(latest.pos + 1)
                          .run();
                      }
                      setLangOpen(false);
                      setLangSearch('');
                    }
                  }}
                  placeholder={t('editor.search65Languages')}
                  data-testid={`code-lang-search-${index}`}
                  className="w-full bg-transparent text-xs outline-none"
                  style={{ color: 'var(--yesson-text)' }}
                />
              </div>
              <div className="max-h-[220px] overflow-y-auto">
                {filteredLanguages.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    data-testid={`code-lang-option-${lang}`}
                    onClick={() => {
                      const latest = findBlockPosById(editor, 'codeBlock', blockId);
                      if (latest) {
                        editor
                          .chain()
                          .setCodeBlockLanguage(latest.pos, lang)
                          .focus(latest.pos + 1)
                          .run();
                      }
                      setLangOpen(false);
                      setLangSearch('');
                    }}
                    className="flex w-full items-center justify-between rounded-[5px] px-2 py-1 text-left text-xs yesson-hover cursor-pointer"
                    style={{ color: 'var(--yesson-text)' }}
                  >
                    <span>{lang}</span>
                    {lang === language && <Check className="h-3.5 w-3.5 text-[#2383e2]" />}
                  </button>
                ))}
                {filteredLanguages.length === 0 && (
                  <div
                    className="px-2 py-3 text-center text-[11px]"
                    style={{ color: 'var(--yesson-text-muted)' }}
                  >
                    {t('editor.noLanguageFound')}
                  </div>
                )}
              </div>
            </Popover>

            {/* Inline Mermaid Code | Preview | Split segmented toggle */}
            {language === 'mermaid' && (
              <div
                className="inline-flex items-center overflow-hidden rounded-[5px] border text-[11px]"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg)',
                }}
              >
                {(['code', 'preview', 'split'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`mermaid-mode-${mode}`}
                    onClick={() => {
                      const latest = findBlockPosById(editor, 'codeBlock', blockId);
                      if (latest) editor.commands.setCodeBlockMermaidMode(latest.pos, mode);
                    }}
                    className="px-2 py-0.5 capitalize transition-colors cursor-pointer"
                    style={
                      mermaidMode === mode
                        ? {
                            backgroundColor: 'var(--yesson-accent-subtle)',
                            color: 'var(--yesson-accent)',
                            fontWeight: 600,
                          }
                        : { color: 'var(--yesson-text-muted)' }
                    }
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Top-right hover actions: Copy | Caption | Wrap | ... */}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              data-testid={`code-copy-btn-${index}`}
              onClick={handleCopy}
              className="inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11px] yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              {copied ? (
                <Check className="h-3 w-3" style={{ color: 'var(--yesson-status-ok-fg)' }} />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copied ? t('common.copied') : t('common.copy')}</span>
            </button>

            <Tooltip content={t('editor.addOrEditCaption')} side="top">
              <button
                type="button"
                data-testid={`code-caption-btn-${index}`}
                onClick={() => setEditingCaption((v) => !v)}
                className="inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] yesson-hover cursor-pointer"
                style={{ color: 'var(--yesson-text-muted)' }}
              >
                <Type className="h-3 w-3" />
                <span>{t('editor.caption')}</span>
              </button>
            </Tooltip>

            <Tooltip content={t('editor.wrapCodeLines')} side="top">
              <button
                type="button"
                data-testid={`code-wrap-btn-${index}`}
                onClick={() => {
                  const latest = findBlockPosById(editor, 'codeBlock', blockId);
                  if (latest) editor.commands.toggleCodeBlockWrap(latest.pos);
                }}
                className="inline-flex h-6 items-center gap-1 rounded-[5px] px-1.5 text-[11px] yesson-hover cursor-pointer"
                style={{
                  color: wrap ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
                  backgroundColor: wrap ? 'var(--yesson-accent-subtle)' : undefined,
                }}
              >
                <WrapText className="h-3 w-3" />
                <span>{t('editor.wrap')}</span>
              </button>
            </Tooltip>

            <button
              ref={moreBtnRef}
              type="button"
              data-testid={`code-more-btn-${index}`}
              onClick={() => setMoreOpen((v) => !v)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
              title={t('editor.moreOptions')}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </button>

            <DropdownMenu
              open={moreOpen}
              onOpenChange={setMoreOpen}
              anchorRef={moreBtnRef}
              side="bottom"
              align="end"
              ariaLabel={t('editor.codeBlockOptions')}
            >
              <DropdownMenuItem
                icon={<CopyPlus className="h-3.5 w-3.5" />}
                onClick={() => {
                  editor.commands.duplicateBlocksByIds([blockId]);
                  setMoreOpen(false);
                }}
              >
                {t('common.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Type className="h-3.5 w-3.5" />}
                onClick={() => {
                  setEditingCaption(true);
                  setMoreOpen(false);
                }}
              >
                {t('editor.editCaption')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  editor.commands.deleteBlocksByIds([blockId]);
                  setMoreOpen(false);
                }}
              >
                {t('databases.delete')}
              </DropdownMenuItem>
            </DropdownMenu>
          </div>
        </div>,
        topSlot,
        `code-top-${blockId}`,
      )}

      {createPortal(
        <>
          {language === 'mermaid' && (mermaidMode === 'preview' || mermaidMode === 'split') && (
            <MermaidPreviewInline code={liveCode} theme={theme} />
          )}
          {(editingCaption || caption.length > 0) && (
            <div className="px-2.5 py-1.5">
              <input
                type="text"
                value={caption}
                autoFocus={editingCaption}
                onChange={(e) => {
                  const latest = findBlockPosById(editor, 'codeBlock', blockId);
                  if (latest) editor.commands.setCodeBlockCaption(latest.pos, e.target.value);
                }}
                onBlur={() => setEditingCaption(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    setEditingCaption(false);
                  }
                }}
                placeholder={t('editor.writeACaption')}
                data-testid={`code-caption-input-${index}`}
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--yesson-text-muted)' }}
              />
            </div>
          )}
        </>,
        bottomSlot,
        `code-bottom-${blockId}`,
      )}
    </>
  );
});

export interface CodeBlockPortalsProps {
  editor: Editor;
  theme: 'light' | 'dark';
  onToast?: ((msg: string) => void) | undefined;
}

const EAGER_CODE_PORTAL_LIMIT = 8;

export const CodeBlockPortals = memo(function CodeBlockPortals({
  editor,
  theme,
  onToast,
}: CodeBlockPortalsProps) {
  const { hosts, revision } = useBlockPortalHosts(editor, 'data-code-portal-id');
  const [activePortalId, setActivePortalId] = useState<string | null>(null);
  const lazyMode = hosts.length > EAGER_CODE_PORTAL_LIMIT;

  useEffect(() => {
    if (!lazyMode || editor.isDestroyed) {
      setActivePortalId(null);
      return;
    }
    const root = editor.view.dom;
    const activateFromEvent = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const hostEl = target?.closest?.<HTMLElement>('[data-code-portal-id]');
      const portalId = hostEl?.getAttribute('data-code-portal-id') ?? null;
      if (portalId) {
        setActivePortalId((prev) => (prev === portalId ? prev : portalId));
      }
    };
    root.addEventListener('pointerover', activateFromEvent, { passive: true });
    root.addEventListener('focusin', activateFromEvent, { passive: true });
    return () => {
      root.removeEventListener('pointerover', activateFromEvent);
      root.removeEventListener('focusin', activateFromEvent);
    };
  }, [editor, lazyMode]);

  return (
    <>
      {hosts.map((host, idx) => {
        if (lazyMode) {
          const isMermaid = host.element.getAttribute('data-language') === 'mermaid';
          const hasCaption = host.element.hasAttribute('data-caption');
          if (!isMermaid && !hasCaption && host.portalId !== activePortalId) {
            return null;
          }
        }
        const topSlot = host.element.querySelector<HTMLElement>('.yesson-code-chrome-top');
        const bottomSlot = host.element.querySelector<HTMLElement>('.yesson-code-chrome-bottom');
        if (!topSlot || !bottomSlot) return null;
        return (
          <SingleCodeBlockChrome
            key={host.portalId}
            editor={editor}
            blockId={host.blockId}
            hostElement={host.element}
            index={idx}
            revision={revision}
            theme={theme}
            topSlot={topSlot}
            bottomSlot={bottomSlot}
            onToast={onToast}
          />
        );
      })}
    </>
  );
});
