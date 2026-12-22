import type { ProcesoDef, ProcesoFuente, FragmentoDef, Jurisdiccion } from './tipos';
import { validarProceso } from './validar';
import { expandirProceso } from './expandir';

// Piezas reutilizables (etapa previa / mediación, juicio, ejecución).
import pasoPrevio from './comun/paso_previo.json';
import juicio from './comun/juicio.json';
import ejecucionFrag from './comun/ejecucion.json';

// Procesos. Para sumar uno: crear su JSON y agregarlo a esta lista.
import divorcio from './familia/divorcio.json';
import homologacion from './familia/homologacion.json';
import revisionConvenio from './familia/revision_convenio.json';
import compensacion from './familia/compensacion.json';
import vivienda from './familia/vivienda.json';
import medidasProvisionales from './familia/medidas_provisionales.json';
import ejecucion from './familia/ejecucion.json';
import liquidacion from './familia/liquidacion.json';
import separacionBienes from './familia/separacion_bienes.json';
import asentimiento from './familia/asentimiento.json';
import nulidadAsentimiento from './familia/nulidad_asentimiento.json';
import fraude from './familia/fraude.json';
import alimentos from './familia/alimentos.json';
import litisexpensas from './familia/litisexpensas.json';
import modificacionCuota from './familia/modificacion_cuota.json';
import ejecucionAlimentos from './familia/ejecucion_alimentos.json';
import beneficioLitigar from './familia/beneficio_litigar.json';
import cuidadoPersonal from './familia/cuidado_personal.json';
import comunicacion from './familia/comunicacion.json';
import revinculacion from './familia/revinculacion.json';
import autorizacionParental from './familia/autorizacion_parental.json';
import violencia from './familia/violencia.json';
import proteccionPersona from './familia/proteccion_persona.json';

export const FRAGMENTOS: FragmentoDef[] = [pasoPrevio, juicio, ejecucionFrag] as unknown as FragmentoDef[];

const FUENTES = [
  divorcio, homologacion, revisionConvenio, compensacion, vivienda, medidasProvisionales, ejecucion,
  liquidacion, separacionBienes, asentimiento, nulidadAsentimiento, fraude,
  alimentos, litisexpensas, modificacionCuota, ejecucionAlimentos, beneficioLitigar,
  cuidadoPersonal, comunicacion, revinculacion, autorizacionParental, violencia, proteccionPersona,
] as unknown as ProcesoFuente[];

export const PROCESOS: ProcesoDef[] = FUENTES.map(f => expandirProceso(f, FRAGMENTOS));

for (const p of PROCESOS) {
  const errores = validarProceso(p);
  if (errores.length > 0) console.error('[procesos] definición con problemas:', errores);
}

export function procesoPorId(id: string | undefined): ProcesoDef | undefined {
  return id ? PROCESOS.find(p => p.id === id) : undefined;
}

/** Proceso que cubre una acción del mapa (p. ej. 'PAT-07'). */
export function procesoPorAccion(accion: string): ProcesoDef | undefined {
  return PROCESOS.find(p => p.acciones.includes(accion));
}

/** Id de plantilla de un proceso para una jurisdicción. */
export function plantillaDe(def: ProcesoDef, j: Jurisdiccion): string | undefined {
  return def.plantillasLegacy[j];
}

export { procesoAMatterTemplate, pasosSiguientes, plazosDisparados, sumarMeses } from './motor';
export { evalExpr } from './expr';
export type { ProcesoDef, Jurisdiccion } from './tipos';
