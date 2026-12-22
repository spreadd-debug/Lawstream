import type { ProcesoDef, ProcesoFuente, FragmentoDef, Jurisdiccion } from './tipos';
import { validarProceso } from './validar';
import { expandirProceso } from './expandir';

// Piezas reutilizables (etapa previa / mediación, juicio, ejecución).
import pasoPrevio from './comun/paso_previo.json';
import juicio from './comun/juicio.json';
import ejecucionFrag from './comun/ejecucion.json';

// Procesos. Para sumar uno: crear su JSON y agregarlo a esta lista.
import p_divorcio from './familia/divorcio.json';
import p_actosMatrimonio from './familia/actos_matrimonio.json';
import p_adopcion from './familia/adopcion.json';
import p_alimentos from './familia/alimentos.json';
import p_alimentosProvisoriosFiliacion from './familia/alimentos_provisorios_filiacion.json';
import p_asentimiento from './familia/asentimiento.json';
import p_ausencia from './familia/ausencia.json';
import p_autorizacionParental from './familia/autorizacion_parental.json';
import p_beneficioLitigar from './familia/beneficio_litigar.json';
import p_capacidad from './familia/capacidad.json';
import p_compensacion from './familia/compensacion.json';
import p_comunicacion from './familia/comunicacion.json';
import p_controlLegalidad from './familia/control_legalidad.json';
import p_cuidadoPersonal from './familia/cuidado_personal.json';
import p_danosFiliacion from './familia/danos_filiacion.json';
import p_ejecucion from './familia/ejecucion.json';
import p_ejecucionAlimentos from './familia/ejecucion_alimentos.json';
import p_filiacion from './familia/filiacion.json';
import p_fraude from './familia/fraude.json';
import p_homologacion from './familia/homologacion.json';
import p_internacion from './familia/internacion.json';
import p_internacional from './familia/internacional.json';
import p_liquidacion from './familia/liquidacion.json';
import p_litisexpensas from './familia/litisexpensas.json';
import p_medidasProvisionales from './familia/medidas_provisionales.json';
import p_modificacionCuota from './familia/modificacion_cuota.json';
import p_nombreEstadoCivil from './familia/nombre_estado_civil.json';
import p_nulidadAsentimiento from './familia/nulidad_asentimiento.json';
import p_proteccionPersona from './familia/proteccion_persona.json';
import p_responsabilidadParental from './familia/responsabilidad_parental.json';
import p_revinculacion from './familia/revinculacion.json';
import p_revisionConvenio from './familia/revision_convenio.json';
import p_separacionBienes from './familia/separacion_bienes.json';
import p_tutela from './familia/tutela.json';
import p_unionConvivencial from './familia/union_convivencial.json';
import p_violencia from './familia/violencia.json';
import p_vivienda from './familia/vivienda.json';

export const FRAGMENTOS: FragmentoDef[] = [pasoPrevio, juicio, ejecucionFrag] as unknown as FragmentoDef[];

const FUENTES = [
  p_divorcio, p_actosMatrimonio, p_adopcion, p_alimentos, p_alimentosProvisoriosFiliacion, p_asentimiento, p_ausencia, p_autorizacionParental, p_beneficioLitigar, p_capacidad, p_compensacion, p_comunicacion, p_controlLegalidad, p_cuidadoPersonal, p_danosFiliacion, p_ejecucion, p_ejecucionAlimentos, p_filiacion, p_fraude, p_homologacion, p_internacion, p_internacional, p_liquidacion, p_litisexpensas, p_medidasProvisionales, p_modificacionCuota, p_nombreEstadoCivil, p_nulidadAsentimiento, p_proteccionPersona, p_responsabilidadParental, p_revinculacion, p_revisionConvenio, p_separacionBienes, p_tutela, p_unionConvivencial, p_violencia, p_vivienda,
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
