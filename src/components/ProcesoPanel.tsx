import React, { useMemo, useState } from 'react';
import { ArrowRight, Scale, Clock, HelpCircle, ChevronDown, ChevronUp, CheckCircle2, GitBranch, Loader2 } from 'lucide-react';
import { Matter, MatterTemplate, Task, Plazo } from '../types';
import { procesoPorId, procesoPorAccion, pasosSiguientes } from '../procesos';
import { useAppContext } from '../lib/AppContext';
import { diasRestantes } from '../lib/plazos';
import { cn } from '../lib/utils';

/**
 * "Qué sigue" — panel del asistente para casos cuyo flujo sale de un
 * proceso guardado como datos (src/procesos). Muestra, por pista, el
 * próximo paso con su explicación y base legal; las decisiones que faltan;
 * y los plazos del proceso con su vencimiento.
 *
 * Si la plantilla del caso no viene de un proceso, no muestra nada.
 */

const QUIEN: Record<string, string> = {
  abogado: 'Lo hace el estudio',
  cliente: 'Lo hace el cliente',
  juzgado: 'Lo hace el juzgado',
  contraparte: 'Lo hace la otra parte',
  ministerio_publico: 'Lo hace el Ministerio Público',
  mediador: 'Lo hace el mediador',
  consejero: 'Lo hace el Consejero de Familia',
  escribano: 'Lo hace el escribano',
  perito: 'Lo hace el perito',
};

function codigoDeTarea(t: Task): string | undefined {
  const i = t.triggerEstado?.indexOf('#') ?? -1;
  return i >= 0 ? t.triggerEstado!.slice(i + 1) : undefined;
}

interface Props {
  matter: Matter;
  template: MatterTemplate | undefined;
  tasks: Task[];
  plazos: Plazo[];
}

