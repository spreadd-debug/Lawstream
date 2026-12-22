import type { ProcesoDef } from './tipos';
import { validarProceso } from './validar';
import divorcio from './familia/divorcio.json';

/** Procesos cargados como datos. Para sumar uno: agregar su JSON acá. */
export const PROCESOS: ProcesoDef[] = [divorcio as unknown as ProcesoDef];

for (const p of PROCESOS) {
  const errores = validarProceso(p);
  if (errores.length > 0) console.error('[procesos] definición con problemas:', errores);
}

export function procesoPorId(id: string | undefined): ProcesoDef | undefined {
  return id ? PROCESOS.find(p => p.id === id) : undefined;
}

export { procesoAMatterTemplate, pasosSiguientes, plazosDisparados, sumarMeses } from './motor';
export { evalExpr } from './expr';
export type { ProcesoDef } from './tipos';
