import { type SearchSort, SearchSortSchema } from '@yesson/contracts';
import { HttpError } from '../blocks/errors.js';

export const HEADLINE_START_SENTINEL = '[[[YMARK_S]]]';
export const HEADLINE_END_SENTINEL = '[[[YMARK_E]]]';

const CJK_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const UNICODE_WORD_RE = /[\p{L}\p{N}]+/gu;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL_SCORE_RE = /^-?\d+(?:\.\d{1,6})?$/;

export interface ParsedSearchQuery {
  raw: string;
  trimmed: string;
  hasQuery: boolean;
  hasPositiveQuery: boolean;
  hasExclusions: boolean;
  hasQuotes: boolean;
  hasOr: boolean;
  positiveTerms: string[];
  positivePhrases: string[];
  excludedTerms: string[];
  excludedPhrases: string[];
  /**
   * Positive-only query formatted for `websearch_to_tsquery` (preserving quoted phrases and `OR`).
   * Excluded `-term` / `-"phrase"` clauses are separated so negation is enforced page-wide across
   * BOTH title and all body blocks rather than per-field.
   */
  positiveWebsearch: string;
  /**
   * OR-joined excluded terms/phrases formatted for `websearch_to_tsquery` to reject any page
   * containing an excluded term/phrase in either its title or any body block.
   */
  excludeWebsearch: string;
  /**
   * Safe prefix-enhanced `'simple'` tsquery (e.g. `postgr:*` or `東京:*`) built strictly from
   * sanitized Unicode lexemes when the query is a plain unquoted, non-OR query.
   */
  prefixSimpleTsQuery: string | null;
  /**
   * Sanitized individual positive lexemes for Tier-2 cross-field (title + body) GIN intersection.
   */
  crossFieldSimpleTokens: string[];
  /**
   * Diacritic-folded lowercase positive query string used for exact/prefix title boost and `pg_trgm`.
   */
  normalizedPositiveText: string;
  /**
   * True when the query contains CJK characters or short (<3 char) positive tokens that benefit
   * from substring matching in fallback mode.
   */
  hasCjkOrShortToken: boolean;
}

