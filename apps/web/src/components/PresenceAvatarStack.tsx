import type { CollaboratorPresence } from '@yesson/editor';
import { Tooltip } from '@yesson/ui';
import { useI18n } from '../lib/i18n/I18nProvider';

export interface PresenceAvatarStackProps {
  collaborators: readonly CollaboratorPresence[];
  maxVisible?: number;
  onJumpToCollaborator: (collaborator: CollaboratorPresence) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

/**
 * Top-bar "Viewing now" collaborator avatar stack.
 * Clicking any collaborator avatar smoothly scrolls to their active block.
 */
export function PresenceAvatarStack({
  collaborators,
  maxVisible = 5,
  onJumpToCollaborator,
}: PresenceAvatarStackProps) {
  const { t } = useI18n();
  if (collaborators.length === 0) {
    return null;
  }

  const visible = collaborators.slice(0, maxVisible);
  const overflowCount = Math.max(0, collaborators.length - visible.length);

  return (
    <div
      role="group"
      aria-label={t('common.viewingNow')}
      data-testid="presence-avatar-stack"
      className="flex items-center -space-x-1.5 mr-1.5"
    >
      {visible.map((collab) => {
        const canJump = Boolean(collab.activeBlockId);
        const title = canJump
          ? t('common.nameViewingNowClickToJump', { name: collab.name })
          : t('common.nameViewingNow', { name: collab.name });

        return (
          <Tooltip key={`${collab.clientId}-${collab.id}`} content={title} side="bottom">
            <button
              type="button"
              data-testid={`presence-avatar-${collab.id}`}
              data-active-block-id={collab.activeBlockId ?? ''}
              aria-label={title}
              onClick={() => onJumpToCollaborator(collab)}
              className="relative flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold ring-2 transition-transform hover:z-10 hover:scale-110 cursor-pointer focus:outline-none focus:ring-2"
              style={{
                backgroundColor: collab.color,
                color: 'var(--yesson-tooltip-fg, #f1f1ef)',
                boxShadow: `0 0 0 1.5px var(--yesson-bg), 0 0 0 3px ${collab.color}44`,
              }}
            >
              {collab.avatarUrl ? (
                <img
                  src={collab.avatarUrl}
                  alt={collab.name}
                  className="h-full w-full rounded-full object-cover"
                />
              ) : (
                <span>{getInitials(collab.name)}</span>
              )}
              <span
                aria-hidden="true"
                className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border"
                style={{
                  backgroundColor: collab.hasSelection
                    ? 'var(--yesson-status-ok-dot)'
                    : collab.color,
                  borderColor: 'var(--yesson-bg)',
                }}
              />
            </button>
          </Tooltip>
        );
      })}

      {overflowCount > 0 && (
        <span
          data-testid="presence-avatar-overflow"
          title={t('common.overflowCountMoreViewingNow', { overflowCount })}
          className="flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[10px] font-medium"
          style={{
            backgroundColor: 'var(--yesson-bg-subtle)',
            color: 'var(--yesson-text-muted)',
            boxShadow: '0 0 0 1.5px var(--yesson-bg)',
          }}
        >
          +{overflowCount}
        </span>
      )}
    </div>
  );
}
