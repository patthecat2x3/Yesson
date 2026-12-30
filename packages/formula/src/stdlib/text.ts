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

// ---------------------------------------------------------------------------
// Structural AST-based ReDoS Safety Validator (BUG-035)
// ---------------------------------------------------------------------------

const MAX_REGEX_GROUP_DEPTH = 16;
const MAX_REGEX_QUANTIFIER_COUNT = 64;
const MAX_REGEX_QUANTIFIER_BOUND = 1000;
const MAX_REGEX_AST_NODES = 512;

interface CharSetSummary {
  /** True if any non-ASCII or arbitrary character (`.`, `\S`, `\W`, negated class, etc.) can match. */
  wildcard: boolean;
  /** ASCII codepoints 0..127 that can match. */
  ascii: Set<number>;
}

function emptyCharSet(): CharSetSummary {
  return { wildcard: false, ascii: new Set<number>() };
}

function fullCharSet(): CharSetSummary {
  const s = new Set<number>();
  for (let i = 0; i < 128; i += 1) s.add(i);
  return { wildcard: true, ascii: s };
}

function unionCharSets(a: CharSetSummary, b: CharSetSummary): CharSetSummary {
  const out = new Set<number>(a.ascii);
  for (const ch of b.ascii) out.add(ch);
  return { wildcard: a.wildcard || b.wildcard, ascii: out };
}

function charSetsOverlap(a: CharSetSummary, b: CharSetSummary): boolean {
  if (a.wildcard && (b.wildcard || b.ascii.size > 0)) return true;
  if (b.wildcard && a.ascii.size > 0) return true;
  for (const ch of a.ascii) {
    if (b.ascii.has(ch)) return true;
  }
  return false;
}

function addAsciiRange(target: Set<number>, start: number, end: number): void {
  const lo = Math.max(0, Math.min(127, start));
  const hi = Math.max(0, Math.min(127, end));
  for (let c = lo; c <= hi; c += 1) target.add(c);
}

function charSetForEscape(ch: string): CharSetSummary {
  const s = new Set<number>();
  switch (ch) {
    case 'd':
      addAsciiRange(s, 48, 57);
      return { wildcard: false, ascii: s };
    case 'D': {
      for (let i = 0; i < 128; i += 1) {
        if (i < 48 || i > 57) s.add(i);
      }
      return { wildcard: true, ascii: s };
    }
    case 'w':
      addAsciiRange(s, 48, 57);
      addAsciiRange(s, 65, 90);
      addAsciiRange(s, 97, 122);
      s.add(95);
      return { wildcard: false, ascii: s };
    case 'W': {
      const w = charSetForEscape('w').ascii;
      for (let i = 0; i < 128; i += 1) {
        if (!w.has(i)) s.add(i);
      }
      return { wildcard: true, ascii: s };
    }
    case 's':
      s.add(9);
      s.add(10);
      s.add(11);
      s.add(12);
      s.add(13);
      s.add(32);
      return { wildcard: true, ascii: s };
    case 'S': {
      const ws = new Set([9, 10, 11, 12, 13, 32]);
      for (let i = 0; i < 128; i += 1) {
        if (!ws.has(i)) s.add(i);
      }
      return { wildcard: true, ascii: s };
    }
    case 't':
      s.add(9);
      return { wildcard: false, ascii: s };
    case 'n':
      s.add(10);
      return { wildcard: false, ascii: s };
    case 'r':
      s.add(13);
      return { wildcard: false, ascii: s };
    case 'f':
      s.add(12);
      return { wildcard: false, ascii: s };
    case 'v':
      s.add(11);
      return { wildcard: false, ascii: s };
    case 'p':
    case 'P':
      return fullCharSet();
    default: {
      const code = ch.charCodeAt(0);
      if (code < 128) {
        s.add(code);
        return { wildcard: false, ascii: s };
      }
      return { wildcard: true, ascii: s };
    }
  }
}

interface RegexAtomInfo {
  /** True if this node or any descendant contains a repetition quantifier (max > 1 or unbounded). */
  hasRepeatQuantifier: boolean;
  /** True if this node or any descendant contains any quantifier (`?`, `*`, `+`, `{m,n}` with variable length). */
  hasAnyQuantifier: boolean;
  /** True if this node itself is a variable-length repetition (`*`, `+`, `{m,}`, `{m,n}` with m !== n). */
  isVariableQuantified: boolean;
  /** True if this node can match the empty string. */
  canMatchEmpty: boolean;
  /** True if this node contains a lookaround assertion. */
  hasLookaround: boolean;
  /** Conservative first-character set that this node can consume. */
  firstChars: CharSetSummary;
  /** Conservative union of all characters this node can consume. */
  allChars: CharSetSummary;
}

