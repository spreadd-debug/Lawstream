// ── Relato de la entrevista ─────────────────────────────────────
//
// Una entrevista es el cliente contando su historia. El relato se guarda
// entero y, después, el abogado marca en él fechas, personas y hechos.
// Cada marca guarda la frase de la que salió, para que meses después se
// pueda ver "esto nos lo dijo así".
//
// Primera versión sin cambios de base de datos: todo vive en
// consultations.checklist_data (jsonb), con estas claves:
//   - relato:         texto completo del relato
//   - relato_resumen: resumen corto (se lee en 30 segundos)
//   - relato_items:   JSON (string) con StoryItem[]
//   - jurisdiccion:   'PBA' | 'CABA'
// El asunto apunta a la consulta con caseData.consulta_origen_id.

import type { Consultation, Matter } from '../types';

export type StoryItemKind = 'fecha' | 'persona' | 'hecho' | 'alerta';

export type StoryTopic =
  | 'hijos'
  | 'vivienda'
  | 'bienes'
  | 'ingresos'
  | 'violencia'
  | 'acuerdos'
  | 'expedientes'
  | 'otros';

export interface StoryItem {
  id: string;
  kind: StoryItemKind;
  /** Lo que el abogado anotó (ej: "Se casaron", "Laura — ex pareja"). */
  texto: string;
  /** Frase exacta del relato de la que sale el ítem. */
  fuente?: string;
  /** Fecha libre, puede ser aproximada: "03/2019", "aprox. 2015". */
  fecha?: string;
  /** Rol de la persona: ex pareja, hijo, colegio, empleador... */
  rol?: string;
  tema?: StoryTopic;
  creadoAt: string;
}

export const STORY_TOPICS: { key: StoryTopic; label: string }[] = [
  { key: 'hijos',       label: 'Hijos' },
  { key: 'vivienda',    label: 'Vivienda' },
  { key: 'bienes',      label: 'Bienes' },
  { key: 'ingresos',    label: 'Ingresos y trabajo' },
  { key: 'violencia',   label: 'Violencia' },
  { key: 'acuerdos',    label: 'Acuerdos previos' },
  { key: 'expedientes', label: 'Otros expedientes' },
  { key: 'otros',       label: 'Otros' },
];

export const topicLabel = (t?: StoryTopic) =>
  STORY_TOPICS.find(x => x.key === t)?.label ?? 'Otros';

export const ROLES_SUGERIDOS = [
  'Ex pareja', 'Cónyuge', 'Hijo/a', 'Abuelo/a', 'Colegio', 'Empleador',
  'Abogado anterior', 'Testigo', 'Familiar', 'Otro',
];

// ── Lectura / escritura sobre checklistData ─────────────────────

export const getRelato = (c?: Pick<Consultation, 'checklistData'> | null): string =>
  c?.checklistData?.relato ?? '';

export const getResumen = (c?: Pick<Consultation, 'checklistData'> | null): string =>
  c?.checklistData?.relato_resumen ?? '';

export const getStoryItems = (c?: Pick<Consultation, 'checklistData'> | null): StoryItem[] => {
  const raw = c?.checklistData?.relato_items;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const serializeItems = (items: StoryItem[]): string => JSON.stringify(items);

export const newItemId = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Relato inicial para entrevistas viejas: las notas sueltas, una por párrafo. */
export const relatoDesdeNotas = (notes?: string[]): string =>
  (notes ?? []).join('\n\n');

// ── Fechas para ordenar la línea de tiempo ──────────────────────

/** Devuelve un número ordenable a partir de una fecha libre, o null. */
export const fechaOrdenable = (txt?: string): number | null => {
  if (!txt) return null;
  const t = txt.toLowerCase();
  // dd/mm/aaaa o d/m/aa
  let m = t.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return y * 10000 + Number(m[2]) * 100 + Number(m[1]);
  }
  // mm/aaaa
  m = t.match(/(\d{1,2})[/.-](\d{4})/);
  if (m) return Number(m[2]) * 10000 + Number(m[1]) * 100;
  // aaaa
  m = t.match(/(19|20)\d{2}/);
  if (m) return Number(m[0]) * 10000;
  return null;
};

