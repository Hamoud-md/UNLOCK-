import type { ReqExpr } from './types';

/** All action ids referenced by an expression (deduplicated, sorted). */
export function exprLeaves(expr: ReqExpr): string[] {
  const out = new Set<string>();
  const walk = (e: ReqExpr) => {
    if (e.kind === 'leaf') out.add(e.actionId);
    else e.children.forEach(walk);
  };
  walk(expr);
  return [...out].sort();
}

export function exprDepth(expr: ReqExpr): number {
  return expr.kind === 'leaf' ? 1 : 1 + Math.max(0, ...expr.children.map(exprDepth));
}

export function exprSize(expr: ReqExpr): number {
  return expr.kind === 'leaf' ? 1 : 1 + expr.children.reduce((s, c) => s + exprSize(c), 0);
}

export function evalExpr(expr: ReqExpr, done: (actionId: string) => boolean): boolean {
  switch (expr.kind) {
    case 'leaf':
      return done(expr.actionId);
    case 'all':
      return expr.children.every((c) => evalExpr(c, done));
    case 'any':
      return expr.children.some((c) => evalExpr(c, done));
  }
}

/** Human readable form, e.g. "Transcript AND (IELTS OR MOI letter)". */
export function describeExpr(expr: ReqExpr, title: (actionId: string) => string, top = true): string {
  if (expr.kind === 'leaf') return title(expr.actionId);
  const sep = expr.kind === 'all' ? ' AND ' : ' OR ';
  const body = expr.children.map((c) => describeExpr(c, title, false)).join(sep);
  return top || expr.children.length === 1 ? body : `(${body})`;
}

/** AND of all requirement expressions of an opportunity. An empty list is the neutral "all". */
export function conjunction(exprs: ReqExpr[]): ReqExpr {
  if (exprs.length === 1 && exprs[0]) return exprs[0];
  return { kind: 'all', children: exprs };
}
