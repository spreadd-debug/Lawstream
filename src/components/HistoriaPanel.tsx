import React, { useMemo, useState } from 'react';
import { BookOpen, CalendarDays, Users, Tag, AlertTriangle, Quote, Stethoscope, Lightbulb, ChevronDown, Info } from 'lucide-react';
import { Matter } from '../types';
import { useAppContext } from '../lib/AppContext';
import { cn } from '../lib/utils';
import {
  StoryItem,
  STORY_TOPICS,
  findConsultaOrigen,
  otrasEntrevistasDePersona,
  getRelato,
  getResumen,
  getStoryItems,
  relatoDesdeNotas,
  sortTimeline,
  temasParaTexto,
  topicLabel,
} from '../lib/relato';

// ── Pestaña Historia del asunto ─────────────────────────────────
//
// Muestra lo que el cliente contó en la entrevista: arriba el resumen,
// después la línea de tiempo, las personas y los hechos por tema, y abajo
// el relato completo. No copia nada: lee la consulta de origen.

const Fuente: React.FC<{ texto?: string; principal: string }> = ({ texto, principal }) =>
  texto && texto !== principal ? (
    <p className="text-xs italic text-muted-foreground mt-1 flex gap-1.5">
      <Quote size={11} className="shrink-0 mt-0.5" />
      <span>{texto}</span>
    </p>
  ) : null;