export const ProcesoPanel: React.FC<Props> = ({ matter, template, tasks, plazos }) => {
  const def = procesoPorId(template?.procesoId);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState<string | null>(null);
  const [errorAbrir, setErrorAbrir] = useState<string | null>(null);
  const { matters: todos, handleCreateSubProceso } = useAppContext();

  // Procesos vinculados ya abiertos desde este caso.
  const hijos = todos.filter(m => m.parentMatterId === matter.id && m.flowTemplateId);

  const vinculado = (accion: string) => {
    const d = procesoPorAccion(accion);
    const tplId = d && template ? d.plantillasLegacy[template.jurisdiccion as 'CABA' | 'PBA'] : undefined;
    return { d, tplId, existente: tplId ? hijos.find(h => h.flowTemplateId === tplId) : undefined };
  };

  const abrirVinculado = async (accion: string) => {
    const { d, tplId } = vinculado(accion);
    if (!d || !tplId) return;
    setAbriendo(accion);
    setErrorAbrir(null);
    try {
      await handleCreateSubProceso(matter.id, { kind: 'incidente', title: `${d.nombre} — ${matter.title}`, flowTemplateId: tplId });
    } catch {
      setErrorAbrir(`No se pudo abrir ${d.nombre}. Probá de nuevo.`);
    } finally {
      setAbriendo(null);
    }
  };

  const datos = useMemo(() => {
    if (!def || !template) return null;
    const vars: Record<string, string> = { ...(matter.caseData ?? {}), jurisdiccion: template.jurisdiccion };
    const matterTasks = tasks.filter(t => t.matterId === matter.id);

    // Un paso está hecho si su tarea está completada o cancelada. Se busca
    // por código (casos nuevos) o por etapa + título (casos anteriores).
    const hechos = new Set<string>();
    for (const etapa of def.etapas) {
      for (const paso of etapa.pasos) {
        const t = matterTasks.find(x => codigoDeTarea(x) === paso.codigo)
          ?? matterTasks.find(x => x.etapa === etapa.nombre && x.title === paso.titulo);
        if (t && (t.status === 'Completada' || t.status === 'Cancelada')) hechos.add(paso.codigo);
      }
    }
    const siguientes = pasosSiguientes(def, vars, hechos);

    const decisionesPendientes = def.decisiones.filter(d => {
      const v = vars[d.variable];
      return v === undefined || v === '' || v === 'Por definir';
    });

    const matterPlazos = plazos.filter(p => p.matterId === matter.id && p.estado !== 'cancelado');
    const plazosProceso = def.plazos.map(p => ({ def: p, creado: matterPlazos.find(x => x.tipo === p.nombre) }));

    const pistasActivas = def.pistas.filter(p => !p.aplica_si || siguientes.some(s => s.pista === p.codigo));
    return { siguientes, decisionesPendientes, plazosProceso, pistasActivas };
  }, [def, template, matter, tasks, plazos]);

  if (!def || !datos) return null;

  const campoLabel = (key: string) => {
    for (const e of def.etapas) for (const g of e.ficha ?? []) for (const f of g.fields) if (f.key === key) return f.label;
    return key;
  };

  return (
    <section className="rounded-2xl border border-primary/30 bg-primary/5 p-5 space-y-4" aria-label="Qué sigue en este caso">
      <div className="flex items-center gap-2">
        <ArrowRight size={16} className="text-primary" />
        <h3 className="text-sm font-black uppercase tracking-widest text-foreground">Qué sigue</h3>
        <span className="text-xs text-muted-foreground font-bold">· {def.nombre} ({template!.jurisdiccion})</span>
      </div>

      {datos.decisionesPendientes.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          <p className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
            <HelpCircle size={14} /> Falta decidir
          </p>
          <ul className="mt-1 space-y-0.5 text-foreground">
            {datos.decisionesPendientes.map(d => (
              <li key={d.codigo}>{d.pregunta}{d.opciones ? ` (${d.opciones.filter(o => o !== 'Por definir').join(' o ')})` : ''}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {datos.pistasActivas.map(pista => {
          const s = datos.siguientes.find(x => x.pista === pista.codigo);
          const key = pista.codigo;
          return (
            <div key={key} className="rounded-xl border border-border bg-card p-4">
              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">{pista.nombre}</p>
              {s ? (
                <>
                  <p className="mt-1 text-sm font-bold text-foreground">{s.paso.titulo}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Etapa: {s.etapa} · {QUIEN[s.paso.quien] ?? s.paso.quien}
                  </p>
                  {s.paso.subproceso && (() => {
                    const { d, existente } = vinculado(s.paso.subproceso!);
                    if (!d) return null;
                    return existente ? (
                      <p className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        <GitBranch size={12} /> Abierto: {existente.title}
                      </p>
                    ) : (
                      <button
                        type="button"
                        disabled={abriendo !== null}
                        onClick={() => abrirVinculado(s.paso.subproceso!)}
                        className="mt-2 mr-3 inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-60"
                      >
                        {abriendo === s.paso.subproceso ? <Loader2 size={12} className="animate-spin" /> : <GitBranch size={12} />}
                        Abrir {d.nombre.toLowerCase()}
                      </button>
                    );
                  })()}
                  {(s.paso.ayuda || s.paso.base) && (
                    <button
                      type="button"
                      onClick={() => setAbierto(abierto === key ? null : key)}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-primary"
                    >
                      {abierto === key ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      {abierto === key ? 'Ocultar' : 'Por qué y cómo'}
                    </button>
                  )}
                  {abierto === key && (
                    <div className="mt-2 space-y-1 text-xs text-foreground">
                      {s.paso.ayuda && <p>{s.paso.ayuda}</p>}
                      {s.paso.base && (
                        <p className="flex items-center gap-1 text-muted-foreground"><Scale size={12} /> {s.paso.base}</p>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 size={14} /> Sin pasos pendientes en esta pista
                </p>
              )}
            </div>
          );
        })}
      </div>

      {errorAbrir && <p className="text-xs font-bold text-rose-600">{errorAbrir}</p>}

      {hijos.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">Procesos vinculados</p>
          <ul className="space-y-1 text-sm">
            {hijos.map(h => (
              <li key={h.id} className="flex items-center gap-1.5 text-foreground">
                <GitBranch size={12} className="text-primary" /> {h.title}
                {h.currentStage && <span className="text-xs text-muted-foreground">· {h.currentStage}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {datos.plazosProceso.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-black uppercase tracking-[0.25em] text-muted-foreground">Plazos del proceso</p>
          {datos.plazosProceso.map(({ def: p, creado }) => {
            const dias = creado ? diasRestantes(creado.fechaVencimiento) : undefined;
            return (
              <div key={p.codigo} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm">
                <span className="flex items-center gap-1.5 font-bold text-foreground">
                  <Clock size={14} className={cn(p.tipo === 'caducidad' && 'text-rose-500')} />
                  {p.nombre}
                  {p.tipo === 'caducidad' && <span className="text-[10px] font-black uppercase text-rose-500">caducidad</span>}
                </span>
                <span className="text-xs text-muted-foreground">
                  {creado
                    ? creado.estado === 'cumplido'
                      ? 'Cumplido'
                      : `Vence ${creado.fechaVencimiento}${dias !== undefined ? (dias >= 0 ? ` · faltan ${dias} días` : ` · vencido hace ${-dias} días`) : ''}`
                    : `Se crea al cargar "${campoLabel(p.desde)}"`}
                  {' · '}{p.base}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
