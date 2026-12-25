import { describe, expect, it } from 'vitest';
import {
  type FormulaDate,
  type FormulaPage,
  type FormulaPerson,
  type FormulaRichText,
  type FormulaValue,
  analyzeFormulaDependencies,
  compileFormula,
  evaluateBatch,
  evaluateCompiled,
  evaluateFormula,
  parseFormula,
  richTextToPlainText,
} from './index.js';

const FIXED_NOW = new Date('2026-06-15T14:30:00.000Z');

function evalVal(
  expr: string,
  properties: Record<string, FormulaValue> = {},
  extra: { now?: Date; timezone?: string } = {},
): FormulaValue {
  const res = evaluateFormula(expr, {
    properties,
    now: extra.now ?? FIXED_NOW,
    timezone: extra.timezone ?? 'UTC',
  });
  if (res.error) {
    throw res.error;
  }
  return res.value;
}

describe('Notion Formula 2.0 Golden Test Suite', () => {
  // =========================================================================
  // 1. Lexer, Parser & Editor Diagnostics (10 tests)
  // =========================================================================
  describe('Lexer, Parser & Diagnostics', () => {
    it('G001: parses numeric, string, boolean, and list literals', () => {
      expect(evalVal('42')).toBe(42);
      expect(evalVal('3.14159')).toBeCloseTo(3.14159);
      expect(evalVal('"hello\\nworld"')).toBe('hello\nworld');
      expect(evalVal("'single quoted'")).toBe('single quoted');
      expect(evalVal('true')).toBe(true);
      expect(evalVal('false')).toBe(false);
      expect(evalVal('[1, "two", true]')).toEqual([1, 'two', true]);
    });

    it('G002: ignores block /* ... */ and line // comments', () => {
      expect(evalVal('/* header */ 10 + // inline\n 5')).toBe(15);
    });

    it('G003: respects operator precedence (* before +, right-assoc ^)', () => {
      expect(evalVal('2 + 3 * 4')).toBe(14);
      expect(evalVal('(2 + 3) * 4')).toBe(20);
      expect(evalVal('2 ^ 3 ^ 2')).toBe(512);
      expect(evalVal('-2 ^ 2')).toBe(-4);
    });

    it('G004: reports exact span for unterminated string literal', () => {
      const parsed = parseFormula('"unterminated');
      expect(parsed.diagnostics.length).toBeGreaterThan(0);
      expect(parsed.diagnostics[0]!.code).toBe('LEX_UNTERMINATED_STRING');
      expect(parsed.diagnostics[0]!.span.line).toBe(1);
      expect(parsed.diagnostics[0]!.span.column).toBe(1);
    });

    it('G005: reports helpful hint when using `=` instead of `==`', () => {
      const parsed = parseFormula('1 = 2');
      expect(parsed.diagnostics.some((d) => d.code === 'LEX_UNEXPECTED_CHAR')).toBe(true);
      expect(parsed.diagnostics[0]!.hint).toContain('==');
    });

    it('G006: reports missing colon in ternary expression with span', () => {
      const parsed = parseFormula('true ? 1');
      expect(parsed.diagnostics.some((d) => d.code === 'PARSE_EXPECTED_COLON')).toBe(true);
    });

    it('G007: reports missing closing parenthesis', () => {
      const parsed = parseFormula('if(true, 1, 2');
      expect(parsed.diagnostics.some((d) => d.code === 'PARSE_EXPECTED_RPAREN')).toBe(true);
    });

    it('G008: reports invalid prop() without string literal', () => {
      const parsed = parseFormula('prop(123)');
      expect(parsed.diagnostics.some((d) => d.code === 'PARSE_INVALID_PROP')).toBe(true);
    });

    it('G009: handles empty expression gracefully as null', () => {
      const compiled = compileFormula('   ');
      expect(compiled.hasErrors).toBe(false);
      expect(evaluateCompiled(compiled).value).toBeNull();
    });

    it('G010: tracks multi-line error line and column accurately', () => {
      const parsed = parseFormula('1 +\n  2 +\n  @');
      const err = parsed.diagnostics.find((d) => d.code === 'LEX_UNEXPECTED_CHAR');
      expect(err).toBeDefined();
      expect(err!.span.line).toBe(3);
      expect(err!.span.column).toBe(3);
    });
  });

  // =========================================================================
  // 2. Typechecker & Inference (8 tests)
  // =========================================================================
  describe('Typechecker & Diagnostics', () => {
    it('G011: infers return types for arithmetic, string, boolean, date, list, and rich_text', () => {
      expect(compileFormula('1 + 2').returnType).toBe('number');
      expect(compileFormula('"a" + "b"').returnType).toBe('string');
      expect(compileFormula('1 < 2').returnType).toBe('boolean');
      expect(compileFormula('now()').returnType).toBe('date');
      expect(compileFormula('[1, 2, 3]').returnType).toBe('list');
      expect(compileFormula('"hi".style("b", "red")').returnType).toBe('rich_text');
    });

    it('G012: flags unknown property names when schema is provided', () => {
      const compiled = compileFormula('prop("Missing")', {
        properties: { Price: 'number' },
      });
      expect(compiled.hasErrors).toBe(true);
      expect(compiled.diagnostics[0]!.code).toBe('TYPE_UNKNOWN_PROPERTY');
    });

    it('G013: suggests close function names on typo', () => {
      const compiled = compileFormula('formt(123)');
      expect(compiled.hasErrors).toBe(true);
      expect(compiled.diagnostics[0]!.code).toBe('TYPE_UNKNOWN_FUNCTION');
      expect(compiled.diagnostics[0]!.hint).toContain('format');
    });

    it('G014: catches wrong arity on standard functions', () => {
      const compiled = compileFormula('if(true, 1)');
      expect(compiled.hasErrors).toBe(true);
      expect(compiled.diagnostics[0]!.code).toBe('TYPE_ARITY_MISMATCH');
    });

    it('G015: catches arithmetic type mismatch', () => {
      const compiled = compileFormula('"abc" - 5');
      expect(compiled.hasErrors).toBe(true);
      expect(compiled.diagnostics[0]!.code).toBe('TYPE_MISMATCH');
    });

    it('G016: rejects `current` outside higher-order list methods', () => {
      const compiled = compileFormula('current + 1');
      expect(compiled.hasErrors).toBe(true);
      expect(compiled.diagnostics[0]!.code).toBe('TYPE_UNBOUND_CURRENT');
    });

    it('G017: allows `current` and `index` inside .filter() / .map()', () => {
      const compiled = compileFormula('[1, 2, 3].filter(current > 1).map(current + index)');
      expect(compiled.hasErrors).toBe(false);
      expect(compiled.returnType).toBe('list');
    });

    it('G018: typechecks let/lets variable bindings and propagates inferred type', () => {
      const compiled = compileFormula('lets(a, 10, b, a * 2, b + 5)');
      expect(compiled.hasErrors).toBe(false);
      expect(compiled.returnType).toBe('number');
    });
  });

  // =========================================================================
  // 3. Logic & Control (14 tests)
  // =========================================================================
  describe('Logic & Control', () => {
    it('G019: evaluates ternary ?: right-associatively', () => {
      expect(evalVal('true ? "yes" : "no"')).toBe('yes');
      expect(evalVal('false ? 1 : true ? 2 : 3')).toBe(2);
    });

    it('G020: evaluates if() with short-circuiting', () => {
      expect(evalVal('if(5 > 3, "big", "small")')).toBe('big');
      expect(evalVal('if(0, "truthy", "falsy")')).toBe('falsy');
    });

    it('G021: evaluates ifs() multi-branch conditionals', () => {
      const expr =
        'ifs(prop("Score") >= 90, "A", prop("Score") >= 80, "B", prop("Score") >= 70, "C", "F")';
      expect(evalVal(expr, { Score: 95 })).toBe('A');
      expect(evalVal(expr, { Score: 82 })).toBe('B');
      expect(evalVal(expr, { Score: 70 })).toBe('C');
      expect(evalVal(expr, { Score: 50 })).toBe('F');
    });

    it('G022: evaluates and() / && and infix `and`', () => {
      expect(evalVal('and(true, true, 1)')).toBe(true);
      expect(evalVal('and(true, false, true)')).toBe(false);
      expect(evalVal('true && false')).toBe(false);
      expect(evalVal('true and 1')).toBe(true);
    });

    it('G023: evaluates or() / || and infix `or`', () => {
      expect(evalVal('or(false, 0, "ok")')).toBe(true);
      expect(evalVal('or(false, "", 0)')).toBe(false);
      expect(evalVal('false || true')).toBe(true);
      expect(evalVal('false or true')).toBe(true);
    });

    it('G024: evaluates not() / ! and infix `not`', () => {
      expect(evalVal('not(false)')).toBe(true);
      expect(evalVal('!true')).toBe(false);
      expect(evalVal('not false')).toBe(true);
      expect(evalVal('not(0)')).toBe(true);
    });

    it('G025: empty() matches Notion 2.0 semantics (null, "", 0, false, [])', () => {
      expect(evalVal('empty(prop("Missing"))')).toBe(true);
      expect(evalVal('empty("")')).toBe(true);
      expect(evalVal('empty(0)')).toBe(true);
      expect(evalVal('empty(false)')).toBe(true);
      expect(evalVal('empty([])')).toBe(true);
      expect(evalVal('empty("a")')).toBe(false);
      expect(evalVal('empty(1)')).toBe(false);
      expect(evalVal('empty([1])')).toBe(false);
    });

    it('G026: let() binds local variable cleanly', () => {
      expect(evalVal('let(tax, prop("Price") * 0.1, prop("Price") + tax)', { Price: 100 })).toBe(
        110,
      );
    });

    it('G027: lets() binds sequential variables where later bindings reference earlier ones', () => {
      expect(
        evalVal('lets(sub, prop("Qty") * prop("Unit"), disc, sub * 0.2, sub - disc)', {
          Qty: 5,
          Unit: 20,
        }),
      ).toBe(80);
    });

    it('G028: equal() and unequal() compare primitives, lists, and rich_text', () => {
      expect(evalVal('equal(10, 10)')).toBe(true);
      expect(evalVal('unequal(10, 20)')).toBe(true);
      expect(evalVal('equal([1, 2], [1, 2])')).toBe(true);
      expect(evalVal('equal("hi".style("b"), "hi")')).toBe(true);
    });

    it('G029: == and != operators handle null/empty cleanly', () => {
      expect(evalVal('prop("A") == prop("B")', { A: null, B: null })).toBe(true);
      expect(evalVal('prop("A") != 0', { A: null })).toBe(true);
    });

    it('G030: comparisons on null return false without throwing', () => {
      expect(evalVal('prop("A") > 5', { A: null })).toBe(false);
      expect(evalVal('prop("A") <= 5', { A: null })).toBe(false);
    });

    it('G031: short-circuit && and || skip right-hand side when decided', () => {
      // Right-hand side has an unsafe regex; if short-circuited it will not throw
      expect(evalVal('false && test("aaa", "(a+)+")')).toBe(false);
      expect(evalVal('true || test("aaa", "(a+)+")')).toBe(true);
    });

    it('G032: nested let() shadows outer variable without mutating outer scope', () => {
      expect(evalVal('let(x, 10, let(x, 20, x) + x)')).toBe(30);
    });
  });

  // =========================================================================
  // 4. Math Functions & Empty Propagation (18 tests)
  // =========================================================================
  describe('Math Functions', () => {
    it('G033: abs, ceil, floor, round, sign', () => {
      expect(evalVal('abs(-42.5)')).toBe(42.5);
      expect(evalVal('ceil(2.1)')).toBe(3);
      expect(evalVal('floor(2.9)')).toBe(2);
      expect(evalVal('round(2.5)')).toBe(3);
      expect(evalVal('sign(-15)')).toBe(-1);
      expect(evalVal('sign(0)')).toBe(0);
      expect(evalVal('sign(9)')).toBe(1);
    });

    it('G034: min and max with variadic args and lists', () => {
      expect(evalVal('min(5, 2, 9, -3)')).toBe(-3);
      expect(evalVal('max(5, 2, 9, -3)')).toBe(9);
      expect(evalVal('[10, 4, 8].min()')).toBe(4);
      expect(evalVal('[10, 4, 8].max()')).toBe(10);
    });

    it('G035: sum, mean, median with variadic args and lists skipping empty', () => {
      expect(evalVal('sum(1, 2, 3, 4)')).toBe(10);
      expect(evalVal('[1, 2, 3, 4].sum()')).toBe(10);
      expect(evalVal('mean([2, 4, 6, 8])')).toBe(5);
      expect(evalVal('median([10, 2, 8])')).toBe(8);
      expect(evalVal('median([1, 2, 3, 4])')).toBe(2.5);
      expect(evalVal('sum([1, prop("Empty"), 3])', { Empty: null })).toBe(4);
    });

    it('G036: mod and % operator', () => {
      expect(evalVal('mod(17, 5)')).toBe(2);
      expect(evalVal('17 % 5')).toBe(2);
      expect(evalVal('mod(10, 0)')).toBeNull();
    });

    it('G037: pow, sqrt, exp', () => {
      expect(evalVal('pow(2, 10)')).toBe(1024);
      expect(evalVal('sqrt(81)')).toBe(9);
      expect(evalVal('sqrt(-1)')).toBeNull();
      expect(evalVal('exp(0)')).toBe(1);
    });

    it('G038: ln, log10, log2', () => {
      expect(evalVal('ln(e())')).toBeCloseTo(1, 10);
      expect(evalVal('log10(1000)')).toBeCloseTo(3, 10);
      expect(evalVal('log2(256)')).toBeCloseTo(8, 10);
      expect(evalVal('ln(0)')).toBeNull();
    });

    it('G039: pi and e as both constants and zero-arg functions', () => {
      expect(evalVal('pi')).toBeCloseTo(Math.PI, 10);
      expect(evalVal('pi()')).toBeCloseTo(Math.PI, 10);
      expect(evalVal('e')).toBeCloseTo(Math.E, 10);
      expect(evalVal('e()')).toBeCloseTo(Math.E, 10);
    });

    it('G040: toNumber converts strings, booleans, dates, and returns null for non-numeric', () => {
      expect(evalVal('toNumber("42.5")')).toBe(42.5);
      expect(evalVal('toNumber(true)')).toBe(1);
      expect(evalVal('toNumber(false)')).toBe(0);
      expect(evalVal('toNumber("not-a-num")')).toBeNull();
      expect(evalVal('toNumber(prop("Empty"))', { Empty: null })).toBeNull();
    });

    it('G041: division by zero returns null (empty) safely without Infinity/NaN', () => {
      expect(evalVal('10 / 0')).toBeNull();
      expect(evalVal('0 / 0')).toBeNull();
    });

    it('G042: empty propagation in arithmetic and math functions', () => {
      expect(evalVal('prop("A") + 5', { A: null })).toBeNull();
      expect(evalVal('prop("A") - 5', { A: null })).toBeNull();
      expect(evalVal('prop("A") * 5', { A: null })).toBeNull();
      expect(evalVal('prop("A") / 5', { A: null })).toBeNull();
      expect(evalVal('abs(prop("A"))', { A: null })).toBeNull();
      expect(evalVal('round(prop("A"))', { A: null })).toBeNull();
    });

    it('G043: normalizes -0 to 0', () => {
      expect(Object.is(evalVal('-0'), 0)).toBe(true);
      expect(Object.is(evalVal('round(-0.1)'), 0)).toBe(true);
    });

    it('G044: dot-chaining math methods on numbers', () => {
      expect(evalVal('(-16.4).abs().floor().sqrt()')).toBe(4);
    });
  });

  // =========================================================================
  // 5. Text, Regex & Rich Text (`style()`, `unstyle()`, `link()`) (20 tests)
  // =========================================================================
  describe('Text, Regex & Rich Text', () => {
    it('G045: concat and + for string concatenation', () => {
      expect(evalVal('concat("Hello", ", ", "Notion!")')).toBe('Hello, Notion!');
      expect(evalVal('"Score: " + format(99)')).toBe('Score: 99');
      expect(evalVal('concat(prop("Empty"), "fallback")', { Empty: null })).toBe('fallback');
    });

    it('G046: contains, length, lower, upper, trim', () => {
      expect(evalVal('contains("Hello World", "World")')).toBe(true);
      expect(evalVal('contains("Hello World", "world")')).toBe(false);
      expect(evalVal('length("Yesson")')).toBe(6);
      expect(evalVal('lower("YeSsOn")')).toBe('yesson');
      expect(evalVal('upper("YeSsOn")')).toBe('YESSON');
      expect(evalVal('trim("  padded  ")')).toBe('padded');
    });

    it('G047: replace (first match) and replaceAll (global regex)', () => {
      expect(evalVal('replace("foo bar foo", "foo", "baz")')).toBe('baz bar foo');
      expect(evalVal('replaceAll("foo bar foo", "foo", "baz")')).toBe('baz bar baz');
      expect(evalVal('replaceAll("a1b2c3", "\\\\d", "#")')).toBe('a#b#c#');
    });

    it('G048: test() and match() with regex patterns', () => {
      expect(evalVal('test("order-2026", "^order-\\\\d{4}$")')).toBe(true);
      expect(evalVal('test("order-abc", "^order-\\\\d{4}$")')).toBe(false);
      expect(evalVal('match("a12 b34 c56", "\\\\d+")')).toEqual(['12', '34', '56']);
      expect(evalVal('match("no digits", "\\\\d+")')).toEqual([]);
    });

    it('G049: split, slice, substring', () => {
      expect(evalVal('split("a,b,c", ",")')).toEqual(['a', 'b', 'c']);
      expect(evalVal('slice("Notion", 0, 3)')).toBe('Not');
      expect(evalVal('slice("Notion", -3)')).toBe('ion');
      expect(evalVal('substring("Notion", 1, 4)')).toBe('oti');
    });

    it('G050: repeat, padStart, padEnd', () => {
      expect(evalVal('repeat("★", 3)')).toBe('★★★');
      expect(evalVal('padStart("42", 5, "0")')).toBe('00042');
      expect(evalVal('padEnd("hi", 5, ".")')).toBe('hi...');
    });

    it('G051: format() renders numbers, booleans, lists, dates, pages, persons, and empty', () => {
      expect(evalVal('format(123.45)')).toBe('123.45');
      expect(evalVal('format(true)')).toBe('true');
      expect(evalVal('format([1, 2, 3])')).toBe('1, 2, 3');
      expect(evalVal('format(prop("Empty"))', { Empty: null })).toBe('');
      const page: FormulaPage = { kind: 'page', id: 'p1', title: 'Roadmap' };
      const person: FormulaPerson = { kind: 'person', id: 'u1', name: 'Alice' };
      expect(evalVal('format(prop("Page"))', { Page: page })).toBe('Roadmap');
      expect(evalVal('format(prop("Owner"))', { Owner: person })).toBe('Alice');
    });

    it('G052: style() creates typed FormulaRichText with formatting and colors', () => {
      const res = evalVal('"URGENT".style("b", "u", "red", "red_background")') as FormulaRichText;
      expect(res.kind).toBe('rich_text');
      expect(res.segments).toEqual([
        {
          text: 'URGENT',
          style: { bold: true, underline: true, color: 'red', background: 'red_background' },
        },
      ]);
    });

    it('G053: chaining style() merges additional styles onto existing rich_text', () => {
      const res = evalVal('"Alert".style("b", "red").style("i", "c")') as FormulaRichText;
      expect(res.kind).toBe('rich_text');
      expect(res.segments[0]!.style).toEqual({
        bold: true,
        italic: true,
        code: true,
        color: 'red',
      });
    });

    it('G054: concatenating rich_text with strings preserves distinct styled segments', () => {
      const res = evalVal('"Status: " + "Done".style("b", "green")') as FormulaRichText;
      expect(res.kind).toBe('rich_text');
      expect(res.segments).toEqual([
        { text: 'Status: ', style: {} },
        { text: 'Done', style: { bold: true, color: 'green' } },
      ]);
      expect(richTextToPlainText(res)).toBe('Status: Done');
    });

    it('G055: unstyle() strips all styles when called with 1 arg, or specific styles when named', () => {
      expect(evalVal('"Bold".style("b", "red").unstyle()')).toBe('Bold');
      const partial = evalVal(
        '"Bold".style("b", "i", "red").unstyle("b", "red")',
      ) as FormulaRichText;
      expect(partial.kind).toBe('rich_text');
      expect(partial.segments[0]!.style).toEqual({ italic: true });
    });

    it('G056: link() creates a rich_text hyperlink segment', () => {
      const res = evalVal('link("Yesson Docs", "https://yesson.dev")') as FormulaRichText;
      expect(res.kind).toBe('rich_text');
      expect(res.segments).toEqual([{ text: 'Yesson Docs', style: { url: 'https://yesson.dev' } }]);
    });

    it('G057: length() and lower() work transparently on rich_text', () => {
      expect(evalVal('"HELLO".style("b").length()')).toBe(5);
      expect(evalVal('"HELLO".style("b").lower()')).toBe('hello');
    });

    it('G058: dot-chaining string transforms', () => {
      expect(evalVal('"  hello world  ".trim().upper().replace("WORLD", "YESSON")')).toBe(
        'HELLO YESSON',
      );
    });
  });

  // =========================================================================
  // 6. Dates & Date Ranges (19 tests)
  // =========================================================================
  describe('Dates & Date Ranges', () => {
    const d1: FormulaDate = { kind: 'date', start: '2026-06-15T14:30:00.000Z', hasTime: true };
    const dRange: FormulaDate = {
      kind: 'date',
      start: '2026-06-01',
      end: '2026-06-10',
      hasTime: false,
    };

    it('G059: now() and today() use deterministic reference clock', () => {
      const n = evalVal('now()') as FormulaDate;
      const t = evalVal('today()') as FormulaDate;
      expect(n.kind).toBe('date');
      expect(n.start).toBe('2026-06-15T14:30:00.000Z');
      expect(t.kind).toBe('date');
      expect(t.start).toBe('2026-06-15');
      expect(t.hasTime).toBe(false);
    });

    it('G060: dateAdd() supports days, weeks, months, quarters, years, hours, minutes', () => {
      const plus5d = evalVal('dateAdd(parseDate("2026-01-31"), 1, "months")') as FormulaDate;
      expect(plus5d.start).toBe('2026-02-28'); // end-of-month clamping!
      const plus2w = evalVal('dateAdd(parseDate("2026-06-01"), 2, "weeks")') as FormulaDate;
      expect(plus2w.start).toBe('2026-06-15');
      const plus1q = evalVal('dateAdd(parseDate("2026-01-15"), 1, "quarters")') as FormulaDate;
      expect(plus1q.start).toBe('2026-04-15');
    });

    it('G061: dateSubtract() subtracts units accurately', () => {
      const sub = evalVal('dateSubtract(parseDate("2026-06-15"), 10, "days")') as FormulaDate;
      expect(sub.start).toBe('2026-06-05');
    });

    it('G062: dateBetween() computes signed truncated differences across units', () => {
      expect(evalVal('dateBetween(parseDate("2026-06-15"), parseDate("2026-06-01"), "days")')).toBe(
        14,
      );
      expect(evalVal('dateBetween(parseDate("2026-06-01"), parseDate("2026-06-15"), "days")')).toBe(
        -14,
      );
      expect(
        evalVal('dateBetween(parseDate("2028-06-15"), parseDate("2026-06-15"), "years")'),
      ).toBe(2);
      expect(
        evalVal('dateBetween(parseDate("2026-06-15"), parseDate("2026-01-15"), "months")'),
      ).toBe(5);
      expect(
        evalVal(
          'dateBetween(parseDate("2026-06-15T18:00:00Z"), parseDate("2026-06-15T14:30:00Z"), "hours")',
        ),
      ).toBe(3);
    });

    it('G063: dateRange(), dateStart(), dateEnd() handle date ranges', () => {
      const rng = evalVal(
        'dateRange(parseDate("2026-06-01"), parseDate("2026-06-10"))',
      ) as FormulaDate;
      expect(rng.kind).toBe('date');
      expect(rng.start).toBe('2026-06-01');
      expect(rng.end).toBe('2026-06-10');

      const s = evalVal('dateStart(prop("Range"))', { Range: dRange }) as FormulaDate;
      const e = evalVal('dateEnd(prop("Range"))', { Range: dRange }) as FormulaDate;
      expect(s.start).toBe('2026-06-01');
      expect(e.start).toBe('2026-06-10');
      expect(
        evalVal('dateBetween(dateEnd(prop("Range")), dateStart(prop("Range")), "days")', {
          Range: dRange,
        }),
      ).toBe(9);
    });

    it('G064: dateEnd() falls back to start when date has no end', () => {
      const e = evalVal('dateEnd(prop("D"))', { D: d1 }) as FormulaDate;
      expect(e.start).toBe(d1.start);
    });

    it('G065: dateAdd() on a date range shifts both start and end', () => {
      const shifted = evalVal('dateAdd(prop("Range"), 5, "days")', {
        Range: dRange,
      }) as FormulaDate;
      expect(shifted.start).toBe('2026-06-06');
      expect(shifted.end).toBe('2026-06-15');
    });

    it('G066: timestamp() and fromTimestamp() round-trip epoch milliseconds', () => {
      const ts = evalVal('timestamp(prop("D"))', { D: d1 });
      expect(ts).toBe(Date.parse('2026-06-15T14:30:00.000Z'));
      const rt = evalVal('fromTimestamp(timestamp(prop("D")))', { D: d1 }) as FormulaDate;
      expect(rt.start).toBe('2026-06-15T14:30:00.000Z');
    });

    it('G067: formatDate() formats tokens and escaped literals', () => {
      expect(evalVal('formatDate(prop("D"), "YYYY-MM-DD HH:mm")', { D: d1 })).toBe(
        '2026-06-15 14:30',
      );
      expect(evalVal('formatDate(prop("D"), "MMMM D, YYYY [at] h:mm A")', { D: d1 })).toBe(
        'June 15, 2026 at 2:30 PM',
      );
      expect(evalVal('formatDate(prop("D"), "dddd, MMM DD")', { D: d1 })).toBe('Monday, Jun 15');
    });

    it('G068: formatDate() respects timezone context', () => {
      expect(
        evalVal(
          'formatDate(prop("D"), "YYYY-MM-DD HH:mm")',
          { D: d1 },
          { timezone: 'Asia/Ho_Chi_Minh' },
        ),
      ).toBe('2026-06-15 21:30');
    });

    it('G069: year, month (1-12), date (1-31), day (1=Mon..7=Sun), hour, minute, week', () => {
      // 2026-06-15 is a Monday in ISO week 25
      expect(evalVal('year(prop("D"))', { D: d1 })).toBe(2026);
      expect(evalVal('month(prop("D"))', { D: d1 })).toBe(6);
      expect(evalVal('date(prop("D"))', { D: d1 })).toBe(15);
      expect(evalVal('day(prop("D"))', { D: d1 })).toBe(1);
      expect(evalVal('hour(prop("D"))', { D: d1 })).toBe(14);
      expect(evalVal('minute(prop("D"))', { D: d1 })).toBe(30);
      expect(evalVal('week(prop("D"))', { D: d1 })).toBe(25);
      // Sunday = 7
      expect(evalVal('day(parseDate("2026-06-14"))')).toBe(7);
    });

    it('G070: empty propagation on date functions', () => {
      expect(evalVal('dateAdd(prop("Empty"), 1, "days")', { Empty: null })).toBeNull();
      expect(evalVal('dateBetween(prop("Empty"), now(), "days")', { Empty: null })).toBeNull();
      expect(evalVal('year(prop("Empty"))', { Empty: null })).toBeNull();
      expect(evalVal('formatDate(prop("Empty"), "YYYY")', { Empty: null })).toBe('');
      expect(evalVal('parseDate("not-a-date")')).toBeNull();
    });
  });

  // =========================================================================
  // 7. Lists, Dot-Chaining & Relation Traversals (18 tests)
  // =========================================================================
  describe('Lists, Dot-Chaining & Relation Traversals', () => {
    const tasks: FormulaPage[] = [
      {
        kind: 'page',
        id: 't1',
        title: 'Spec',
        properties: { Done: true, Hours: 4, Priority: 'High' },
      },
      {
        kind: 'page',
        id: 't2',
        title: 'Build',
        properties: { Done: true, Hours: 8, Priority: 'High' },
      },
      {
        kind: 'page',
        id: 't3',
        title: 'QA',
        properties: { Done: false, Hours: 3, Priority: 'Low' },
      },
    ];

    it('G071: at() supports positive and negative indexing', () => {
      expect(evalVal('[10, 20, 30].at(1)')).toBe(20);
      expect(evalVal('[10, 20, 30].at(-1)')).toBe(30);
      expect(evalVal('[10, 20, 30].at(99)')).toBeNull();
    });

    it('G072: first() and last()', () => {
      expect(evalVal('["a", "b", "c"].first()')).toBe('a');
      expect(evalVal('["a", "b", "c"].last()')).toBe('c');
      expect(evalVal('[].first()')).toBeNull();
    });

    it('G073: slice() and concat() on lists', () => {
      expect(evalVal('[1, 2, 3, 4, 5].slice(1, 4)')).toEqual([2, 3, 4]);
      expect(evalVal('[1, 2].concat([3, 4])')).toEqual([1, 2, 3, 4]);
    });

    it('G074: sort(), sort(keyExpr), and reverse()', () => {
      expect(evalVal('[3, 1, 4, 1, 5].sort()')).toEqual([1, 1, 3, 4, 5]);
      expect(evalVal('[1, 2, 3].reverse()')).toEqual([3, 2, 1]);
      expect(
        evalVal('prop("Tasks").sort(current.prop("Hours")).map(current.title)', { Tasks: tasks }),
      ).toEqual(['QA', 'Spec', 'Build']);
    });

    it('G075: join(), unique(), includes()', () => {
      expect(evalVal('["a", "b", "c"].join(" / ")')).toBe('a / b / c');
      expect(evalVal('[1, 2, 2, 3, 1].unique()')).toEqual([1, 2, 3]);
      expect(evalVal('[10, 20, 30].includes(20)')).toBe(true);
      expect(evalVal('[10, 20, 30].includes(99)')).toBe(false);
    });

    it('G076: filter() and map() with current and index', () => {
      expect(evalVal('[1, -2, 3, -4, 5].filter(current > 0).map(current * 10)')).toEqual([
        10, 30, 50,
      ]);
      expect(evalVal('["a", "b", "c"].map(format(index) + ":" + current)')).toEqual([
        '0:a',
        '1:b',
        '2:c',
      ]);
    });

    it('G077: find() and findIndex()', () => {
      expect(evalVal('[5, 12, 8, 130].find(current > 10)')).toBe(12);
      expect(evalVal('[5, 12, 8, 130].find(current > 999)')).toBeNull();
      expect(evalVal('[5, 12, 8, 130].findIndex(current > 10)')).toBe(1);
      expect(evalVal('[5, 12, 8, 130].findIndex(current > 999)')).toBe(-1);
    });

    it('G078: some() and every()', () => {
      expect(evalVal('[1, 2, 3].some(current > 2)')).toBe(true);
      expect(evalVal('[1, 2, 3].some(current > 5)')).toBe(false);
      expect(evalVal('[2, 4, 6].every(current % 2 == 0)')).toBe(true);
      expect(evalVal('[2, 3, 6].every(current % 2 == 0)')).toBe(false);
    });

    it('G079: flat() flattens nested lists with optional depth', () => {
      expect(evalVal('[[1, 2], [3, [4]]].flat()')).toEqual([1, 2, 3, [4]]);
      expect(evalVal('[[1, 2], [3, [4]]].flat(2)')).toEqual([1, 2, 3, 4]);
    });

    it('G080: relation traversal computes completed task hours via chained filter/map/sum', () => {
      expect(
        evalVal(
          'prop("Tasks").filter(current.prop("Done") == true).map(current.prop("Hours")).sum()',
          {
            Tasks: tasks,
          },
        ),
      ).toBe(12);
    });

    it('G081: relation traversal computes completion percentage formatted with style()', () => {
      const expr =
        'lets(total, prop("Tasks").length(), done, prop("Tasks").filter(current.prop("Done")).length(), pct, round(done / total * 100), (format(pct) + "%").style("b", pct >= 50 ? "green" : "red"))';
      const out = evalVal(expr, { Tasks: tasks }) as FormulaRichText;
      expect(out.kind).toBe('rich_text');
      expect(out.segments).toEqual([{ text: '67%', style: { bold: true, color: 'green' } }]);
    });

    it('G082: person member access (name, email, id)', () => {
      const owner: FormulaPerson = {
        kind: 'person',
        id: 'u-1',
        name: 'Khoi',
        email: 'k@yesson.dev',
      };
      expect(
        evalVal('prop("Owner").name + " <" + prop("Owner").email + ">"', { Owner: owner }),
      ).toBe('Khoi <k@yesson.dev>');
    });

    it('G083: list length() and empty() via dot-chaining', () => {
      expect(evalVal('prop("Tasks").length()', { Tasks: tasks })).toBe(3);
      expect(
        evalVal('prop("Tasks").filter(current.prop("Hours") > 100).empty()', { Tasks: tasks }),
      ).toBe(true);
    });
  });

  // =========================================================================
  // 8. Dependency Graph & Safety Caps (10 tests)
  // =========================================================================
  describe('Dependency Graph & Safety Caps', () => {
    it('G084: computes topological evaluation order for chained formulas', () => {
      const analysis = analyzeFormulaDependencies([
        { id: 'f3', name: 'GrandTotal', expression: 'prop("Subtotal") + prop("Tax")' },
        { id: 'f2', name: 'Tax', expression: 'prop("Subtotal") * 0.1' },
        { id: 'f1', name: 'Subtotal', expression: 'prop("Price") * prop("Qty")' },
      ]);
      expect(analysis.valid).toBe(true);
      expect(analysis.cycles).toEqual([]);
      expect(analysis.evaluationOrder).toEqual(['f1', 'f2', 'f3']);
    });

    it('G085: detects direct self-reference cycle cleanly', () => {
      const analysis = analyzeFormulaDependencies([
        { id: 'f1', name: 'Loop', expression: 'prop("Loop") + 1' },
      ]);
      expect(analysis.valid).toBe(false);
      expect(analysis.cycles).toEqual([['Loop', 'Loop']]);
      expect(analysis.diagnostics[0]!.code).toBe('GRAPH_CIRCULAR_REFERENCE');
    });

    it('G086: detects multi-node circular dependency (A -> B -> C -> A)', () => {
      const analysis = analyzeFormulaDependencies([
        { id: 'a', name: 'A', expression: 'prop("B") + 1' },
        { id: 'b', name: 'B', expression: 'prop("C") + 1' },
        { id: 'c', name: 'C', expression: 'prop("A") + 1' },
      ]);
      expect(analysis.valid).toBe(false);
      expect(analysis.cycles.length).toBeGreaterThan(0);
      expect(analysis.cycles[0]).toEqual(['A', 'B', 'C', 'A']);
      expect(analysis.evaluationOrder).toEqual([]);
    });

    it('G087: enforces max AST depth cap cleanly', () => {
      const deeplyNested = '('.repeat(80) + '1' + ')'.repeat(80);
      const parsed = parseFormula(deeplyNested, { maxAstDepth: 32 });
      expect(parsed.diagnostics.some((d) => d.code === 'PARSE_MAX_DEPTH')).toBe(true);
    });

    it('G088: enforces evaluation step budget cap cleanly', () => {
      const compiled = compileFormula(
        '[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(current * 2))',
      );
      const res = evaluateCompiled(compiled, { limits: { maxSteps: 50 } });
      expect(res.error).toBeDefined();
      expect(res.error!.code).toBe('EVAL_STEP_LIMIT');
    });

    it('G089: enforces max string length limit on repeat()', () => {
      const res = evaluateFormula('repeat("x", 1000000)', { limits: { maxStringLength: 1000 } });
      expect(res.error).toBeDefined();
      expect(res.error!.code).toBe('EVAL_STRING_LIMIT');
    });

    it('G090: rejects ReDoS-prone nested quantifier regexes safely', () => {
      const res = evaluateFormula('test("aaaaaaaaaaaaaaaaaaaaaaaa!", "(a+)+$")');
      expect(res.error).toBeDefined();
      expect(res.error!.code).toBe('EVAL_UNSAFE_REGEX');
    });

    it('G091: blocks prototype pollution keys (__proto__, constructor, prototype)', () => {
      expect(evalVal('prop("__proto__")', {})).toBeNull();
      expect(evalVal('prop("constructor")', {})).toBeNull();
      const page: FormulaPage = { kind: 'page', id: 'p1', title: 'Safe', properties: {} };
      expect(evalVal('prop("P").constructor', { P: page })).toBeNull();
    });

    it('G092: evaluateBatch evaluates compiled formulas deterministically across rows', () => {
      const compiled = compileFormula('if(prop("Qty") > 0, prop("Price") * prop("Qty"), 0)');
      const rows = [
        { Price: 10, Qty: 3 },
        { Price: 25, Qty: 0 },
        { Price: 7.5, Qty: 4 },
      ];
      const out = evaluateBatch(compiled, rows);
      expect(out.map((r) => r.value)).toEqual([30, 0, 30]);
    });
  });
});
