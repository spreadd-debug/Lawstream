/**
 * Procesos como datos — formato v1.
 *
 * Cada acción del mapa de familia (MAT-10, PAT-07, ALI-01…) se describe con
 * una definición en JSON que el asistente lee. Agregar o corregir un paso es
 * editar datos, no programar. El motor (motor.ts) arma con esto las tareas,
 * los documentos, los hitos y los plazos del caso.
 *
 * Mientras el resto de Lawstream siga usando MatterTemplate, cada definición
 * se convierte a ese formato por jurisdicción (procesoAMatterTemplate), así
 * la UI actual sigue funcionando sin cambios.
 */

export type Jurisdiccion = 'CABA' | 'PBA';

/** Valor de una variable del caso: casi todo viaja como texto en caseData. */
export type Valor = string | number | boolean | null | undefined;

/**
 * Condición en JSON. Las claves se leen de caseData (más `jurisdiccion`).
 *   { "eq": ["tipo_divorcio", "Unilateral"] }
 *   { "all": [ {…}, {…} ] }   { "any": [ … ] }   { "not": {…} }
 *   { "in": ["clave", ["a", "b"]] }   { "exists": "clave" }   { "gt": ["hijos_menores", 0] }
 */
export type Expr =
  | { eq: [string, Valor] }
  | { ne: [string, Valor] }
  | { in: [string, Valor[]] }
  | { exists: string }
  | { gt: [string, number] }
  | { lt: [string, number] }
  | { all: Expr[] }
  | { any: Expr[] }
  | { not: Expr };

export type Prioridad = 'crítico' | 'recomendado' | 'opcional';
export type Quien = 'abogado' | 'cliente' | 'juzgado' | 'contraparte' | 'ministerio_publico' | 'mediador' | 'consejero' | 'escribano' | 'perito';
export type TipoPaso = 'tarea' | 'escrito' | 'audiencia' | 'espera' | 'decision';

export interface CampoFicha {
  key: string;
  label: string;
  type: 'text' | 'date' | 'select' | 'number' | 'money' | 'textarea' | 'repeatable' | 'info' | 'domicilio' | 'matricula';
  placeholder?: string;
  options?: string[];
  required?: boolean;
  tone?: 'amber' | 'info' | 'rose';
  body?: string;
  subFields?: CampoFicha[];
  addLabel?: string;
  /** Si está, el campo solo aparece en esas jurisdicciones. */
  jurisdicciones?: Jurisdiccion[];
}

export interface GrupoFicha {
  title: string;
  icon: string;
  fields: CampoFicha[];
}

export interface PasoDef {
  /** Código estable. Nunca se renombra: tareas y plazos lo referencian. */
  codigo: string;
  titulo: string;
  pista: string;
  quien: Quien;
  tipo: TipoPaso;
  prioridad: Prioridad;
  bloquea: boolean;
  aplica_si?: Expr;
  /** Se da por hecho cuando la clave tiene valor (excepto los valores excluidos). */
  completa_si?: { key: string; excludeValues?: string[] };
  /** Campos del caso que resuelven el paso (la UI muestra cuáles faltan). */
  satisface?: { key: string; label: string }[];
  /** Base legal, para mostrar al abogado. */
  base?: string;
  /** Texto de ayuda del asistente: qué hacer y por qué. */
  ayuda?: string;
  /** Código de decisión que este paso resuelve. */
  decision?: string;
  /** Acción del mapa que este paso abre como caso vinculado. */
  subproceso?: string;
}

export interface DocumentoDef {
  nombre: string;
  origen: 'cliente' | 'abogado' | 'juzgado' | 'contraparte' | 'escribano' | 'tercero';
  requerido: boolean;
  aplica_si?: Expr;
  categoria?: string;
}

