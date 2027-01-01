import { lookupMessage } from './locales';
import { enUS } from './locales/en-US';
import {
  DEFAULT_LOCALE,
  type MessageKey,
  type MessageParams,
  type SupportedLocale,
  type Translate,
} from './types';

const pluralRulesCache = new Map<string, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

function selectPlural(locale: string, count: number): Intl.LDMLPluralRule {
  let rules = pluralRulesCache.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, rules);
  }
  return rules.select(count);
}

function formatCount(locale: string, value: number): string {
  let format = numberFormatCache.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(locale);
    numberFormatCache.set(locale, format);
  }
  return format.format(value);
}

/** Index of the `}` closing the `{` at `open`, or -1 when unbalanced. */
function findClosingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Parses `=0 {none} one {# item} other {# items}` into selector -> message. */
function parsePluralBranches(text: string): Map<string, string> {
  const branches = new Map<string, string>();
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf('{', cursor);
    if (open === -1) break;
    const close = findClosingBrace(text, open);
    if (close === -1) break;
    branches.set(text.slice(cursor, open).trim(), text.slice(open + 1, close));
    cursor = close + 1;
  }
  return branches;
}

/**
 * Formats an ICU-style message. Supports `{param}` and
 * `{count, plural, =0 {…} one {# item} other {# items}}`.
 * Placeholders with no matching param are left as written.
 */
export function formatMessage(
  message: string,
  locale: SupportedLocale,
  params: MessageParams = {},
): string {
  let output = '';
  let cursor = 0;
  while (cursor < message.length) {
    const open = message.indexOf('{', cursor);
    const close = open === -1 ? -1 : findClosingBrace(message, open);
    if (close === -1) break;
    output += message.slice(cursor, open);
    cursor = close + 1;

    const body = message.slice(open + 1, close);
    const placeholder = message.slice(open, close + 1);
    const plural = /^\s*(\w+)\s*,\s*plural\s*,/.exec(body);
    const name = plural?.[1] ?? body.trim();
    const value = Object.hasOwn(params, name) ? params[name] : undefined;

    if (value === undefined) {
      output += placeholder;
    } else if (plural) {
      const count = Number(value);
      const branches = parsePluralBranches(body.slice(plural[0].length));
      const branch =
        branches.get(`=${count}`) ??
        branches.get(selectPlural(locale, count)) ??
        branches.get('other') ??
        '';
      output += formatMessage(branch.replace(/#/g, formatCount(locale, count)), locale, params);
    } else {
      output += typeof value === 'number' ? formatCount(locale, value) : value;
    }
  }
  return output + message.slice(cursor);
}

export function translate(
  locale: SupportedLocale,
  key: MessageKey,
  params?: MessageParams,
): string {
  const { message, messageLocale } = lookupMessage(locale, key);
  return formatMessage(message, messageLocale, params);
}

/** Default-locale translator for builders that can run outside React. */
export const translateDefault: Translate = (key, params) => translate(DEFAULT_LOCALE, key, params);

let keyBySource: Map<string, MessageKey> | null = null;

/**
 * Localizes fixed English text that is defined outside the catalog (shared contracts, server
 * payloads). Text with no catalog entry, such as user content, is returned as is.
 */
export function translateSource(locale: SupportedLocale, source: string): string {
  if (!keyBySource) {
    keyBySource = new Map();
    // Shared contract text is security copy, so `security.*` wins when words repeat ("Medium").
    const entries = Object.entries(enUS).sort(
      ([a], [b]) => Number(b.startsWith('security.')) - Number(a.startsWith('security.')),
    );
    for (const [key, message] of entries) {
      if (!keyBySource.has(message)) keyBySource.set(message, key as MessageKey);
    }
  }
  const key = keyBySource.get(source);
  return key ? translate(locale, key) : source;
}
