import {
  DEFAULT_LOCALE,
  type MessageCatalog,
  type MessageKey,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from '../types';
import { enUS } from './en-US';
import { viVN } from './vi-VN';

/** Locales without a catalog still format dates and numbers natively and read messages by fallback. */
export const MESSAGE_CATALOGS: Readonly<Partial<Record<SupportedLocale, MessageCatalog>>> = {
  [DEFAULT_LOCALE]: enUS,
  'vi-VN': viVN,
};

function baseLanguage(tag: string): string {
  return tag.toLowerCase().split(/[-_]/)[0] ?? '';
}

function matchLocale(
  language: string,
  candidates: readonly SupportedLocale[],
): SupportedLocale | undefined {
  const normalized = language.trim().replace(/_/g, '-').toLowerCase();
  return (
    candidates.find((locale) => locale.toLowerCase() === normalized) ??
    candidates.find((locale) => baseLanguage(locale) === baseLanguage(normalized))
  );
}

/** Resolves any language tag to a supported locale: exact -> base language -> default. */
export function resolveLocale(language: string | null | undefined): SupportedLocale {
  return matchLocale(language ?? '', SUPPORTED_LOCALES) ?? DEFAULT_LOCALE;
}

const CATALOG_LOCALES = SUPPORTED_LOCALES.filter((locale) => MESSAGE_CATALOGS[locale]);

/** Finds a message and the locale it was written in: exact -> base language -> default. */
export function lookupMessage(
  locale: SupportedLocale,
  key: MessageKey,
): { message: string; messageLocale: SupportedLocale } {
  const messageLocale = matchLocale(locale, CATALOG_LOCALES) ?? DEFAULT_LOCALE;
  const message = MESSAGE_CATALOGS[messageLocale]?.[key];
  return message
    ? { message, messageLocale }
    : { message: enUS[key], messageLocale: DEFAULT_LOCALE };
}
