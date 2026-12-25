import {
  type EvaluationLimits,
  FormulaError,
  type FormulaValue,
  compareFormulaValues,
  formatFormulaValue,
  formulaValuesEqual,
  isListValue,
} from '../types.js';
import { toNumeric } from './math.js';

export function asList(val: FormulaValue): readonly FormulaValue[] {
  if (val === null) return [];
  if (isListValue(val)) return val;
  return [val];
}

export function fnAt(listVal: FormulaValue, indexVal: FormulaValue): FormulaValue {
  const list = asList(listVal);
  const idx = toNumeric(indexVal);
  if (idx === null) return null;
  const i = Math.trunc(idx);
  const resolved = i < 0 ? list.length + i : i;
  if (resolved < 0 || resolved >= list.length) return null;
  return list[resolved] ?? null;
}

export function fnFirst(listVal: FormulaValue): FormulaValue {
  const list = asList(listVal);
  return list.length > 0 ? list[0]! : null;
}

export function fnLast(listVal: FormulaValue): FormulaValue {
  const list = asList(listVal);
  return list.length > 0 ? list[list.length - 1]! : null;
}

export function fnReverse(listVal: FormulaValue): FormulaValue {
  return [...asList(listVal)].reverse();
}

export function fnJoin(
  listVal: FormulaValue,
  sepVal: FormulaValue,
  limits: EvaluationLimits,
): FormulaValue {
  const list = asList(listVal);
  const sep = formatFormulaValue(sepVal);
  const joined = list.map((el) => formatFormulaValue(el)).join(sep);
  if (joined.length > limits.maxStringLength) {
    throw new FormulaError(
      'EVAL_STRING_LIMIT',
      `join() output length ${joined.length} exceeds limit of ${limits.maxStringLength}`,
    );
  }
  return joined;
}

export function fnUnique(listVal: FormulaValue): FormulaValue {
  const list = asList(listVal);
  const out: FormulaValue[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i]!;
    let found = false;
    for (let j = 0; j < out.length; j++) {
      if (formulaValuesEqual(out[j]!, item)) {
        found = true;
        break;
      }
    }
    if (!found) out.push(item);
  }
  return out;
}

export function fnIncludes(listVal: FormulaValue, needle: FormulaValue): FormulaValue {
  const list = asList(listVal);
  for (let i = 0; i < list.length; i++) {
    if (formulaValuesEqual(list[i]!, needle)) return true;
  }
  return false;
}

export function fnSortNatural(listVal: FormulaValue): FormulaValue {
  return [...asList(listVal)].sort(compareFormulaValues);
}

export function fnFlat(
  listVal: FormulaValue,
  depthVal: FormulaValue | undefined,
  limits: EvaluationLimits,
): FormulaValue {
  const list = asList(listVal);
  const maxDepth =
    depthVal !== undefined && depthVal !== null
      ? Math.max(0, Math.trunc(toNumeric(depthVal) ?? 1))
      : 1;
  const out: FormulaValue[] = [];

  const flatten = (items: readonly FormulaValue[], depth: number): void => {
    for (let i = 0; i < items.length; i++) {
      const el = items[i]!;
      if (depth > 0 && isListValue(el)) {
        flatten(el, depth - 1);
      } else {
        out.push(el);
        if (out.length > limits.maxListLength) {
          throw new FormulaError(
            'EVAL_LIST_LIMIT',
            `flat() result length exceeds limit of ${limits.maxListLength}`,
          );
        }
      }
    }
  };

  flatten(list, maxDepth);
  return out;
}
