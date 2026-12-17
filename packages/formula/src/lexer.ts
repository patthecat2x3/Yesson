import { type FormulaDiagnostic, type SourceSpan } from './types.js';

export type TokenKind =
  | 'number'
  | 'string'
  | 'boolean'
  | 'identifier'
  | 'plus'
  | 'minus'
  | 'star'
  | 'slash'
  | 'percent'
  | 'caret'
  | 'eq'
  | 'neq'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'and_and'
  | 'or_or'
  | 'bang'
  | 'question'
  | 'colon'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'comma'
  | 'dot'
  | 'eof';

export interface Token {
  readonly kind: TokenKind;
  readonly raw: string;
  readonly value?: string | number | boolean;
  readonly span: SourceSpan;
}

export interface LexResult {
  readonly tokens: readonly Token[];
  readonly diagnostics: readonly FormulaDiagnostic[];
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

export function tokenize(source: string): LexResult {
  const tokens: Token[] = [];
  const diagnostics: FormulaDiagnostic[] = [];

  let pos = 0;
  let line = 1;
  let col = 1;
  const len = source.length;

  const advance = (): string => {
    const ch = source[pos++]!;
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  const peek = (offset = 0): string => (pos + offset < len ? source[pos + offset]! : '');

  const makeSpan = (start: number, startLine: number, startCol: number): SourceSpan => ({
    start,
    end: pos,
    line: startLine,
    column: startCol,
    endLine: line,
    endColumn: col,
  });

  while (pos < len) {
    const ch = peek();

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Line comment //
    if (ch === '/' && peek(1) === '/') {
      while (pos < len && peek() !== '\n') {
        advance();
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && peek(1) === '*') {
      const start = pos;
      const startLine = line;
      const startCol = col;
      advance();
      advance();
      let closed = false;
      while (pos < len) {
        if (peek() === '*' && peek(1) === '/') {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX_UNTERMINATED_COMMENT',
          message: 'Unterminated block comment',
          span: makeSpan(start, startLine, startCol),
          hint: 'Close the block comment with `*/`.',
        });
      }
      continue;
    }

    const start = pos;
    const startLine = line;
    const startCol = col;

    // String literal ("..." or '...')
    if (ch === '"' || ch === "'") {
      const quote = advance();
      let value = '';
      let closed = false;
      while (pos < len) {
        const c = advance();
        if (c === quote) {
          closed = true;
          break;
        }
        if (c === '\\') {
          if (pos >= len) {
            break;
          }
          const esc = advance();
          switch (esc) {
            case 'n':
              value += '\n';
              break;
            case 'r':
              value += '\r';
              break;
            case 't':
              value += '\t';
              break;
            case '\\':
              value += '\\';
              break;
            case '"':
              value += '"';
              break;
            case "'":
              value += "'";
              break;
            case 'u': {
              const hex = source.slice(pos, pos + 4);
              if (/^[0-9a-fA-F]{4}$/.test(hex)) {
                for (let i = 0; i < 4; i++) advance();
                value += String.fromCharCode(parseInt(hex, 16));
              } else {
                diagnostics.push({
                  severity: 'error',
                  code: 'LEX_INVALID_UNICODE_ESCAPE',
                  message: `Invalid unicode escape sequence "\\u${hex}"`,
                  span: makeSpan(start, startLine, startCol),
                  hint: 'Use four hexadecimal digits after \\u, e.g. \\u0041.',
                });
              }
              break;
            }
            default:
              value += esc;
              break;
          }
        } else {
          value += c;
        }
      }
      const span = makeSpan(start, startLine, startCol);
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX_UNTERMINATED_STRING',
          message: 'Unterminated string literal',
          span,
          hint: `Add a matching closing ${quote} quote.`,
        });
      }
      tokens.push({
        kind: 'string',
        raw: source.slice(start, pos),
        value,
        span,
      });
      continue;
    }

