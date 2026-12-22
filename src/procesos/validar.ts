import type { ProcesoDef, Expr } from './tipos';
import { clavesDe } from './expr';

/**
 * Revisa una definición antes de usarla. Devuelve la lista de problemas;
 * vacía si está bien. Pensado para correr al cargar y en las pruebas.
 */
export function validarProceso(def: ProcesoDef): string[] {
  const errores: string[] = [];
  const err = (m: string) => errores.push(`${def.id}: ${m}`);

  if (def.$schema !== 'proceso-v1') err(`formato desconocido "${def.$schema}"`);

  const pistas = new Set(def.pistas.map(p => p.codigo));
  const decisiones = new Set(def.decisiones.map(d => d.codigo));

  // Claves conocidas: variables declaradas + campos de las fichas.
  const claves = new Set<string>(def.variables.map(v => v.key));
  for (const e of def.etapas) for (const g of e.ficha ?? []) for (const f of g.fields) claves.add(f.key);

  const revisarExpr = (donde: string, x?: Expr) => {
    if (!x) return;
    for (const k of clavesDe(x)) if (!claves.has(k)) err(`${donde}: la condición usa "${k}", que no es variable ni campo de ficha`);
  };

  const codigos = new Set<string>();
  const etapas = new Set<string>();
  for (const e of def.etapas) {
    if (etapas.has(e.nombre)) err(`etapa repetida "${e.nombre}"`);
    etapas.add(e.nombre);
    if (!pistas.has(e.pista)) err(`etapa ${e.codigo}: pista "${e.pista}" no existe`);
    revisarExpr(`etapa ${e.codigo}`, e.aplica_si);
    if (e.pasos.length === 0) err(`etapa ${e.codigo}: no tiene pasos`);
    const titulos = new Set<string>();
    for (const p of e.pasos) {
      if (codigos.has(p.codigo)) err(`paso repetido "${p.codigo}"`);
      codigos.add(p.codigo);
      // La app vincula tareas por etapa + título: no puede haber dos iguales.
      if (titulos.has(p.titulo)) err(`etapa ${e.codigo}: título repetido "${p.titulo}"`);
      titulos.add(p.titulo);
      if (!pistas.has(p.pista)) err(`paso ${p.codigo}: pista "${p.pista}" no existe`);
      if (p.decision && !decisiones.has(p.decision)) err(`paso ${p.codigo}: decisión "${p.decision}" no existe`);
      if (p.completa_si && !claves.has(p.completa_si.key)) err(`paso ${p.codigo}: completa_si usa "${p.completa_si.key}", que no existe`);
      for (const s of p.satisface ?? []) if (!claves.has(s.key)) err(`paso ${p.codigo}: satisface "${s.key}", que no existe`);
      revisarExpr(`paso ${p.codigo}`, p.aplica_si);
    }
    for (const d of e.documentos) revisarExpr(`documento "${d.nombre}"`, d.aplica_si);
  }
  if (!etapas.has(def.etapaInicial)) err(`etapaInicial "${def.etapaInicial}" no existe`);

  for (const p of def.plazos) {
    if (!claves.has(p.desde)) err(`plazo ${p.codigo}: corre desde "${p.desde}", que no existe`);
    if (!(p.cantidad > 0) && !p.cantidadDe) err(`plazo ${p.codigo}: cantidad inválida`);
    if (p.cantidadDe && !claves.has(p.cantidadDe)) err(`plazo ${p.codigo}: toma la cantidad de "${p.cantidadDe}", que no existe`);
    revisarExpr(`plazo ${p.codigo}`, p.aplica_si);
  }
  for (const d of def.decisiones) if (!claves.has(d.variable)) err(`decisión ${d.codigo}: variable "${d.variable}" no existe`);
  for (const j of def.jurisdicciones) if (!def.plantillasLegacy[j]) err(`falta plantilla para ${j}`);

  return errores;
}
