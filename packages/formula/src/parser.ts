import { type AstNode, type BinaryOperator, type UnaryOperator } from './ast.js';
import { type Token, type TokenKind, tokenize } from './lexer.js';
import {
  DEFAULT_EVALUATION_LIMITS,
  type FormulaDiagnostic,
  ZERO_SPAN,
  mergeSpans,
} from './types.js';

export interface ParseOptions {
  maxAstDepth?: number;
}

export interface ParseResult {
  readonly ast: AstNode | null;
  readonly diagnostics: readonly FormulaDiagnostic[];
  readonly maxDepthReached: number;
}

export function parseFormula(source: string, options: ParseOptions = {}): ParseResult {
  const maxAstDepth = options.maxAstDepth ?? DEFAULT_EVALUATION_LIMITS.maxAstDepth;
  const lexResult = tokenize(source);
  const tokens = lexResult.tokens;
  const diagnostics: FormulaDiagnostic[] = [...lexResult.diagnostics];

  let pos = 0;
  let currentDepth = 0;
  let maxDepthReached = 0;
  let depthExceeded = false;

  const peek = (offset = 0): Token => {
    const idx = pos + offset;
    return idx < tokens.length ? tokens[idx]! : tokens[tokens.length - 1]!;
  };

  const advance = (): Token => {
    const tok = peek();
    if (pos < tokens.length - 1) pos++;
    return tok;
  };

  const match = (kind: TokenKind): Token | null => {
    if (peek().kind === kind) {
      return advance();
    }
    return null;
  };

  const enterDepth = (span = peek().span): boolean => {
    currentDepth++;
    if (currentDepth > maxDepthReached) {
      maxDepthReached = currentDepth;
    }
    if (currentDepth > maxAstDepth) {
      if (!depthExceeded) {
        depthExceeded = true;
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_MAX_DEPTH',
          message: `Formula nesting depth exceeds maximum allowed depth of ${maxAstDepth}`,
          span,
          hint: 'Simplify deeply nested expressions or split them into `let()` variables.',
        });
      }
      return false;
    }
    return true;
  };

  const leaveDepth = (): void => {
    currentDepth = Math.max(0, currentDepth - 1);
  };

  // Empty source is allowed (returns null AST, no error unless caller requires non-empty)
  if (peek().kind === 'eof') {
    return { ast: null, diagnostics, maxDepthReached: 0 };
  }

  const parseExpression = (): AstNode => parseTernary();

  const parseTernary = (): AstNode => {
    if (!enterDepth()) {
      const tok = advance();
      leaveDepth();
      return { kind: 'BooleanLiteral', value: false, span: tok.span };
    }
    try {
      const condition = parseLogicalOr();
      if (match('question')) {
        const consequent = parseExpression();
        if (!match('colon')) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_COLON',
            message: `Expected ":" in ternary expression, found "${peek().raw || 'end of input'}"`,
            span: peek().span,
            hint: 'Ternary expressions have the form `condition ? thenValue : elseValue`.',
          });
          return {
            kind: 'TernaryExpr',
            condition,
            consequent,
            alternate: { kind: 'StringLiteral', value: '', span: peek().span },
            span: mergeSpans(condition.span, consequent.span),
          };
        }
        const alternate = parseTernary();
        return {
          kind: 'TernaryExpr',
          condition,
          consequent,
          alternate,
          span: mergeSpans(condition.span, alternate.span),
        };
      }
      return condition;
    } finally {
      leaveDepth();
    }
  };

  const isInfixKeyword = (word: string): boolean => {
    const tok = peek();
    return tok.kind === 'identifier' && tok.raw === word && peek(1).kind !== 'lparen';
  };

  const parseLogicalOr = (): AstNode => {
    let left = parseLogicalAnd();
    while (peek().kind === 'or_or' || isInfixKeyword('or')) {
      advance();
      const right = parseLogicalAnd();
      left = {
        kind: 'BinaryExpr',
        operator: '||',
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseLogicalAnd = (): AstNode => {
    let left = parseEquality();
    while (peek().kind === 'and_and' || isInfixKeyword('and')) {
      advance();
      const right = parseEquality();
      left = {
        kind: 'BinaryExpr',
        operator: '&&',
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseEquality = (): AstNode => {
    let left = parseComparison();
    while (peek().kind === 'eq' || peek().kind === 'neq') {
      const opTok = advance();
      const operator: BinaryOperator = opTok.kind === 'eq' ? '==' : '!=';
      const right = parseComparison();
      left = {
        kind: 'BinaryExpr',
        operator,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseComparison = (): AstNode => {
    let left = parseAdditive();
    while (
      peek().kind === 'lt' ||
      peek().kind === 'lte' ||
      peek().kind === 'gt' ||
      peek().kind === 'gte'
    ) {
      const opTok = advance();
      const operator: BinaryOperator =
        opTok.kind === 'lt'
          ? '<'
          : opTok.kind === 'lte'
            ? '<='
            : opTok.kind === 'gt'
              ? '>'
              : '>=';
      const right = parseAdditive();
      left = {
        kind: 'BinaryExpr',
        operator,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseAdditive = (): AstNode => {
    let left = parseMultiplicative();
    while (peek().kind === 'plus' || peek().kind === 'minus') {
      const opTok = advance();
      const operator: BinaryOperator = opTok.kind === 'plus' ? '+' : '-';
      const right = parseMultiplicative();
      left = {
        kind: 'BinaryExpr',
        operator,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseMultiplicative = (): AstNode => {
    let left = parseUnary();
    while (peek().kind === 'star' || peek().kind === 'slash' || peek().kind === 'percent') {
      const opTok = advance();
      const operator: BinaryOperator =
        opTok.kind === 'star' ? '*' : opTok.kind === 'slash' ? '/' : '%';
      const right = parseUnary();
      left = {
        kind: 'BinaryExpr',
        operator,
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseUnary = (): AstNode => {
    const tok = peek();
    if (
      tok.kind === 'minus' ||
      tok.kind === 'plus' ||
      tok.kind === 'bang' ||
      (tok.kind === 'identifier' && tok.raw === 'not' && peek(1).kind !== 'lparen')
    ) {
      if (!enterDepth(tok.span)) {
        advance();
        leaveDepth();
        return { kind: 'BooleanLiteral', value: false, span: tok.span };
      }
      try {
        advance();
        const operator: UnaryOperator =
          tok.kind === 'minus' ? '-' : tok.kind === 'plus' ? '+' : '!';
        const argument = parseUnary();
        return {
          kind: 'UnaryExpr',
          operator,
          argument,
          span: mergeSpans(tok.span, argument.span),
        };
      } finally {
        leaveDepth();
      }
    }
    return parseExponent();
  };

  const parseExponent = (): AstNode => {
    const left = parsePostfix();
    if (match('caret')) {
      const right = parseUnary(); // right-associative and allows 2 ^ -3
      return {
        kind: 'BinaryExpr',
        operator: '^',
        left,
        right,
        span: mergeSpans(left.span, right.span),
      };
    }
    return left;
  };

  const parseArgumentList = (openSpan: Token['span']): { args: AstNode[]; endSpan: Token['span'] } => {
    const args: AstNode[] = [];
    if (peek().kind === 'rparen') {
      const closeTok = advance();
      return { args, endSpan: closeTok.span };
    }
    while (peek().kind !== 'eof') {
      args.push(parseExpression());
      if (match('comma')) {
        if (peek().kind === 'rparen') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_TRAILING_COMMA',
            message: 'Unexpected trailing comma in argument list',
            span: peek().span,
            hint: 'Remove the trailing comma before `)`.',
          });
          break;
        }
        continue;
      }
      break;
    }
    const closeTok = match('rparen');
    if (!closeTok) {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_EXPECTED_RPAREN',
        message: `Expected ")" to close argument list, found "${peek().raw || 'end of input'}"`,
        span: peek().span,
        hint: 'Add a closing `)` matching the opening `(`.',
      });
      return { args, endSpan: args.length > 0 ? args[args.length - 1]!.span : openSpan };
    }
    return { args, endSpan: closeTok.span };
  };

  const parsePostfix = (): AstNode => {
    let expr = parsePrimary();
    while (peek().kind === 'dot') {
      advance(); // consume '.'
      const memberTok = peek();
      if (memberTok.kind !== 'identifier') {
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_EXPECTED_MEMBER',
          message: `Expected method or property name after ".", found "${memberTok.raw || 'end of input'}"`,
          span: memberTok.span,
          hint: 'Use dot-chaining like `value.length()` or `current.prop("Name")`.',
        });
        break;
      }
      advance();
      if (peek().kind === 'lparen') {
        const openTok = advance();
        const { args, endSpan } = parseArgumentList(openTok.span);
        expr = {
          kind: 'MethodCallExpr',
          receiver: expr,
          method: memberTok.raw,
          methodSpan: memberTok.span,
          args,
          span: mergeSpans(expr.span, endSpan),
        };
      } else {
        expr = {
          kind: 'MemberAccess',
          object: expr,
          property: memberTok.raw,
          propertySpan: memberTok.span,
          span: mergeSpans(expr.span, memberTok.span),
        };
      }
    }
    return expr;
  };

  const parsePrimary = (): AstNode => {
    const tok = peek();

    if (tok.kind === 'number') {
      advance();
      return { kind: 'NumberLiteral', value: tok.value as number, span: tok.span };
    }

    if (tok.kind === 'string') {
      advance();
      return { kind: 'StringLiteral', value: tok.value as string, span: tok.span };
    }

    if (tok.kind === 'boolean') {
      advance();
      return { kind: 'BooleanLiteral', value: tok.value as boolean, span: tok.span };
    }

    // List literal: [a, b, c]
    if (tok.kind === 'lbracket') {
      if (!enterDepth(tok.span)) {
        advance();
        leaveDepth();
        return { kind: 'ListLiteral', elements: [], span: tok.span };
      }
      try {
        advance();
        const elements: AstNode[] = [];
        if (peek().kind !== 'rbracket') {
          while (peek().kind !== 'eof') {
            elements.push(parseExpression());
            if (match('comma')) {
              if (peek().kind === 'rbracket') break;
              continue;
            }
            break;
          }
        }
        const closeTok = match('rbracket');
        if (!closeTok) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_RBRACKET',
            message: `Expected "]" to close list literal, found "${peek().raw || 'end of input'}"`,
            span: peek().span,
          });
          return {
            kind: 'ListLiteral',
            elements,
            span: mergeSpans(tok.span, elements[elements.length - 1]?.span ?? tok.span),
          };
        }
        return {
          kind: 'ListLiteral',
          elements,
          span: mergeSpans(tok.span, closeTok.span),
        };
      } finally {
        leaveDepth();
      }
    }

    // Parenthesized expression
    if (tok.kind === 'lparen') {
      if (!enterDepth(tok.span)) {
        advance();
        leaveDepth();
        return { kind: 'NumberLiteral', value: 0, span: tok.span };
      }
      try {
        advance();
        const inner = parseExpression();
        if (!match('rparen')) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_RPAREN',
            message: `Expected ")" to close parenthesized expression, found "${peek().raw || 'end of input'}"`,
            span: peek().span,
          });
        }
        return inner;
      } finally {
        leaveDepth();
      }
    }

    // Identifier, prop("..."), or function call
    if (tok.kind === 'identifier') {
      advance();
      if (peek().kind === 'lparen') {
        const openTok = advance();
        const { args, endSpan } = parseArgumentList(openTok.span);
        const fullSpan = mergeSpans(tok.span, endSpan);
        if (tok.raw === 'prop') {
          if (args.length !== 1 || args[0]!.kind !== 'StringLiteral') {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_INVALID_PROP',
              message: 'prop() requires a single string literal property name, e.g. prop("Price")',
              span: fullSpan,
              hint: 'Pass the exact property name as a quoted string.',
            });
            return {
              kind: 'PropRef',
              propertyName: args[0]?.kind === 'StringLiteral' ? args[0].value : '',
              span: fullSpan,
            };
          }
          return {
            kind: 'PropRef',
            propertyName: args[0]!.value,
            span: fullSpan,
          };
        }
        return {
          kind: 'CallExpr',
          callee: tok.raw,
          calleeSpan: tok.span,
          args,
          span: fullSpan,
        };
      }
      return { kind: 'Identifier', name: tok.raw, span: tok.span };
    }

    // Unexpected token
    diagnostics.push({
      severity: 'error',
      code: 'PARSE_UNEXPECTED_TOKEN',
      message: `Unexpected token "${tok.raw || 'end of input'}"`,
      span: tok.span,
      hint: 'Expected a literal, property reference `prop("...")`, function call, or `(`. ',
    });
    if (tok.kind !== 'eof') {
      advance();
    }
    return { kind: 'StringLiteral', value: '', span: tok.span ?? ZERO_SPAN };
  };

  const ast = parseExpression();

  if (peek().kind !== 'eof') {
    const extra = peek();
    diagnostics.push({
      severity: 'error',
      code: 'PARSE_UNEXPECTED_TRAILING_TOKEN',
      message: `Unexpected token "${extra.raw}" after expression`,
      span: extra.span,
      hint: 'Check for missing operators or extra closing parentheses.',
    });
  }

  return { ast, diagnostics, maxDepthReached };
}