    // Number literal (digits or .digits)
    if (isDigit(ch) || (ch === '.' && isDigit(peek(1)))) {
      while (pos < len && isDigit(peek())) {
        advance();
      }
      if (peek() === '.' && isDigit(peek(1))) {
        advance();
        while (pos < len && isDigit(peek())) {
          advance();
        }
      }
      if (peek() === 'e' || peek() === 'E') {
        const next = peek(1);
        if (isDigit(next) || ((next === '+' || next === '-') && isDigit(peek(2)))) {
          advance();
          if (peek() === '+' || peek() === '-') advance();
          while (pos < len && isDigit(peek())) {
            advance();
          }
        }
      }
      const raw = source.slice(start, pos);
      const num = Number(raw);
      const span = makeSpan(start, startLine, startCol);
      if (Number.isNaN(num)) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX_INVALID_NUMBER',
          message: `Invalid number literal "${raw}"`,
          span,
        });
      }
      tokens.push({ kind: 'number', raw, value: num, span });
      continue;
    }

    // Identifier or boolean literal
    if (isIdentStart(ch)) {
      while (pos < len && isIdentPart(peek())) {
        advance();
      }
      const raw = source.slice(start, pos);
      const span = makeSpan(start, startLine, startCol);
      if (raw === 'true' || raw === 'false') {
        tokens.push({ kind: 'boolean', raw, value: raw === 'true', span });
      } else {
        tokens.push({ kind: 'identifier', raw, value: raw, span });
      }
      continue;
    }

    // Two-character operators
    const two = ch + peek(1);
    if (two === '==') {
      advance();
      advance();
      tokens.push({ kind: 'eq', raw: '==', span: makeSpan(start, startLine, startCol) });
      continue;
    }
    if (two === '!=') {
      advance();
      advance();
      tokens.push({ kind: 'neq', raw: '!=', span: makeSpan(start, startLine, startCol) });
      continue;
    }
    if (two === '<=') {
      advance();
      advance();
      tokens.push({ kind: 'lte', raw: '<=', span: makeSpan(start, startLine, startCol) });
      continue;
    }
    if (two === '>=') {
      advance();
      advance();
      tokens.push({ kind: 'gte', raw: '>=', span: makeSpan(start, startLine, startCol) });
      continue;
    }
    if (two === '&&') {
      advance();
      advance();
      tokens.push({ kind: 'and_and', raw: '&&', span: makeSpan(start, startLine, startCol) });
      continue;
    }
    if (two === '||') {
      advance();
      advance();
      tokens.push({ kind: 'or_or', raw: '||', span: makeSpan(start, startLine, startCol) });
      continue;
    }

    // Single-character operators and punctuation
    advance();
    const span = makeSpan(start, startLine, startCol);
    switch (ch) {
      case '+':
        tokens.push({ kind: 'plus', raw: ch, span });
        break;
      case '-':
        tokens.push({ kind: 'minus', raw: ch, span });
        break;
      case '*':
        tokens.push({ kind: 'star', raw: ch, span });
        break;
      case '/':
        tokens.push({ kind: 'slash', raw: ch, span });
        break;
      case '%':
        tokens.push({ kind: 'percent', raw: ch, span });
        break;
      case '^':
        tokens.push({ kind: 'caret', raw: ch, span });
        break;
      case '<':
        tokens.push({ kind: 'lt', raw: ch, span });
        break;
      case '>':
        tokens.push({ kind: 'gt', raw: ch, span });
        break;
      case '!':
        tokens.push({ kind: 'bang', raw: ch, span });
        break;
      case '?':
        tokens.push({ kind: 'question', raw: ch, span });
        break;
      case ':':
        tokens.push({ kind: 'colon', raw: ch, span });
        break;
      case '(':
        tokens.push({ kind: 'lparen', raw: ch, span });
        break;
      case ')':
        tokens.push({ kind: 'rparen', raw: ch, span });
        break;
      case '[':
        tokens.push({ kind: 'lbracket', raw: ch, span });
        break;
      case ']':
        tokens.push({ kind: 'rbracket', raw: ch, span });
        break;
      case ',':
        tokens.push({ kind: 'comma', raw: ch, span });
        break;
      case '.':
        tokens.push({ kind: 'dot', raw: ch, span });
        break;
      default:
        diagnostics.push({
          severity: 'error',
          code: 'LEX_UNEXPECTED_CHAR',
          message: `Unexpected character "${ch}"`,
          span,
          ...(ch === '=' ? { hint: 'Use `==` for equality comparison.' } : {}),
        });
        break;
    }
  }

  tokens.push({
    kind: 'eof',
    raw: '',
    span: { start: pos, end: pos, line, column: col, endLine: line, endColumn: col },
  });

  return { tokens, diagnostics };
}
