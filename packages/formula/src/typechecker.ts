import { type AstNode } from './ast.js';
import { type FormulaDiagnostic, type FormulaType, type TypeInfo } from './types.js';

export interface PropertySchemaEntry {
  readonly type: FormulaType;
  readonly elementType?: FormulaType;
  /** Optional nested property types for relation targets (`page` / `list<page>`). */
  readonly targetProperties?: Readonly<Record<string, PropertySchemaEntry>>;
}

export type PropertySchemaMap = Readonly<Record<string, PropertySchemaEntry | FormulaType>>;

export interface TypecheckOptions {
  readonly properties?: PropertySchemaMap;
  /** When true, unknown `prop("...")` names produce an error diagnostic. Defaults to true if `properties` is provided. */
  readonly strictProperties?: boolean;
}

export interface TypecheckResult {
  readonly returnType: FormulaType;
  readonly elementType?: FormulaType;
  readonly diagnostics: readonly FormulaDiagnostic[];
}

interface FunctionSig {
  readonly minArgs: number;
  readonly maxArgs: number; // Infinity for variadic
  readonly returns: FormulaType | ((args: readonly TypeInfo[]) => TypeInfo);
  readonly higherOrderArgIndex?: number;
  readonly methodOnly?: boolean;
}

const HIGHER_ORDER_LIST_METHODS = new Set([
  'filter',
  'map',
  'find',
  'findIndex',
  'some',
  'every',
  'sort',
]);

