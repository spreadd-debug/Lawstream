import React, { useState, useEffect, useRef } from 'react';
import { Client, Consultation, UserProfile } from '../types';
import { Button } from './UI';
import {
  X,
  Clock,
  CheckCircle2,
  User,
  Users,
  Stethoscope,
  Lightbulb,
  Timer,
  CreditCard,
  Trash2,
  BookOpen,
  CalendarDays,
  Tag,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Quote,
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '../lib/utils';
import { updateConsultation } from '../lib/db';
import {
  StoryItem,
  StoryItemKind,
  StoryTopic,
  STORY_TOPICS,
  ROLES_SUGERIDOS,
  getStoryItems,
  serializeItems,
  newItemId,
  relatoDesdeNotas,
  sortTimeline,
  topicLabel,
} from '../lib/relato';

// ── Pasos del asistente ─────────────────────────────────────────
//
// La entrevista es el cliente contando su historia. El paso 1 es solo
// escribir. Ordenar, completar datos y cerrar vienen después, de a uno.

const STEPS = [
  { key: 'relato',      label: 'Relato',                  icon: BookOpen },
  { key: 'ordenar',     label: 'Ordenar el relato',       icon: Tag },
  { key: 'datos',       label: 'Datos para el caso',      icon: ClipboardList },
  { key: 'diagnostico', label: 'Diagnóstico y propuesta', icon: Stethoscope },
  { key: 'cierre',      label: 'Cobro y cierre',          icon: CreditCard },
] as const;

const URGENCIA_OPTS = ['No', 'Sí — denuncia/medida vigente', 'Sí — sin denuncia aún'];

type FormaPago = 'Efectivo' | 'Transferencia' | 'Bonificada' | 'No aplica';

const KIND_META: Record<StoryItemKind, { label: string; plural: string; icon: React.ElementType; tone: string }> = {
  fecha:   { label: 'Fecha',   plural: 'Fechas',   icon: CalendarDays,  tone: 'sky' },
  persona: { label: 'Persona', plural: 'Personas', icon: Users,         tone: 'violet' },
  hecho:   { label: 'Hecho',   plural: 'Hechos',   icon: Tag,           tone: 'emerald' },
  alerta:  { label: 'Alerta',  plural: 'Alertas',  icon: AlertTriangle, tone: 'rose' },
};

const toneClasses: Record<string, string> = {
  sky:     'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  violet:  'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  rose:    'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
};

// ── Props ───────────────────────────────────────────────────────

interface EntrevistaModalProps {
  consultation: Consultation;
  profiles: UserProfile[];
  onUpdate: (id: string, changes: Partial<Consultation>) => void;
  /** Ficha de la persona (PR de persona, migración 059): el DNI y el
   *  domicilio que se cargan acá completan la ficha si estaban vacíos. */
  persona?: Client;
  onUpdatePerson?: (clientId: string, changes: Partial<Client>) => Promise<void>;
  onFinish: (formaPago: FormaPago) => void;
  onClose: () => void;
}

interface Draft {
  kind: StoryItemKind;
  fuente: string;
  texto: string;
  fecha: string;
  rol: string;
  tema: StoryTopic;
}

// ── Componente ──────────────────────────────────────────────────

export const EntrevistaModal: React.FC<EntrevistaModalProps> = ({
  consultation,
  profiles,
  onUpdate,
  persona,
  onUpdatePerson,
  onFinish,
  onClose,
}) => {
  const [step, setStep] = useState(0);

  // checklistData es donde vive todo lo de la entrevista (ver lib/relato.ts)
  const [checklistData, setChecklistData] = useState<Record<string, string>>(() => {
    // Si la persona ya tiene DNI o domicilio (alguien que vuelve), se
    // muestran de entrada en vez de volver a preguntarlos.
    const base: Record<string, string> = {
      ...(persona?.dni       ? { dni_cuit:  persona.dni }       : {}),
      ...(persona?.domicilio ? { domicilio: persona.domicilio } : {}),
      ...(consultation.checklistData ?? {}),
    };
    // Entrevistas viejas: las notas sueltas arrancan como relato.
    if (!base.relato && consultation.notes?.length) {
      base.relato = relatoDesdeNotas(consultation.notes);
    }
    return base;
  });
  const [relato, setRelato] = useState(() => checklistData.relato ?? '');
  const [items, setItems] = useState<StoryItem[]>(() => getStoryItems({ checklistData }));
  const [resumen, setResumen] = useState(() => checklistData.relato_resumen ?? '');

  const [diagnostico, setDiagnostico] = useState(consultation.diagnostico || '');
  const [solucionPropuesta, setSolucionPropuesta] = useState(consultation.solucionPropuesta || '');
  const [atendidoPor, setAtendidoPor] = useState(consultation.atendidoPor || '');

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const startTime = useRef(Date.now());
  const relatoRef = useRef<HTMLTextAreaElement>(null);
  const ordenarRef = useRef<HTMLTextAreaElement>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [personaMsg, setPersonaMsg] = useState<string | null>(null);

  // Completa la ficha de la persona con lo relevado, sin pisar lo que ya tenía.
  const syncPersona = async (data: Record<string, string>) => {
    if (!persona || !onUpdatePerson) return;
    const changes: Partial<Client> = {};
    const dni = data.dni_cuit?.trim();
    const dom = data.domicilio?.trim();
    if (dni && !persona.dni) changes.dni = dni;
    if (dom && !persona.domicilio) changes.domicilio = dom;
    if (Object.keys(changes).length === 0) return;
    try {
      await onUpdatePerson(persona.id, changes);
      setPersonaMsg(null);
    } catch (err: any) {
      setPersonaMsg(
        err?.code === '23505'
          ? 'Ese DNI ya está en otra ficha del estudio. Revisá si es la misma persona.'
          : 'No se pudo guardar en la ficha de la persona.',
      );
    }
  };

  // ── Timer ──
  useEffect(() => {
    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startTime.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, []);
  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // ── Guardado ──
  // Se guarda siempre el objeto completo para no pisar claves viejas.
  const dataRef = useRef(checklistData);
  dataRef.current = checklistData;

  const saveChecklist = async (patch: Record<string, string>) => {
    const updated = { ...dataRef.current, ...patch };
    dataRef.current = updated;
    setChecklistData(updated);
    await updateConsultation(consultation.id, { checklistData: updated });
    onUpdate(consultation.id, { checklistData: updated });
    if ('dni_cuit' in patch || 'domicilio' in patch || Object.keys(patch).length === 0) {
      await syncPersona(updated);
    }
  };

  // Autoguardado del relato mientras se escribe (1,5 s sin teclear)
  useEffect(() => {
    if (relato === (dataRef.current.relato ?? '')) return;
    const t = setTimeout(() => { void saveChecklist({ relato }); }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relato]);

  const setField = (key: string, value: string) =>
    setChecklistData(prev => ({ ...prev, [key]: value }));

  const saveItems = async (next: StoryItem[]) => {
    setItems(next);
    await saveChecklist({ relato_items: serializeItems(next) });
  };

  const insertarHora = () => {
    const stamp = `[${format(new Date(), 'HH:mm')}] `;
    const sep = relato.trim() ? '\n\n' : '';
    const nextText = relato + sep + stamp;
    setRelato(nextText);
    requestAnimationFrame(() => {
      const el = relatoRef.current;
      if (el) { el.focus(); el.selectionStart = el.selectionEnd = nextText.length; }
    });
  };

  // ── Marcar ítems desde el relato ──
  const abrirMarca = (kind: StoryItemKind) => {
    const el = ordenarRef.current;
    const sel = el ? el.value.slice(el.selectionStart, el.selectionEnd).trim() : '';
    setDraft({
      kind,
      fuente: sel,
      texto: kind === 'persona' ? '' : sel,
      fecha: '',
      rol: '',
      tema: 'otros',
    });
  };

  const guardarMarca = async () => {
    if (!draft) return;
    const texto = draft.texto.trim() || draft.fuente.trim();
    if (!texto) return;
    const item: StoryItem = {
      id: newItemId(),
      kind: draft.kind,
      texto,
      fuente: draft.fuente.trim() || undefined,
      fecha: draft.kind === 'fecha' ? (draft.fecha.trim() || undefined) : undefined,
      rol: draft.kind === 'persona' ? (draft.rol.trim() || undefined) : undefined,
      tema: draft.kind === 'hecho' ? draft.tema : undefined,
      creadoAt: new Date().toISOString(),
    };
    await saveItems([...items, item]);
    setDraft(null);
  };

  const borrarItem = (id: string) => saveItems(items.filter(i => i.id !== id));

  // ── Navegación ──
  const persistStep = async () => {
    const patch: Record<string, string> = {};
    if (relato !== (dataRef.current.relato ?? '')) patch.relato = relato;
    if (resumen !== (dataRef.current.relato_resumen ?? '')) patch.relato_resumen = resumen;
    // Los campos del paso "Datos" ya están en checklistData; se guarda todo.
    await saveChecklist(patch);
    if (diagnostico !== (consultation.diagnostico || '')) {
      await updateConsultation(consultation.id, { diagnostico });
      onUpdate(consultation.id, { diagnostico });
    }
    if (solucionPropuesta !== (consultation.solucionPropuesta || '')) {
      await updateConsultation(consultation.id, { solucionPropuesta });
      onUpdate(consultation.id, { solucionPropuesta });
    }
  };
  const goTo = async (n: number) => {
    await persistStep();
    setDraft(null);
    setStep(Math.max(0, Math.min(STEPS.length - 1, n)));
  };

  const handleSaveAtendidoPor = async (val: string) => {
    setAtendidoPor(val);
    await updateConsultation(consultation.id, { atendidoPor: val });
    onUpdate(consultation.id, { atendidoPor: val });
  };

  const handleClose = async () => {
    await persistStep();
    onClose();
  };

  const handleFinish = async (formaPago: FormaPago) => {
    await persistStep();
    onFinish(formaPago);
  };

  const next = STEPS[step + 1];
  const StepIcon = STEPS[step].icon;

  // ── Render ──
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      {/* Sin onClick: cerrar por click afuera hacía perder la entrevista a medio cargar. */}
      <div className="absolute inset-0 bg-background/90 backdrop-blur-md" />

      <div className="relative w-full max-w-4xl max-h-[94vh] bg-card border border-border rounded-3xl shadow-2xl flex flex-col animate-in zoom-in-95 fade-in duration-200">

        {/* ── Encabezado ── */}
        <header className="px-6 py-4 border-b border-border shrink-0 space-y-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center shrink-0">
                <StepIcon size={20} className="text-indigo-600" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-muted-foreground">
                  Entrevista con {consultation.name} · Paso {step + 1} de {STEPS.length}
                </p>
                <h2 className="text-xl font-black tracking-tight">{STEPS[step].label}</h2>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-500/10 border border-indigo-500/20 rounded-xl">
                <Timer size={14} className="text-indigo-600" />
                <span className="text-sm font-black text-indigo-600 tabular-nums">{formatTimer(elapsedSeconds)}</span>
              </div>
              <button
                onClick={handleClose}
                className="p-2 hover:bg-muted rounded-full transition-colors"
                title="Cerrar y seguir después (todo queda guardado)"
              >
                <X size={20} />
              </button>
            </div>
          </div>
          {/* Pasos */}
          <div className="flex gap-1.5">
            {STEPS.map((s, i) => (
              <button
                key={s.key}
                onClick={() => goTo(i)}
                title={s.label}
                className={cn(
                  'h-2 flex-1 rounded-full transition-colors',
                  i < step ? 'bg-indigo-400' : i === step ? 'bg-indigo-600' : 'bg-muted'
                )}
              />
            ))}
          </div>
        </header>

        {/* ── Cuerpo ── */}
        <div className="flex-1 overflow-y-auto p-6">

          {/* PASO 1 — RELATO */}
          {step === 0 && (
            <section className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Escribí lo que cuenta el cliente, con sus palabras y en el orden en que lo cuenta.
                No hace falta ordenarlo ahora: eso es el paso siguiente.
              </p>
              <textarea
                ref={relatoRef}
                value={relato}
                onChange={e => setRelato(e.target.value)}
                onBlur={() => { if (relato !== (dataRef.current.relato ?? '')) void saveChecklist({ relato }); }}
                placeholder="Ej: Nos casamos en 2012 en San Isidro. Tenemos dos hijos, Joaquín de 9 y Emilia de 5. En marzo él se fue de casa…"
                className="w-full min-h-[340px] px-4 py-3 text-base leading-relaxed rounded-2xl border border-border bg-background resize-y focus:outline-none focus:ring-2 focus:ring-indigo-500/20 placeholder:text-muted-foreground/50"
                autoFocus
              />
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <Button variant="outline" size="sm" onClick={insertarHora} className="gap-1.5">
                  <Clock size={14} /> Marcar la hora
                </Button>
                <span className="text-xs text-muted-foreground">Se guarda solo mientras escribís.</span>
              </div>
            </section>
          )}

          {/* PASO 2 — ORDENAR */}
          {step === 1 && (
            <section className="grid grid-cols-1 lg:grid-cols-5 gap-5">
              <div className="lg:col-span-3 space-y-3">
                <p className="text-sm text-muted-foreground">
                  Seleccioná una frase del relato con el mouse y tocá qué es.
                  Queda guardada junto con la frase, para encontrarla después.
                </p>
                <textarea
                  ref={ordenarRef}
                  value={relato}
                  readOnly
                  placeholder="El relato está vacío. Volvé al paso 1 para escribirlo."
                  className="w-full min-h-[300px] px-4 py-3 text-base leading-relaxed rounded-2xl border border-border bg-muted/20 resize-y focus:outline-none selection:bg-amber-300/60"
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.keys(KIND_META) as StoryItemKind[]).map(k => {
                    const Meta = KIND_META[k];
                    return (
                      <button
                        key={k}
                        onMouseDown={e => e.preventDefault() /* no perder la selección */}
                        onClick={() => abrirMarca(k)}
                        className={cn('flex items-center justify-center gap-2 py-3 rounded-xl border-2 text-sm font-black transition-all hover:scale-[1.02]', toneClasses[Meta.tone])}
                      >
                        <Meta.icon size={16} /> {Meta.label}
                      </button>
                    );
                  })}
                </div>

                {draft && (
                  <div className={cn('p-4 rounded-2xl border-2 space-y-3', toneClasses[KIND_META[draft.kind].tone])}>
                    <p className="text-xs font-black uppercase tracking-widest">Nueva marca: {KIND_META[draft.kind].label}</p>
                    {draft.fuente && (
                      <p className="text-sm italic text-foreground/80 flex gap-2"><Quote size={14} className="shrink-0 mt-0.5" />{draft.fuente}</p>
                    )}
                    {draft.kind === 'fecha' && (
                      <input
                        autoFocus
                        value={draft.fecha}
                        onChange={e => setDraft({ ...draft, fecha: e.target.value })}
                        placeholder="Fecha (puede ser aproximada): 03/2019, aprox. 2015"
                        className="w-full px-3 py-2 text-sm rounded-lg border border-border bg-background text-foreground"
                      />
                    )}
                    <input
                      autoFocus={draft.kind !== 'fecha'}
                      value={draft.texto}
                      onChange={e => setDraft({ ...draft, texto: e.target.value })}
                      placeholder={
                        draft.kind === 'fecha'   ? '¿Qué pasó? Ej: Se fue de la casa' :
                        draft.kind === 'persona' ? 'Nombre. Ej: Diego Fernández' :
                        draft.kind === 'alerta'  ? 'Ej: Hay riesgo de violencia hoy' :
                                                   'El hecho en pocas palabras'
                      }
                      className="w-full px-3 py-2 text-sm rounded-lg border border-border bg-background text-foreground"
                    />
                    {draft.kind === 'persona' && (
                      <div className="flex flex-wrap gap-1.5">
                        {ROLES_SUGERIDOS.map(r => (
                          <button key={r} onClick={() => setDraft({ ...draft, rol: r })}
                            className={cn('px-2.5 py-1 rounded-lg border text-xs font-bold', draft.rol === r ? 'bg-violet-600 text-white border-violet-600' : 'border-border bg-background text-foreground')}>
                            {r}
                          </button>
                        ))}
                      </div>
                    )}
                    {draft.kind === 'hecho' && (
                      <div className="flex flex-wrap gap-1.5">
                        {STORY_TOPICS.map(t => (
                          <button key={t.key} onClick={() => setDraft({ ...draft, tema: t.key })}
                            className={cn('px-2.5 py-1 rounded-lg border text-xs font-bold', draft.tema === t.key ? 'bg-emerald-600 text-white border-emerald-600' : 'border-border bg-background text-foreground')}>
                            {t.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancelar</Button>
                      <Button size="sm" onClick={guardarMarca} disabled={!draft.texto.trim() && !draft.fuente.trim()}>Guardar</Button>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 pt-2">
                  <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Resumen en pocas líneas</label>
                  <textarea
                    value={resumen}
                    onChange={e => setResumen(e.target.value)}
                    onBlur={() => { if (resumen !== (dataRef.current.relato_resumen ?? '')) void saveChecklist({ relato_resumen: resumen }); }}
                    placeholder="Lo que alguien del estudio tiene que saber en 30 segundos."
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background resize-none h-20 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              {/* Lo marcado */}
              <div className="lg:col-span-2 space-y-4">
                <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">
                  Lo marcado ({items.length})
                </p>
                {items.length === 0 && (
                  <p className="text-sm text-muted-foreground/70 italic">
                    Todavía no marcaste nada. Las fechas arman la línea de tiempo del caso; las personas y los hechos aparecen en la pestaña Historia.
                  </p>
                )}
                {(['alerta', 'fecha', 'persona', 'hecho'] as StoryItemKind[]).map(k => {
                  const list = k === 'fecha' ? sortTimeline(items.filter(i => i.kind === k)) : items.filter(i => i.kind === k);
                  if (list.length === 0) return null;
                  const Meta = KIND_META[k];
                  return (
                    <div key={k} className="space-y-1.5">
                      <p className="text-[11px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
                        <Meta.icon size={12} /> {Meta.plural}
                      </p>
                      {list.map(i => (
                        <div key={i.id} className="group relative p-2.5 rounded-xl border border-border bg-background">
                          <p className="text-sm font-bold text-foreground pr-6">
                            {i.fecha && <span className="text-sky-700 dark:text-sky-300">{i.fecha} · </span>}
                            {i.texto}
                            {i.rol && <span className="text-muted-foreground font-medium"> · {i.rol}</span>}
                            {i.tema && <span className="text-muted-foreground font-medium"> · {topicLabel(i.tema)}</span>}
                          </p>
                          {i.fuente && i.fuente !== i.texto && (
                            <p className="text-xs italic text-muted-foreground mt-0.5 line-clamp-2">“{i.fuente}”</p>
                          )}
                          <button
                            onClick={() => borrarItem(i.id)}
                            className="absolute top-2 right-2 p-1 rounded-lg opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10"
                            title="Borrar"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* PASO 3 — DATOS PARA EL CASO */}
          {step === 2 && (
            <section className="space-y-5 max-w-2xl">
              <p className="text-sm text-muted-foreground">
                Solo lo que hace falta para crear el caso. Si todavía no lo sabés, dejalo vacío.
              </p>
              {persona && (
                <p className="text-xs text-muted-foreground">
                  El DNI y el domicilio también se guardan en la ficha de {persona.name}.
                </p>
              )}
              {personaMsg && <p className="text-sm font-bold text-rose-600">{personaMsg}</p>}

              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">Jurisdicción</label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { v: 'PBA', l: 'Provincia de Buenos Aires' },
                    { v: 'CABA', l: 'CABA' },
                    { v: 'Nacional', l: 'Nacional' },
                  ].map(j => (
                    <button key={j.v}
                      onClick={() => setField('jurisdiccion', checklistData.jurisdiccion === j.v ? '' : j.v)}
                      className={cn('px-4 py-2.5 rounded-xl border-2 text-sm font-bold',
                        checklistData.jurisdiccion === j.v ? 'border-teal-500 bg-teal-500/10 text-teal-700' : 'border-border text-muted-foreground')}>
                      {j.l}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldInput label="DNI / CUIT del cliente" value={checklistData.dni_cuit} onChange={v => setField('dni_cuit', v)} placeholder="Ej: 20-12345678-9" />
                <FieldInput label="Domicilio del cliente" value={checklistData.domicilio} onChange={v => setField('domicilio', v)} placeholder="Calle, número, localidad" />
                <FieldInput label="La otra parte — nombre" value={checklistData.contraparte_nombre} onChange={v => setField('contraparte_nombre', v)} placeholder="Apellido, Nombre" />
                <FieldInput label="La otra parte — DNI" value={checklistData.contraparte_dni} onChange={v => setField('contraparte_dni', v)} placeholder="Si lo sabe" />
                <FieldInput label="La otra parte — domicilio" value={checklistData.contraparte_domicilio} onChange={v => setField('contraparte_domicilio', v)} placeholder="Barrio o calle conocida" />
                <FieldInput label="Hijos menores (cantidad)" value={checklistData.hijos_menores} onChange={v => setField('hijos_menores', v.replace(/[^\d]/g, ''))} placeholder="0" />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-muted-foreground">¿Hay urgencia o violencia?</label>
                <div className="flex flex-wrap gap-2">
                  {URGENCIA_OPTS.map(o => (
                    <button key={o}
                      onClick={() => setField('urgencia', checklistData.urgencia === o ? '' : o)}
                      className={cn('px-4 py-2.5 rounded-xl border-2 text-sm font-bold',
                        checklistData.urgencia === o
                          ? (o === 'No' ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700' : 'border-rose-500 bg-rose-500/10 text-rose-700')
                          : 'border-border text-muted-foreground')}>
                      {o}
                    </button>
                  ))}
                </div>
                {checklistData.urgencia && checklistData.urgencia !== 'No' && (
                  <textarea
                    value={checklistData.urgencia_cautelar ?? ''}
                    onChange={e => setField('urgencia_cautelar', e.target.value)}
                    placeholder="Detalle: dónde se denunció, qué medida hay, hasta cuándo…"
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background resize-none h-20"
                  />
                )}
              </div>
            </section>
          )}

          {/* PASO 4 — DIAGNÓSTICO */}
          {step === 3 && (
            <section className="space-y-5 max-w-2xl">
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-rose-600 flex items-center gap-1.5">
                  <Stethoscope size={13} /> Diagnóstico del caso
                </label>
                <textarea
                  value={diagnostico}
                  onChange={e => setDiagnostico(e.target.value)}
                  placeholder="¿Cuál es el problema legal que trae el cliente?"
                  className="w-full px-3 py-2.5 text-base rounded-xl border border-border bg-background resize-none h-28"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-emerald-600 flex items-center gap-1.5">
                  <Lightbulb size={13} /> Solución propuesta
                </label>
                <textarea
                  value={solucionPropuesta}
                  onChange={e => setSolucionPropuesta(e.target.value)}
                  placeholder="¿Qué vía se le sugirió? ¿Qué se le dijo?"
                  className="w-full px-3 py-2.5 text-base rounded-xl border border-border bg-background resize-none h-28"
                />
              </div>
              <div className="space-y-2">
                <label className="text-xs font-black uppercase tracking-widest text-sky-600 flex items-center gap-1.5">
                  <User size={13} /> Atendido por
                </label>
                {profiles.length > 0 ? (
                  <select
                    value={atendidoPor}
                    onChange={e => handleSaveAtendidoPor(e.target.value)}
                    className="w-full max-w-xs px-3 py-2 rounded-xl border border-border bg-background text-sm"
                  >
                    <option value="">Seleccionar...</option>
                    {profiles.map(p => (
                      <option key={p.id} value={p.fullName}>{p.fullName} — {p.role}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={atendidoPor}
                    onChange={e => setAtendidoPor(e.target.value)}
                    onBlur={() => handleSaveAtendidoPor(atendidoPor)}
                    placeholder="Nombre del abogado..."
                    className="w-full max-w-xs px-3 py-2 text-sm rounded-xl border border-border bg-background"
                  />
                )}
              </div>
            </section>
          )}

          {/* PASO 5 — COBRO Y CIERRE */}
          {step === 4 && (
            <section className="space-y-4 max-w-2xl">
              <p className="text-base font-bold text-foreground">¿Cómo se cobró la entrevista?</p>
              <p className="text-sm text-muted-foreground">
                Al elegir, la entrevista queda cerrada y la consulta pasa a "Evaluando viabilidad", donde se arma el presupuesto.
              </p>
              <div className="grid grid-cols-2 gap-3">
                {([
                  { v: 'Efectivo',      l: 'Efectivo',      cls: 'border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/15 text-emerald-700' },
                  { v: 'Transferencia', l: 'Transferencia', cls: 'border-sky-500/30 bg-sky-500/5 hover:bg-sky-500/15 text-sky-700' },
                  { v: 'Bonificada',    l: 'Bonificar',     cls: 'border-violet-500/30 bg-violet-500/5 hover:bg-violet-500/15 text-violet-700' },
                  { v: 'No aplica',     l: 'No aplica',     cls: 'border-border bg-muted/30 hover:bg-muted/60 text-muted-foreground' },
                ] as { v: FormaPago; l: string; cls: string }[]).map(o => (
                  <button key={o.v} onClick={() => handleFinish(o.v)}
                    className={cn('p-4 rounded-2xl border-2 text-center text-sm font-black uppercase tracking-wider transition-all', o.cls)}>
                    {o.l}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* ── Pie: siempre muestra cuál es el paso siguiente ── */}
        <footer className="px-6 py-4 border-t border-border shrink-0 flex items-center justify-between gap-3">
          {step > 0 ? (
            <Button variant="ghost" onClick={() => goTo(step - 1)} className="gap-1.5">
              <ChevronLeft size={16} /> Atrás
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 size={13} /> Todo se guarda. Podés cerrar y volver.
            </span>
          )}
          {next && (
            <Button onClick={() => goTo(step + 1)} className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black">
              Siguiente: {next.label} <ChevronRight size={16} />
            </Button>
          )}
        </footer>
      </div>
    </div>
  );
};

// ── Campo simple ────────────────────────────────────────────────

const FieldInput: React.FC<{
  label: string;
  value?: string;
  onChange: (v: string) => void;
  placeholder?: string;
}> = ({ label, value, onChange, placeholder }) => (
  <div className="space-y-1">
    <label className="text-xs font-bold text-muted-foreground">{label}</label>
    <input
      type="text"
      value={value ?? ''}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full px-3 py-2.5 text-sm rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-indigo-500/20 placeholder:text-muted-foreground/50"
    />
  </div>
);
