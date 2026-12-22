import type { MatterTemplate, FlowStageTemplate, FlowTaskDef } from '../types';
import type { ProcesoDef, Jurisdiccion, EtapaDef, PasoDef, PlazoDef, GrupoFicha } from './tipos';
import { evalExpr, simplificar, type Vars } from './expr';

const aplica = (e: { aplica_si?: import('./tipos').Expr }, vars: Vars) =>
  !e.aplica_si || evalExpr(e.aplica_si, vars);

// ── Adaptador al formato que usa hoy la app ────────────────────────

function fichaPara(grupos: GrupoFicha[] | undefined, j: Jurisdiccion) {
  if (!grupos) return undefined;
  const out = grupos
    .map(g => ({
      ...g,
      fields: g.fields
        .filter(f => !f.jurisdicciones || f.jurisdicciones.includes(j))
        .map(({ jurisdicciones: _j, ...f }) => f),
    }))
    .filter(g => g.fields.length > 0);
  return out.length > 0 ? (out as FlowStageTemplate['fichaFields']) : undefined;
}

function tareaLegacy(p: PasoDef, j: Jurisdiccion): FlowTaskDef | null {
  const cond = p.aplica_si ? simplificar(p.aplica_si, { jurisdiccion: j }) : true;
  if (cond === false) return null;
  return {
    task: p.titulo,
    codigo: p.codigo,
    priority: p.prioridad,
    bloqueante: p.bloquea,
    ...(cond !== true ? { condition: { key: '', expr: cond } } : {}),
    ...(p.completa_si ? { autoCompleteIf: p.completa_si } : {}),
    ...(p.satisface ? { satisfiedBy: p.satisface } : {}),
  };
}

function etapaLegacy(e: EtapaDef, j: Jurisdiccion): FlowStageTemplate | null {
  const cond = e.aplica_si ? simplificar(e.aplica_si, { jurisdiccion: j }) : true;
  if (cond === false) return null;
  const tasks = e.pasos
    .map(p => {
      const t = tareaLegacy(p, j);
      // La condición de la etapa se suma a la de cada paso.
      if (t && cond !== true) {
        const propia = t.condition?.expr;
        t.condition = { key: '', expr: propia ? { all: [cond, propia] } : cond };
      }
      return t;
    })
    .filter((t): t is FlowTaskDef => t !== null);
  const documents = e.documentos
    .filter(d => {
      if (!d.aplica_si) return true;
      // Los documentos solo se filtran por jurisdicción; el resto de la
      // condición la resuelve el abogado (la app no condiciona documentos).
      return simplificar(d.aplica_si, { jurisdiccion: j }) !== false;
    })
    .map(d => ({ name: d.nombre, required: d.requerido }));
  return {
    name: e.nombre,
    milestone: e.hito,
    tasks,
    documents,
    ...(e.fichaTitulo ? { fichaTitle: e.fichaTitulo } : {}),
    ...(fichaPara(e.ficha, j) ? { fichaFields: fichaPara(e.ficha, j) } : {}),
  };
}

/** Arma la plantilla de una jurisdicción a partir de la definición del proceso. */
export function procesoAMatterTemplate(def: ProcesoDef, j: Jurisdiccion): MatterTemplate {
  const id = def.plantillasLegacy[j] ?? `${def.id}-${j.toLowerCase()}`;
  const stages = def.etapas
    .map(e => etapaLegacy(e, j))
    .filter((s): s is FlowStageTemplate => s !== null);
  return {
    id,
    name: def.legacy.nombre[j] ?? `${def.nombre} (${j})`,
    rama: def.rama as MatterTemplate['rama'],
    subtipo: def.subtipo,
    jurisdiccion: j,
    via: def.via,
    etapaInicial: def.etapaInicial,
    descripcion: def.descripcion[j] ?? '',
    stages,
    checklistBase: def.legacy.checklistBase,
    documentosBase: def.legacy.documentosBase,
    hitosProyectados: stages.map(s => s.milestone),
    bloqueantesTipicos: def.legacy.bloqueantesTipicos,
    proximaAccionSugerida: def.legacy.proximaAccionSugerida,
    fechaSeguimientoSugeridaDays: def.fechaSeguimientoSugeridaDays,
    prioridadSugerida: def.prioridadSugerida as MatterTemplate['prioridadSugerida'],
    notasOperativas: def.notasOperativas[j],
    procesoId: def.id,
    procesoVersion: def.version,
  };
}