export function foldDiacriticsLower(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function extractSafeLexemes(input: string): string[] {
  const folded = foldDiacriticsLower(input);
  return folded.match(UNICODE_WORD_RE) ?? [];
}

function quoteForWebsearch(phrase: string): string {
  const cleaned = phrase.replace(/"/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? `"${cleaned}"` : '';
}

/**
 * Parses a user search query into structured positive/negative terms, quoted phrases,
 * `OR` clauses, safe GIN prefix tsquery, and normalized trigram text.
 *
 * Guarantees zero syntax errors on arbitrary or adversarial input (SQLi payloads,
 * unbalanced quotes, punctuation-only strings, CJK, Vietnamese/Latin diacritics).
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      raw,
      trimmed: '',
      hasQuery: false,
      hasPositiveQuery: false,
      hasExclusions: false,
      hasQuotes: false,
      hasOr: false,
      positiveTerms: [],
      positivePhrases: [],
      excludedTerms: [],
      excludedPhrases: [],
      positiveWebsearch: '',
      excludeWebsearch: '',
      prefixSimpleTsQuery: null,
      crossFieldSimpleTokens: [],
      normalizedPositiveText: '',
      hasCjkOrShortToken: false,
    };
  }

  const positiveParts: string[] = [];
  const positiveTerms: string[] = [];
  const positivePhrases: string[] = [];
  const excludedTerms: string[] = [];
  const excludedPhrases: string[] = [];
  let hasQuotes = false;
  let hasOr = false;

  // Tokenize: optional leading `-` + either `"quoted phrase"` or non-whitespace token
  const tokenRe = /(-?)"([^"]*)"|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(trimmed)) !== null) {
    if (match[2] !== undefined) {
      const isNegated = match[1] === '-';
      const phrase = match[2].trim();
      if (!phrase) continue;
      if (isNegated) {
        excludedPhrases.push(phrase);
      } else {
        hasQuotes = true;
        positivePhrases.push(phrase);
        const quoted = quoteForWebsearch(phrase);
        if (quoted) positiveParts.push(quoted);
      }
      continue;
    }

    const token = match[3] ?? '';
    if (!token) continue;

    if (token === 'OR') {
      if (positiveParts.length > 0 && positiveParts[positiveParts.length - 1] !== 'OR') {
        hasOr = true;
        positiveParts.push('OR');
      }
      continue;
    }

    if (token.startsWith('-') && token.length > 1) {
      const body = token.slice(1).trim();
      const lexemes = extractSafeLexemes(body);
      if (lexemes.length > 0) {
        excludedTerms.push(body);
        continue;
      }
    }

    // Strip any stray lone quotes from unbalanced input
    const cleaned = token.replace(/"/g, '').trim();
    if (!cleaned) continue;
    positiveTerms.push(cleaned);
    positiveParts.push(cleaned);
  }

  // Drop trailing dangling OR
  while (positiveParts.length > 0 && positiveParts[positiveParts.length - 1] === 'OR') {
    positiveParts.pop();
  }
  if (!positiveParts.includes('OR')) {
    hasOr = false;
  }

  const positiveWebsearch = positiveParts.join(' ').trim();

  const excludeParts: string[] = [];
  for (const term of excludedTerms) {
    const lexemes = extractSafeLexemes(term);
    if (lexemes.length === 1) {
      excludeParts.push(lexemes[0]!);
    } else if (lexemes.length > 1) {
      excludeParts.push(`"${lexemes.join(' ')}"`);
    }
  }
  for (const phrase of excludedPhrases) {
    const quoted = quoteForWebsearch(phrase);
    if (quoted) excludeParts.push(quoted);
  }
  const excludeWebsearch = excludeParts.join(' OR ').trim();

  const positiveTextForNorm = [...positivePhrases, ...positiveTerms].join(' ').trim();
  const normalizedPositiveText = foldDiacriticsLower(positiveTextForNorm)
    .replace(/\s+/g, ' ')
    .trim();

  // Extract safe positive lexemes for prefix & cross-field FTS
  const rawPositiveLexemes: string[] = [];
  for (const term of positiveTerms) {
    for (const lex of extractSafeLexemes(term)) {
      if (!rawPositiveLexemes.includes(lex)) {
        rawPositiveLexemes.push(lex);
      }
    }
  }

  // Build safe prefix `'simple'` tsquery ONLY for unquoted, non-OR queries with <= 6 lexemes.
  // Prefix wildcard `:*` is enabled for tokens >= 3 chars or CJK tokens >= 2 chars so
  // GIN index scans remain sharp at 1M rows while still supporting prefix & CJK search.
  let prefixSimpleTsQuery: string | null = null;
  if (!hasQuotes && !hasOr && rawPositiveLexemes.length > 0 && rawPositiveLexemes.length <= 6) {
    let anyPrefixAdded = false;
    const prefixPieces = rawPositiveLexemes.map((lex) => {
      const isCjk = CJK_SCRIPT_RE.test(lex);
      if ((isCjk && lex.length >= 2) || (!isCjk && lex.length >= 3)) {
        anyPrefixAdded = true;
        return `${lex}:*`;
      }
      return lex;
    });
    if (anyPrefixAdded) {
      prefixSimpleTsQuery = prefixPieces.join(' & ');
    }
  }

  const crossFieldSimpleTokens =
    !hasQuotes && !hasOr && rawPositiveLexemes.length >= 2 && rawPositiveLexemes.length <= 5
      ? rawPositiveLexemes
      : [];

  const hasCjkOrShortToken =
    CJK_SCRIPT_RE.test(normalizedPositiveText) ||
    (normalizedPositiveText.length > 0 && normalizedPositiveText.length < 3);

  return {
    raw,
    trimmed,
    hasQuery: positiveWebsearch.length > 0 || excludeWebsearch.length > 0,
    hasPositiveQuery: positiveWebsearch.length > 0,
    hasExclusions: excludeWebsearch.length > 0,
    hasQuotes,
    hasOr,
    positiveTerms,
    positivePhrases,
    excludedTerms,
    excludedPhrases,
    positiveWebsearch,
    excludeWebsearch,
    prefixSimpleTsQuery,
    crossFieldSimpleTokens,
    normalizedPositiveText,
    hasCjkOrShortToken,
  };
}

// ---------------------------------------------------------------------------
// Keyset Search Cursor Codec (Zero Float / Microsecond Drift)
// ---------------------------------------------------------------------------

export interface DecodedSearchCursor {
  v: 1;
  sort: SearchSort;
  score: string;
  ts: string;
  page_id: string;
}

export function encodeSearchCursor(cursor: DecodedSearchCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeSearchCursor(raw: string, expectedSort: SearchSort): DecodedSearchCursor {
  let parsed: unknown;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    throw new HttpError(400, 'validation_error', 'Invalid search_cursor encoding');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new HttpError(400, 'validation_error', 'Invalid search_cursor payload');
  }

  const rec = parsed as Record<string, unknown>;
  const sortResult = SearchSortSchema.safeParse(rec['sort']);
  if (
    rec['v'] !== 1 ||
    !sortResult.success ||
    typeof rec['score'] !== 'string' ||
    !DECIMAL_SCORE_RE.test(rec['score']) ||
    typeof rec['ts'] !== 'string' ||
    Number.isNaN(Date.parse(rec['ts'])) ||
    typeof rec['page_id'] !== 'string' ||
    !UUID_RE.test(rec['page_id'])
  ) {
    throw new HttpError(400, 'validation_error', 'Malformed search_cursor fields');
  }

  if (sortResult.data !== expectedSort) {
    throw new HttpError(
      400,
      'validation_error',
      `search_cursor sort "${sortResult.data}" does not match requested sort "${expectedSort}"`,
    );
  }

  return {
    v: 1,
    sort: sortResult.data,
    score: rec['score'],
    ts: rec['ts'],
    page_id: rec['page_id'],
  };
}

// ---------------------------------------------------------------------------
// XSS-Safe ts_headline() Formatting
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MATCHED_SENTINEL_RE = /\[\[\[YMARK_S\]\]\]([\s\S]*?)\[\[\[YMARK_E\]\]\]/g;

/**
 * Converts Postgres `ts_headline()` output wrapped with sentinel tokens into:
 * - `plain`: clean human-readable snippet with sentinels removed
 * - `html`: strictly HTML-escaped snippet containing ONLY `<mark>...</mark>` highlight tags
 */
export function formatHeadlineSnippet(raw: string): { plain: string; html: string } {
  if (!raw) {
    return { plain: '', html: '' };
  }

  const plain = raw
    .replaceAll(HEADLINE_START_SENTINEL, '')
    .replaceAll(HEADLINE_END_SENTINEL, '')
    .replace(/\s+/g, ' ')
    .trim();

  const escaped = escapeHtml(raw);
  const html = escaped
    .replace(MATCHED_SENTINEL_RE, '<mark>$1</mark>')
    .replaceAll(HEADLINE_START_SENTINEL, '')
    .replaceAll(HEADLINE_END_SENTINEL, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { plain, html };
}