export interface EtapaDef {
  codigo: string;
  /** Nombre visible. Las tareas guardan este nombre en `etapa`. */
  nombre: string;
  pista: string;
  hito: string;
  aplica_si?: Expr;
  fichaTitulo?: string;
  ficha?: GrupoFicha[];
  pasos: PasoDef[];
  documentos: DocumentoDef[];
}

/**
 * Pieza reutilizable: en `etapas` se puede poner { "incluir": "paso_previo" }
 * y al cargar se reemplaza por las etapas de src/procesos/comun/<id>.json.
 * En la pieza, {P} se reemplaza por el prefijo (códigos de paso) y {p} por
 * el prefijo en minúsculas (claves de ficha), así cada proceso tiene los suyos.
 */
export interface EtapaIncluida {
  incluir: string;
  prefijo: string;
  pista: string;
  aplica_si?: Expr;
  /** Si está, solo se incluyen esas etapas de la pieza (por código). Sirve
   *  para intercalar etapas propias, p. ej. la escucha del niño entre la
   *  demanda y la prueba: { incluir: juicio, etapas: [JDEM] }, luego la
   *  etapa propia, luego { incluir: juicio, etapas: [JPRU, JSEN] }. */
  etapas?: string[];
}

export interface FragmentoDef {
  $schema: 'fragmento-v1';
  id: string;
  /** Acciones transversales del mapa que esta pieza cubre (TRA-01…). */
  acciones: string[];
  etapas: EtapaDef[];
  plazos?: PlazoDef[];
}

export interface PlazoDef {
  codigo: string;
  nombre: string;
  /** Clave de caseData con la fecha (YYYY-MM-DD) desde la que corre. */
  desde: string;
  cantidad: number;
  /** Si está, la cantidad se toma de este campo del caso (p. ej. la duración
   *  que fijó el juez para una medida); `cantidad` queda como valor por defecto. */
  cantidadDe?: string;
  unidad: 'dias_habiles' | 'dias_corridos' | 'meses';
  tipo: 'procesal' | 'caducidad' | 'prescripcion';
  base: string;
  nota?: string;
  aplica_si?: Expr;
}

export interface DecisionDef {
  codigo: string;
  pregunta: string;
  variable: string;
  opciones?: string[];
}

export interface PistaDef {
  codigo: string;
  nombre: string;
  aplica_si?: Expr;
}

export interface VariableDef {
  key: string;
  tipo: 'text' | 'select' | 'number' | 'date';
  opciones?: string[];
  origen: 'caso' | 'persona' | 'parte' | 'bien';
}

/** Definición tal como está en el JSON, antes de expandir las piezas. */
export type ProcesoFuente = Omit<ProcesoDef, 'etapas'> & { etapas: (EtapaDef | EtapaIncluida)[] };

export interface ProcesoDef {
  $schema: 'proceso-v1';
  id: string;
  /** Códigos del mapa de acciones que cubre (MAT-09, MAT-10…). */
  acciones: string[];
  version: number;
  nombre: string;
  rama: string;
  subtipo: string;
  via: string;
  jurisdicciones: Jurisdiccion[];
  /** Id de la plantilla vieja por jurisdicción: los casos existentes lo guardan en flow_template_id. */
  plantillasLegacy: Partial<Record<Jurisdiccion, string>>;
  etapaInicial: string;
  fechaSeguimientoSugeridaDays: number;
  prioridadSugerida: string;
  descripcion: Partial<Record<Jurisdiccion, string>>;
  notasOperativas: Partial<Record<Jurisdiccion, string>>;
  pistas: PistaDef[];
  decisiones: DecisionDef[];
  variables: VariableDef[];
  plazos: PlazoDef[];
  etapas: EtapaDef[];
  /** Datos que solo usa el adaptador a MatterTemplate. */
  legacy: {
    nombre: Partial<Record<Jurisdiccion, string>>;
    checklistBase: { task: string; priority: Prioridad }[];
    documentosBase: { name: string; required: boolean }[];
    bloqueantesTipicos: string[];
    proximaAccionSugerida: string;
  };
}