const FUNCTION_SIGNATURES: Readonly<Record<string, FunctionSig>> = {
  // Logic & Control
  if: {
    minArgs: 3,
    maxArgs: 3,
    returns: (args) => unifyTypes(args[1] ?? { type: 'any' }, args[2] ?? { type: 'any' }),
  },
  ifs: {
    minArgs: 3,
    maxArgs: Infinity,
    returns: (args) => {
      let acc: TypeInfo = args[1] ?? { type: 'any' };
      for (let i = 3; i < args.length; i += 2) {
        acc = unifyTypes(acc, args[i]!);
      }
      if (args.length % 2 === 1) {
        acc = unifyTypes(acc, args[args.length - 1]!);
      }
      return acc;
    },
  },
  and: { minArgs: 2, maxArgs: Infinity, returns: 'boolean' },
  or: { minArgs: 2, maxArgs: Infinity, returns: 'boolean' },
  not: { minArgs: 1, maxArgs: 1, returns: 'boolean' },
  empty: { minArgs: 1, maxArgs: 1, returns: 'boolean' },
  let: { minArgs: 3, maxArgs: 3, returns: (args) => args[2] ?? { type: 'any' } },
  lets: {
    minArgs: 3,
    maxArgs: Infinity,
    returns: (args) => args[args.length - 1] ?? { type: 'any' },
  },
  equal: { minArgs: 2, maxArgs: 2, returns: 'boolean' },
  unequal: { minArgs: 2, maxArgs: 2, returns: 'boolean' },

  // Math
  abs: { minArgs: 1, maxArgs: 1, returns: 'number' },
  ceil: { minArgs: 1, maxArgs: 1, returns: 'number' },
  floor: { minArgs: 1, maxArgs: 1, returns: 'number' },
  round: { minArgs: 1, maxArgs: 1, returns: 'number' },
  min: { minArgs: 1, maxArgs: Infinity, returns: 'number' },
  max: { minArgs: 1, maxArgs: Infinity, returns: 'number' },
  sum: { minArgs: 1, maxArgs: Infinity, returns: 'number' },
  mean: { minArgs: 1, maxArgs: Infinity, returns: 'number' },
  median: { minArgs: 1, maxArgs: Infinity, returns: 'number' },
  mod: { minArgs: 2, maxArgs: 2, returns: 'number' },
  pow: { minArgs: 2, maxArgs: 2, returns: 'number' },
  sqrt: { minArgs: 1, maxArgs: 1, returns: 'number' },
  ln: { minArgs: 1, maxArgs: 1, returns: 'number' },
  log10: { minArgs: 1, maxArgs: 1, returns: 'number' },
  log2: { minArgs: 1, maxArgs: 1, returns: 'number' },
  exp: { minArgs: 1, maxArgs: 1, returns: 'number' },
  sign: { minArgs: 1, maxArgs: 1, returns: 'number' },
  pi: { minArgs: 0, maxArgs: 0, returns: 'number' },
  e: { minArgs: 0, maxArgs: 0, returns: 'number' },
  toNumber: { minArgs: 1, maxArgs: 1, returns: 'number' },

  // Text & Regex (and polymorphic list functions)
  concat: {
    minArgs: 1,
    maxArgs: Infinity,
    returns: (args) => {
      if (args[0]?.type === 'list')
        return { type: 'list', elementType: args[0].elementType ?? 'any' };
      if (args.some((a) => a.type === 'rich_text')) return { type: 'rich_text' };
      return { type: 'string' };
    },
  },
  contains: { minArgs: 2, maxArgs: 2, returns: 'boolean' },
  length: { minArgs: 1, maxArgs: 1, returns: 'number' },
  lower: { minArgs: 1, maxArgs: 1, returns: 'string' },
  upper: { minArgs: 1, maxArgs: 1, returns: 'string' },
  replace: { minArgs: 3, maxArgs: 3, returns: 'string' },
  replaceAll: { minArgs: 3, maxArgs: 3, returns: 'string' },
  test: { minArgs: 2, maxArgs: 2, returns: 'boolean' },
  match: { minArgs: 2, maxArgs: 2, returns: () => ({ type: 'list', elementType: 'string' }) },
  split: { minArgs: 2, maxArgs: 2, returns: () => ({ type: 'list', elementType: 'string' }) },
  slice: {
    minArgs: 2,
    maxArgs: 3,
    returns: (args) =>
      args[0]?.type === 'list'
        ? { type: 'list', elementType: args[0].elementType ?? 'any' }
        : { type: 'string' },
  },
  substring: { minArgs: 2, maxArgs: 3, returns: 'string' },
  trim: { minArgs: 1, maxArgs: 1, returns: 'string' },
  repeat: { minArgs: 2, maxArgs: 2, returns: 'string' },
  padStart: { minArgs: 2, maxArgs: 3, returns: 'string' },
  padEnd: { minArgs: 2, maxArgs: 3, returns: 'string' },
  format: { minArgs: 1, maxArgs: 1, returns: 'string' },
  style: { minArgs: 2, maxArgs: Infinity, returns: 'rich_text' },
  unstyle: {
    minArgs: 1,
    maxArgs: Infinity,
    returns: (args) => (args.length === 1 ? { type: 'string' } : { type: 'rich_text' }),
  },
  link: { minArgs: 2, maxArgs: 2, returns: 'rich_text' },

  // Dates
  now: { minArgs: 0, maxArgs: 0, returns: 'date' },
  today: { minArgs: 0, maxArgs: 0, returns: 'date' },
  dateAdd: { minArgs: 3, maxArgs: 3, returns: 'date' },
  dateSubtract: { minArgs: 3, maxArgs: 3, returns: 'date' },
  dateBetween: { minArgs: 3, maxArgs: 3, returns: 'number' },
  dateRange: { minArgs: 2, maxArgs: 2, returns: 'date' },
  dateStart: { minArgs: 1, maxArgs: 1, returns: 'date' },
  dateEnd: { minArgs: 1, maxArgs: 1, returns: 'date' },
  timestamp: { minArgs: 1, maxArgs: 1, returns: 'number' },
  fromTimestamp: { minArgs: 1, maxArgs: 1, returns: 'date' },
  formatDate: { minArgs: 2, maxArgs: 2, returns: 'string' },
  parseDate: { minArgs: 1, maxArgs: 1, returns: 'date' },
  year: { minArgs: 1, maxArgs: 1, returns: 'number' },
  month: { minArgs: 1, maxArgs: 1, returns: 'number' },
  date: { minArgs: 1, maxArgs: 1, returns: 'number' },
  day: { minArgs: 1, maxArgs: 1, returns: 'number' },
  hour: { minArgs: 1, maxArgs: 1, returns: 'number' },
  minute: { minArgs: 1, maxArgs: 1, returns: 'number' },
  week: { minArgs: 1, maxArgs: 1, returns: 'number' },

  // Lists
  at: { minArgs: 2, maxArgs: 2, returns: (args) => ({ type: args[0]?.elementType ?? 'any' }) },
  first: { minArgs: 1, maxArgs: 1, returns: (args) => ({ type: args[0]?.elementType ?? 'any' }) },
  last: { minArgs: 1, maxArgs: 1, returns: (args) => ({ type: args[0]?.elementType ?? 'any' }) },
  sort: {
    minArgs: 1,
    maxArgs: 2,
    returns: (args) => ({ type: 'list', elementType: args[0]?.elementType ?? 'any' }),
    higherOrderArgIndex: 1,
  },
  reverse: {
    minArgs: 1,
    maxArgs: 1,
    returns: (args) => ({ type: 'list', elementType: args[0]?.elementType ?? 'any' }),
  },
  join: { minArgs: 2, maxArgs: 2, returns: 'string' },
  unique: {
    minArgs: 1,
    maxArgs: 1,
    returns: (args) => ({ type: 'list', elementType: args[0]?.elementType ?? 'any' }),
  },
  includes: { minArgs: 2, maxArgs: 2, returns: 'boolean' },
  find: {
    minArgs: 2,
    maxArgs: 2,
    returns: (args) => ({ type: args[0]?.elementType ?? 'any' }),
    higherOrderArgIndex: 1,
  },
  findIndex: {
    minArgs: 2,
    maxArgs: 2,
    returns: 'number',
    higherOrderArgIndex: 1,
  },
  filter: {
    minArgs: 2,
    maxArgs: 2,
    returns: (args) => ({ type: 'list', elementType: args[0]?.elementType ?? 'any' }),
    higherOrderArgIndex: 1,
  },
  some: {
    minArgs: 2,
    maxArgs: 2,
    returns: 'boolean',
    higherOrderArgIndex: 1,
  },
  every: {
    minArgs: 2,
    maxArgs: 2,
    returns: 'boolean',
    higherOrderArgIndex: 1,
  },
  map: {
    minArgs: 2,
    maxArgs: 2,
    returns: (args) => ({ type: 'list', elementType: args[1]?.type ?? 'any' }),
    higherOrderArgIndex: 1,
  },
  flat: {
    minArgs: 1,
    maxArgs: 2,
    returns: () => ({ type: 'list', elementType: 'any' }),
  },
  // Page / relation property access method: current.prop("Status")
  prop: {
    minArgs: 2,
    maxArgs: 2,
    returns: 'any',
    methodOnly: true,
  },
};

