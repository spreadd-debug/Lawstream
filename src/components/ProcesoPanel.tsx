import React, { useMemo, useState } from 'react';
import { ArrowRight, Scale, Clock, HelpCircle, ChevronDown, ChevronUp, CheckCircle2, GitBranch, Loader2, Check } from 'lucide-react';
import { Matter, MatterTemplate, Task, Plazo } from '../types';
import { procesoPorId, procesoPorAccion, pasosSiguientes } from '../procesos';
import type { ProcesoDef } from '../procesos';
import { useAppContext } from '../lib/AppContext';
import { useAuth } from '../lib/auth';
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

/** Cómo se carga un dato del caso: tipo y opciones, tomados de la ficha
 *  de alguna etapa o, si no tiene ficha, de las variables o decisiones. */
interface CampoInfo { key: string; label: string; type: string; options?: string[]; placeholder?: string }

function campoDe(def: ProcesoDef, key: string): CampoInfo {
  for (const e of def.etapas) for (const g of e.ficha ?? []) for (const f of g.fields) {
    if (f.key === key) return { key, label: f.label, type: f.type, options: f.options, placeholder: f.placeholder };
  }
  const d = def.decisiones.find(x => x.variable === key);
  const v = def.variables.find(x => x.key === key);
  const options = (d?.opciones ?? v?.opciones)?.filter(o => o !== 'Por definir');
  return { key, label: d?.pregunta ?? key, type: options?.length ? 'select' : (v?.tipo ?? 'text'), options };
}

/** Decisiones que tienen su propio flujo en la ficha del caso (con deshacer). */
const CON_FLUJO_PROPIO = new Set(['tipo_divorcio']);

const vacio = (v: string | undefined) => v === undefined || v === '' || v === 'Por definir';

/**
 * Carga uno o más datos del caso sin salir del panel. Al guardar, el caso se
 * actualiza igual que desde la ficha: se crean o cancelan tareas y nacen los
 * plazos que dependen de esos datos.
 */
const CargaInline: React.FC<{ campos: CampoInfo[]; boton: string; onGuardar: (datos: Record<string, string>) => Promise<void> }> = ({ campos, boton, onGuardar }) => {
  const [valores, setValores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const completos = campos.every(c => !vacio(valores[c.key]));
  const guardar = async () => {
    setGuardando(true);
    setError(null);
    try {
      await onGuardar(valores);
      setValores({});
    } catch {
      setError('No se pudo guardar. Probá de nuevo.');
    } finally {
      setGuardando(false);
    }
  };
  const base = 'h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30';
  return (
    <div className="mt-2 space-y-2">
      {campos.map(c => (
        <label key={c.key} className="block text-xs font-bold text-foreground">
          {c.label}
          {c.type === 'select' && c.options ? (
            <select className={cn(base, 'mt-1')} value={valores[c.key] ?? ''} onChange={e => setValores(v => ({ ...v, [c.key]: e.target.value }))}>
              <option value="">Elegir…</option>
              {c.options.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input
              className={cn(base, 'mt-1')}
              type={c.type === 'date' ? 'date' : c.type === 'number' || c.type === 'money' ? 'number' : 'text'}
              placeholder={c.placeholder}
              value={valores[c.key] ?? ''}
              onChange={e => setValores(v => ({ ...v, [c.key]: e.target.value }))}
            />
          )}
        </label>
      ))}
      <button
        type="button"
        disabled={!completos || guardando}
        onClick={guardar}
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
      >
        {guardando ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
        {boton}
      </button>
      {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
    </div>
  );
};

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
  const { matters: todos, handleCreateSubProceso, handleUpdateMatterDirect, handleCompleteTask } = useAppContext();
  const { profile } = useAuth();
  const [marcando, setMarcando] = useState<string | null>(null);

  const guardarDatos = async (datos: Record<string, string>) => {
    await handleUpdateMatterDirect(matter.id, { caseData: { ...(matter.caseData ?? {}), ...datos } });
  };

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
    const tareaDe = new Map<string, Task>();
    for (const etapa of def.etapas) {
      for (const paso of etapa.pasos) {
        const t = matterTasks.find(x => codigoDeTarea(x) === paso.codigo)
          ?? matterTasks.find(x => x.etapa === etapa.nombre && x.title === paso.titulo);
        if (t) tareaDe.set(paso.codigo, t);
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
    return { siguientes, decisionesPendientes, plazosProceso, pistasActivas, tareaDe, vars };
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
          <ul className="mt-1 space-y-3 text-foreground">
            {datos.decisionesPendientes.map(d => {
              const c = campoDe(def, d.variable);
              if (CON_FLUJO_PROPIO.has(d.variable)) {
                return <li key={d.codigo}>{d.pregunta}{c.options ? ` (${c.options.join(' o ')})` : ''}. Se define desde el botón del caso.</li>;
              }
              return (
                <li key={d.codigo}>
                  <CargaInline campos={[{ ...c, label: d.pregunta }]} boton="Guardar decisión" onGuardar={guardarDatos} />
                </li>
              );
            })}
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
                  {(() => {
                    const faltan = (s.paso.satisface ?? []).filter(f => vacio(datos.vars[f.key]));
                    if (faltan.length > 0) {
                      return (
                        <div className="mt-2 rounded-lg border border-border bg-muted/30 p-2.5">
                          <p className="text-xs text-muted-foreground">Para darlo por hecho, cargá:</p>
                          <CargaInline
                            campos={faltan.map(f => ({ ...campoDe(def, f.key), label: f.label }))}
                            boton="Guardar y seguir"
                            onGuardar={guardarDatos}
                          />
                        </div>
                      );
                    }
                    const t = datos.tareaDe.get(s.paso.codigo);
                    if (!t || t.status === 'Completada' || t.status === 'Cancelada') return null;
                    return (
                      <button
                        type="button"
                        disabled={marcando !== null}
                        onClick={async () => {
                          setMarcando(s.paso.codigo);
                          try { await handleCompleteTask(t.id, profile?.fullName || 'Sistema'); } finally { setMarcando(null); }
                        }}
                        className="mt-2 mr-3 inline-flex items-center gap-1.5 rounded-lg border border-primary/40 px-3 py-1.5 text-xs font-bold text-primary disabled:opacity-60"
                      >
                        {marcando === s.paso.codigo ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        Marcar como hecho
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
                    : `Se calcula desde "${campoLabel(p.desde)}"`}
                  {' · '}{p.base}
                </span>
                {!creado && vacio(datos.vars[p.desde]) && (
                  <div className="w-full">
                    <CargaInline
                      campos={[campoDe(def, p.desde), ...(p.cantidadDe && vacio(datos.vars[p.cantidadDe]) && !(p.cantidad > 0) ? [campoDe(def, p.cantidadDe)] : [])]}
                      boton="Cargar y calcular el plazo"
                      onGuardar={guardarDatos}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
