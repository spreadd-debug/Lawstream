import type { Expr, Valor } from './tipos';

export type Vars = Record<string, Valor>;

const vacio = (v: Valor) => v === undefined || v === null || v === '';

function num(v: Valor): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v))) return Number(v);
  return undefined;
}

/** Evalúa una condición contra las variables del caso. */
export function evalExpr(e: Expr, vars: Vars): boolean {
  if ('all' in e) return e.all.every(x => evalExpr(x, vars));
  if ('any' in e) return e.any.some(x => evalExpr(x, vars));
  if ('not' in e) return !evalExpr(e.not, vars);
  if ('exists' in e) return !vacio(vars[e.exists]);
  if ('eq' in e) return vars[e.eq[0]] === e.eq[1];
  if ('ne' in e) return vars[e.ne[0]] !== e.ne[1];
  if ('in' in e) return e.in[1].includes(vars[e.in[0]]);
  if ('gt' in e) { const n = num(vars[e.gt[0]]); return n !== undefined && n > e.gt[1]; }
  if ('lt' in e) { const n = num(vars[e.lt[0]]); return n !== undefined && n < e.lt[1]; }
  return false;
}

/**
 * Evalúa en parte: reemplaza lo que dependa de las variables conocidas y
 * devuelve true, false o la condición que queda. Se usa para resolver la
 * jurisdicción al armar la plantilla de PBA o la de CABA.
 */
export function simplificar(e: Expr, conocidas: Vars): Expr | boolean {
  if ('all' in e) {
    const resto: Expr[] = [];
    for (const x of e.all) {
      const s = simplificar(x, conocidas);
      if (s === false) return false;
      if (s !== true) resto.push(s);
    }
    return resto.length === 0 ? true : resto.length === 1 ? resto[0] : { all: resto };
  }
  if ('any' in e) {
    const resto: Expr[] = [];
    for (const x of e.any) {
      const s = simplificar(x, conocidas);
      if (s === true) return true;
      if (s !== false) resto.push(s);
    }
    return resto.length === 0 ? false : resto.length === 1 ? resto[0] : { any: resto };
  }
  if ('not' in e) {
    const s = simplificar(e.not, conocidas);
    return typeof s === 'boolean' ? !s : { not: s };
  }
  const clave = clavesDe(e)[0];
  return clave in conocidas ? evalExpr(e, conocidas) : e;
}

/** Claves de caseData que lee una condición. */
export function clavesDe(e: Expr): string[] {
  if ('all' in e) return e.all.flatMap(clavesDe);
  if ('any' in e) return e.any.flatMap(clavesDe);
  if ('not' in e) return clavesDe(e.not);
  if ('exists' in e) return [e.exists];
  if ('eq' in e) return [e.eq[0]];
  if ('ne' in e) return [e.ne[0]];
  if ('in' in e) return [e.in[0]];
  if ('gt' in e) return [e.gt[0]];
  if ('lt' in e) return [e.lt[0]];
  return [];
}
