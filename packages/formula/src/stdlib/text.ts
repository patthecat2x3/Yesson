import {
  type EvaluationLimits,
  FormulaError,
  type FormulaRichText,
  type FormulaValue,
  type RichTextSegment,
  type RichTextStyle,
  formatFormulaValue,
  formulaValuesEqual,
  isListValue,
  isRichTextValue,
  richTextToPlainText,
} from '../types.js';
import { toNumeric } from './math.js';

const VALID_TEXT_COLORS = new Set([
  'default',
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
]);

const VALID_BG_COLORS = new Set([
  'default_background',
  'gray_background',
  'brown_background',
  'orange_background',
  'yellow_background',
  'green_background',
  'blue_background',
  'purple_background',
  'pink_background',
  'red_background',
]);

/**
 * Heuristic ReDoS guard: rejects nested quantifiers like `(a+)+`, `(a*)*`, `(a+)*`, `(a|aa)+`.
 */
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)[+*?]|\([^)]*\|[^)]*\)[+*]{1,}/;

export function compileSafeRegex(
  pattern: string,
  flags: string,
  limits: EvaluationLimits,
): RegExp {
  if (pattern.length > limits.maxRegexLength) {
    throw new FormulaError(
      'EVAL_REGEX_TOO_LONG',
      `Regex pattern length ${pattern.length} exceeds limit of ${limits.maxRegexLength}`,
    );
  }
  if (NESTED_QUANTIFIER_RE.test(pattern)) {
    throw new FormulaError(
      'EVAL_UNSAFE_REGEX',
      `Regex pattern "${pattern}" rejected due to catastrophic backtracking risk`,
    );
  }
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new FormulaError(
      'EVAL_INVALID_REGEX',
      `Invalid regular expression "${pattern}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function assertStringLength(str: string, limits: EvaluationLimits): string {
  if (str.length > limits.maxStringLength) {
    throw new FormulaError(
      'EVAL_STRING_LIMIT',
      `String length ${str.length} exceeds limit of ${limits.maxStringLength}`,
    );
  }
  return str;
}

function toStringArg(val: FormulaValue): string {
  if (val === null) return '';
  if (typeof val === 'string') return val;
  if (isRichTextValue(val)) return richTextToPlainText(val);
  return formatFormulaValue(val);
}

function toRichSegments(val: FormulaValue): RichTextSegment[] {
  if (val === null) return [];
  if (isRichTextValue(val)) {
    return val.segments.map((s) => ({ text: s.text, style: { ...s.style } }));
  }
  const text = toStringArg(val);
  if (text.length === 0) return [];
  return [{ text, style: {} }];
}

function stylesEqual(a: Readonly<RichTextStyle>, b: Readonly<RichTextStyle>): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikethrough === b.strikethrough &&
    a.code === b.code &&
    a.color === b.color &&
    a.background === b.background &&
    a.url === b.url
  );
}

function mergeAdjacentSegments(segments: RichTextSegment[]): RichTextSegment[] {
  const out: RichTextSegment[] = [];
  for (const seg of segments) {
    if (seg.text.length === 0) continue;
    const prev = out[out.length - 1];
    if (prev && stylesEqual(prev.style, seg.style)) {
      out[out.length - 1] = { text: prev.text + seg.text, style: prev.style };
    } else {
      out.push(seg);
    }
  }
  return out;
}

export function fnConcat(args: readonly FormulaValue[], limits: EvaluationLimits): FormulaValue {
  if (args.length === 0) return '';
  // Polymorphic: if first arg is a list, concatenate lists
  if (isListValue(args[0]!)) {
    const out: FormulaValue[] = [];
    for (const arg of args) {
      if (isListValue(arg)) {
        for (const item of arg) {
          out.push(item);
          if (out.length > limits.maxListLength) {
            throw new FormulaError(
              'EVAL_LIST_LIMIT',
              `List length exceeds maximum allowed limit of ${limits.maxListLength}`,
            );
          }
        }
      } else if (arg !== null) {
        out.push(arg);
      }
    }
    return out;
  }

  // Rich text concatenation if any argument is rich_text
  const hasRich = args.some((a) => isRichTextValue(a));
  if (hasRich) {
    const segments: RichTextSegment[] = [];
    let totalLen = 0;
    for (const arg of args) {
      for (const seg of toRichSegments(arg)) {
        totalLen += seg.text.length;
        if (totalLen > limits.maxStringLength) {
          throw new FormulaError(
            'EVAL_STRING_LIMIT',
            `Concatenated string length exceeds limit of ${limits.maxStringLength}`,
          );
        }
        segments.push(seg);
      }
    }
    return { kind: 'rich_text', segments: mergeAdjacentSegments(segments) };
  }

  let out = '';
  for (const arg of args) {
    out += toStringArg(arg);
    if (out.length > limits.maxStringLength) {
      throw new FormulaError(
        'EVAL_STRING_LIMIT',
        `Concatenated string length exceeds limit of ${limits.maxStringLength}`,
      );
    }
  }
  return out;
}

export function fnContains(haystack: FormulaValue, needle: FormulaValue): FormulaValue {
  if (haystack === null) return false;
  if (isListValue(haystack)) {
    return haystack.some((item) => formulaValuesEqual(item, needle));
  }
  const s = toStringArg(haystack);
  const sub = toStringArg(needle);
  return s.includes(sub);
}

export function fnLength(val: FormulaValue): FormulaValue {
  if (val === null) return 0;
  if (isListValue(val)) return val.length;
  return toStringArg(val).length;
}

export function fnLower(val: FormulaValue): FormulaValue {
  if (val === null) return '';
  return toStringArg(val).toLowerCase();
}

export function fnUpper(val: FormulaValue): FormulaValue {
  if (val === null) return '';
  return toStringArg(val).toUpperCase();
}

export function fnReplace(
  input: FormulaValue,
  pattern: FormulaValue,
  replacement: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return '';
  const str = toStringArg(input);
  const pat = toStringArg(pattern);
  const rep = toStringArg(replacement);
  const re = compileSafeRegex(pat, '', limits);
  return assertStringLength(str.replace(re, rep), limits);
}

export function fnReplaceAll(
  input: FormulaValue,
  pattern: FormulaValue,
  replacement: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return '';
  const str = toStringArg(input);
  const pat = toStringArg(pattern);
  const rep = toStringArg(replacement);
  const re = compileSafeRegex(pat, 'g', limits);
  return assertStringLength(str.replace(re, rep), limits);
}

export function fnTest(
  input: FormulaValue,
  pattern: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return false;
  const str = toStringArg(input);
  const pat = toStringArg(pattern);
  const re = compileSafeRegex(pat, '', limits);
  return re.test(str);
}

export function fnMatch(
  input: FormulaValue,
  pattern: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return [];
  const str = toStringArg(input);
  const pat = toStringArg(pattern);
  const re = compileSafeRegex(pat, 'g', limits);
  const matches = str.match(re);
  if (!matches) return [];
  if (matches.length > limits.maxListLength) {
    throw new FormulaError(
      'EVAL_LIST_LIMIT',
      `Match result length ${matches.length} exceeds limit of ${limits.maxListLength}`,
    );
  }
  return [...matches];
}

export function fnSplit(
  input: FormulaValue,
  separator: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return [];
  const str = toStringArg(input);
  const sep = toStringArg(separator);
  const parts = str.split(sep);
  if (parts.length > limits.maxListLength) {
    throw new FormulaError(
      'EVAL_LIST_LIMIT',
      `Split result length ${parts.length} exceeds limit of ${limits.maxListLength}`,
    );
  }
  return parts;
}

export function fnSlice(
  input: FormulaValue,
  startVal: FormulaValue,
  endVal: FormulaValue | undefined,
): FormulaValue {
  if (input === null) return '';
  const start = Math.trunc(toNumeric(startVal) ?? 0);
  const end = endVal !== undefined && endVal !== null ? Math.trunc(toNumeric(endVal) ?? 0) : undefined;
  if (isListValue(input)) {
    return end === undefined ? input.slice(start) : input.slice(start, end);
  }
  const str = toStringArg(input);
  return end === undefined ? str.slice(start) : str.slice(start, end);
}

export function fnSubstring(
  input: FormulaValue,
  startVal: FormulaValue,
  endVal: FormulaValue | undefined,
): FormulaValue {
  if (input === null) return '';
  const str = toStringArg(input);
  const start = Math.trunc(toNumeric(startVal) ?? 0);
  if (endVal === undefined || endVal === null) {
    return str.substring(start);
  }
  const end = Math.trunc(toNumeric(endVal) ?? 0);
  return str.substring(start, end);
}

export function fnTrim(input: FormulaValue): FormulaValue {
  if (input === null) return '';
  return toStringArg(input).trim();
}

export function fnRepeat(
  input: FormulaValue,
  countVal: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  if (input === null) return '';
  const str = toStringArg(input);
  const count = Math.max(0, Math.trunc(toNumeric(countVal) ?? 0));
  if (str.length * count > limits.maxStringLength) {
    throw new FormulaError(
      'EVAL_STRING_LIMIT',
      `repeat() output length ${str.length * count} exceeds limit of ${limits.maxStringLength}`,
    );
  }
  return str.repeat(count);
}

export function fnPadStart(
  input: FormulaValue,
  targetLengthVal: FormulaValue,
  padVal: FormulaValue | undefined,
  limits: EvaluationLimits,
): FormulaValue {
  const str = toStringArg(input);
  const targetLen = Math.max(0, Math.trunc(toNumeric(targetLengthVal) ?? 0));
  if (targetLen > limits.maxStringLength) {
    throw new FormulaError(
      'EVAL_STRING_LIMIT',
      `padStart() target length ${targetLen} exceeds limit of ${limits.maxStringLength}`,
    );
  }
  const pad = padVal !== undefined && padVal !== null ? toStringArg(padVal) : ' ';
  return str.padStart(targetLen, pad);
}

export function fnPadEnd(
  input: FormulaValue,
  targetLengthVal: FormulaValue,
  padVal: FormulaValue | undefined,
  limits: EvaluationLimits,
): FormulaValue {
  const str = toStringArg(input);
  const targetLen = Math.max(0, Math.trunc(toNumeric(targetLengthVal) ?? 0));
  if (targetLen > limits.maxStringLength) {
    throw new FormulaError(
      'EVAL_STRING_LIMIT',
      `padEnd() target length ${targetLen} exceeds limit of ${limits.maxStringLength}`,
    );
  }
  const pad = padVal !== undefined && padVal !== null ? toStringArg(padVal) : ' ';
  return str.padEnd(targetLen, pad);
}

export function fnFormat(val: FormulaValue): FormulaValue {
  return formatFormulaValue(val);
}

function applyStyleToken(style: RichTextStyle, token: string): void {
  const t = token.trim().toLowerCase();
  switch (t) {
    case 'b':
    case 'bold':
      style.bold = true;
      break;
    case 'i':
    case 'italic':
      style.italic = true;
      break;
    case 'u':
    case 'underline':
      style.underline = true;
      break;
    case 's':
    case 'strikethrough':
      style.strikethrough = true;
      break;
    case 'c':
    case 'code':
      style.code = true;
      break;
    default:
      if (VALID_TEXT_COLORS.has(t)) {
        style.color = t;
      } else if (VALID_BG_COLORS.has(t)) {
        style.background = t;
      }
      break;
  }
}

function removeStyleToken(style: RichTextStyle, token: string): void {
  const t = token.trim().toLowerCase();
  switch (t) {
    case 'b':
    case 'bold':
      delete style.bold;
      break;
    case 'i':
    case 'italic':
      delete style.italic;
      break;
    case 'u':
    case 'underline':
      delete style.underline;
      break;
    case 's':
    case 'strikethrough':
      delete style.strikethrough;
      break;
    case 'c':
    case 'code':
      delete style.code;
      break;
    case 'color':
      delete style.color;
      break;
    case 'background':
      delete style.background;
      break;
    default:
      if (VALID_TEXT_COLORS.has(t) && style.color === t) {
        delete style.color;
      } else if (VALID_BG_COLORS.has(t) && style.background === t) {
        delete style.background;
      }
      break;
  }
}

export function fnStyle(args: readonly FormulaValue[]): FormulaRichText {
  const baseSegments = toRichSegments(args[0] ?? '');
  const styleTokens: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const tok = toStringArg(args[i]!);
    if (tok) styleTokens.push(tok);
  }
  const styled: RichTextSegment[] = baseSegments.map((seg) => {
    const nextStyle: RichTextStyle = { ...seg.style };
    for (const tok of styleTokens) {
      applyStyleToken(nextStyle, tok);
    }
    return { text: seg.text, style: nextStyle };
  });
  return { kind: 'rich_text', segments: mergeAdjacentSegments(styled) };
}

export function fnUnstyle(args: readonly FormulaValue[]): FormulaValue {
  const input = args[0] ?? '';
  if (args.length <= 1) {
    return toStringArg(input);
  }
  const baseSegments = toRichSegments(input);
  const tokens: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const tok = toStringArg(args[i]!);
    if (tok) tokens.push(tok);
  }
  const updated: RichTextSegment[] = baseSegments.map((seg) => {
    const nextStyle: RichTextStyle = { ...seg.style };
    for (const tok of tokens) {
      removeStyleToken(nextStyle, tok);
    }
    return { text: seg.text, style: nextStyle };
  });
  return { kind: 'rich_text', segments: mergeAdjacentSegments(updated) };
}

export function fnLink(labelVal: FormulaValue, urlVal: FormulaValue): FormulaRichText {
  const url = toStringArg(urlVal);
  const baseSegments = toRichSegments(labelVal);
  const linked: RichTextSegment[] = baseSegments.map((seg) => ({
    text: seg.text,
    style: { ...seg.style, url },
  }));
  return { kind: 'rich_text', segments: mergeAdjacentSegments(linked) };
}
