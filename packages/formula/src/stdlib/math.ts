import {
  type FormulaValue,
  isDateValue,
  isListValue,
  isRichTextValue,
  normalizeNumber,
  richTextToPlainText,
} from '../types.js';

export function toNumeric(value: FormulaValue): number | null {
  if (value === null) return null;
  if (typeof value === 'number') return normalizeNumber(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return normalizeNumber(n);
  }
  if (isRichTextValue(value)) {
    const trimmed = richTextToPlainText(value).trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    return normalizeNumber(n);
  }
  if (isDateValue(value)) {
    const ms = Date.parse(value.start);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

/**
 * Collects finite numbers from variadic arguments and/or nested lists (skipping empty/non-numeric).
 */
function collectNumbers(args: readonly FormulaValue[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const item = args[i]!;
    if (isListValue(item)) {
      for (let j = 0; j < item.length; j++) {
        const el = item[j]!;
        if (typeof el === 'number' && Number.isFinite(el)) {
          out.push(el);
        }
      }
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      out.push(item);
    }
  }
  return out;
}

export function fnAbs(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  return n === null ? null : normalizeNumber(Math.abs(n));
}

export function fnCeil(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  return n === null ? null : normalizeNumber(Math.ceil(n));
}

export function fnFloor(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  return n === null ? null : normalizeNumber(Math.floor(n));
}

export function fnRound(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  return n === null ? null : normalizeNumber(Math.round(n));
}

export function fnMin(args: readonly FormulaValue[]): FormulaValue {
  const nums = collectNumbers(args);
  if (nums.length === 0) return null;
  let m = nums[0]!;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i]! < m) m = nums[i]!;
  }
  return normalizeNumber(m);
}

export function fnMax(args: readonly FormulaValue[]): FormulaValue {
  const nums = collectNumbers(args);
  if (nums.length === 0) return null;
  let m = nums[0]!;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i]! > m) m = nums[i]!;
  }
  return normalizeNumber(m);
}

export function fnSum(args: readonly FormulaValue[]): FormulaValue {
  const nums = collectNumbers(args);
  if (nums.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < nums.length; i++) {
    total += nums[i]!;
  }
  return normalizeNumber(total);
}

export function fnMean(args: readonly FormulaValue[]): FormulaValue {
  const nums = collectNumbers(args);
  if (nums.length === 0) return null;
  let total = 0;
  for (let i = 0; i < nums.length; i++) {
    total += nums[i]!;
  }
  return normalizeNumber(total / nums.length);
}

export function fnMedian(args: readonly FormulaValue[]): FormulaValue {
  const nums = collectNumbers(args);
  if (nums.length === 0) return null;
  nums.sort((a, b) => a - b);
  const mid = Math.floor(nums.length / 2);
  if (nums.length % 2 === 1) {
    return normalizeNumber(nums[mid]!);
  }
  return normalizeNumber((nums[mid - 1]! + nums[mid]!) / 2);
}

export function fnMod(a: FormulaValue, b: FormulaValue): FormulaValue {
  if (a === null || b === null) return null;
  const na = toNumeric(a);
  const nb = toNumeric(b);
  if (na === null || nb === null || nb === 0) return null;
  return normalizeNumber(na % nb);
}

export function fnPow(base: FormulaValue, exp: FormulaValue): FormulaValue {
  if (base === null || exp === null) return null;
  const nb = toNumeric(base);
  const ne = toNumeric(exp);
  if (nb === null || ne === null) return null;
  return normalizeNumber(Math.pow(nb, ne));
}

export function fnSqrt(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null || n < 0) return null;
  return normalizeNumber(Math.sqrt(n));
}

export function fnLn(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null || n <= 0) return null;
  return normalizeNumber(Math.log(n));
}

export function fnLog10(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null || n <= 0) return null;
  return normalizeNumber(Math.log10(n));
}

export function fnLog2(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null || n <= 0) return null;
  return normalizeNumber(Math.log2(n));
}

export function fnExp(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null) return null;
  return normalizeNumber(Math.exp(n));
}

export function fnSign(val: FormulaValue): FormulaValue {
  if (val === null) return null;
  const n = toNumeric(val);
  if (n === null) return null;
  return normalizeNumber(Math.sign(n));
}

export function fnPi(): FormulaValue {
  return Math.PI;
}

export function fnE(): FormulaValue {
  return Math.E;
}

export function fnToNumber(val: FormulaValue): FormulaValue {
  return toNumeric(val);
}
