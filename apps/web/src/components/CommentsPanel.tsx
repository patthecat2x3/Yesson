import { createUuidV7 } from '@yesson/contracts';
import type { Editor } from '@yesson/editor';
import { Popover, pushEscapeHandler, Tooltip } from '@yesson/ui';
import {
  Check,
  CheckCircle2,
  MessageSquare,
  Paperclip,
  Pencil,
  RotateCcw,
  Send,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import {
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useEditorSettled } from '../hooks/useEditorSettled';
import { formatTime } from '../lib/i18n/formatters';
import { useI18n } from '../lib/i18n/I18nProvider';
import { uploadWorkspaceMedia, useResolvedMediaUrl } from '../lib/local-blob-store';
import {
  type ClientCommentAttachment,
  type ClientCommentThread,
  type PendingCommentDraft,
  QUICK_REACTION_EMOJIS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';
import type { InlineCommentsDisplayMode } from '../types/page';

function extractMentionedPersonIds(body: string, people: readonly WorkspacePerson[]): string[] {
  const ids: string[] = [];
  const lower = body.toLowerCase();
  for (const p of people) {
    if (
      lower.includes(`@${p.handle.toLowerCase()}`) ||
      lower.includes(`@${p.name.toLowerCase()}`)
    ) {
      if (!ids.includes(p.id)) ids.push(p.id);
    }
  }
  return ids;
}

function revokeBlobUrls(attachments: readonly ClientCommentAttachment[]) {
  for (const att of attachments) {
    if (att.url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(att.url);
      } catch {
        // Ignore already-revoked URLs
      }
    }
  }
}

interface MentionTokenMatch {
  start: number;
  end: number;
  query: string;
}

function findActiveMentionToken(text: string, cursorPos: number): MentionTokenMatch | null {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(?:^|\s)@([\w.-]*)$/);
  if (!match) return null;
  const query = match[1] ?? '';
  const start = cursorPos - query.length - 1;
  return { start, end: cursorPos, query };
}

interface MentionComposerInputProps {
  multiline?: boolean;
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  people: readonly WorkspacePerson[];
  placeholder: string;
  testId: string;
  autoFocus?: boolean;
  enterAddsNewline?: boolean;
  className?: string;
}

function MentionComposerInput({
  multiline = false,
  value,
  onChange,
  onSubmit,
  people,
  placeholder,
  testId,
  autoFocus = false,
  enterAddsNewline = false,
  className = '',
}: MentionComposerInputProps) {
  const { t } = useI18n();
  const [cursorPos, setCursorPos] = useState(0);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const mentionMatch = useMemo(() => {
    const m = findActiveMentionToken(value, cursorPos);
    if (!m || dismissedAt === m.start) return null;
    return m;
  }, [value, cursorPos, dismissedAt]);

  const candidates = useMemo(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch.query.toLowerCase();
    return people.filter(
      (p) => !q || p.handle.toLowerCase().includes(q) || p.name.toLowerCase().includes(q),
    );
  }, [mentionMatch, people]);

  const popoverOpen = Boolean(mentionMatch && candidates.length > 0);

  useEffect(() => {
    setHighlightedIdx((prev) =>
      candidates.length === 0 ? 0 : Math.min(prev, candidates.length - 1),
    );
  }, [candidates.length]);

  const insertMention = (person: WorkspacePerson) => {
    if (!mentionMatch) return;
    const inserted = `@${person.handle} `;
    const next = value.slice(0, mentionMatch.start) + inserted + value.slice(mentionMatch.end);
    const nextCursor = mentionMatch.start + inserted.length;
    onChange(next);
    setCursorPos(nextCursor);
    setDismissedAt(null);
    requestAnimationFrame(() => {
      fieldRef.current?.focus();
      fieldRef.current?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (popoverOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIdx((i) => (i + 1) % candidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIdx((i) => (i - 1 + candidates.length) % candidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const picked = candidates[highlightedIdx];
        if (picked) {
          e.preventDefault();
          insertMention(picked);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (mentionMatch) setDismissedAt(mentionMatch.start);
        return;
      }
    }

    if (multiline) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || (!enterAddsNewline && !e.shiftKey))) {
        e.preventDefault();
        onSubmit();
      }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    onChange(e.target.value);
    setCursorPos(e.target.selectionStart ?? e.target.value.length);
    setDismissedAt(null);
  };

  const handleSelect = (e: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setCursorPos(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
  };

  const sharedStyle = {
    borderColor: 'var(--yesson-border)',
    backgroundColor: 'var(--yesson-bg)',
  };

  return (
    <div className="relative min-w-0 flex-1">
      {multiline ? (
        <textarea
          ref={fieldRef as React.RefObject<HTMLTextAreaElement | null>}
          data-testid={testId}
          rows={2}
          autoFocus={autoFocus}
          value={value}
          onChange={handleChange}
          onSelect={handleSelect}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`w-full resize-none rounded border p-2 text-xs outline-none focus:border-[#2383e2] ${className}`}
          style={sharedStyle}
        />
      ) : (
        <input
          ref={fieldRef as React.RefObject<HTMLInputElement | null>}
          type="text"
          data-testid={testId}
          autoFocus={autoFocus}
          value={value}
          onChange={handleChange}
          onSelect={handleSelect}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`w-full rounded border px-2 py-1 text-xs outline-none focus:border-[#2383e2] ${className}`}
          style={sharedStyle}
        />
      )}

      <Popover
        open={popoverOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && mentionMatch) setDismissedAt(mentionMatch.start);
        }}
        anchorRef={fieldRef}
        side="top"
        align="start"
        sideOffset={4}
        role="listbox"
        ariaLabel={t('comments.mentionAPerson')}
        data-testid={`${testId}-mention-popover`}
        className="w-56 max-h-44 overflow-y-auto p-1"
      >
        {candidates.map((person, idx) => (
          <button
            key={person.id}
            type="button"
            role="option"
            aria-selected={idx === highlightedIdx}
            data-testid={`mention-option-${person.handle}`}
            onMouseEnter={() => setHighlightedIdx(idx)}
            onMouseDown={(e) => {
              e.preventDefault();
              insertMention(person);
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs yesson-hover cursor-pointer"
            style={
              idx === highlightedIdx ? { backgroundColor: 'var(--yesson-bg-active)' } : undefined
            }
          >
            <span className="text-sm shrink-0">{person.avatar}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{person.name}</div>
              <div className="truncate text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                @{person.handle}
              </div>
            </div>
          </button>
        ))}
      </Popover>
    </div>
  );
}

