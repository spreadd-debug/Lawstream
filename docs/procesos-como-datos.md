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
| `src/procesos/familia/divorcio.json` | MAT-09 y MAT-10: divorcio bilateral y unilateral, PBA y CABA en un solo archivo |

## Reglas

- **Códigos estables.** Cada paso tiene un `codigo` (por ejemplo `DIV.U.05`). No se renombra nunca: las tareas lo guardan en `trigger_estado` (`flow:fam-divorcio#DIV.U.05`).
- **Una definición para las dos jurisdicciones.** Lo que cambia entre PBA y CABA se marca con `aplica_si: { "eq": ["jurisdiccion", "PBA"] }`, o con `jurisdicciones` en un campo de ficha.
- **Pistas.** `divorcio` avanza sola; `efectos` (compensación, liquidación, vivienda, hijos) solo aparece si quedaron puntos sin acuerdo, y no bloquea la sentencia.
- **Plazos.** Un plazo corre `desde` una fecha del caso. Al guardar esa fecha, `AppContext` crea el plazo una sola vez (ej. caducidad de la compensación económica, 6 meses desde `sentencia_fecha`, art. 442 CCyC).
- **Compatibilidad.** `procesoAMatterTemplate` produce las plantillas `fam-divorcio` y `fam-divorcio-pba` con los mismos ids, así los casos existentes y la UI siguen funcionando.

## Próximos pasos

1. Mostrar en la ficha del caso el próximo paso por pista (`pasosSiguientes`) con su ayuda y base legal.
2. Regenerar tareas cuando cambia cualquier variable de una condición, no solo el tipo de divorcio.
3. Abrir los procesos vinculados (`subproceso`) como casos hijos por código, en lugar de los 7 tipos fijos de incidente.
4. Pasar las definiciones a tablas con `firm_id` y la misma política de aislamiento que `sql/058`, cuando cada estudio quiera editarlas.
