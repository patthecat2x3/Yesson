// @vitest-environment happy-dom
import {
  filterSlashCommands,
  NOTION_COLOR_PALETTE,
  SLASH_MENU_COMMANDS,
  setEditorLocalization,
} from '@yesson/editor';
import { CLIENT_SYSTEM_TEMPLATES } from '../../features/databases/system-templates';
import { DOCKER_VPS_PROVIDER_META, PAAS_PLATFORM_META } from '../hosting-presets';
import { SECURITY_CONTROL_DEFINITIONS, SECURITY_PRESET_METADATA } from '@yesson/contracts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InboxView } from '../../components/InboxView';
import { MobileBottomNav } from '../../components/MobileBottomNav';
import {
  CALCULATION_LABELS,
  FILTER_OPERATOR_LABELS,
  PROPERTY_TYPE_LABELS,
} from '../../features/databases/types';
import { useUserPreferences } from '../../hooks/useUserPreferences';
import { PERMISSION_LEVEL_LABELS } from '../../types/collaboration';
import type { UserPreferences } from '../../types/workspace';
import { LOCAL_ONLY_UPDATE_DISABLED_REASON } from '../desktop-bridge';
import { SECURITY_PRESET_MEASURES, SECURITY_UI_CATEGORIES } from '../security';
import { I18nProvider, useI18n } from './I18nProvider';
import { enUS } from './locales/en-US';
import { viVN } from './locales/vi-VN';
import { SHORTCUT_REGISTRY } from '../shortcuts';
import { CUSTOM_VIEW_STARTER_TEMPLATES } from '../../features/databases/views/custom-view-bridge';
import { groupLabel } from '../../features/databases/views/group-label';
import { formatMessage, localizeNotice, translate, translateSource } from './translate';
import type { MessageKey, SupportedLocale, Translate } from './types';

const KEYS = Object.keys(enUS) as MessageKey[];

/** Param names a message reads, found by recording every lookup while it is formatted. */
function messageParams(message: string, locale: SupportedLocale): string[] {
  const names = new Set<string>();
  for (const count of [0, 1, 2]) {
    const recorder = new Proxy<Record<string, number>>(
      {},
      {
        get: (_target, name) => {
          names.add(String(name));
          return count;
        },
        getOwnPropertyDescriptor: () => ({ configurable: true, enumerable: true, value: count }),
      },
    );
    formatMessage(message, locale, recorder);
  }
  return [...names].sort();
}

describe('catalog parity', () => {
  it('has the same keys in en-US and vi-VN', () => {
    expect(KEYS.filter((key) => !(key in viVN))).toEqual([]);
    expect(Object.keys(viVN).filter((key) => !(key in enUS))).toEqual([]);
    expect(Object.keys(viVN)).toHaveLength(KEYS.length);
  });

  it('has no empty messages', () => {
    for (const catalog of [enUS, viVN]) {
      expect(
        Object.entries(catalog)
          .filter(([, message]) => !message.trim())
          .map(([key]) => key),
      ).toEqual([]);
    }
  });

  it('reads the same params in both locales', () => {
    expect(messageParams('{b} {a, plural, one {# {c}} other {#}}', 'en-US')).toEqual([
      'a',
      'b',
      'c',
    ]);
    const mismatched = KEYS.filter(
      (key) =>
        messageParams(enUS[key], 'en-US').join() !== messageParams(viVN[key], 'vi-VN').join(),
    );
    expect(mismatched).toEqual([]);
  });

  it('keeps leading and trailing spaces that join adjacent text', () => {
    const edges = (message: string) => [/^\s/.test(message), /\s$/.test(message)].join();
    expect(KEYS.filter((key) => edges(enUS[key]) !== edges(viVN[key]))).toEqual([]);
  });
});

