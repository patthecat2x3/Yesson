import { createUuidV7 } from '@yesson/contracts';
import {
  CheckCircle2,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Send,
  SmilePlus,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import {
  type ClientCommentAttachment,
  type ClientCommentThread,
  type PendingCommentDraft,
  QUICK_REACTION_EMOJIS,
} from '../types/collaboration';
import type { WorkspacePerson } from '../types/inbox';

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function extractMentionedPersonIds(
  body: string,
  people: readonly WorkspacePerson[],
): string[] {
  const ids: string[] = [];
  const lower = body.toLowerCase();
  for (const p of people) {
    if (lower.includes(`@${p.handle.toLowerCase()}`) || lower.includes(`@${p.name.toLowerCase()}`)) {
      if (!ids.includes(p.id)) ids.push(p.id);
    }
  }
  return ids;
}

interface ThreadCardProps {
  thread: ClientCommentThread;
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
  isActive: boolean;
  onSelect?: () => void;
  onReply: (
    threadId: string,
    body: string,
    mentions: string[],
    attachments: ClientCommentAttachment[],
  ) => void;
  onToggleReaction: (threadId: string, messageId: string, emoji: string) => void;
  onSetStatus: (threadId: string, status: 'open' | 'resolved') => void;
}

function ThreadCard({
  thread,
  currentUserId,
  canComment,
  people,
  isActive,
  onSelect,
  onReply,
  onToggleReaction,
  onSetStatus,
}: ThreadCardProps) {
  const [replyText, setReplyText] = useState('');
  const [replyAttachments, setReplyAttachments] = useState<ClientCommentAttachment[]>([]);
  const [reactionMenuMsgId, setReactionMenuMsgId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleAttachFile = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: ClientCommentAttachment[] = [];
    for (const f of Array.from(files)) {
      next.push({
        id: createUuidV7(),
        name: f.name,
        mimeType: f.type || 'application/octet-stream',
        sizeBytes: f.size,
        url: URL.createObjectURL(f),
      });
    }
    setReplyAttachments((prev) => [...prev, ...next]);
  };

  const submitReply = () => {
    const trimmed = replyText.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    onReply(thread.id, trimmed, mentions, replyAttachments);
    setReplyText('');
    setReplyAttachments([]);
  };

  const anchorBadge =
    thread.anchorType === 'inline'
      ? 'Inline'
      : thread.anchorType === 'property'
        ? `Property: ${thread.propertyName || 'Field'}`
        : thread.anchorType === 'block'
          ? 'Block'
          : 'Page';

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
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
              Resolved
            </span>
          )}
        </div>

        {canComment && (
          <button
            type="button"
            data-testid={`comment-thread-status-btn-${thread.id}`}
            title={thread.status === 'open' ? 'Resolve thread' : 'Reopen thread'}
            onClick={(e) => {
              e.stopPropagation();
              onSetStatus(thread.id, thread.status === 'open' ? 'resolved' : 'open');
            }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium hover:bg-neutral-500/15 cursor-pointer"
          >
            {thread.status === 'open' ? (
              <>
                <CheckCircle2 size={12} className="text-emerald-600" />
                Resolve
              </>
            ) : (
              <>
                <RotateCcw size={12} className="text-blue-600" />
                Reopen
              </>
            )}
          </button>
        )}
      </div>

      {/* Quoted text snippet for inline/property anchors */}
      {thread.quotedText && (
        <div
          data-testid={`comment-thread-quote-${thread.id}`}
          className="border-l-2 border-amber-400 pl-2 text-[11px] italic opacity-80 truncate"
        >
          “{thread.quotedText}”
        </div>
      )}

      {/* Messages */}
      <div className="space-y-2.5">
        {thread.messages.map((msg) => (
          <div
            key={msg.id}
            data-testid={`comment-message-${msg.id}`}
            className="space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-sm leading-none">{msg.authorAvatar}</span>
                <span className="font-semibold truncate">{msg.authorName}</span>
                <span className="text-[10px] opacity-55">{formatShortTime(msg.createdAt)}</span>
              </div>

              {canComment && (
                <div className="relative">
                  <button
                    type="button"
                    data-testid={`comment-react-trigger-${msg.id}`}
                    title="Add reaction"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReactionMenuMsgId((cur) => (cur === msg.id ? null : msg.id));
                    }}
                    className="rounded p-1 opacity-60 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                  >
                    <SmilePlus size={12} />
                  </button>

                  {reactionMenuMsgId === msg.id && (
                    <div
                      data-testid={`comment-react-picker-${msg.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-0 top-full z-30 mt-1 flex items-center gap-0.5 rounded-lg border p-1 shadow-lg"
                      style={{
                        backgroundColor: 'var(--yesson-bg)',
                        borderColor: 'var(--yesson-border)',
                      }}
                    >
                      {QUICK_REACTION_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          data-testid={`comment-react-emoji-${emoji}`}
                          className="rounded px-1.5 py-0.5 text-sm hover:bg-neutral-500/15 cursor-pointer"
                          onClick={() => {
                            onToggleReaction(thread.id, msg.id, emoji);
                            setReactionMenuMsgId(null);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <p className="whitespace-pre-wrap text-xs leading-relaxed">{msg.body}</p>

            {/* Attachments */}
            {msg.attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {msg.attachments.map((att) => (
                  <a
                    key={att.id}
                    href={att.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid={`comment-attachment-${att.name}`}
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] hover:underline"
                    style={{ borderColor: 'var(--yesson-border)' }}
                  >
                    <Paperclip size={10} />
                    <span className="max-w-[140px] truncate">{att.name}</span>
                  </a>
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
                        reacted
                          ? 'border-blue-500/60 bg-blue-500/15 text-blue-600 dark:text-blue-300'
                          : 'hover:bg-neutral-500/10'
                      }`}
                      style={reacted ? undefined : { borderColor: 'var(--yesson-border)' }}
                    >
                      <span>{r.emoji}</span>
                      <span className="font-medium">{r.count}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Reply composer */}
      {canComment && (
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
                  className="inline-flex items-center gap-1 rounded bg-neutral-500/10 px-1.5 py-0.5 text-[10px]"
                >
                  <Paperclip size={9} />
                  {att.name}
                  <button
                    type="button"
                    onClick={() =>
                      setReplyAttachments((prev) => prev.filter((a) => a.id !== att.id))
                    }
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
            <button
              type="button"
              title="Attach file"
              onClick={() => fileInputRef.current?.click()}
              className="rounded p-1 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
            >
              <Paperclip size={12} />
            </button>
            <input
              type="text"
              data-testid={`comment-reply-input-${thread.id}`}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitReply();
                }
              }}
              placeholder="Reply... (use @handle to mention)"
              className="min-w-0 flex-1 rounded border px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-blue-500"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            />
            <button
              type="button"
              data-testid={`comment-reply-submit-${thread.id}`}
              disabled={replyText.trim().length === 0}
              onClick={submitReply}
              className="rounded bg-blue-600 p-1.5 text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
              title="Send reply"
            >
              <Send size={11} />
            </button>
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
  onToggleReaction: (threadId: string, messageId: string, emoji: string) => void;
  onSetStatus: (threadId: string, status: 'open' | 'resolved') => void;
}

export function PageDiscussionsSection({
  threads,
  currentUserId,
  canComment,
  people,
  forceVisible = false,
  autoFocusComposer = false,
  onCreatePageComment,
  onReply,
  onToggleReaction,
  onSetStatus,
}: PageDiscussionsSectionProps) {
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState<ClientCommentAttachment[]>([]);
  const [expanded, setExpanded] = useState(forceVisible);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pageThreads = threads.filter((t) => t.anchorType === 'page' && t.status === 'open');

  if (pageThreads.length === 0 && !forceVisible) {
    return null;
  }

  const showBody = expanded || forceVisible || pageThreads.length > 0;

  const handleAttach = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: ClientCommentAttachment[] = Array.from(files).map((f) => ({
      id: createUuidV7(),
      name: f.name,
      mimeType: f.type || 'application/octet-stream',
      sizeBytes: f.size,
      url: URL.createObjectURL(f),
    }));
    setAttachments((prev) => [...prev, ...next]);
  };

  const handleSubmit = () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    onCreatePageComment(trimmed, mentions, attachments);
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
              ? `${pageThreads.length} page discussion${pageThreads.length === 1 ? '' : 's'}`
              : 'Add a page comment'}
          </span>
        </button>

        {!expanded && canComment && (
          <button
            type="button"
            data-testid="page-discussions-open-composer"
            onClick={() => setExpanded(true)}
            className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Comment
          </button>
        )}
      </div>

      {showBody && (
        <div className="mt-2.5 space-y-2.5">
          {pageThreads.map((t) => (
            <ThreadCard
              key={t.id}
              thread={t}
              currentUserId={currentUserId}
              canComment={canComment}
              people={people}
              isActive={false}
              onReply={onReply}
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
                      className="inline-flex items-center gap-1 rounded bg-neutral-500/10 px-1.5 py-0.5 text-[10px]"
                    >
                      <Paperclip size={9} />
                      {att.name}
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
                <button
                  type="button"
                  title="Attach file"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded p-1 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                >
                  <Paperclip size={13} />
                </button>
                <input
                  type="text"
                  data-testid="page-comment-input"
                  autoFocus={autoFocusComposer}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSubmit();
                    }
                  }}
                  placeholder="Add a comment to this page... (use @handle to mention)"
                  className="min-w-0 flex-1 rounded border px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-blue-500"
                  style={{
                    borderColor: 'var(--yesson-border)',
                    backgroundColor: 'var(--yesson-bg)',
                  }}
                />
                <button
                  type="button"
                  data-testid="page-comment-submit"
                  disabled={body.trim().length === 0}
                  onClick={handleSubmit}
                  className="rounded bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                >
                  Post
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export interface CommentsSidebarPanelProps {
  threads: readonly ClientCommentThread[];
  activeThreadId: string | null;
  pendingDraft: PendingCommentDraft | null;
  currentUserId: string;
  canComment: boolean;
  people: readonly WorkspacePerson[];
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
  onClose,
  onCancelDraft,
  onSubmitDraft,
  onSelectThread,
  onReply,
  onToggleReaction,
  onSetStatus,
}: CommentsSidebarPanelProps) {
  const [tab, setTab] = useState<'open' | 'resolved'>('open');
  const [draftBody, setDraftBody] = useState('');
  const [draftAttachments, setDraftAttachments] = useState<ClientCommentAttachment[]>([]);
  const draftFileRef = useRef<HTMLInputElement | null>(null);

  const openThreads = threads.filter((t) => t.status === 'open');
  const resolvedThreads = threads.filter((t) => t.status === 'resolved');
  const displayed = tab === 'open' ? openThreads : resolvedThreads;

  const handleDraftAttach = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const next: ClientCommentAttachment[] = Array.from(files).map((f) => ({
      id: createUuidV7(),
      name: f.name,
      mimeType: f.type || 'application/octet-stream',
      sizeBytes: f.size,
      url: URL.createObjectURL(f),
    }));
    setDraftAttachments((prev) => [...prev, ...next]);
  };

  const submitDraft = () => {
    if (!pendingDraft) return;
    const trimmed = draftBody.trim();
    if (!trimmed) return;
    const mentions = extractMentionedPersonIds(trimmed, people);
    onSubmitDraft(pendingDraft, trimmed, mentions, draftAttachments);
    setDraftBody('');
    setDraftAttachments([]);
    setTab('open');
  };

  return (
    <aside
      data-testid="comments-sidebar-panel"
      className="flex h-full w-80 shrink-0 flex-col border-l"
      style={{
        borderColor: 'var(--yesson-border)',
        backgroundColor: 'var(--yesson-bg-elevated)',
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-3 py-2.5"
        style={{ borderColor: 'var(--yesson-border)' }}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <MessageSquare size={14} />
          <span>Comments</span>
        </div>
        <button
          type="button"
          data-testid="comments-sidebar-close"
          onClick={onClose}
          className="rounded p-1 opacity-65 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
        >
          <X size={14} />
        </button>
      </div>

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
            tab === 'open'
              ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
              : 'opacity-70 hover:opacity-100'
          }`}
        >
          Open ({openThreads.length})
        </button>
        <button
          type="button"
          data-testid="comments-tab-resolved"
          aria-pressed={tab === 'resolved'}
          onClick={() => setTab('resolved')}
          className={`flex-1 rounded-md px-2 py-1 font-medium cursor-pointer ${
            tab === 'resolved'
              ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
              : 'opacity-70 hover:opacity-100'
          }`}
        >
          Resolved ({resolvedThreads.length})
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Pending Inline / Property Comment Composer */}
        {pendingDraft && canComment && (
          <div
            data-testid="comment-draft-composer"
            className="rounded-lg border-2 border-amber-400/70 p-3 text-xs space-y-2"
            style={{ backgroundColor: 'var(--yesson-bg)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                {pendingDraft.anchorType === 'inline'
                  ? 'New inline comment'
                  : pendingDraft.anchorType === 'property'
                    ? `Comment on "${pendingDraft.propertyName || 'Property'}"`
                    : 'New comment'}
              </span>
              <button
                type="button"
                onClick={onCancelDraft}
                className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>

            {pendingDraft.quotedText && (
              <div className="border-l-2 border-amber-400 pl-2 text-[11px] italic opacity-80 truncate">
                “{pendingDraft.quotedText}”
              </div>
            )}

            <textarea
              data-testid="comment-draft-input"
              rows={2}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  submitDraft();
                }
              }}
              placeholder="Write a comment... (mention with @alex, @linh, @sam)"
              className="w-full resize-none rounded border p-2 text-xs outline-none focus:ring-1 focus:ring-blue-500"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-elevated)',
              }}
            />

            {draftAttachments.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {draftAttachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1 rounded bg-neutral-500/10 px-1.5 py-0.5 text-[10px]"
                  >
                    <Paperclip size={9} />
                    {att.name}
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
                  className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] opacity-70 hover:bg-neutral-500/15 hover:opacity-100 cursor-pointer"
                >
                  <Paperclip size={11} />
                  Attach
                </button>
              </div>
              <button
                type="button"
                data-testid="comment-draft-submit"
                disabled={draftBody.trim().length === 0}
                onClick={submitDraft}
                className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
              >
                Comment
              </button>
            </div>
          </div>
        )}

        {displayed.length === 0 ? (
          <div
            data-testid="comments-sidebar-empty"
            className="rounded-lg border border-dashed p-6 text-center text-xs opacity-60"
            style={{ borderColor: 'var(--yesson-border)' }}
          >
            {tab === 'open'
              ? 'No open comments yet. Highlight text or comment on a property to start a thread.'
              : 'No resolved comments.'}
          </div>
        ) : (
          displayed.map((t) => (
            <ThreadCard
              key={t.id}
              thread={t}
              currentUserId={currentUserId}
              canComment={canComment}
              people={people}
              isActive={activeThreadId === t.id}
              onSelect={() => onSelectThread(t.id)}
              onReply={onReply}
              onToggleReaction={onToggleReaction}
              onSetStatus={onSetStatus}
            />
          ))
        )}
      </div>
    </aside>
  );
}
