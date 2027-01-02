import {
  Book,
  BookOpen,
  Bookmark,
  Briefcase,
  Bug,
  Calendar,
  CheckSquare,
  Code,
  Compass,
  Cpu,
  Database,
  FileCode,
  FileText,
  Flame,
  Folder,
  Globe,
  Hash,
  Heart,
  Home,
  Inbox,
  Key,
  Layers,
  Layout,
  Lightbulb,
  Link,
  ListTodo,
  Lock,
  type LucideIcon,
  Map as MapIcon,
  MessageSquare,
  Music,
  Palette,
  Pin,
  Rocket,
  Search,
  Settings,
  Shield,
  Sparkles,
  Star,
  Tag,
  Target,
  Terminal,
  Trophy,
  Users,
  Video,
  Wrench,
  Zap,
} from 'lucide-react';
import { useResolvedMediaUrl } from '../lib/local-blob-store';
import type { PageIcon } from '../types/page';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';

export interface LucideIconEntry {
  name: string;
  label: MessageKey;
  Icon: LucideIcon;
}

export const LUCIDE_ICON_CATALOG: readonly LucideIconEntry[] = [
  { name: 'file-text', label: 'page.document', Icon: FileText },
  { name: 'book', label: 'page.book', Icon: Book },
  { name: 'book-open', label: 'page.bookOpen', Icon: BookOpen },
  { name: 'folder', label: 'page.folder', Icon: Folder },
  { name: 'home', label: 'nav.home', Icon: Home },
  { name: 'star', label: 'page.star', Icon: Star },
  { name: 'heart', label: 'page.heart', Icon: Heart },
  { name: 'bookmark', label: 'page.bookmark', Icon: Bookmark },
  { name: 'pin', label: 'page.pin', Icon: Pin },
  { name: 'tag', label: 'page.tag', Icon: Tag },
  { name: 'hash', label: 'page.hash', Icon: Hash },
  { name: 'rocket', label: 'page.rocket', Icon: Rocket },
  { name: 'zap', label: 'page.lightning', Icon: Zap },
  { name: 'flame', label: 'page.flame', Icon: Flame },
  { name: 'lightbulb', label: 'page.idea', Icon: Lightbulb },
  { name: 'target', label: 'page.target', Icon: Target },
  { name: 'trophy', label: 'page.trophy', Icon: Trophy },
  { name: 'compass', label: 'page.compass', Icon: Compass },
  { name: 'map', label: 'databases.map', Icon: MapIcon },
  { name: 'globe', label: 'page.globe', Icon: Globe },
  { name: 'calendar', label: 'databases.calendar', Icon: Calendar },
  { name: 'check-square', label: 'page.checklist', Icon: CheckSquare },
  { name: 'list-todo', label: 'page.tasks', Icon: ListTodo },
  { name: 'inbox', label: 'common.inbox', Icon: Inbox },
  { name: 'message-square', label: 'page.discussion', Icon: MessageSquare },
  { name: 'users', label: 'page.team', Icon: Users },
  { name: 'briefcase', label: 'page.work', Icon: Briefcase },
  { name: 'database', label: 'common.database', Icon: Database },
  { name: 'layers', label: 'page.layers', Icon: Layers },
  { name: 'layout', label: 'common.layout', Icon: Layout },
  { name: 'code', label: 'editor.code', Icon: Code },
  { name: 'file-code', label: 'page.codeFile', Icon: FileCode },
  { name: 'terminal', label: 'page.terminal', Icon: Terminal },
  { name: 'cpu', label: 'common.system', Icon: Cpu },
  { name: 'bug', label: 'page.bug', Icon: Bug },
  { name: 'wrench', label: 'page.tools', Icon: Wrench },
  { name: 'settings', label: 'nav.settings', Icon: Settings },
  { name: 'shield', label: 'page.security', Icon: Shield },
  { name: 'lock', label: 'hosting.lock', Icon: Lock },
  { name: 'key', label: 'page.key', Icon: Key },
  { name: 'link', label: 'common.link', Icon: Link },
  { name: 'search', label: 'common.search', Icon: Search },
  { name: 'palette', label: 'common.design', Icon: Palette },
  { name: 'music', label: 'page.music', Icon: Music },
  { name: 'video', label: 'editor.video', Icon: Video },
  { name: 'sparkles', label: 'page.highlight', Icon: Sparkles },
];

const LUCIDE_BY_NAME = new Map<string, LucideIcon>(
  LUCIDE_ICON_CATALOG.map((entry) => [entry.name, entry.Icon]),
);

export interface PageIconDisplayProps {
  icon: PageIcon | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  fallback?: string;
}

export function PageIconDisplay({ icon, size = 'sm', fallback }: PageIconDisplayProps) {
  const { t } = useI18n();
  const px = size === 'xl' ? 60 : size === 'lg' ? 44 : size === 'md' ? 18 : 15;
  const resolvedIconUrl = useResolvedMediaUrl(icon?.type === 'url' ? icon.value : '');

  if (!icon) {
    if (fallback) {
      return (
        <span
          aria-hidden="true"
          className={
            size === 'xl'
              ? 'text-6xl leading-none'
              : size === 'lg'
                ? 'text-4xl leading-none'
                : size === 'md'
                  ? 'text-base leading-none'
                  : 'text-xs leading-none'
          }
        >
          {fallback}
        </span>
      );
    }
    return (
      <FileText aria-hidden="true" size={px} className="shrink-0 opacity-55" strokeWidth={1.75} />
    );
  }

  if (icon.type === 'emoji') {
    return (
      <span
        data-icon-type="emoji"
        className={
          size === 'xl'
            ? 'text-[64px] leading-none select-none'
            : size === 'lg'
              ? 'text-5xl leading-none select-none'
              : size === 'md'
                ? 'text-lg leading-none select-none'
                : 'text-[14px] leading-none select-none'
        }
      >
        {icon.value}
      </span>
    );
  }

  if (icon.type === 'lucide') {
    const LucideCmp = LUCIDE_BY_NAME.get(icon.value) ?? FileText;
    return (
      <LucideCmp
        data-icon-type="lucide"
        data-lucide-name={icon.value}
        size={px}
        strokeWidth={1.75}
        style={icon.color ? { color: icon.color } : undefined}
        className="shrink-0"
      />
    );
  }

  return (
    <img
      data-icon-type="url"
      src={resolvedIconUrl || icon.value}
      alt={t('page.pageIcon')}
      style={{ width: size === 'xl' ? 72 : px, height: size === 'xl' ? 72 : px }}
      className={
        size === 'xl' || size === 'lg' ? 'rounded-lg object-cover' : 'rounded object-cover shrink-0'
      }
    />
  );
}
