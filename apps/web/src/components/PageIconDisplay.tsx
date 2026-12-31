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

export interface LucideIconEntry {
  name: string;
  label: string;
  Icon: LucideIcon;
}

export const LUCIDE_ICON_CATALOG: readonly LucideIconEntry[] = [
  { name: 'file-text', label: 'Document', Icon: FileText },
  { name: 'book', label: 'Book', Icon: Book },
  { name: 'book-open', label: 'Book Open', Icon: BookOpen },
  { name: 'folder', label: 'Folder', Icon: Folder },
  { name: 'home', label: 'Home', Icon: Home },
  { name: 'star', label: 'Star', Icon: Star },
  { name: 'heart', label: 'Heart', Icon: Heart },
  { name: 'bookmark', label: 'Bookmark', Icon: Bookmark },
  { name: 'pin', label: 'Pin', Icon: Pin },
  { name: 'tag', label: 'Tag', Icon: Tag },
  { name: 'hash', label: 'Hash', Icon: Hash },
  { name: 'rocket', label: 'Rocket', Icon: Rocket },
  { name: 'zap', label: 'Lightning', Icon: Zap },
  { name: 'flame', label: 'Flame', Icon: Flame },
  { name: 'lightbulb', label: 'Idea', Icon: Lightbulb },
  { name: 'target', label: 'Target', Icon: Target },
  { name: 'trophy', label: 'Trophy', Icon: Trophy },
  { name: 'compass', label: 'Compass', Icon: Compass },
  { name: 'map', label: 'Map', Icon: MapIcon },
  { name: 'globe', label: 'Globe', Icon: Globe },
  { name: 'calendar', label: 'Calendar', Icon: Calendar },
  { name: 'check-square', label: 'Checklist', Icon: CheckSquare },
  { name: 'list-todo', label: 'Tasks', Icon: ListTodo },
  { name: 'inbox', label: 'Inbox', Icon: Inbox },
  { name: 'message-square', label: 'Discussion', Icon: MessageSquare },
  { name: 'users', label: 'Team', Icon: Users },
  { name: 'briefcase', label: 'Work', Icon: Briefcase },
  { name: 'database', label: 'Database', Icon: Database },
  { name: 'layers', label: 'Layers', Icon: Layers },
  { name: 'layout', label: 'Layout', Icon: Layout },
  { name: 'code', label: 'Code', Icon: Code },
  { name: 'file-code', label: 'Code File', Icon: FileCode },
  { name: 'terminal', label: 'Terminal', Icon: Terminal },
  { name: 'cpu', label: 'System', Icon: Cpu },
  { name: 'bug', label: 'Bug', Icon: Bug },
  { name: 'wrench', label: 'Tools', Icon: Wrench },
  { name: 'settings', label: 'Settings', Icon: Settings },
  { name: 'shield', label: 'Security', Icon: Shield },
  { name: 'lock', label: 'Lock', Icon: Lock },
  { name: 'key', label: 'Key', Icon: Key },
  { name: 'link', label: 'Link', Icon: Link },
  { name: 'search', label: 'Search', Icon: Search },
  { name: 'palette', label: 'Design', Icon: Palette },
  { name: 'music', label: 'Music', Icon: Music },
  { name: 'video', label: 'Video', Icon: Video },
  { name: 'sparkles', label: 'Highlight', Icon: Sparkles },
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
      alt="Page icon"
      style={{ width: size === 'xl' ? 72 : px, height: size === 'xl' ? 72 : px }}
      className={
        size === 'xl' || size === 'lg' ? 'rounded-lg object-cover' : 'rounded object-cover shrink-0'
      }
    />
  );
}
