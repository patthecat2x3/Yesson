import { type SourceSpan } from './types.js';

export type BinaryOperator =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '^'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '&&'
  | '||';

export type UnaryOperator = '-' | '+' | '!';

export type AstNode =
  | NumberLiteralNode
  | StringLiteralNode
  | BooleanLiteralNode
  | ListLiteralNode
  | IdentifierNode
  | PropRefNode
  | UnaryExprNode
  | BinaryExprNode
  | TernaryExprNode
  | CallExprNode
  | MethodCallExprNode
  | MemberAccessNode;

export interface NumberLiteralNode {
  readonly kind: 'NumberLiteral';
  readonly value: number;
  readonly span: SourceSpan;
}

export interface StringLiteralNode {
  readonly kind: 'StringLiteral';
  readonly value: string;
  readonly span: SourceSpan;
}

export interface BooleanLiteralNode {
  readonly kind: 'BooleanLiteral';
  readonly value: boolean;
  readonly span: SourceSpan;
}

export interface ListLiteralNode {
  readonly kind: 'ListLiteral';
  readonly elements: readonly AstNode[];
  readonly span: SourceSpan;
}

export interface IdentifierNode {
  readonly kind: 'Identifier';
  readonly name: string;
  readonly span: SourceSpan;
}

export interface PropRefNode {
  readonly kind: 'PropRef';
  readonly propertyName: string;
  readonly span: SourceSpan;
}

export interface UnaryExprNode {
  readonly kind: 'UnaryExpr';
  readonly operator: UnaryOperator;
  readonly argument: AstNode;
  readonly span: SourceSpan;
}

export interface BinaryExprNode {
  readonly kind: 'BinaryExpr';
  readonly operator: BinaryOperator;
  readonly left: AstNode;
  readonly right: AstNode;
  readonly span: SourceSpan;
}

export interface TernaryExprNode {
  readonly kind: 'TernaryExpr';
  readonly condition: AstNode;
  readonly consequent: AstNode;
  readonly alternate: AstNode;
  readonly span: SourceSpan;
}

export interface CallExprNode {
  readonly kind: 'CallExpr';
  readonly callee: string;
  readonly calleeSpan: SourceSpan;
  readonly args: readonly AstNode[];
  readonly span: SourceSpan;
}

export interface MethodCallExprNode {
  readonly kind: 'MethodCallExpr';
  readonly receiver: AstNode;
  readonly method: string;
  readonly methodSpan: SourceSpan;
  readonly args: readonly AstNode[];
  readonly span: SourceSpan;
}

export interface MemberAccessNode {
  readonly kind: 'MemberAccess';
  readonly object: AstNode;
  readonly property: string;
  readonly propertySpan: SourceSpan;
  readonly span: SourceSpan;
}

/**
 * Extracts all top-level `prop("...")` references in an AST (excluding chained
 * `current.prop("...")` calls which reference properties on related pages).
 */
export function extractReferencedProperties(node: AstNode | null): string[] {
  if (!node) return [];
  const seen = new Set<string>();
  const walk = (n: AstNode): void => {
    switch (n.kind) {
      case 'PropRef':
        seen.add(n.propertyName);
        break;
      case 'ListLiteral':
        for (const el of n.elements) walk(el);
        break;
      case 'UnaryExpr':
        walk(n.argument);
        break;
      case 'BinaryExpr':
        walk(n.left);
        walk(n.right);
        break;
      case 'TernaryExpr':
        walk(n.condition);
        walk(n.consequent);
        walk(n.alternate);
        break;
      case 'CallExpr':
        for (const arg of n.args) walk(arg);
        break;
      case 'MethodCallExpr':
        walk(n.receiver);
        for (const arg of n.args) walk(arg);
        break;
      case 'MemberAccess':
        walk(n.object);
        break;
      case 'NumberLiteral':
      case 'StringLiteral':
      case 'BooleanLiteral':
      case 'Identifier':
        break;
    }
  };
  walk(node);
  return [...seen];
}
