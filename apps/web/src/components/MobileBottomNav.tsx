import { Home, Inbox, Search, SquarePen } from 'lucide-react';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { ShellPrimaryView } from '../types/workspace';

export interface MobileBottomNavProps {
  activeView: ShellPrimaryView;
  inboxUnreadCount?: number;
  onSelectHome: () => void;
  onOpenSearch: () => void;
  onSelectInbox: () => void;
  onCreatePage: () => void;
}

/**
 * Touch-friendly bottom quick-nav bar rendered strictly on narrow viewports (`<= 768px`).
 * Provides instant one-thumb access to Home, Search, Inbox, and New Page while respecting
 * mobile safe-area insets.
 */
export function MobileBottomNav({
  activeView,
  inboxUnreadCount = 0,
  onSelectHome,
  onOpenSearch,
  onSelectInbox,
  onCreatePage,
}: MobileBottomNavProps) {
  const { t } = useI18n();
  const itemClass = (active: boolean) =>
    `flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-[8px] px-2 py-1 text-[11px] font-medium transition-colors active:scale-95 cursor-pointer ${
      active ? '' : 'opacity-70 hover:opacity-100'
    }`;

  return (
    <nav
      data-testid="mobile-bottom-nav"
      aria-label={t('nav.mobileQuickNavigation')}
      className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t px-2 pt-1 select-none"
      style={{
        minHeight: '56px',
        paddingBottom: 'max(4px, env(safe-area-inset-bottom, 0px))',
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-border)',
        color: 'var(--yesson-text)',
      }}
    >
      <button
        type="button"
        data-testid="mobile-nav-home"
        aria-current={activeView === 'home' ? 'page' : undefined}
        className={itemClass(activeView === 'home')}
        style={{
          color: activeView === 'home' ? 'var(--yesson-accent)' : 'var(--yesson-text)',
        }}
        onClick={onSelectHome}
      >
        <Home size={19} strokeWidth={activeView === 'home' ? 2.2 : 1.8} />
        <span>{t('nav.home')}</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-search"
        className={itemClass(false)}
        style={{ color: 'var(--yesson-text)' }}
        onClick={onOpenSearch}
      >
        <Search size={19} strokeWidth={1.8} />
        <span>{t('common.search')}</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-inbox"
        aria-current={activeView === 'inbox' ? 'page' : undefined}
        className={itemClass(activeView === 'inbox')}
        style={{
          color: activeView === 'inbox' ? 'var(--yesson-accent)' : 'var(--yesson-text)',
        }}
        onClick={onSelectInbox}
      >
        <span className="relative inline-flex items-center justify-center">
          <Inbox size={19} strokeWidth={activeView === 'inbox' ? 2.2 : 1.8} />
          {inboxUnreadCount > 0 && (
            <span
              data-testid="mobile-nav-inbox-badge"
              className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-bold"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              {inboxUnreadCount > 99 ? '99+' : inboxUnreadCount}
            </span>
          )}
        </span>
        <span>{t('common.inbox')}</span>
      </button>

      <button
        type="button"
        data-testid="mobile-nav-new-page"
        className={itemClass(false)}
        style={{ color: 'var(--yesson-text)' }}
        onClick={onCreatePage}
      >
        <SquarePen size={19} strokeWidth={1.8} />
        <span>{t('nav.newPage')}</span>
      </button>
    </nav>
  );
}
