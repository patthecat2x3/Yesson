import { type AstNode, extractReferencedProperties } from './ast.js';
import { type ParseOptions, parseFormula } from './parser.js';
import {
  type DateEvalContext,
  fnDate,
  fnDateAdd,
  fnDateBetween,
  fnDateEnd,
  fnDateRange,
  fnDateStart,
  fnDateSubtract,
  fnDay,
  fnFormatDate,
  fnFromTimestamp,
  fnHour,
  fnMinute,
  fnMonth,
  fnNow,
  fnParseDate,
  fnTimestamp,
  fnToday,
  fnWeek,
  fnYear,
} from './stdlib/dates.js';
import {
  asList,
  fnAt,
  fnFirst,
  fnFlat,
  fnIncludes,
  fnJoin,
  fnLast,
  fnReverse,
  fnSortNatural,
  fnUnique,
} from './stdlib/lists.js';
import {
  fnAbs,
  fnCeil,
  fnE,
  fnExp,
  fnFloor,
  fnLn,
  fnLog2,
  fnLog10,
  fnMax,
  fnMean,
  fnMedian,
  fnMin,
  fnMod,
  fnPi,
  fnPow,
  fnRound,
  fnSign,
  fnSqrt,
  fnSum,
  fnToNumber,
  toNumeric,
} from './stdlib/math.js';
import {
  fnConcat,
  fnContains,
  fnFormat,
  fnLength,
  fnLink,
  fnLower,
  fnMatch,
  fnPadEnd,
  fnPadStart,
  fnRepeat,
  fnReplace,
  fnReplaceAll,
  fnSlice,
  fnSplit,
  fnStyle,
  fnSubstring,
  fnTest,
  fnTrim,
  fnUnstyle,
  fnUpper,
} from './stdlib/text.js';
import { type TypecheckOptions, typecheckAst } from './typechecker.js';
import {
  DEFAULT_EVALUATION_LIMITS,
  type EvaluationLimits,
  FormulaError,
  type FormulaDiagnostic,
  type FormulaType,
  type FormulaValue,
  compareFormulaValues,
  formulaValuesEqual,
  isFormulaEmpty,
  isFormulaTruthy,
  isPageValue,
  isPersonValue,
  isRichTextValue,
  normalizeNumber,
} from './types.js';

export interface CompileOptions extends ParseOptions, TypecheckOptions {}

export interface CompiledFormula {
  readonly source: string;
  readonly ast: AstNode | null;
  readonly returnType: FormulaType;
  readonly elementType?: FormulaType;
  readonly referencedProperties: readonly string[];
  readonly diagnostics: readonly FormulaDiagnostic[];
  readonly hasErrors: boolean;
}

export interface EvalContext {
  /** Property values keyed by property name (or id). */
  readonly properties?: Readonly<Record<string, FormulaValue>>;
  /** Optional fast lookup callback overriding `properties` record lookup. */
  readonly getProperty?: (name: string) => FormulaValue;
  /** Deterministic reference timestamp for `now()` and `today()`. Defaults to `new Date()`. */
  readonly now?: Date;
  /** IANA timezone string for date formatting/extraction. Defaults to `'UTC'`. */
  readonly timezone?: string;
  /** Resource/safety limits. */
  readonly limits?: Partial<EvaluationLimits>;
}

export interface EvalResult {
  readonly value: FormulaValue;
  readonly stepsUsed: number;
  readonly error?: FormulaError;
}

export function compileFormula(source: string, options: CompileOptions = {}): CompiledFormula {
  const parsed = parseFormula(source, options);
  const checked = parsed.ast
    ? typecheckAst(parsed.ast, options)
    : { returnType: 'empty' as FormulaType, diagnostics: [] };

  const diagnostics: FormulaDiagnostic[] = [...parsed.diagnostics, ...checked.diagnostics];
  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  const referencedProperties = extractReferencedProperties(parsed.ast);

  return {
    source,
    ast: parsed.ast,
    returnType: checked.returnType,
    ...(checked.elementType !== undefined ? { elementType: checked.elementType } : {}),
    referencedProperties,
    diagnostics,
    hasErrors,
  };
}

interface RuntimeScope {
  readonly parent: RuntimeScope | null;
  readonly bindings: Map<string, FormulaValue>;
}