export const sortTimeline = (items: StoryItem[]): StoryItem[] =>
  [...items].sort((a, b) => {
    const fa = fechaOrdenable(a.fecha);
    const fb = fechaOrdenable(b.fecha);
    if (fa === null && fb === null) return a.creadoAt.localeCompare(b.creadoAt);
    if (fa === null) return 1;
    if (fb === null) return -1;
    return fa - fb;
  });

// ── Encontrar la entrevista de un asunto ────────────────────────

export interface OrigenEntrevista {
  consultation: Consultation;
  /** true si se encontró por el nombre del cliente y no por un vínculo guardado. */
  porNombre: boolean;
}

const tieneEntrevista = (c: Consultation) =>
  !!(getRelato(c) || c.diagnostico || c.solucionPropuesta || (c.notes?.length ?? 0) > 0);

const masReciente = (a: Consultation, b: Consultation) => (b.date || '').localeCompare(a.date || '');

/**
 * La entrevista de la que salió el asunto. El relato es de la entrevista,
 * la entrevista es de la persona, y el asunto apunta a las dos.
 * Orden: matters.consultation_id → caseData.consulta_origen_id →
 * la entrevista más reciente de la misma persona → por nombre (casos viejos).
 */
export const findConsultaOrigen = (
  matter: Pick<Matter, 'client' | 'caseData' | 'clientId' | 'consultationId'>,
  consultations: Consultation[],
): OrigenEntrevista | null => {
  const id = matter.consultationId || matter.caseData?.consulta_origen_id;
  if (id) {
    const c = consultations.find(x => x.id === id);
    if (c) return { consultation: c, porNombre: false };
  }
  if (matter.clientId) {
    const dePersona = consultations
      .filter(c => c.clientId === matter.clientId && tieneEntrevista(c))
      .sort(masReciente);
    if (dePersona[0]) return { consultation: dePersona[0], porNombre: false };
  }
  const nombre = matter.client?.trim().toLowerCase();
  if (!nombre) return null;
  const candidatas = consultations
    .filter(c => !c.clientId && c.name?.trim().toLowerCase() === nombre && tieneEntrevista(c))
    .sort(masReciente);
  return candidatas[0] ? { consultation: candidatas[0], porNombre: true } : null;
};

/** Otras entrevistas de la misma persona (por ejemplo, una consulta anterior). */
export const otrasEntrevistasDePersona = (
  clientId: string | undefined,
  excluirId: string,
  consultations: Consultation[],
): Consultation[] =>
  !clientId ? [] : consultations
    .filter(c => c.clientId === clientId && c.id !== excluirId && tieneEntrevista(c))
    .sort(masReciente);

// ── Hechos relevantes para una etapa / paso del caso ────────────
//
// Cada tema se asocia a palabras que suelen aparecer en el nombre de la
// etapa o de sus tareas. Si la etapa habla de cuidado, alimentos o
// audiencia, se muestran los hechos sobre hijos, etc.

const TEMAS_POR_PALABRA: { pattern: RegExp; temas: StoryTopic[] }[] = [
  { pattern: /hij|cuidado|comunicaci|menor|centro de vida|parental|tenencia/i, temas: ['hijos', 'violencia'] },
  { pattern: /aliment|cuota/i,                                       temas: ['hijos', 'ingresos'] },
  { pattern: /bien|liquidaci|ganancial|inmueble|patrimon|compensaci/i, temas: ['bienes', 'vivienda', 'ingresos'] },
  { pattern: /vivienda|hogar|exclusi/i,                              temas: ['vivienda', 'violencia'] },
  { pattern: /violencia|protecci|cautelar|perimetral|restricci/i,    temas: ['violencia'] },
  { pattern: /convenio|acuerdo|propuesta|homolog|mediaci|consejer/i, temas: ['acuerdos', 'hijos', 'bienes'] },
  { pattern: /audiencia/i,                                           temas: ['hijos', 'acuerdos', 'violencia'] },
  { pattern: /demanda|inicio|presentaci/i,                           temas: ['hijos', 'bienes', 'acuerdos', 'expedientes'] },
];

export const temasParaTexto = (textos: string[]): StoryTopic[] => {
  const set = new Set<StoryTopic>();
  for (const t of textos) {
    for (const { pattern, temas } of TEMAS_POR_PALABRA) {
      if (pattern.test(t)) temas.forEach(x => set.add(x));
    }
  }
  return [...set];
};