export const KNOWN_FUNCTION_NAMES: readonly string[] = Object.keys(FUNCTION_SIGNATURES);

function unifyTypes(a: TypeInfo, b: TypeInfo): TypeInfo {
  if (a.type === 'empty') return b;
  if (b.type === 'empty') return a;
  if (a.type === 'any' || b.type === 'any') return { type: 'any' };
  if (a.type === b.type) {
    if (a.type === 'list') {
      const elem = a.elementType === b.elementType ? a.elementType : 'any';
      return elem !== undefined ? { type: 'list', elementType: elem } : { type: 'list' };
    }
    return a;
  }
  if (
    (a.type === 'string' && b.type === 'rich_text') ||
    (a.type === 'rich_text' && b.type === 'string')
  ) {
    return { type: 'rich_text' };
  }
  return { type: 'any' };
}

function isStringLike(t: FormulaType): boolean {
  return t === 'string' || t === 'rich_text' || t === 'any' || t === 'empty';
}

function isNumberLike(t: FormulaType): boolean {
  return t === 'number' || t === 'any' || t === 'empty';
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

function suggestFunctionName(name: string): string | undefined {
  let best: string | undefined;
  let bestDist = 3;
  for (const candidate of KNOWN_FUNCTION_NAMES) {
    const dist = levenshtein(name, candidate);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function normalizeSchemaEntry(entry: PropertySchemaEntry | FormulaType): TypeInfo {
  if (typeof entry === 'string') {
    return { type: entry };
  }
  return entry.elementType !== undefined
    ? { type: entry.type, elementType: entry.elementType }
    : { type: entry.type };
}

export function typecheckAst(ast: AstNode | null, options: TypecheckOptions = {}): TypecheckResult {
  if (!ast) {
    return { returnType: 'empty', diagnostics: [] };
  }

  const diagnostics: FormulaDiagnostic[] = [];
  const propsMap = options.properties;
  const strictProps = options.strictProperties ?? propsMap !== undefined;

  // Case-insensitive lookup helper for property names
  const propLookup = new Map<
    string,
    { entry: PropertySchemaEntry | FormulaType; exactName: string }
  >();
  if (propsMap) {
    for (const [k, v] of Object.entries(propsMap)) {
      propLookup.set(k, { entry: v, exactName: k });
      propLookup.set(k.toLowerCase(), { entry: v, exactName: k });
    }
  }

  const checkNode = (node: AstNode, scope: ReadonlyMap<string, TypeInfo>): TypeInfo => {
    switch (node.kind) {
      case 'NumberLiteral':
        return { type: 'number' };
      case 'StringLiteral':
        return { type: 'string' };
      case 'BooleanLiteral':
        return { type: 'boolean' };

      case 'ListLiteral': {
        if (node.elements.length === 0) {
          return { type: 'list', elementType: 'any' };
        }
        let elemType = checkNode(node.elements[0]!, scope);
        for (let i = 1; i < node.elements.length; i++) {
          elemType = unifyTypes(elemType, checkNode(node.elements[i]!, scope));
        }
        return { type: 'list', elementType: elemType.type };
      }

      case 'PropRef': {
        if (!propsMap) {
          return { type: 'any' };
        }
        const hit =
          propLookup.get(node.propertyName) ?? propLookup.get(node.propertyName.toLowerCase());
        if (!hit) {
          if (strictProps) {
            diagnostics.push({
              severity: 'error',
              code: 'TYPE_UNKNOWN_PROPERTY',
              message: `Unknown property "${node.propertyName}"`,
              span: node.span,
              hint: 'Check the exact property name in the database schema.',
            });
          }
          return { type: 'any' };
        }
        return normalizeSchemaEntry(hit.entry);
      }

      case 'Identifier': {
        if (node.name === 'pi' || node.name === 'e') {
          return { type: 'number' };
        }
        if (node.name === 'empty') {
          return { type: 'empty' };
        }
        const bound = scope.get(node.name);
        if (bound) {
          return bound;
        }
        if (node.name === 'current' || node.name === 'index') {
          diagnostics.push({
            severity: 'error',
            code: 'TYPE_UNBOUND_CURRENT',
            message: `"${node.name}" can only be used inside a list higher-order function (filter, map, find, some, every, sort)`,
            span: node.span,
          });
          return { type: 'any' };
        }
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_UNKNOWN_IDENTIFIER',
          message: `Unknown identifier "${node.name}"`,
          span: node.span,
          hint: `Use prop("${node.name}") to reference a database property, or define "${node.name}" with let().`,
        });
        return { type: 'any' };
      }

      case 'UnaryExpr': {
        const arg = checkNode(node.argument, scope);
        if (node.operator === '!') {
          return { type: 'boolean' };
        }
        if (!isNumberLike(arg.type)) {
          diagnostics.push({
            severity: 'error',
            code: 'TYPE_MISMATCH',
            message: `Unary operator "${node.operator}" expects a number, got ${arg.type}`,
            span: node.span,
          });
        }
        return { type: 'number' };
      }

      case 'BinaryExpr': {
        const left = checkNode(node.left, scope);
        const right = checkNode(node.right, scope);
        switch (node.operator) {
          case '+': {
            if (left.type === 'rich_text' || right.type === 'rich_text') {
              return { type: 'rich_text' };
            }
            if (left.type === 'string' || right.type === 'string') {
              return { type: 'string' };
            }
            if (left.type === 'number' && right.type === 'number') {
              return { type: 'number' };
            }
            if (
              left.type === 'any' ||
              right.type === 'any' ||
              left.type === 'empty' ||
              right.type === 'empty'
            ) {
              return left.type === 'number' || right.type === 'number'
                ? { type: 'number' }
                : { type: 'any' };
            }
            diagnostics.push({
              severity: 'error',
              code: 'TYPE_MISMATCH',
              message: `Operator "+" cannot combine ${left.type} and ${right.type}`,
              span: node.span,
              hint: 'Use format() to convert values to strings before concatenating.',
            });
            return { type: 'any' };
          }
          case '-':
          case '*':
          case '/':
          case '%':
          case '^': {
            if (!isNumberLike(left.type) || !isNumberLike(right.type)) {
              diagnostics.push({
                severity: 'error',
                code: 'TYPE_MISMATCH',
                message: `Arithmetic operator "${node.operator}" expects numbers, got ${left.type} and ${right.type}`,
                span: node.span,
              });
            }
            return { type: 'number' };
          }
          case '==':
          case '!=':
          case '<':
          case '<=':
          case '>':
          case '>=':
          case '&&':
          case '||':
            return { type: 'boolean' };
        }
        return { type: 'any' };
      }

      case 'TernaryExpr': {
        checkNode(node.condition, scope);
        const cons = checkNode(node.consequent, scope);
        const alt = checkNode(node.alternate, scope);
        return unifyTypes(cons, alt);
      }

      case 'MemberAccess': {
        const objType = checkNode(node.object, scope);
        if (objType.type === 'page' || objType.type === 'person' || objType.type === 'any') {
          return { type: 'any' };
        }
        diagnostics.push({
          severity: 'warning',
          code: 'TYPE_MEMBER_ACCESS',
          message: `Property access ".${node.property}" on ${objType.type} may return empty`,
          span: node.propertySpan,
        });
        return { type: 'any' };
      }

      case 'CallExpr':
        return checkCall(node.callee, node.calleeSpan, node.args, null, node.span, scope);

      case 'MethodCallExpr': {
        const recvType = checkNode(node.receiver, scope);
        return checkCall(node.method, node.methodSpan, node.args, recvType, node.span, scope);
      }
    }
  };

  const checkCall = (
    name: string,
    nameSpan: AstNode['span'],
    rawArgs: readonly AstNode[],
    receiverType: TypeInfo | null,
    fullSpan: AstNode['span'],
    scope: ReadonlyMap<string, TypeInfo>,
  ): TypeInfo => {
    // Special forms: let / lets
    if (name === 'let' && receiverType === null) {
      if (rawArgs.length !== 3) {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_ARITY_MISMATCH',
          message: `let() expects 3 arguments (variable, value, body), got ${rawArgs.length}`,
          span: fullSpan,
        });
        return { type: 'any' };
      }
      const varNode = rawArgs[0]!;
      const valType = checkNode(rawArgs[1]!, scope);
      const nextScope = new Map(scope);
      if (varNode.kind === 'Identifier') {
        nextScope.set(varNode.name, valType);
      } else {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_INVALID_LET_BINDING',
          message: 'First argument to let() must be a variable identifier',
          span: varNode.span,
        });
      }
      return checkNode(rawArgs[2]!, nextScope);
    }

    if (name === 'lets' && receiverType === null) {
      if (rawArgs.length < 3 || rawArgs.length % 2 === 0) {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_ARITY_MISMATCH',
          message: `lets() expects an odd number of arguments >= 3 (var1, val1, ..., body), got ${rawArgs.length}`,
          span: fullSpan,
        });
        return { type: 'any' };
      }
      const nextScope = new Map(scope);
      for (let i = 0; i < rawArgs.length - 1; i += 2) {
        const varNode = rawArgs[i]!;
        const valType = checkNode(rawArgs[i + 1]!, nextScope);
        if (varNode.kind === 'Identifier') {
          nextScope.set(varNode.name, valType);
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'TYPE_INVALID_LET_BINDING',
            message: `Binding name at argument ${i + 1} of lets() must be an identifier`,
            span: varNode.span,
          });
        }
      }
      return checkNode(rawArgs[rawArgs.length - 1]!, nextScope);
    }

    const sig = FUNCTION_SIGNATURES[name];
    if (!sig || (sig.methodOnly && receiverType === null)) {
      const suggestion = suggestFunctionName(name);
      diagnostics.push({
        severity: 'error',
        code: 'TYPE_UNKNOWN_FUNCTION',
        message: `Unknown function "${name}"`,
        span: nameSpan,
        ...(suggestion ? { hint: `Did you mean "${suggestion}"?` } : {}),
      });
      for (const a of rawArgs) checkNode(a, scope);
      return { type: 'any' };
    }

    const effectiveArgCount = rawArgs.length + (receiverType !== null ? 1 : 0);
    if (effectiveArgCount < sig.minArgs || effectiveArgCount > sig.maxArgs) {
      const expected =
        sig.minArgs === sig.maxArgs
          ? `${sig.minArgs}`
          : sig.maxArgs === Infinity
            ? `at least ${sig.minArgs}`
            : `${sig.minArgs}–${sig.maxArgs}`;
      diagnostics.push({
        severity: 'error',
        code: 'TYPE_ARITY_MISMATCH',
        message: `Function "${name}" expects ${expected} argument(s), got ${effectiveArgCount}`,
        span: fullSpan,
      });
    }

    if (name === 'ifs' && effectiveArgCount >= 3 && effectiveArgCount % 2 === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'TYPE_ARITY_MISMATCH',
        message:
          'ifs() requires condition/value pairs plus a final fallback value (odd number of arguments)',
        span: fullSpan,
      });
    }

    const argTypes: TypeInfo[] = [];
    if (receiverType !== null) {
      argTypes.push(receiverType);
    }

    // Evaluate argument types, binding `current` and `index` for higher-order list functions
    const isHigherOrder = HIGHER_ORDER_LIST_METHODS.has(name);
    for (let i = 0; i < rawArgs.length; i++) {
      const effectiveIdx = i + (receiverType !== null ? 1 : 0);
      if (isHigherOrder && effectiveIdx === sig.higherOrderArgIndex) {
        const listType = argTypes[0] ?? { type: 'list', elementType: 'any' };
        const childScope = new Map(scope);
        childScope.set('current', { type: listType.elementType ?? 'any' });
        childScope.set('index', { type: 'number' });
        argTypes.push(checkNode(rawArgs[i]!, childScope));
      } else {
        argTypes.push(checkNode(rawArgs[i]!, scope));
      }
    }

    // Targeted argument type checks for common mistakes
    if ((name === 'dateAdd' || name === 'dateSubtract') && argTypes.length === 3) {
      if (
        argTypes[0]!.type !== 'date' &&
        argTypes[0]!.type !== 'any' &&
        argTypes[0]!.type !== 'empty'
      ) {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_MISMATCH',
          message: `${name}() expects a date as first argument, got ${argTypes[0]!.type}`,
          span: fullSpan,
        });
      }
      if (!isNumberLike(argTypes[1]!.type)) {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_MISMATCH',
          message: `${name}() expects a number as second argument, got ${argTypes[1]!.type}`,
          span: fullSpan,
        });
      }
      if (!isStringLike(argTypes[2]!.type)) {
        diagnostics.push({
          severity: 'error',
          code: 'TYPE_MISMATCH',
          message: `${name}() expects a unit string as third argument, got ${argTypes[2]!.type}`,
          span: fullSpan,
        });
      }
    }

    if (typeof sig.returns === 'function') {
      return sig.returns(argTypes);
    }
    return { type: sig.returns };
  };

  const result = checkNode(ast, new Map());
  return result.elementType !== undefined
    ? { returnType: result.type, elementType: result.elementType, diagnostics }
    : { returnType: result.type, diagnostics };
}