function lookupScope(scope: RuntimeScope | null, name: string): FormulaValue | undefined {
  let curr = scope;
  while (curr !== null) {
    if (curr.bindings.has(name)) {
      return curr.bindings.get(name);
    }
    curr = curr.parent;
  }
  return undefined;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function lookupPageProperty(
  properties: Readonly<Record<string, FormulaValue>> | undefined,
  name: string,
): FormulaValue {
  if (!properties || FORBIDDEN_KEYS.has(name)) return null;
  if (Object.prototype.hasOwnProperty.call(properties, name)) {
    return properties[name] ?? null;
  }
  const lower = name.toLowerCase();
  for (const key of Object.keys(properties)) {
    if (key.toLowerCase() === lower) {
      return properties[key] ?? null;
    }
  }
  return null;
}

export function evaluateCompiled(compiled: CompiledFormula, ctx: EvalContext = {}): EvalResult {
  if (compiled.hasErrors) {
    const firstErr = compiled.diagnostics.find((d) => d.severity === 'error');
    return {
      value: null,
      stepsUsed: 0,
      error: new FormulaError(
        firstErr?.code ?? 'COMPILE_ERROR',
        firstErr?.message ?? 'Formula has compilation errors',
        firstErr?.span,
      ),
    };
  }

  if (!compiled.ast) {
    return { value: null, stepsUsed: 0 };
  }

  const limits: EvaluationLimits = ctx.limits
    ? { ...DEFAULT_EVALUATION_LIMITS, ...ctx.limits }
    : DEFAULT_EVALUATION_LIMITS;

  const dateCtx: DateEvalContext = {
    now: ctx.now ?? new Date(),
    timezone: ctx.timezone ?? 'UTC',
  };

  const propRecord = ctx.properties;
  const customGetProp = ctx.getProperty;
  let propLowerMap: Map<string, string> | null = null;

  const resolveProp = (name: string): FormulaValue => {
    if (customGetProp) {
      return customGetProp(name) ?? null;
    }
    if (!propRecord || FORBIDDEN_KEYS.has(name)) return null;
    if (Object.prototype.hasOwnProperty.call(propRecord, name)) {
      return propRecord[name] ?? null;
    }
    if (!propLowerMap) {
      propLowerMap = new Map<string, string>();
      for (const k of Object.keys(propRecord)) {
        propLowerMap.set(k.toLowerCase(), k);
      }
    }
    const matchedKey = propLowerMap.get(name.toLowerCase());
    return matchedKey !== undefined ? (propRecord[matchedKey] ?? null) : null;
  };

  let steps = 0;
  let memoryNodes = 0;

  const tick = (span?: AstNode['span']): void => {
    steps++;
    if (steps > limits.maxSteps) {
      throw new FormulaError(
        'EVAL_STEP_LIMIT',
        `Formula evaluation exceeded step budget of ${limits.maxSteps}`,
        span,
      );
    }
  };

  const trackMemory = (count: number, span?: AstNode['span']): void => {
    memoryNodes += count;
    if (memoryNodes > limits.maxMemoryNodes) {
      throw new FormulaError(
        'EVAL_MEMORY_LIMIT',
        `Formula evaluation exceeded memory budget of ${limits.maxMemoryNodes} nodes`,
        span,
      );
    }
  };

  const evalNode = (node: AstNode, scope: RuntimeScope | null): FormulaValue => {
    tick(node.span);

    switch (node.kind) {
      case 'NumberLiteral':
        return node.value;
      case 'StringLiteral':
        return node.value;
      case 'BooleanLiteral':
        return node.value;

      case 'ListLiteral': {
        if (node.elements.length > limits.maxListLength) {
          throw new FormulaError(
            'EVAL_LIST_LIMIT',
            `List literal length ${node.elements.length} exceeds limit of ${limits.maxListLength}`,
            node.span,
          );
        }
        trackMemory(node.elements.length, node.span);
        const out: FormulaValue[] = new Array(node.elements.length);
        for (let i = 0; i < node.elements.length; i++) {
          out[i] = evalNode(node.elements[i]!, scope);
        }
        return out;
      }

      case 'PropRef':
        return resolveProp(node.propertyName);

      case 'Identifier': {
        if (node.name === 'pi') return Math.PI;
        if (node.name === 'e') return Math.E;
        if (node.name === 'empty') return null;
        const bound = lookupScope(scope, node.name);
        if (bound !== undefined) return bound;
        return null;
      }

      case 'UnaryExpr': {
        const val = evalNode(node.argument, scope);
        if (node.operator === '!') {
          return !isFormulaTruthy(val);
        }
        if (val === null) return null;
        const n = toNumeric(val);
        if (n === null) return null;
        return node.operator === '-' ? normalizeNumber(-n) : n;
      }

      case 'BinaryExpr': {
        // Short-circuit logical operators
        if (node.operator === '&&') {
          const left = evalNode(node.left, scope);
          if (!isFormulaTruthy(left)) return false;
          return isFormulaTruthy(evalNode(node.right, scope));
        }
        if (node.operator === '||') {
          const left = evalNode(node.left, scope);
          if (isFormulaTruthy(left)) return true;
          return isFormulaTruthy(evalNode(node.right, scope));
        }

        const left = evalNode(node.left, scope);
        const right = evalNode(node.right, scope);

        switch (node.operator) {
          case '==':
            return formulaValuesEqual(left, right);
          case '!=':
            return !formulaValuesEqual(left, right);
          case '<':
            return left !== null && right !== null ? compareFormulaValues(left, right) < 0 : false;
          case '<=':
            return left !== null && right !== null ? compareFormulaValues(left, right) <= 0 : false;
          case '>':
            return left !== null && right !== null ? compareFormulaValues(left, right) > 0 : false;
          case '>=':
            return left !== null && right !== null ? compareFormulaValues(left, right) >= 0 : false;
          case '+': {
            if (
              typeof left === 'string' ||
              typeof right === 'string' ||
              isRichTextValue(left) ||
              isRichTextValue(right)
            ) {
              return fnConcat([left, right], limits);
            }
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null) return null;
            return normalizeNumber(nl + nr);
          }
          case '-': {
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null) return null;
            return normalizeNumber(nl - nr);
          }
          case '*': {
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null) return null;
            return normalizeNumber(nl * nr);
          }
          case '/': {
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null || nr === 0) return null;
            return normalizeNumber(nl / nr);
          }
          case '%': {
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null || nr === 0) return null;
            return normalizeNumber(nl % nr);
          }
          case '^': {
            if (left === null || right === null) return null;
            const nl = toNumeric(left);
            const nr = toNumeric(right);
            if (nl === null || nr === null) return null;
            return normalizeNumber(Math.pow(nl, nr));
          }
        }
        return null;
      }

      case 'TernaryExpr': {
        const cond = evalNode(node.condition, scope);
        return isFormulaTruthy(cond)
          ? evalNode(node.consequent, scope)
          : evalNode(node.alternate, scope);
      }

      case 'MemberAccess': {
        const obj = evalNode(node.object, scope);
        if (obj === null || FORBIDDEN_KEYS.has(node.property)) return null;
        if (isPageValue(obj)) {
          if (node.property === 'title' || node.property === 'name') return obj.title;
          if (node.property === 'id') return obj.id;
          if (node.property === 'url') return obj.url ?? null;
          if (node.property === 'icon') return obj.icon ?? null;
          return lookupPageProperty(obj.properties, node.property);
        }
        if (isPersonValue(obj)) {
          if (node.property === 'name') return obj.name ?? null;
          if (node.property === 'email') return obj.email ?? null;
          if (node.property === 'id') return obj.id;
        }
        return null;
      }

      case 'CallExpr':
        return evalCallInternal(node.callee, false, null, node.args, node.span, scope);

      case 'MethodCallExpr': {
        const receiver = evalNode(node.receiver, scope);
        return evalCallInternal(node.method, true, receiver, node.args, node.span, scope);
      }
    }
  };

  const evalCallInternal = (
    name: string,
    isMethod: boolean,
    receiver: FormulaValue,
    argNodes: readonly AstNode[],
    span: AstNode['span'],
    scope: RuntimeScope | null,
  ): FormulaValue => {
    // 1. Lazy / Special Control Forms
    if (!isMethod) {
      if (name === 'if') {
        const cond = argNodes[0] ? evalNode(argNodes[0], scope) : false;
        return isFormulaTruthy(cond)
          ? argNodes[1]
            ? evalNode(argNodes[1], scope)
            : null
          : argNodes[2]
            ? evalNode(argNodes[2], scope)
            : null;
      }
      if (name === 'ifs') {
        for (let i = 0; i + 1 < argNodes.length; i += 2) {
          if (isFormulaTruthy(evalNode(argNodes[i]!, scope))) {
            return evalNode(argNodes[i + 1]!, scope);
          }
        }
        return argNodes.length % 2 === 1 ? evalNode(argNodes[argNodes.length - 1]!, scope) : null;
      }
      if (name === 'and') {
        for (let i = 0; i < argNodes.length; i++) {
          if (!isFormulaTruthy(evalNode(argNodes[i]!, scope))) return false;
        }
        return true;
      }
      if (name === 'or') {
        for (let i = 0; i < argNodes.length; i++) {
          if (isFormulaTruthy(evalNode(argNodes[i]!, scope))) return true;
        }
        return false;
      }
      if (name === 'let') {
        if (argNodes.length < 3 || argNodes[0]!.kind !== 'Identifier') return null;
        const val = evalNode(argNodes[1]!, scope);
        const child: RuntimeScope = {
          parent: scope,
          bindings: new Map([[argNodes[0]!.name, val]]),
        };
        return evalNode(argNodes[2]!, child);
      }
      if (name === 'lets') {
        if (argNodes.length < 3) return null;
        let currentScope: RuntimeScope | null = scope;
        const bindings = new Map<string, FormulaValue>();
        currentScope = { parent: scope, bindings };
        for (let i = 0; i + 1 < argNodes.length - 1; i += 2) {
          const varNode = argNodes[i]!;
          const val = evalNode(argNodes[i + 1]!, currentScope);
          if (varNode.kind === 'Identifier') {
            bindings.set(varNode.name, val);
          }
        }
        return evalNode(argNodes[argNodes.length - 1]!, currentScope);
      }
    }

    // 2. Relation / Page `.prop("...")` method
    if (isMethod && name === 'prop') {
      if (!isPageValue(receiver)) return null;
      const propNameVal = argNodes[0] ? evalNode(argNodes[0], scope) : null;
      if (typeof propNameVal !== 'string') return null;
      if (propNameVal === 'title' || propNameVal === 'Name') {
        const fromProps = lookupPageProperty(receiver.properties, propNameVal);
        return fromProps !== null ? fromProps : receiver.title;
      }
      return lookupPageProperty(receiver.properties, propNameVal);
    }

    // 3. Higher-order List Methods (lazy lambda arg)
    if (
      name === 'filter' ||
      name === 'map' ||
      name === 'find' ||
      name === 'findIndex' ||
      name === 'some' ||
      name === 'every' ||
      name === 'sort'
    ) {
      const listVal = isMethod ? receiver : argNodes[0] ? evalNode(argNodes[0], scope) : null;
      const lambdaNode = isMethod ? argNodes[0] : argNodes[1];
      const list = asList(listVal);

      if (name === 'sort' && !lambdaNode) {
        return fnSortNatural(list);
      }
      if (!lambdaNode) {
        return name === 'findIndex' ? -1 : name === 'some' || name === 'every' ? false : [];
      }

      const bindings = new Map<string, FormulaValue>();
      const childScope: RuntimeScope = { parent: scope, bindings };

      if (name === 'filter') {
        const out: FormulaValue[] = [];
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          if (isFormulaTruthy(evalNode(lambdaNode, childScope))) {
            out.push(list[i]!);
          }
        }
        trackMemory(out.length, span);
        return out;
      }

      if (name === 'map') {
        const out: FormulaValue[] = new Array(list.length);
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          out[i] = evalNode(lambdaNode, childScope);
        }
        trackMemory(out.length, span);
        return out;
      }

      if (name === 'find') {
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          if (isFormulaTruthy(evalNode(lambdaNode, childScope))) {
            return list[i]!;
          }
        }
        return null;
      }

      if (name === 'findIndex') {
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          if (isFormulaTruthy(evalNode(lambdaNode, childScope))) {
            return i;
          }
        }
        return -1;
      }

      if (name === 'some') {
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          if (isFormulaTruthy(evalNode(lambdaNode, childScope))) {
            return true;
          }
        }
        return false;
      }

      if (name === 'every') {
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          if (!isFormulaTruthy(evalNode(lambdaNode, childScope))) {
            return false;
          }
        }
        return true;
      }

      if (name === 'sort') {
        const keyed: Array<{ item: FormulaValue; key: FormulaValue }> = new Array(list.length);
        for (let i = 0; i < list.length; i++) {
          tick(span);
          bindings.set('current', list[i]!);
          bindings.set('index', i);
          keyed[i] = { item: list[i]!, key: evalNode(lambdaNode, childScope) };
        }
        keyed.sort((a, b) => compareFormulaValues(a.key, b.key));
        return keyed.map((k) => k.item);
      }
    }

    // 4. Eager Standard Functions
    const args: FormulaValue[] = isMethod ? [receiver] : [];
    for (let i = 0; i < argNodes.length; i++) {
      args.push(evalNode(argNodes[i]!, scope));
    }

    switch (name) {
      // Logic
      case 'not':
        return !isFormulaTruthy(args[0] ?? null);
      case 'empty':
        return isFormulaEmpty(args[0] ?? null);
      case 'equal':
        return formulaValuesEqual(args[0] ?? null, args[1] ?? null);
      case 'unequal':
        return !formulaValuesEqual(args[0] ?? null, args[1] ?? null);
      case 'and':
        return args.every((a) => isFormulaTruthy(a));
      case 'or':
        return args.some((a) => isFormulaTruthy(a));

      // Math
      case 'abs':
        return fnAbs(args[0] ?? null);
      case 'ceil':
        return fnCeil(args[0] ?? null);
      case 'floor':
        return fnFloor(args[0] ?? null);
      case 'round':
        return fnRound(args[0] ?? null);
      case 'min':
        return fnMin(args);
      case 'max':
        return fnMax(args);
      case 'sum':
        return fnSum(args);
      case 'mean':
        return fnMean(args);
      case 'median':
        return fnMedian(args);
      case 'mod':
        return fnMod(args[0] ?? null, args[1] ?? null);
      case 'pow':
        return fnPow(args[0] ?? null, args[1] ?? null);
      case 'sqrt':
        return fnSqrt(args[0] ?? null);
      case 'ln':
        return fnLn(args[0] ?? null);
      case 'log10':
        return fnLog10(args[0] ?? null);
      case 'log2':
        return fnLog2(args[0] ?? null);
      case 'exp':
        return fnExp(args[0] ?? null);
      case 'sign':
        return fnSign(args[0] ?? null);
      case 'pi':
        return fnPi();
      case 'e':
        return fnE();
      case 'toNumber':
        return fnToNumber(args[0] ?? null);

      // Text & Regex
      case 'concat':
        return fnConcat(args, limits);
      case 'contains':
        return fnContains(args[0] ?? null, args[1] ?? null);
      case 'length':
        return fnLength(args[0] ?? null);
      case 'lower':
        return fnLower(args[0] ?? null);
      case 'upper':
        return fnUpper(args[0] ?? null);
      case 'replace':
        return fnReplace(args[0] ?? null, args[1] ?? null, args[2] ?? null, limits);
      case 'replaceAll':
        return fnReplaceAll(args[0] ?? null, args[1] ?? null, args[2] ?? null, limits);
      case 'test':
        return fnTest(args[0] ?? null, args[1] ?? null, limits);
      case 'match':
        return fnMatch(args[0] ?? null, args[1] ?? null, limits);
      case 'split':
        return fnSplit(args[0] ?? null, args[1] ?? null, limits);
      case 'slice':
        return fnSlice(args[0] ?? null, args[1] ?? null, args[2]);
      case 'substring':
        return fnSubstring(args[0] ?? null, args[1] ?? null, args[2]);
      case 'trim':
        return fnTrim(args[0] ?? null);
      case 'repeat':
        return fnRepeat(args[0] ?? null, args[1] ?? null, limits);
      case 'padStart':
        return fnPadStart(args[0] ?? null, args[1] ?? null, args[2], limits);
      case 'padEnd':
        return fnPadEnd(args[0] ?? null, args[1] ?? null, args[2], limits);
      case 'format':
        return fnFormat(args[0] ?? null);
      case 'style':
        return fnStyle(args);
      case 'unstyle':
        return fnUnstyle(args);
      case 'link':
        return fnLink(args[0] ?? null, args[1] ?? null);

      // Dates
      case 'now':
        return fnNow(dateCtx);
      case 'today':
        return fnToday(dateCtx);
      case 'dateAdd':
        return fnDateAdd(args[0] ?? null, args[1] ?? null, args[2] ?? null);
      case 'dateSubtract':
        return fnDateSubtract(args[0] ?? null, args[1] ?? null, args[2] ?? null);
      case 'dateBetween':
        return fnDateBetween(args[0] ?? null, args[1] ?? null, args[2] ?? null);
      case 'dateRange':
        return fnDateRange(args[0] ?? null, args[1] ?? null);
      case 'dateStart':
        return fnDateStart(args[0] ?? null);
      case 'dateEnd':
        return fnDateEnd(args[0] ?? null);
      case 'timestamp':
        return fnTimestamp(args[0] ?? null);
      case 'fromTimestamp':
        return fnFromTimestamp(args[0] ?? null);
      case 'formatDate':
        return fnFormatDate(args[0] ?? null, args[1] ?? null, dateCtx);
      case 'parseDate':
        return fnParseDate(args[0] ?? null);
      case 'year':
        return fnYear(args[0] ?? null, dateCtx);
      case 'month':
        return fnMonth(args[0] ?? null, dateCtx);
      case 'date':
        return fnDate(args[0] ?? null, dateCtx);
      case 'day':
        return fnDay(args[0] ?? null, dateCtx);
      case 'hour':
        return fnHour(args[0] ?? null, dateCtx);
      case 'minute':
        return fnMinute(args[0] ?? null, dateCtx);
      case 'week':
        return fnWeek(args[0] ?? null, dateCtx);

      // Lists
      case 'at':
        return fnAt(args[0] ?? null, args[1] ?? null);
      case 'first':
        return fnFirst(args[0] ?? null);
      case 'last':
        return fnLast(args[0] ?? null);
      case 'reverse':
        return fnReverse(args[0] ?? null);
      case 'join':
        return fnJoin(args[0] ?? null, args[1] ?? null, limits);
      case 'unique':
        return fnUnique(args[0] ?? null);
      case 'includes':
        return fnIncludes(args[0] ?? null, args[1] ?? null);
      case 'flat':
        return fnFlat(args[0] ?? null, args[1], limits);

      default:
        throw new FormulaError('EVAL_UNKNOWN_FUNCTION', `Unknown function "${name}"`, span);
    }
  };

  try {
    const value = evalNode(compiled.ast, null);
    return { value, stepsUsed: steps };
  } catch (err) {
    if (err instanceof FormulaError) {
      return { value: null, stepsUsed: steps, error: err };
    }
    return {
      value: null,
      stepsUsed: steps,
      error: new FormulaError(
        'EVAL_RUNTIME_ERROR',
        err instanceof Error ? err.message : String(err),
      ),
    };
  }
}

export function evaluateFormula(
  source: string,
  ctx: EvalContext = {},
  compileOptions: CompileOptions = {},
): EvalResult {
  const compiled = compileFormula(source, compileOptions);
  return evaluateCompiled(compiled, ctx);
}

/**
 * Evaluates a pre-compiled formula across a batch of rows efficiently.
 */
export function evaluateBatch(
  compiled: CompiledFormula,
  rows: readonly Readonly<Record<string, FormulaValue>>[],
  options: Omit<EvalContext, 'properties' | 'getProperty'> = {},
): EvalResult[] {
  const out: EvalResult[] = new Array(rows.length);
  const sharedNow = options.now ?? new Date();
  const sharedTz = options.timezone ?? 'UTC';
  for (let i = 0; i < rows.length; i++) {
    out[i] = evaluateCompiled(compiled, {
      ...options,
      properties: rows[i]!,
      now: sharedNow,
      timezone: sharedTz,
    });
  }
  return out;
}
