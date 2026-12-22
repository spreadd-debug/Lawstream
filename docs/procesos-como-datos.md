# Procesos como datos

Cada acción del mapa de familia se describe en un archivo JSON dentro de
`src/procesos/`. El asistente lee esa definición para armar tareas,
documentos, hitos y plazos. Agregar o corregir un paso es editar el JSON,
no programar.

## Qué hay

| Archivo | Para qué |
| --- | --- |
| `src/procesos/tipos.ts` | El formato (proceso, pista, etapa, paso, decisión, plazo, documento, variable) |
| `src/procesos/expr.ts` | Condiciones en JSON: `eq`, `ne`, `in`, `exists`, `gt`, `lt`, `all`, `any`, `not` |
| `src/procesos/validar.ts` | Revisa una definición: códigos únicos, claves que existen, pistas y decisiones válidas |
| `src/procesos/motor.ts` | Convierte a la plantilla actual por jurisdicción, calcula el próximo paso por pista y los plazos que nacen de fechas del caso |
| `src/procesos/expandir.ts` | Reemplaza `{ "incluir": "…" }` por las etapas de una pieza reutilizable |
| `src/procesos/comun/*.json` | Piezas: `paso_previo` (mediación en CABA, etapa previa en PBA: TRA-01, TRA-02), `juicio` (demanda, prueba, sentencia), `ejecucion` (TRA-07) |
| `src/procesos/familia/*.json` | Procesos: divorcio (MAT-09/10), homologación (MAT-11, TRA-06), revisión (MAT-12), compensación (MAT-13), vivienda (MAT-14), medidas provisionales (TRA-03/04), ejecución (TRA-07), liquidación y partición (PAT-05 a 08), separación de bienes (PAT-04), asentimiento (PAT-01), nulidad sin asentimiento (PAT-02), fraude (PAT-03) |

## Reglas

- **Códigos estables.** Cada paso tiene un `codigo` (por ejemplo `DIV.U.05`). No se renombra nunca: las tareas lo guardan en `trigger_estado` (`flow:fam-divorcio#DIV.U.05`).
- **Una definición para las dos jurisdicciones.** Lo que cambia entre PBA y CABA se marca con `aplica_si: { "eq": ["jurisdiccion", "PBA"] }`, o con `jurisdicciones` en un campo de ficha.
- **Pistas.** `divorcio` avanza sola; `efectos` (compensación, liquidación, vivienda, hijos) solo aparece si quedaron puntos sin acuerdo, y no bloquea la sentencia.
- **Plazos.** Un plazo corre `desde` una fecha del caso. Al guardar esa fecha, `AppContext` crea el plazo una sola vez (ej. caducidad de la compensación económica, 6 meses desde `sentencia_fecha`, art. 442 CCyC).
- **Compatibilidad.** `procesoAMatterTemplate` produce las plantillas `fam-divorcio` y `fam-divorcio-pba` con los mismos ids, así los casos existentes y la UI siguen funcionando.

- **Casos vinculados.** Un paso con `subproceso: "PAT-07"` muestra en el panel "Qué sigue" un botón que abre ese proceso como caso hijo (incidente tipo `otro`), con su propio flujo y los datos del padre.
- **Sincronización.** Al guardar la ficha, las tareas de un proceso se recalculan: se cancelan las pendientes que ya no aplican y se crean las nuevas.

## Próximos pasos

1. Pasar las definiciones a tablas con `firm_id` y la misma política de aislamiento que `sql/058`, cuando cada estudio quiera editarlas.
