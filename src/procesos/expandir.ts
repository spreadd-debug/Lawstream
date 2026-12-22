import type { ProcesoDef, ProcesoFuente, FragmentoDef, EtapaDef, EtapaIncluida, PlazoDef } from './tipos';

const esInclusion = (e: EtapaDef | EtapaIncluida): e is EtapaIncluida => 'incluir' in e;

function reemplazar<T>(valor: T, prefijo: string, pista: string): T {
  const txt = JSON.stringify(valor)
    .split('{P}').join(prefijo)
    .split('{p}').join(prefijo.toLowerCase().replace(/[^a-z0-9]/g, '_'))
    .split('{PISTA}').join(pista);
  return JSON.parse(txt) as T;
}

/**
 * Reemplaza cada { "incluir": … } por las etapas de la pieza, con los códigos
 * y claves del proceso. La condición de la inclusión se suma a la de cada
 * etapa incluida.
 */
export function expandirProceso(fuente: ProcesoFuente, fragmentos: FragmentoDef[]): ProcesoDef {
  const etapas: EtapaDef[] = [];
  const plazos: PlazoDef[] = [...fuente.plazos];
  for (const e of fuente.etapas) {
    if (!esInclusion(e)) { etapas.push(e); continue; }
    const frag = fragmentos.find(f => f.id === e.incluir);
    if (!frag) throw new Error(`${fuente.id}: la pieza "${e.incluir}" no existe`);
    const copia = reemplazar(frag, e.prefijo, e.pista);
    const elegidas = e.etapas ? copia.etapas.filter(et => e.etapas!.includes(et.codigo)) : copia.etapas;
    if (e.etapas && elegidas.length !== e.etapas.length) throw new Error(`${fuente.id}: la pieza "${e.incluir}" no tiene todas las etapas ${e.etapas.join(', ')}`);
    for (const et of elegidas) {
      const cond = e.aplica_si && et.aplica_si ? { all: [e.aplica_si, et.aplica_si] } : (e.aplica_si ?? et.aplica_si);
      etapas.push({ ...et, ...(cond ? { aplica_si: cond } : {}) });
    }
    // Una pieza incluida en partes aporta sus plazos una sola vez.
    for (const p of copia.plazos ?? []) if (!plazos.some(x => x.codigo === p.codigo)) plazos.push(p);
  }
  return { ...fuente, etapas, plazos };
}