// ── Qué sigue, por pista ───────────────────────────────────────────

export interface PasoSiguiente {
  pista: string;
  pistaNombre: string;
  etapa: string;
  paso: PasoDef;
}

/**
 * Para cada pista activa, el primer paso que aplica y no está hecho.
 * `hechos` es el conjunto de códigos de paso completados o cancelados.
 */
export function pasosSiguientes(def: ProcesoDef, vars: Vars, hechos: Set<string>): PasoSiguiente[] {
  const out: PasoSiguiente[] = [];
  for (const pista of def.pistas) {
    if (!aplica(pista, vars)) continue;
    let encontrado: PasoSiguiente | null = null;
    for (const etapa of def.etapas) {
      if (!aplica(etapa, vars)) continue;
      for (const paso of etapa.pasos) {
        if (paso.pista !== pista.codigo || !aplica(paso, vars) || hechos.has(paso.codigo)) continue;
        if (paso.completa_si) {
          const v = vars[paso.completa_si.key];
          if (v !== undefined && v !== null && v !== '' && !paso.completa_si.excludeValues?.includes(String(v))) continue;
        }
        encontrado = { pista: pista.codigo, pistaNombre: pista.nombre, etapa: etapa.nombre, paso };
        break;
      }
      if (encontrado) break;
    }
    if (encontrado) out.push(encontrado);
  }
  return out;
}

// ── Plazos que nacen de fechas del caso ────────────────────────────

/** Suma meses de fecha a fecha; si el día no existe, vence el último día del mes (art. 6 CCyC). */
export function sumarMeses(fecha: string, meses: number): string {
  const [y, m, d] = fecha.split('-').map(Number);
  const total = (m - 1) + meses;
  const anio = y + Math.floor(total / 12);
  const mes = ((total % 12) + 12) % 12;
  const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
  const dia = Math.min(d, ultimo);
  return `${anio}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export interface PlazoNuevo {
  def: PlazoDef;
  tipo: string;
  descripcion: string;
  fechaInicio: string;
  /** Solo para unidad 'meses'. Los plazos en días los calcula plazos.ts con feriados. */
  fechaVencimiento?: string;
  dias: number;
  diasHabiles: boolean;
}

const esFecha = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Plazos que hay que crear porque una fecha del caso se cargó o cambió.
 * `tiposExistentes` son los `tipo` de los plazos que el caso ya tiene, para no duplicar.
 */
export function plazosDisparados(def: ProcesoDef, antes: Vars, despues: Vars, tiposExistentes: Set<string>): PlazoNuevo[] {
  const out: PlazoNuevo[] = [];
  for (const p of def.plazos) {
    const fecha = despues[p.desde];
    const cambioCantidad = p.cantidadDe ? antes[p.cantidadDe] !== despues[p.cantidadDe] : false;
    if (!esFecha(fecha) || (antes[p.desde] === fecha && !cambioCantidad)) continue;
    if (!aplica(p, despues) || tiposExistentes.has(p.nombre)) continue;
    const cantidad = p.cantidadDe && Number(despues[p.cantidadDe]) > 0 ? Number(despues[p.cantidadDe]) : p.cantidad;
    if (p.cantidadDe && !(Number(despues[p.cantidadDe]) > 0) && !(p.cantidad > 0)) continue;
    const descripcion = `${p.base}${p.nota ? ' — ' + p.nota : ''} [${def.id}:${p.codigo}]`;
    if (p.unidad === 'meses') {
      const vence = sumarMeses(fecha, cantidad);
      out.push({ def: p, tipo: p.nombre, descripcion, fechaInicio: fecha, fechaVencimiento: vence, dias: diasEntre(fecha, vence), diasHabiles: false });
    } else {
      out.push({ def: p, tipo: p.nombre, descripcion, fechaInicio: fecha, dias: cantidad, diasHabiles: p.unidad === 'dias_habiles' });
    }
  }
  return out;
}