function rejectUnsafeRegex(pattern: string, reason: string): never {
  throw new FormulaError(
    'EVAL_UNSAFE_REGEX',
    `Regex pattern "${pattern}" rejected due to catastrophic backtracking risk (${reason})`,
  );
}

/**
 * Full structural regex parser & ReDoS safety analyzer.
 * Rejects:
 * - Nested quantifiers at any group depth (`((a+)+)`, `(a{1,5}){1,5}`, `((?:[a-z]+)*)`)
 * - Backreferences (`\1`..`\9`, `\k<name>`)
 * - Quantified alternations with overlapping branches or nullable branches (`(a|aa)+`, `(\w|\d)+`, `(a|a)+`, `(.*|a)+`)
 * - Adjacent overlapping variable-length quantifiers (`a+a+`, `.*.*`, `\w+\d+`)
 * - Quantified lookarounds or lookarounds inside repeated groups
 * - Unboundedly large `{m,n}` bounds or excessive group nesting
 */
function assertSafeRegexAst(pattern: string): void {
  let pos = 0;
  let totalNodes = 0;
  let totalQuantifiers = 0;

  const bumpNode = () => {
    totalNodes += 1;
    if (totalNodes > MAX_REGEX_AST_NODES) {
      rejectUnsafeRegex(pattern, 'pattern complexity limit exceeded');
    }
  };

  const parseCharClass = (): CharSetSummary => {
    // caller consumed '['
    let negated = false;
    if (pos < pattern.length && pattern[pos] === '^') {
      negated = true;
      pos += 1;
    }
    const chars = new Set<number>();
    let hasWildcard = false;
    let first = true;
    let prevCode: number | null = null;

    while (pos < pattern.length) {
      const ch = pattern[pos]!;
      if (ch === ']' && !first) {
        pos += 1;
        break;
      }
      first = false;

      if (ch === '-' && prevCode !== null && pos + 1 < pattern.length && pattern[pos + 1] !== ']') {
        pos += 1;
        const endChar = readClassAtom();
        if (endChar.code !== null && prevCode <= endChar.code) {
          addAsciiRange(chars, prevCode, endChar.code);
        } else {
          hasWildcard = true;
        }
        prevCode = null;
        continue;
      }

      const atom = readClassAtom();
      if (atom.set) {
        for (const c of atom.set.ascii) chars.add(c);
        if (atom.set.wildcard) hasWildcard = true;
        prevCode = null;
      } else if (atom.code !== null) {
        if (atom.code < 128) chars.add(atom.code);
        else hasWildcard = true;
        prevCode = atom.code;
      }
    }

    if (negated) {
      const inv = new Set<number>();
      for (let i = 0; i < 128; i += 1) {
        if (!chars.has(i)) inv.add(i);
      }
      return { wildcard: true, ascii: inv };
    }
    return { wildcard: hasWildcard, ascii: chars };
  };

  const readClassAtom = (): { code: number | null; set?: CharSetSummary } => {
    const ch = pattern[pos]!;
    pos += 1;
    if (ch !== '\\' || pos >= pattern.length) {
      return { code: ch.charCodeAt(0) };
    }
    const esc = pattern[pos]!;
    pos += 1;
    if (esc === 'd' || esc === 'D' || esc === 'w' || esc === 'W' || esc === 's' || esc === 'S') {
      return { code: null, set: charSetForEscape(esc) };
    }
    if (esc === 'p' || esc === 'P') {
      if (pattern[pos] === '{') {
        const close = pattern.indexOf('}', pos);
        if (close !== -1) pos = close + 1;
      }
      return { code: null, set: fullCharSet() };
    }
    if (esc === 'x' && pos + 2 <= pattern.length) {
      const hex = pattern.slice(pos, pos + 2);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        pos += 2;
        return { code: Number.parseInt(hex, 16) };
      }
    }
    if (esc === 'u') {
      if (pattern[pos] === '{') {
        const close = pattern.indexOf('}', pos);
        if (close !== -1) {
          const hex = pattern.slice(pos + 1, close);
          pos = close + 1;
          const cp = Number.parseInt(hex, 16);
          return { code: Number.isFinite(cp) ? cp : null };
        }
      } else if (pos + 4 <= pattern.length) {
        const hex = pattern.slice(pos, pos + 4);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          pos += 4;
          return { code: Number.parseInt(hex, 16) };
        }
      }
    }
    const mapped = charSetForEscape(esc);
    if (mapped.ascii.size === 1 && !mapped.wildcard) {
      return { code: [...mapped.ascii][0]! };
    }
    return { code: esc.charCodeAt(0) };
  };

  const tryReadQuantifier = (): { min: number; max: number | null } | null => {
    if (pos >= pattern.length) return null;
    const ch = pattern[pos]!;
    let min: number;
    let max: number | null;
    if (ch === '*') {
      pos += 1;
      min = 0;
      max = null;
    } else if (ch === '+') {
      pos += 1;
      min = 1;
      max = null;
    } else if (ch === '?') {
      pos += 1;
      min = 0;
      max = 1;
    } else if (ch === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(pos));
      if (!m) return null;
      min = Number.parseInt(m[1]!, 10);
      if (m[2] === undefined) {
        max = min;
      } else if (m[2] === '') {
        max = null;
      } else {
        max = Number.parseInt(m[2], 10);
      }
      if (min > MAX_REGEX_QUANTIFIER_BOUND || (max !== null && max > MAX_REGEX_QUANTIFIER_BOUND)) {
        rejectUnsafeRegex(pattern, 'repetition bound exceeds safety limit');
      }
      pos += m[0].length;
    } else {
      return null;
    }
    // Optional lazy modifier
    if (pos < pattern.length && pattern[pos] === '?') {
      pos += 1;
    }
    totalQuantifiers += 1;
    if (totalQuantifiers > MAX_REGEX_QUANTIFIER_COUNT) {
      rejectUnsafeRegex(pattern, 'quantifier count exceeds safety limit');
    }
    return { min, max };
  };

  const parseAlternation = (
    depth: number,
  ): {
    info: RegexAtomInfo;
    branches: RegexAtomInfo[];
  } => {
    const branches: RegexAtomInfo[] = [parseSequence(depth)];
    while (pos < pattern.length && pattern[pos] === '|') {
      pos += 1;
      branches.push(parseSequence(depth));
    }
    if (branches.length === 1) {
      return { info: branches[0]!, branches };
    }
    let hasRepeatQuantifier = false;
    let hasAnyQuantifier = false;
    let canMatchEmpty = false;
    let hasLookaround = false;
    let firstChars = emptyCharSet();
    let allChars = emptyCharSet();
    for (const br of branches) {
      if (br.hasRepeatQuantifier) hasRepeatQuantifier = true;
      if (br.hasAnyQuantifier) hasAnyQuantifier = true;
      if (br.canMatchEmpty) canMatchEmpty = true;
      if (br.hasLookaround) hasLookaround = true;
      firstChars = unionCharSets(firstChars, br.firstChars);
      allChars = unionCharSets(allChars, br.allChars);
    }
    return {
      info: {
        hasRepeatQuantifier,
        hasAnyQuantifier,
        isVariableQuantified: false,
        canMatchEmpty,
        hasLookaround,
        firstChars,
        allChars,
      },
      branches,
    };
  };

  const parseSequence = (depth: number): RegexAtomInfo => {
    const atoms: RegexAtomInfo[] = [];

    while (pos < pattern.length) {
      const ch = pattern[pos]!;
      if (ch === ')' || ch === '|') break;

      bumpNode();
      let atomInfo: RegexAtomInfo;
      let groupBranches: RegexAtomInfo[] | null = null;

      if (ch === '(') {
        if (depth + 1 > MAX_REGEX_GROUP_DEPTH) {
          rejectUnsafeRegex(pattern, 'group nesting depth limit exceeded');
        }
        pos += 1;
        let isLookaround = false;
        if (pos < pattern.length && pattern[pos] === '?') {
          const rest = pattern.slice(pos);
          if (rest.startsWith('?:')) {
            pos += 2;
          } else if (
            rest.startsWith('?=') ||
            rest.startsWith('?!') ||
            rest.startsWith('?<=') ||
            rest.startsWith('?<!')
          ) {
            isLookaround = true;
            pos += rest.startsWith('?<') ? 3 : 2;
          } else if (rest.startsWith('?<')) {
            const nameEnd = pattern.indexOf('>', pos + 2);
            if (nameEnd !== -1) {
              pos = nameEnd + 1;
            } else {
              pos += 2;
            }
          }
        }
        const inner = parseAlternation(depth + 1);
        if (pos < pattern.length && pattern[pos] === ')') {
          pos += 1;
        }
        groupBranches = inner.branches;
        atomInfo = {
          ...inner.info,
          hasLookaround: inner.info.hasLookaround || isLookaround,
          canMatchEmpty: isLookaround ? true : inner.info.canMatchEmpty,
          firstChars: isLookaround ? emptyCharSet() : inner.info.firstChars,
          allChars: isLookaround ? emptyCharSet() : inner.info.allChars,
        };
      } else if (ch === '[') {
        pos += 1;
        const set = parseCharClass();
        atomInfo = {
          hasRepeatQuantifier: false,
          hasAnyQuantifier: false,
          isVariableQuantified: false,
          canMatchEmpty: false,
          hasLookaround: false,
          firstChars: set,
          allChars: set,
        };
      } else if (ch === '.') {
        pos += 1;
        const full = fullCharSet();
        atomInfo = {
          hasRepeatQuantifier: false,
          hasAnyQuantifier: false,
          isVariableQuantified: false,
          canMatchEmpty: false,
          hasLookaround: false,
          firstChars: full,
          allChars: full,
        };
      } else if (ch === '^' || ch === '$') {
        pos += 1;
        atomInfo = {
          hasRepeatQuantifier: false,
          hasAnyQuantifier: false,
          isVariableQuantified: false,
          canMatchEmpty: true,
          hasLookaround: false,
          firstChars: emptyCharSet(),
          allChars: emptyCharSet(),
        };
      } else if (ch === '\\') {
        pos += 1;
        if (pos < pattern.length) {
          const esc = pattern[pos]!;
          // Reject backreferences (\1..\9 and \k<name>) — NP-complete matching
          if (esc >= '1' && esc <= '9') {
            rejectUnsafeRegex(pattern, 'backreferences are not allowed');
          }
          if (esc === 'k' && pattern[pos + 1] === '<') {
            rejectUnsafeRegex(pattern, 'named backreferences are not allowed');
          }
          pos += 1;
          if (esc === 'b' || esc === 'B') {
            atomInfo = {
              hasRepeatQuantifier: false,
              hasAnyQuantifier: false,
              isVariableQuantified: false,
              canMatchEmpty: true,
              hasLookaround: false,
              firstChars: emptyCharSet(),
              allChars: emptyCharSet(),
            };
          } else {
            if ((esc === 'p' || esc === 'P') && pattern[pos] === '{') {
              const close = pattern.indexOf('}', pos);
              if (close !== -1) pos = close + 1;
            } else if (esc === 'x' && pos + 2 <= pattern.length) {
              pos += 2;
            } else if (esc === 'u') {
              if (pattern[pos] === '{') {
                const close = pattern.indexOf('}', pos);
                if (close !== -1) pos = close + 1;
              } else if (pos + 4 <= pattern.length) {
                pos += 4;
              }
            }
            const set = charSetForEscape(esc);
            atomInfo = {
              hasRepeatQuantifier: false,
              hasAnyQuantifier: false,
              isVariableQuantified: false,
              canMatchEmpty: false,
              hasLookaround: false,
              firstChars: set,
              allChars: set,
            };
          }
        } else {
          atomInfo = {
            hasRepeatQuantifier: false,
            hasAnyQuantifier: false,
            isVariableQuantified: false,
            canMatchEmpty: false,
            hasLookaround: false,
            firstChars: emptyCharSet(),
            allChars: emptyCharSet(),
          };
        }
      } else {
        pos += 1;
        const code = ch.charCodeAt(0);
        const set: CharSetSummary =
          code < 128
            ? { wildcard: false, ascii: new Set([code]) }
            : { wildcard: true, ascii: new Set() };
        atomInfo = {
          hasRepeatQuantifier: false,
          hasAnyQuantifier: false,
          isVariableQuantified: false,
          canMatchEmpty: false,
          hasLookaround: false,
          firstChars: set,
          allChars: set,
        };
      }

      const quant = tryReadQuantifier();
      if (quant) {
        const isRepeat = quant.max === null || quant.max > 1;
        const isVariable = quant.max === null || quant.min !== quant.max;

        // 1. Reject nested quantifiers (star height > 1), including {m,n} and nested capture groups
        if (isRepeat && atomInfo.hasAnyQuantifier) {
          rejectUnsafeRegex(pattern, 'nested quantifier detected');
        }
        if (atomInfo.hasRepeatQuantifier && isVariable) {
          rejectUnsafeRegex(pattern, 'nested quantifier detected');
        }
        // 2. Reject lookarounds inside or attached to quantifiers
        if (atomInfo.hasLookaround) {
          rejectUnsafeRegex(pattern, 'quantified lookaround detected');
        }
        // 3. Reject quantified nullable atoms (e.g., `(a?)*`, `(^)+`)
        if (isRepeat && atomInfo.canMatchEmpty) {
          rejectUnsafeRegex(pattern, 'quantifier over empty-matching expression');
        }
        // 4. Reject quantified alternations with overlapping branches (e.g., `(a|aa)+`, `(\w|\d)+`, `(a|a){1,5}`)
        if (isRepeat && groupBranches && groupBranches.length > 1) {
          for (let i = 0; i < groupBranches.length; i += 1) {
            for (let j = i + 1; j < groupBranches.length; j += 1) {
              if (
                charSetsOverlap(groupBranches[i]!.firstChars, groupBranches[j]!.firstChars) ||
                charSetsOverlap(groupBranches[i]!.allChars, groupBranches[j]!.allChars)
              ) {
                rejectUnsafeRegex(pattern, 'overlapping quantified alternation');
              }
            }
          }
        }

        atomInfo = {
          hasRepeatQuantifier: atomInfo.hasRepeatQuantifier || isRepeat,
          hasAnyQuantifier: true,
          isVariableQuantified: isVariable,
          canMatchEmpty: quant.min === 0 || atomInfo.canMatchEmpty,
          hasLookaround: atomInfo.hasLookaround,
          firstChars: atomInfo.firstChars,
          allChars: atomInfo.allChars,
        };
      }

      // 5. Reject adjacent overlapping variable-length quantifiers (e.g., `a+a+`, `.*.*`, `\w+\d+`)
      const prev = atoms[atoms.length - 1];
      if (
        prev &&
        prev.isVariableQuantified &&
        prev.hasRepeatQuantifier &&
        atomInfo.isVariableQuantified &&
        atomInfo.hasRepeatQuantifier &&
        charSetsOverlap(prev.allChars, atomInfo.allChars)
      ) {
        rejectUnsafeRegex(pattern, 'adjacent overlapping quantifiers');
      }

      atoms.push(atomInfo);
    }

    if (atoms.length === 0) {
      return {
        hasRepeatQuantifier: false,
        hasAnyQuantifier: false,
        isVariableQuantified: false,
        canMatchEmpty: true,
        hasLookaround: false,
        firstChars: emptyCharSet(),
        allChars: emptyCharSet(),
      };
    }

    let hasRepeatQuantifier = false;
    let hasAnyQuantifier = false;
    let canMatchEmpty = true;
    let hasLookaround = false;
    let firstChars = emptyCharSet();
    let allChars = emptyCharSet();
    let prefixNullable = true;

    for (const atom of atoms) {
      if (atom.hasRepeatQuantifier) hasRepeatQuantifier = true;
      if (atom.hasAnyQuantifier) hasAnyQuantifier = true;
      if (atom.hasLookaround) hasLookaround = true;
      if (prefixNullable) {
        firstChars = unionCharSets(firstChars, atom.firstChars);
      }
      if (!atom.canMatchEmpty) {
        prefixNullable = false;
        canMatchEmpty = false;
      }
      allChars = unionCharSets(allChars, atom.allChars);
    }

    return {
      hasRepeatQuantifier,
      hasAnyQuantifier,
      isVariableQuantified: false,
      canMatchEmpty,
      hasLookaround,
      firstChars,
      allChars,
    };
  };

  parseAlternation(0);
}

export function compileSafeRegex(pattern: string, flags: string, limits: EvaluationLimits): RegExp {
  if (pattern.length > limits.maxRegexLength) {
    throw new FormulaError(
      'EVAL_REGEX_TOO_LONG',
      `Regex pattern length ${pattern.length} exceeds limit of ${limits.maxRegexLength}`,
    );
  }
  assertSafeRegexAst(pattern);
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
  const end =
    endVal !== undefined && endVal !== null ? Math.trunc(toNumeric(endVal) ?? 0) : undefined;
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