function ReactionPickerButton({
  msgId,
  onPick,
}: {
  msgId: string;
  onPick: (emoji: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  return (
    <>
      <Tooltip content={t('comments.addReaction')} side="bottom">
        <button
          ref={triggerRef}
          type="button"
          data-testid={`comment-react-trigger-${msgId}`}
          aria-label={t('comments.addReaction')}
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          className="rounded p-1 opacity-60 yesson-hover hover:opacity-100 cursor-pointer"
        >
          <SmilePlus size={12} />
        </button>
      </Tooltip>
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={triggerRef}
        side="bottom"
        align="end"
        sideOffset={4}
        data-testid={`comment-react-picker-${msgId}`}
        ariaLabel={t('comments.quickReactions')}
        className="flex items-center gap-0.5 p-1"
      >
        {QUICK_REACTION_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            data-testid={`comment-react-emoji-${emoji}`}
            className="rounded px-1.5 py-0.5 text-sm yesson-hover cursor-pointer"
            onClick={() => {
              onPick(emoji);
              setOpen(false);
            }}
          >
            {emoji}
          </button>
        ))}
      </Popover>
    </>
  );
}

function CommentAttachmentLink({ att }: { att: ClientCommentAttachment }) {
  const resolvedUrl = useResolvedMediaUrl(att.url);
  return (
    <a
      href={resolvedUrl || att.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={`comment-attachment-${att.name}`}
      className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:underline"
      style={{ borderColor: 'var(--yesson-border)' }}
    >
      <Paperclip size={10} />
      <span className="max-w-[140px] truncate">{att.name}</span>
    </a>
  );
}

interface ThreadCardProps {
  thread: ClientCommentThread;
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
  workspaceId?: string | undefined;
  apiBaseUrl?: string | undefined;
  enterAddsNewline?: boolean;
  isActive: boolean;
  /** Beside the page text: the reply box appears once selected and long threads scroll. */
  inMargin?: boolean;
  onSelect?: () => void;
  onReply: (
    threadId: string,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onEditMessage?: ((threadId: string, messageId: string, newBody: string) => void) | undefined;
  onDeleteMessage?: ((threadId: string, messageId: string) => void) | undefined;
  onToggleReaction: (threadId: string, messageId: string, emoji: string) => void;
  onSetStatus: (threadId: string, status: 'open' | 'resolved') => void;
}

function ThreadCard({
  thread,
  currentUserId,
  canComment,
  people,
  workspaceId,
  apiBaseUrl,
  enterAddsNewline = false,
  isActive,
  inMargin = false,
  onSelect,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onSetStatus,
}: ThreadCardProps) {
  const { formatPrefs, t } = useI18n();
  const [replyText, setReplyText] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<ClientCommentAttachment[]>([]);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachmentsRef = useRef<ClientCommentAttachment[]>([]);
  pendingAttachmentsRef.current = replyAttachments;

  useEffect(() => {
    return () => {
      revokeBlobUrls(pendingAttachmentsRef.current);
    };
  }, []);

  const handleAttachFile = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    void Promise.all(
      list.map(async (f) => {
        const uploaded = await uploadWorkspaceMedia(f, { workspaceId, apiBaseUrl });
        return {
          id: uploaded.id || createUuidV7(),
          name: uploaded.filename || f.name,
          mimeType: uploaded.mimeType || f.type || 'application/octet-stream',
          sizeBytes: uploaded.byteSize ?? f.size,
          url: uploaded.url,
        } satisfies ClientCommentAttachment;
      }),
    ).then((next) => {
      setReplyAttachments((prev) => [...prev, ...next]);
    });
  };

  const removeReplyAttachment = (att: ClientCommentAttachment) => {
    revokeBlobUrls([att]);
    setReplyAttachments((prev) => prev.filter((a) => a.id !== att.id));
  };

  const submitReply = () => {
    const trimmed = replyText.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    const submitted = replyAttachments;
    pendingAttachmentsRef.current = [];
    onReply(thread.id, trimmed, mentions, submitted);
    setReplyText('');
    setReplyAttachments([]);
  };

  const anchorBadge =
    thread.anchorType === 'inline'
      ? t('comments.inline')
      : thread.anchorType === 'property'
        ? t('comments.propertyPropertyName', {
            propertyName: thread.propertyName || t('comments.field'),
          })
        : thread.anchorType === 'block'
          ? t('comments.block')
          : t('comments.page');

  return (
    <div
      data-testid={`comment-thread-${thread.id}`}
      data-thread-status={thread.status}
      data-anchor-type={thread.anchorType}
      onClick={onSelect}
      className={`rounded-lg border p-3 text-xs space-y-2.5 transition-colors ${
        isActive ? 'ring-2 ring-amber-400/60' : ''
      }`}
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg)',
      }}
    >
      {/* Header: anchor badge + resolve/reopen */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: 'var(--yesson-bg-hover)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {anchorBadge}
          </span>
          {thread.status === 'resolved' && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--yesson-status-ok-bg)',
                color: 'var(--yesson-status-ok-fg)',
              }}
            >
              {t('comments.resolved')}
            </span>
          )}
        </div>

        {canComment && (
          <Tooltip
            content={
              thread.status === 'open' ? t('comments.resolveThread') : t('comments.reopenThread')
            }
            side="bottom"
          >
            <button
              type="button"
              data-testid={`comment-thread-status-btn-${thread.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onSetStatus(thread.id, thread.status === 'open' ? 'resolved' : 'open');
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium yesson-hover cursor-pointer"
            >
              {thread.status === 'open' ? (
                <>
                  <CheckCircle2 size={12} style={{ color: 'var(--yesson-status-ok-fg)' }} />
                  {t('comments.resolve')}
                </>
              ) : (
                <>
                  <RotateCcw size={12} style={{ color: 'var(--yesson-accent)' }} />
                  {t('comments.reopen')}
                </>
              )}
            </button>
          </Tooltip>
        )}
      </div>

      {/* Quoted text snippet for inline/property anchors */}
      {thread.quotedText && (
        <div
          data-testid={`comment-thread-quote-${thread.id}`}
          className="border-l-2 pl-2 text-[11px] italic opacity-80 truncate"
          style={{ borderColor: 'var(--yesson-status-warn-border)' }}
        >
          “{thread.quotedText}”
        </div>
      )}

      {/* Messages */}
      <div className={inMargin ? 'max-h-72 space-y-2.5 overflow-y-auto' : 'space-y-2.5'}>
        {thread.messages.map((msg) => {
          const isOwn = msg.authorId === currentUserId;
          const isEditing = editingMsgId === msg.id;

          return (
            <div
              key={msg.id}
              data-testid={`comment-message-${msg.id}`}
              className="group/msg space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm leading-none">{msg.authorAvatar}</span>
                  <span className="font-semibold truncate">{msg.authorName}</span>
                  <span className="text-[10px]" style={{ color: 'var(--yesson-text-muted)' }}>
                    {formatTime(msg.createdAt, formatPrefs)}
                    {msg.editedAt ? ' (edited)' : ''}
                  </span>
                </div>

                {canComment && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <ReactionPickerButton
                      msgId={msg.id}
                      onPick={(emoji) => onToggleReaction(thread.id, msg.id, emoji)}
                    />
                    {isOwn && onEditMessage && (
                      <Tooltip content={t('comments.editComment')} side="bottom">
                        <button
                          type="button"
                          data-testid={`comment-edit-btn-${msg.id}`}
                          aria-label={t('comments.editComment')}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingMsgId(msg.id);
                            setEditingBody(msg.body);
                          }}
                          className="rounded p-1 opacity-0 group-hover/msg:opacity-70 hover:!opacity-100 yesson-hover cursor-pointer transition-opacity"
                        >
                          <Pencil size={11} />
                        </button>
                      </Tooltip>
                    )}
                    {isOwn && onDeleteMessage && (
                      <Tooltip content={t('comments.deleteComment')} side="bottom">
                        <button
                          type="button"
                          data-testid={`comment-delete-btn-${msg.id}`}
                          aria-label={t('comments.deleteComment')}
                          onClick={(e) => {
                            e.stopPropagation();
                            revokeBlobUrls(msg.attachments);
                            onDeleteMessage(thread.id, msg.id);
                          }}
                          className="rounded p-1 opacity-0 group-hover/msg:opacity-70 hover:!opacity-100 hover:bg-[var(--yesson-danger-bg)] hover:text-[var(--yesson-danger)] cursor-pointer transition-opacity"
                        >
                          <Trash2 size={11} />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>

              {isEditing ? (
                <div className="space-y-1.5" onClick={(e) => e.stopPropagation()}>
                  <textarea
                    data-testid={`comment-edit-input-${msg.id}`}
                    rows={2}
                    value={editingBody}
                    onChange={(e) => setEditingBody(e.target.value)}
                    className="w-full resize-none rounded border p-1.5 text-xs outline-none focus:border-[#2383e2]"
                    style={{
                      borderColor: 'var(--yesson-border)',
                      backgroundColor: 'var(--yesson-bg-elevated)',
                    }}
                  />
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      className="rounded px-2 py-0.5 text-[11px] yesson-hover cursor-pointer"
                      onClick={() => setEditingMsgId(null)}
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      data-testid={`comment-edit-save-${msg.id}`}
                      disabled={!editingBody.trim()}
                      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--yesson-accent-bg)',
                        color: 'var(--yesson-accent-fg)',
                      }}
                      onClick={() => {
                        const trimmed = editingBody.trim();
                        if (trimmed && onEditMessage) {
                          onEditMessage(thread.id, msg.id, trimmed);
                        }
                        setEditingMsgId(null);
                      }}
                    >
                      <Check size={11} />
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="whitespace-pre-wrap text-xs leading-relaxed">{msg.body}</p>
              )}

              {/* Attachments */}
              {msg.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {msg.attachments.map((att) => (
                    <CommentAttachmentLink key={att.id} att={att} />
                  ))}
                </div>
              )}

              {/* Reactions */}
              {msg.reactions.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {msg.reactions.map((r) => {
                    const reacted = r.userIds.includes(currentUserId);
                    return (
                      <button
                        key={r.emoji}
                        type="button"
                        data-testid={`comment-reaction-chip-${msg.id}-${r.emoji}`}
                        disabled={!canComment}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (canComment) onToggleReaction(thread.id, msg.id, r.emoji);
                        }}
                        className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] cursor-pointer ${
                          reacted ? '' : 'yesson-hover'
                        }`}
                        style={
                          reacted
                            ? {
                                borderColor: 'var(--yesson-accent)',
                                backgroundColor: 'var(--yesson-accent-subtle)',
                                color: 'var(--yesson-accent)',
                              }
                            : { borderColor: 'var(--yesson-border)' }
                        }
                      >
                        <span>{r.emoji}</span>
                        <span className="font-medium">{r.count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Reply composer */}
      {canComment && (!inMargin || isActive) && (
        <div
          className="space-y-1.5 border-t pt-2"
          style={{ borderColor: 'var(--yesson-border)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {replyAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {replyAttachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                  style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                >
                  <Paperclip size={9} />
                  {att.name}
                  <button
                    type="button"
                    aria-label={t('common.removeName', { name: att.name })}
                    onClick={() => removeReplyAttachment(att)}
                    className="opacity-60 hover:opacity-100 cursor-pointer"
                  >
                    <X size={9} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              data-testid={`comment-reply-file-input-${thread.id}`}
              onChange={(e) => handleAttachFile(e.target.files)}
            />
            <Tooltip content={t('comments.attachFile')} side="bottom">
              <button
                type="button"
                aria-label={t('comments.attachFile')}
                onClick={() => fileInputRef.current?.click()}
                className="rounded p-1 opacity-65 yesson-hover hover:opacity-100 cursor-pointer"
              >
                <Paperclip size={12} />
              </button>
            </Tooltip>
            <MentionComposerInput
              value={replyText}
              onChange={setReplyText}
              onSubmit={submitReply}
              people={people}
              enterAddsNewline={enterAddsNewline}
              placeholder={t('comments.replyTypeToMention')}
              testId={`comment-reply-input-${thread.id}`}
            />
            <Tooltip content={t('comments.sendReply')} side="bottom">
              <button
                type="button"
                data-testid={`comment-reply-submit-${thread.id}`}
                aria-label={t('comments.sendReply')}
                disabled={replyText.trim().length === 0}
                onClick={submitReply}
                className="rounded p-1.5 disabled:opacity-40 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                <Send size={11} />
              </button>
            </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
}

export interface PageDiscussionsSectionProps {
  threads: readonly ClientCommentThread[];
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
  workspaceId?: string | undefined;
  apiBaseUrl?: string | undefined;
  enterAddsNewline?: boolean;
  /** Revealed only when page has comments OR user explicitly clicked "Add comment" / enabled Page discussions. */
  forceVisible?: boolean;
  autoFocusComposer?: boolean;
  onCreatePageComment: (
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onReply: (
    threadId: string,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onEditMessage?: ((threadId: string, messageId: string, newBody: string) => void) | undefined;
  onDeleteMessage?: ((threadId: string, messageId: string) => void) | undefined;
  onToggleReaction: (threadId: string, messageId: string, emoji: string) => void;
  onSetStatus: (threadId: string, status: 'open' | 'resolved') => void;
}

export function PageDiscussionsSection({
  threads,
  currentUserId,
  canComment,
  people,
  workspaceId,
  apiBaseUrl,
  enterAddsNewline = false,
  forceVisible = false,
  autoFocusComposer = false,
  onCreatePageComment,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onSetStatus,
}: PageDiscussionsSectionProps) {
  const { t } = useI18n();
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<ClientCommentAttachment[]>([]);
  const [expanded, setExpanded] = useState(forceVisible);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAttachmentsRef = useRef<ClientCommentAttachment[]>([]);
  pendingAttachmentsRef.current = attachments;

  useEffect(() => {
    return () => {
      revokeBlobUrls(pendingAttachmentsRef.current);
    };
  }, []);

  const pageThreads = threads.filter((t) => t.anchorType === 'page' && t.status === 'open');

  if (pageThreads.length === 0 && !forceVisible) {
    return null;
  }

  const showBody = expanded || forceVisible || pageThreads.length > 0;

  const handleAttach = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    void Promise.all(
      list.map(async (f) => {
        const uploaded = await uploadWorkspaceMedia(f, { workspaceId, apiBaseUrl });
        return {
          id: uploaded.id || createUuidV7(),
          name: uploaded.filename || f.name,
          mimeType: uploaded.mimeType || f.type || 'application/octet-stream',
          sizeBytes: uploaded.byteSize ?? f.size,
          url: uploaded.url,
        } satisfies ClientCommentAttachment;
      }),
    ).then((next) => {
      setAttachments((prev) => [...prev, ...next]);
    });
  };

  const removeAttachment = (att: ClientCommentAttachment) => {
    revokeBlobUrls([att]);
    setAttachments((prev) => prev.filter((a) => a.id !== att.id));
  };

  const handleSubmit = () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    const submitted = attachments;
    pendingAttachmentsRef.current = [];
    onCreatePageComment(trimmed, mentions, submitted);
    setBody('');
    setAttachments([]);
    setExpanded(true);
  };

  return (
    <section
      data-testid="page-top-discussions"
      className="mb-4 rounded-lg border px-3 py-2 text-xs"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-elevated)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="page-discussions-toggle"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1.5 font-medium opacity-75 hover:opacity-100 cursor-pointer"
        >
          <MessageSquare size={13} />
          <span>
            {pageThreads.length > 0
              ? t('comments.count', { count: pageThreads.length })
              : t('comments.addAPageComment')}
          </span>
        </button>

        {!expanded && canComment && (
          <button
            type="button"
            data-testid="page-discussions-open-composer"
            onClick={() => setExpanded(true)}
            className="text-[11px] font-medium hover:underline cursor-pointer"
            style={{ color: 'var(--yesson-accent)' }}
          >
            {t('comments.comment')}
          </button>
        )}
      </div>

      {showBody && (
        <div className="mt-2.5 space-y-2.5">
          {pageThreads.map((thread) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              currentUserId={currentUserId}
              canComment={canComment}
              people={people}
              workspaceId={workspaceId}
              apiBaseUrl={apiBaseUrl}
              enterAddsNewline={enterAddsNewline}
              isActive={false}
              onReply={onReply}
              onEditMessage={onEditMessage}
              onDeleteMessage={onDeleteMessage}
              onToggleReaction={onToggleReaction}
              onSetStatus={onSetStatus}
            />
          ))}

          {canComment && (
            <div className="space-y-1.5">
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {attachments.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                      style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                    >
                      <Paperclip size={9} />
                      {att.name}
                      <button
                        type="button"
                        aria-label={t('common.removeName', { name: att.name })}
                        data-testid={`page-comment-remove-attachment-${att.id}`}
                        onClick={() => removeAttachment(att)}
                        className="opacity-60 hover:opacity-100 cursor-pointer"
                      >
                        <X size={9} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  data-testid="page-comment-file-input"
                  onChange={(e) => handleAttach(e.target.files)}
                />
                <Tooltip content={t('comments.attachFile')} side="bottom">
                  <button
                    type="button"
                    aria-label={t('comments.attachFile')}
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded p-1 opacity-65 yesson-hover hover:opacity-100 cursor-pointer"
                  >
                    <Paperclip size={13} />
                  </button>
                </Tooltip>
                <MentionComposerInput
                  value={body}
                  onChange={setBody}
                  onSubmit={handleSubmit}
                  people={people}
                  enterAddsNewline={enterAddsNewline}
                  autoFocus={autoFocusComposer}
                  placeholder={t('comments.addACommentTypeToMention')}
                  testId="page-comment-input"
                  className="px-2.5 py-1.5"
                />
                <button
                  type="button"
                  data-testid="page-comment-submit"
                  disabled={body.trim().length === 0}
                  onClick={handleSubmit}
                  className="rounded px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--yesson-accent-bg)',
                    color: 'var(--yesson-accent-fg)',
                  }}
                >
                  {t('comments.post')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export type InlineCommentsLayout = 'cards' | 'pills' | 'none';

/** How a page shows its inline comments; cards become pills where there is no room beside the text. */
export function resolveInlineCommentsLayout(
  mode: InlineCommentsDisplayMode | undefined,
  hasCardRoom: boolean,
): InlineCommentsLayout {
  if (mode === 'off') return 'none';
  return mode === 'minimal' || !hasCardRoom ? 'pills' : 'cards';
}

/** Open threads that belong to a place in the page text. */
export function getInlineThreads(threads: readonly ClientCommentThread[]): ClientCommentThread[] {
  return threads.filter(
    (thread) =>
      thread.status === 'open' &&
      (thread.anchorType === 'inline' || thread.anchorType === 'block') &&
      thread.messages.length > 0,
  );
}

/** The commented text, or its block when the text carries no mark. */
function findThreadAnchor(container: HTMLElement, thread: ClientCommentThread): HTMLElement | null {
  const byAttribute = (name: string, value: string | null) =>
    value ? container.querySelector<HTMLElement>(`[${name}="${CSS.escape(value)}"]`) : null;
  return (
    (thread.anchorType === 'inline'
      ? byAttribute('data-comment-id', thread.inlineMarkId ?? thread.id)
      : null) ?? byAttribute('data-block-id', thread.blockId)
  );
}

interface InlineCommentPlace {
  /** The first thread's ID. */
  key: string;
  threads: ClientCommentThread[];
  top: number;
}

const CARD_GAP_PX = 8;
const CARD_ESTIMATED_HEIGHT_PX = 96;

export interface InlineCommentsMarginProps {
  layout: Exclude<InlineCommentsLayout, 'none'>;
  /** Without a margin beside the text, pills sit inside its right edge. */
  insideEdge?: boolean;
  threads: readonly ClientCommentThread[];
  editor: Editor | null;
  editorContainerRef: RefObject<HTMLElement | null>;
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
  workspaceId?: string | undefined;
  apiBaseUrl?: string | undefined;
  enterAddsNewline?: boolean;
  onOpenThread: (threadId: string) => void;
  onReply: ThreadCardProps['onReply'];
  onEditMessage?: ThreadCardProps['onEditMessage'];
  onDeleteMessage?: ThreadCardProps['onDeleteMessage'];
  onToggleReaction: ThreadCardProps['onToggleReaction'];
  onSetStatus: ThreadCardProps['onSetStatus'];
}

/**
 * Inline comments beside the text they belong to: full cards, or one pill with the number of
 * comments per block. Threads whose text is not on the page are left to the Comments panel.
 */
export function InlineCommentsMargin({
  layout,
  insideEdge = false,
  threads,
  editor,
  editorContainerRef,
  currentUserId,
  canComment,
  people,
  workspaceId,
  apiBaseUrl,
  enterAddsNewline = false,
  onOpenThread,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onSetStatus,
}: InlineCommentsMarginProps) {
  const { t } = useI18n();
  const [places, setPlaces] = useState<readonly InlineCommentPlace[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const inlineThreads = useMemo(() => getInlineThreads(threads), [threads]);

  const place = useCallback(() => {
    const container = editorContainerRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    const found = inlineThreads
      .flatMap((thread) => {
        const anchor = findThreadAnchor(container, thread);
        if (!anchor || anchor.getClientRects().length === 0) return [];
        const block = anchor.closest('[data-block-id]');
        const top = Math.max(0, Math.round(anchor.getBoundingClientRect().top - containerTop));
        return [{ thread, top, groupKey: block?.getAttribute('data-block-id') ?? thread.id }];
      })
      .sort((a, b) => a.top - b.top || a.thread.createdAt.localeCompare(b.thread.createdAt));

    const next: InlineCommentPlace[] = [];
    if (layout === 'pills') {
      const byBlock = new Map<string, InlineCommentPlace>();
      for (const { thread, top, groupKey } of found) {
        const group = byBlock.get(groupKey);
        if (group) {
          group.threads.push(thread);
          continue;
        }
        const created = { key: thread.id, threads: [thread], top };
        byBlock.set(groupKey, created);
        next.push(created);
      }
    } else {
      let bottom = 0;
      for (const { thread, top } of found) {
        const cardTop = Math.max(top, bottom);
        next.push({ key: thread.id, threads: [thread], top: cardTop });
        const height = cardRefs.current.get(thread.id)?.offsetHeight ?? CARD_ESTIMATED_HEIGHT_PX;
        bottom = cardTop + height + CARD_GAP_PX;
      }
    }
    setPlaces((prev) =>
      prev.length === next.length &&
      prev.every((p, i) => {
        const n = next[i]!;
        return (
          p.key === n.key &&
          p.top === n.top &&
          p.threads.length === n.threads.length &&
          p.threads.every((thread, j) => thread === n.threads[j])
        );
      })
        ? prev
        : next,
    );
  }, [editorContainerRef, inlineThreads, layout]);

  useLayoutEffect(() => {
    place();
    const raf = window.requestAnimationFrame(place);
    return () => window.cancelAnimationFrame(raf);
  }, [place]);

  useEditorSettled(editor, place);

  // Follow text that reflows, and cards that grow or shrink.
  const placeKeys = places.map((p) => p.key).join(' ');
  useEffect(() => {
    const container = editorContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(place);
    });
    observer.observe(container);
    for (const card of cardRefs.current.values()) observer.observe(card);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [editorContainerRef, place, placeKeys]);

  if (places.length === 0) return null;

  if (layout === 'pills') {
    return (
      <aside
        aria-label={t('comments.inlineComments')}
        data-testid="inline-comments-margin"
        data-layout="pills"
        className="absolute top-0"
        style={{ left: insideEdge ? 'calc(100% - 24px)' : 'calc(100% + 4px)' }}
      >
        {places.map(({ key, threads: group, top }) => {
          const count = group.reduce((sum, thread) => sum + thread.messages.length, 0);
          const label = t('comments.openInlineCount', { count });
          return (
            <div key={key} className="absolute left-0" style={{ top }}>
              <Tooltip content={label} side="top">
                <button
                  type="button"
                  data-testid={`inline-comment-pill-${key}`}
                  aria-label={label}
                  onClick={() => onOpenThread(key)}
                  className="yesson-hover flex h-6 min-w-6 cursor-pointer items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-medium"
                  style={{ color: 'var(--yesson-text-muted)' }}
                >
                  <MessageSquare size={13} aria-hidden="true" />
                  <span>{count}</span>
                </button>
              </Tooltip>
            </div>
          );
        })}
      </aside>
    );
  }

  return (
    <aside
      aria-label={t('comments.inlineComments')}
      data-testid="inline-comments-margin"
      data-layout="cards"
      className="absolute top-0 left-full ml-6 w-64"
    >
      {places.map(({ key, threads: [thread], top }) => (
        <div
          key={key}
          ref={(el) => {
            if (el) cardRefs.current.set(key, el);
            else cardRefs.current.delete(key);
          }}
          data-testid={`inline-comment-card-${key}`}
          className="absolute inset-x-0"
          style={{ top, zIndex: activeThreadId === key ? 1 : undefined }}
        >
          <ThreadCard
            thread={thread!}
            inMargin
            currentUserId={currentUserId}
            canComment={canComment}
            people={people}
            workspaceId={workspaceId}
            apiBaseUrl={apiBaseUrl}
            enterAddsNewline={enterAddsNewline}
            isActive={activeThreadId === key}
            onSelect={() => setActiveThreadId(key)}
            onReply={onReply}
            onEditMessage={onEditMessage}
            onDeleteMessage={onDeleteMessage}
            onToggleReaction={onToggleReaction}
            onSetStatus={onSetStatus}
          />
        </div>
      ))}
    </aside>
  );
}

export interface CommentsSidebarPanelProps {
  threads: readonly ClientCommentThread[];
  activeThreadId: string | null;
  pendingDraft: PendingCommentDraft | null;
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
  workspaceId?: string | undefined;
  apiBaseUrl?: string | undefined;
  enterAddsNewline?: boolean;
  /** When true, rendered inside DockedRightPanel without fixed positioning or duplicate shadow. */
  embedded?: boolean;
  /** `'docked'` reserves main-canvas width; `'overlay'` floats above editor without flex-squeezing. */
  layoutMode?: 'docked' | 'overlay';
  onClose: () => void;
  onCancelDraft: () => void;
  onSubmitDraft: (
    draft: PendingCommentDraft,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onSelectThread: (threadId: string) => void;
  onReply: (
    threadId: string,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onEditMessage?: ((threadId: string, messageId: string, newBody: string) => void) | undefined;
  onDeleteMessage?: ((threadId: string, messageId: string) => void) | undefined;
  onToggleReaction: (threadId: string, messageId: string, emoji: string) => void;
  onSetStatus: (threadId: string, status: 'open' | 'resolved') => void;
}

export function CommentsSidebarPanel({
  threads,
  activeThreadId,
  pendingDraft,
  currentUserId,
  canComment,
  people,
  workspaceId,
  apiBaseUrl,
  enterAddsNewline = false,
  embedded = false,
  layoutMode = 'docked',
  onClose,
  onCancelDraft,
  onSubmitDraft,
  onSelectThread,
  onReply,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onSetStatus,
}: CommentsSidebarPanelProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'open' | 'resolved'>('open');
  const [draftBody, setDraftBody] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<ClientCommentAttachment[]>([]);
  const draftFileRef = useRef<HTMLInputElement | null>(null);
  const pendingDraftAttachmentsRef = useRef<ClientCommentAttachment[]>([]);
  pendingDraftAttachmentsRef.current = draftAttachments;
  const escapeId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (embedded) return;
    return pushEscapeHandler(`comments-drawer-${escapeId}`, () => onCloseRef.current(), {
      modal: false,
    });
  }, [escapeId, embedded]);

  useEffect(() => {
    return () => {
      revokeBlobUrls(pendingDraftAttachmentsRef.current);
    };
  }, []);

  const openThreads = threads.filter((t) => t.status === 'open');
  const resolvedThreads = threads.filter((t) => t.status === 'resolved');
  const displayed = tab === 'open' ? openThreads : resolvedThreads;

  const handleDraftAttach = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    void Promise.all(
      list.map(async (f) => {
        const uploaded = await uploadWorkspaceMedia(f, { workspaceId, apiBaseUrl });
        return {
          id: uploaded.id || createUuidV7(),
          name: uploaded.filename || f.name,
          mimeType: uploaded.mimeType || f.type || 'application/octet-stream',
          sizeBytes: uploaded.byteSize ?? f.size,
          url: uploaded.url,
        } satisfies ClientCommentAttachment;
      }),
    ).then((next) => {
      setDraftAttachments((prev) => [...prev, ...next]);
    });
  };

  const removeDraftAttachment = (att: ClientCommentAttachment) => {
    revokeBlobUrls([att]);
    setDraftAttachments((prev) => prev.filter((a) => a.id !== att.id));
  };

  const handleCancelDraft = () => {
    revokeBlobUrls(draftAttachments);
    setDraftAttachments([]);
    setDraftBody('');
    onCancelDraft();
  };

  const submitDraft = () => {
    if (!pendingDraft) return;
    const trimmed = draftBody.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    const submitted = draftAttachments;
    pendingDraftAttachmentsRef.current = [];
    onSubmitDraft(pendingDraft, trimmed, mentions, submitted);
    setDraftBody('');
    setDraftAttachments([]);
    setTab('open');
  };

  // Compute subtle anchor margin for inline comment drafts when anchorTop is available
  const anchoredTopOffset =
    pendingDraft?.anchorType === 'inline' && typeof pendingDraft.anchorTop === 'number'
      ? Math.max(0, Math.min(pendingDraft.anchorTop - 130, 260))
      : 0;

  const isOverlay = layoutMode === 'overlay';

  return (
    <aside
      data-testid="comments-sidebar-panel"
      data-panel-layout={layoutMode}
      className={
        embedded
          ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
          : `yesson-animate-drawer-right-in fixed right-0 top-[calc(var(--yesson-tabbar-height)+var(--yesson-topbar-height))] bottom-0 flex w-[min(360px,100vw)] max-w-full flex-col border-l ${
              isOverlay
                ? 'z-[var(--yesson-z-drawer,40)] shadow-2xl'
                : 'z-[var(--yesson-z-sidebar,30)] shadow-lg'
            }`
      }
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: embedded ? 'var(--yesson-bg)' : 'var(--yesson-bg-elevated)',
      }}
    >
      {/* Header */}
      {!embedded && (
        <div
          className="flex items-center justify-between border-b px-3.5 py-2.5"
          style={{ borderColor: 'var(--yesson-border)' }}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <MessageSquare size={14} />
            <span>{t('common.comments')}</span>
          </div>
          <button
            type="button"
            data-testid="comments-sidebar-close"
            aria-label={t('comments.closeComments')}
            onClick={onClose}
            className="rounded p-1 opacity-65 yesson-hover hover:opacity-100 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Open / Resolved Filter Tabs */}
      <div
        className="flex items-center gap-1 border-b px-3 py-2 text-xs"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <button
          type="button"
          data-testid="comments-tab-open"
          aria-pressed={tab === 'open'}
          onClick={() => setTab('open')}
          className={`flex-1 rounded-md px-2 py-1 font-medium cursor-pointer ${
            tab === 'open' ? '' : 'opacity-70 hover:opacity-100'
          }`}
          style={
            tab === 'open'
              ? {
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : undefined
          }
        >
          {t('comments.openCount', { count: openThreads.length })}
        </button>
        <button
          type="button"
          data-testid="comments-tab-resolved"
          aria-pressed={tab === 'resolved'}
          onClick={() => setTab('resolved')}
          className={`flex-1 rounded-md px-2 py-1 font-medium cursor-pointer ${
            tab === 'resolved' ? '' : 'opacity-70 hover:opacity-100'
          }`}
          style={
            tab === 'resolved'
              ? {
                  backgroundColor: 'var(--yesson-accent-subtle)',
                  color: 'var(--yesson-accent)',
                }
              : undefined
          }
        >
          {t('comments.resolvedCount', { count: resolvedThreads.length })}
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Pending Inline / Property Comment Composer (anchored near inline selection when applicable) */}
        {pendingDraft && canComment && (
          <div
            data-testid="comment-draft-composer"
            className="rounded-lg border-2 p-3 text-xs space-y-2 shadow-sm transition-[border-color,box-shadow,background-color]"
            style={{
              borderColor: 'var(--yesson-status-warn-border)',
              backgroundColor: 'var(--yesson-bg)',
              marginTop: anchoredTopOffset > 0 ? `${anchoredTopOffset}px` : undefined,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                {pendingDraft.anchorType === 'inline'
                  ? t('comments.newInlineComment')
                  : pendingDraft.anchorType === 'property'
                    ? t('comments.commentOnPropertyName', {
                        propertyName: pendingDraft.propertyName || t('common.property'),
                      })
                    : t('comments.newComment')}
              </span>
              <button
                type="button"
                aria-label={t('comments.cancelCommentDraft')}
                onClick={handleCancelDraft}
                className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>

            {pendingDraft.quotedText && (
              <div
                className="border-l-2 pl-2 text-[11px] italic opacity-80 truncate"
                style={{ borderColor: 'var(--yesson-status-warn-border)' }}
              >
                “{pendingDraft.quotedText}”
              </div>
            )}

            <MentionComposerInput
              multiline
              autoFocus
              value={draftBody}
              onChange={setDraftBody}
              onSubmit={submitDraft}
              people={people}
              enterAddsNewline={enterAddsNewline}
              placeholder={t('comments.addAComment')}
              testId="comment-draft-input"
            />

            {draftAttachments.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {draftAttachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                    style={{ backgroundColor: 'var(--yesson-bg-hover)' }}
                  >
                    <Paperclip size={9} />
                    {att.name}
                    <button
                      type="button"
                      aria-label={t('common.removeName', { name: att.name })}
                      data-testid={`comment-draft-remove-attachment-${att.id}`}
                      onClick={() => removeDraftAttachment(att)}
                      className="opacity-60 hover:opacity-100 cursor-pointer"
                    >
                      <X size={9} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between">
              <div>
                <input
                  ref={draftFileRef}
                  type="file"
                  className="hidden"
                  data-testid="comment-draft-file-input"
                  onChange={(e) => handleDraftAttach(e.target.files)}
                />
                <button
                  type="button"
                  data-testid="comment-draft-attach-btn"
                  onClick={() => draftFileRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-70 yesson-hover hover:opacity-100 cursor-pointer"
                >
                  <Paperclip size={11} />
                  {t('comments.attach')}
                </button>
              </div>
              <button
                type="button"
                data-testid="comment-draft-submit"
                disabled={draftBody.trim().length === 0}
                onClick={submitDraft}
                className="rounded px-2.5 py-1 text-xs font-medium disabled:opacity-40 cursor-pointer"
                style={{
                  backgroundColor: 'var(--yesson-accent-bg)',
                  color: 'var(--yesson-accent-fg)',
                }}
              >
                {t('comments.comment')}
              </button>
            </div>
          </div>
        )}

        {displayed.length === 0 ? (
          <div
            data-testid="comments-sidebar-empty"
            className="rounded-lg border border-dashed p-6 text-center text-xs"
            style={{
              borderColor: 'var(--yesson-border)',
              color: 'var(--yesson-text-muted)',
            }}
          >
            {tab === 'open'
              ? t('comments.noOpenCommentsYetHighlightText')
              : t('comments.noResolvedThreadsYet')}
          </div>
        ) : (
          displayed.map((thread) => (
            <ThreadCard
              key={thread.id}
              thread={thread}
              currentUserId={currentUserId}
              canComment={canComment}
              people={people}
              workspaceId={workspaceId}
              apiBaseUrl={apiBaseUrl}
              enterAddsNewline={enterAddsNewline}
              isActive={activeThreadId === thread.id}
              onSelect={() => onSelectThread(thread.id)}
              onReply={onReply}
              onEditMessage={onEditMessage}
              onDeleteMessage={onDeleteMessage}
              onToggleReaction={onToggleReaction}
              onSetStatus={onSetStatus}
            />
          ))
        )}
      </div>
    </aside>
  );
}