describe('text defined outside the catalog', () => {
  it('matches the shared label maps it replaces', () => {
    const mirrors: ReadonlyArray<[string, Readonly<Record<string, string>>]> = [
      ['share.level', PERMISSION_LEVEL_LABELS],
      ['databases.calculation', CALCULATION_LABELS],
      ['databases.operator', FILTER_OPERATOR_LABELS],
      ['databases.propertyType', PROPERTY_TYPE_LABELS],
    ];
    for (const [prefix, labels] of mirrors) {
      for (const [id, label] of Object.entries(labels)) {
        expect(enUS[`${prefix}.${id}` as MessageKey]).toBe(label);
      }
    }
  });

  it('has catalog text for every slash command, template and deployment target', () => {
    const catalogText = new Set<string>(Object.values(enUS));
    const sources = [
      ...SLASH_MENU_COMMANDS.filter((c) => c.category !== 'Colors').flatMap((c) => [
        c.label,
        c.description,
      ]),
      ...SLASH_MENU_COMMANDS.map((c) => c.category),
      ...NOTION_COLOR_PALETTE.map((c) => c.label),
      ...CLIENT_SYSTEM_TEMPLATES.flatMap((tpl) => [tpl.name, tpl.description, ...tpl.highlights]),
      ...Object.values(DOCKER_VPS_PROVIDER_META).map((p) => p.recommendedPlan),
      ...Object.values(PAAS_PLATFORM_META).map((p) => p.summary),
    ];
    expect(sources.filter((text) => !catalogText.has(text))).toEqual([]);
  });

  it('finds slash commands by their Vietnamese label, with or without accents', () => {
    setEditorLocalization({ commandLabels: new Map([['quote', viVN['editor.quote']]]) });
    try {
      expect(filterSlashCommands('trích dẫn')[0]?.id).toBe('quote');
      expect(filterSlashCommands('trich')[0]?.id).toBe('quote');
      expect(filterSlashCommands('quote')[0]?.id).toBe('quote');
    } finally {
      setEditorLocalization();
    }
  });

  it('localizes every shared security string', () => {
    const sources = [
      LOCAL_ONLY_UPDATE_DISABLED_REASON,
      ...Object.values(SECURITY_CONTROL_DEFINITIONS).flatMap((d) => [d.label, d.description]),
      ...Object.values(SECURITY_PRESET_METADATA).map((preset) => preset.label),
      ...Object.values(SECURITY_PRESET_MEASURES).flatMap((p) => [
        p.dropdownLabel,
        p.tagline,
        p.recommendedFor,
        ...p.measures,
      ]),
      ...SECURITY_UI_CATEGORIES.flatMap((c) => [
        c.label,
        c.shortLabel,
        c.description,
        ...(c.hostManagedNote ? [c.hostManagedNote] : []),
      ]),
    ];
    expect(sources.filter((source) => translateSource('vi-VN', source) === source)).toEqual([]);
    expect(sources.filter((source) => translateSource('en-US', source) !== source)).toEqual([]);
  });

  it('prefers security wording for repeated words and leaves unknown text alone', () => {
    expect(translateSource('vi-VN', 'Medium')).toBe('Trung bình');
    expect(translateSource('vi-VN', 'Quarterly roadmap')).toBe('Quarterly roadmap');
  });

  it('localizes every shortcut and custom view template', () => {
    const sources = [
      ...SHORTCUT_REGISTRY.flatMap((s) => [s.label, s.description, s.category]),
      ...CUSTOM_VIEW_STARTER_TEMPLATES.map((template) => template.label),
    ];
    expect(sources.filter((source) => translateSource('vi-VN', source) === source)).toEqual([]);
    expect(sources.filter((source) => translateSource('en-US', source) !== source)).toEqual([]);
  });

  it('localizes text that already has its values filled in', () => {
    const bound = 'Server is bound strictly to loopback (127.0.0.1).';
    expect(translateSource('vi-VN', bound)).toBe(
      'Máy chủ chỉ lắng nghe trên địa chỉ loopback (127.0.0.1).',
    );
    expect(translateSource('en-US', bound)).toBe(bound);
    expect(translateSource('vi-VN', 'Exported "A {b} $1" as PDF')).toBe(
      'Đã xuất "A {b} $1" dưới dạng PDF',
    );
  });

  it('localizes the app text of a notice and keeps an unknown error detail', () => {
    expect(localizeNotice('vi-VN', 'Failed to move page: ECONNRESET')).toBe(
      'Không di chuyển được trang: ECONNRESET',
    );
    expect(localizeNotice('vi-VN', 'Roadmap: phase 2')).toBe('Roadmap: phase 2');
    expect(localizeNotice('en-US', 'Failed to move page: ECONNRESET')).toBe(
      'Failed to move page: ECONNRESET',
    );
  });

  it('localizes built-in group headers but not option names', () => {
    const t: Translate = (key, params) => translate('vi-VN', key, params);
    expect(groupLabel({ key: '__empty__', label: 'No Owner', value: null }, t)).toBe(
      'Không có Owner',
    );
    expect(groupLabel({ key: 'true', label: 'Checked', value: true }, t)).toBe('Đã đánh dấu');
    expect(groupLabel({ key: 'opt', label: 'Checked', value: 'opt' }, t)).toBe('Checked');
  });
});

describe('switching prefs.language', () => {
  let container: HTMLDivElement;
  let root: Root;
  let updatePreferences: (patch: Partial<UserPreferences>) => void;
  let currentT: Translate;

  function PreferencesControl() {
    updatePreferences = useUserPreferences().updatePreferences;
    currentT = useI18n().t;
    return null;
  }

  const setLanguage = (language: string) => act(async () => updatePreferences({ language }));

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(
          I18nProvider,
          null,
          createElement(PreferencesControl),
          createElement(MobileBottomNav, {
            activeView: 'inbox',
            onSelectHome: () => {},
            onOpenSearch: () => {},
            onSelectInbox: () => {},
            onCreatePage: () => {},
          }),
          createElement(InboxView, {
            notifications: [],
            onToggleRead: () => {},
            onToggleArchive: () => {},
            onMarkAllRead: () => {},
            onJumpToBlock: () => {},
          }),
        ),
      );
    });
  });

  afterEach(async () => {
    await setLanguage('en-US');
    await act(async () => root.unmount());
    container.remove();
  });

  it('keeps `t` stable when only date preferences change, so effects do not rerun', async () => {
    await setLanguage('en-US');
    const before = currentT;
    await act(async () => updatePreferences({ startOfWeek: 'monday', timezone: 'Asia/Tokyo' }));
    expect(currentT).toBe(before);
    await act(async () => updatePreferences({ startOfWeek: 'sunday', timezone: 'UTC' }));
    await setLanguage('vi-VN');
    expect(currentT).not.toBe(before);
  });

  it('updates <html lang> and the rendered labels, both ways', async () => {
    const nav = () => container.querySelector('nav')!;
    await setLanguage('en-US');
    expect(document.documentElement.lang).toBe('en-US');
    expect(nav().textContent).toContain('Home');
    expect(container.textContent).toContain('All caught up!');

    await setLanguage('vi-VN');
    expect(document.documentElement.lang).toBe('vi-VN');
    expect(nav().textContent).toContain('Trang chủ');
    expect(nav().getAttribute('aria-label')).toBe('Điều hướng nhanh trên di động');
    expect(container.textContent).toContain('Bạn đã xem hết!');
    expect(container.textContent).not.toContain('Inbox');

    await setLanguage('en-US');
    expect(document.documentElement.lang).toBe('en-US');
    expect(nav().textContent).toContain('Home');
  });
});
