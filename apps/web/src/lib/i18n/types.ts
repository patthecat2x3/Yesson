import type { StartOfWeek } from '../../types/workspace';
import type { enUS } from './locales/en-US';

export const SUPPORTED_LOCALES = [
  'en-US',
  'en-GB',
  'vi-VN',
  'ja-JP',
  'de-DE',
  'fr-FR',
  'es-ES',
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = SUPPORTED_LOCALES[0];

/** Every translatable message key. `en-US.ts` is the source of truth. */
export type MessageKey = keyof typeof enUS;

export type MessageCatalog = Readonly<Record<MessageKey, string>>;

export type MessageParams = Readonly<Record<string, string | number>>;

export type Translate = (key: MessageKey, params?: MessageParams) => string;

/** The user preferences every date, time, and number formatter depends on. */
export interface FormatPreferences {
  readonly locale: SupportedLocale;
  /** IANA time zone name, or `'local'` for the browser's own time zone. */
  readonly timezone: string;
}

export const DEFAULT_FORMAT_PREFERENCES: FormatPreferences = {
  locale: DEFAULT_LOCALE,
  timezone: 'local',
};

export const DEFAULT_START_OF_WEEK: StartOfWeek = 'monday';

export type { StartOfWeek };