export const HistoriaPanel: React.FC<{ matter: Matter }> = ({ matter }) => {
  const { consultations } = useAppContext();
  const [relatoAbierto, setRelatoAbierto] = useState(true);
  const origen = useMemo(() => findConsultaOrigen(matter, consultations), [matter, consultations]);

  if (!origen) {
    return (
      <div className="py-12 text-center space-y-2">
        <BookOpen size={28} className="mx-auto text-muted-foreground/50" />
        <p className="text-base font-bold text-foreground">Este caso no tiene una entrevista vinculada</p>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">
          Los casos creados desde una consulta muestran acá el relato del cliente, la línea de tiempo y las personas que mencionó.
        </p>
      </div>
    );
  }

  const c = origen.consultation;
  const relato = getRelato(c) || relatoDesdeNotas(c.notes);
  const resumen = getResumen(c);
  const items = getStoryItems(c);
  const otras = otrasEntrevistasDePersona(matter.clientId ?? c.clientId, c.id, consultations);
  const fechas = sortTimeline(items.filter(i => i.kind === 'fecha'));
  const personas = items.filter(i => i.kind === 'persona');
  const alertas = items.filter(i => i.kind === 'alerta');
  const hechos = items.filter(i => i.kind === 'hecho');

  return (
    <div className="py-8 space-y-8 max-w-4xl">
      {origen.porNombre && (
        <div className="flex items-start gap-2 p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-sm text-amber-800 dark:text-amber-200">
          <Info size={16} className="shrink-0 mt-0.5" />
          Esta entrevista se encontró por el nombre del cliente, porque el caso se creó antes de que se guardara el vínculo.
        </div>
      )}

      {/* Resumen */}
      <section className="p-5 rounded-2xl border border-indigo-500/20 bg-indigo-500/5 space-y-2">
        <p className="text-[11px] font-black uppercase tracking-widest text-indigo-600">
          Resumen · entrevista del {new Date(c.date).toLocaleDateString('es-AR')}{c.atendidoPor ? ` con ${c.atendidoPor}` : ''}
        </p>
        <p className="text-base text-foreground leading-relaxed whitespace-pre-wrap">
          {resumen || c.diagnostico || 'Sin resumen. Se puede escribir en la entrevista, en el paso "Ordenar el relato".'}
        </p>
      </section>

      {alertas.length > 0 && (
        <section className="space-y-2">
          {alertas.map(a => (
            <div key={a.id} className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/10">
              <p className="text-sm font-black text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle size={15} /> {a.texto}
              </p>
              <Fuente texto={a.fuente} principal={a.texto} />
            </div>
          ))}
        </section>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        {/* Línea de tiempo */}
        <section className="space-y-3">
          <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <CalendarDays size={14} /> Línea de tiempo
          </h3>
          {fechas.length === 0 ? (
            <p className="text-sm text-muted-foreground/70 italic">No se marcaron fechas en el relato.</p>
          ) : (
            <ol className="relative border-l-2 border-sky-500/30 ml-2 space-y-4">
              {fechas.map(f => (
                <li key={f.id} className="pl-4 relative">
                  <span className="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full bg-sky-500" />
                  <p className="text-xs font-black text-sky-700 dark:text-sky-300">{f.fecha || 'Sin fecha'}</p>
                  <p className="text-sm font-bold text-foreground">{f.texto}</p>
                  <Fuente texto={f.fuente} principal={f.texto} />
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* Personas */}
        <section className="space-y-3">
          <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Users size={14} /> Personas que mencionó
          </h3>
          {personas.length === 0 ? (
            <p className="text-sm text-muted-foreground/70 italic">No se marcaron personas.</p>
          ) : (
            <ul className="space-y-2">
              {personas.map(p => (
                <li key={p.id} className="p-2.5 rounded-xl border border-border bg-card">
                  <p className="text-sm font-bold text-foreground">
                    {p.texto}{p.rol && <span className="text-muted-foreground font-medium"> · {p.rol}</span>}
                  </p>
                  <Fuente texto={p.fuente} principal={p.texto} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Hechos por tema */}
      {hechos.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Tag size={14} /> Hechos por tema
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {STORY_TOPICS.map(t => {
              const lista = hechos.filter(h => (h.tema ?? 'otros') === t.key);
              if (lista.length === 0) return null;
              return (
                <div key={t.key} className="p-3 rounded-xl border border-border bg-card space-y-2">
                  <p className="text-[11px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-300">{t.label}</p>
                  {lista.map(h => (
                    <div key={h.id}>
                      <p className="text-sm text-foreground">{h.texto}</p>
                      <Fuente texto={h.fuente} principal={h.texto} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Diagnóstico y propuesta */}
      {(c.diagnostico || c.solucionPropuesta) && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {c.diagnostico && (
            <div className="p-3 rounded-xl border border-border bg-card">
              <p className="text-[11px] font-black uppercase tracking-widest text-rose-600 flex items-center gap-1.5"><Stethoscope size={12} /> Diagnóstico</p>
              <p className="text-sm text-foreground whitespace-pre-wrap mt-1">{c.diagnostico}</p>
            </div>
          )}
          {c.solucionPropuesta && (
            <div className="p-3 rounded-xl border border-border bg-card">
              <p className="text-[11px] font-black uppercase tracking-widest text-emerald-600 flex items-center gap-1.5"><Lightbulb size={12} /> Propuesta</p>
              <p className="text-sm text-foreground whitespace-pre-wrap mt-1">{c.solucionPropuesta}</p>
            </div>
          )}
        </section>
      )}

      {/* Otras entrevistas de la misma persona */}
      {otras.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
            <Users size={14} /> Otras entrevistas de esta persona
          </h3>
          <ul className="space-y-2">
            {otras.map(o => (
              <li key={o.id} className="p-3 rounded-xl border border-border bg-card">
                <p className="text-xs font-black text-muted-foreground">
                  {new Date(o.date).toLocaleDateString('es-AR')}{o.type ? ` · ${o.type}` : ''}{o.status ? ` · ${o.status}` : ''}
                </p>
                <p className="text-sm text-foreground mt-1 line-clamp-3 whitespace-pre-wrap">
                  {getResumen(o) || o.diagnostico || getRelato(o) || relatoDesdeNotas(o.notes)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Relato completo */}
      <section className="space-y-2">
        <button
          onClick={() => setRelatoAbierto(v => !v)}
          className="text-xs font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2"
        >
          <BookOpen size={14} /> Relato completo
          <ChevronDown size={14} className={cn('transition-transform', relatoAbierto && 'rotate-180')} />
        </button>
        {relatoAbierto && (
          <div className="p-5 rounded-2xl border border-border bg-muted/10 text-base leading-relaxed text-foreground whitespace-pre-wrap">
            {relato || <span className="text-muted-foreground italic">La entrevista no tiene relato escrito.</span>}
          </div>
        )}
      </section>
    </div>
  );
};

// ── Lo que contó el cliente, junto a la etapa ───────────────────
//
// En la pestaña Flujo, muestra los hechos del relato que tienen que ver con
// la etapa que se está mirando (por ejemplo, hijos y violencia en una etapa
// de cuidado personal), más las alertas.

export const RelatoParaEtapa: React.FC<{
  matter: Matter;
  etapa: string;
  tareas: string[];
  onVerHistoria: () => void;
}> = ({ matter, etapa, tareas, onVerHistoria }) => {
  const { consultations } = useAppContext();
  const origen = useMemo(() => findConsultaOrigen(matter, consultations), [matter, consultations]);
  if (!origen) return null;

  const items = getStoryItems(origen.consultation);
  const temas = temasParaTexto([etapa, ...tareas]);
  const relevantes: StoryItem[] = items.filter(i =>
    i.kind === 'alerta' || (i.kind === 'hecho' && i.tema && temas.includes(i.tema))
  );
  if (relevantes.length === 0) return null;

  return (
    <section className="p-4 rounded-2xl border border-indigo-500/20 bg-indigo-500/5 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-black uppercase tracking-widest text-indigo-600 flex items-center gap-2">
          <BookOpen size={14} /> Lo que contó el cliente sobre esto
        </p>
        <button onClick={onVerHistoria} className="text-xs font-bold text-indigo-600 hover:underline">
          Ver historia completa
        </button>
      </div>
      <ul className="space-y-1.5">
        {relevantes.slice(0, 6).map(i => (
          <li key={i.id} className="text-sm text-foreground">
            {i.kind === 'alerta'
              ? <span className="font-bold text-rose-700 dark:text-rose-300">Alerta: {i.texto}</span>
              : <><span className="font-bold text-muted-foreground">{topicLabel(i.tema)}:</span> {i.texto}</>}
            {i.fuente && i.fuente !== i.texto && (
              <span className="text-xs italic text-muted-foreground"> — “{i.fuente}”</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
