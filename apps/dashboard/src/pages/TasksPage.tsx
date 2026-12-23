import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckSquare,
  Plus,
  Sparkles,
  CheckCircle2,
  Circle,
  Trash2,
  Flame,
  Inbox,
  Loader2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface PersonalTask {
  id: string;
  title: string;
  notes: string;
  micro_step: string;
  bucket: 'TODAY_FOCUS' | 'INBOX' | 'UPCOMING' | 'DONE';
  priority: number;
  source: string;
  status: string;
}

export function TasksPage() {
  const [tasks, setTasks] = useState<PersonalTask[]>([]);
  const [title, setTitle] = useState('');
  const [bucket, setBucket] = useState<'TODAY_FOCUS' | 'INBOX'>('TODAY_FOCUS');
  const [generatingId, setGeneratingId] = useState<string | null>(null);

  async function load() {
    const res = await apiFetch<{ tasks: PersonalTask[] }>('/api/personal-tasks');
    setTasks(res.tasks);
  }

  useEffect(() => {
    load().catch(console.error);
    const onRefresh = () => load().catch(console.error);
    window.addEventListener('orquesta:refresh', onRefresh);
    return () => window.removeEventListener('orquesta:refresh', onRefresh);
  }, []);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await apiFetch('/api/personal-tasks', {
      method: 'POST',
      body: JSON.stringify({ title: title.trim(), bucket }),
    });
    setTitle('');
    load().catch(console.error);
  }

  async function toggleDone(t: PersonalTask) {
    const nextDone = t.status !== 'DONE';
    await apiFetch(`/api/personal-tasks/${t.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: nextDone ? 'DONE' : 'OPEN',
        bucket: nextDone ? 'DONE' : 'INBOX',
      }),
    });
    load().catch(console.error);
  }

  async function moveToFocus(t: PersonalTask) {
    await apiFetch(`/api/personal-tasks/${t.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ bucket: 'TODAY_FOCUS', status: 'OPEN' }),
    });
    load().catch(console.error);
  }

  async function generateMicroStep(t: PersonalTask) {
    setGeneratingId(t.id);
    try {
      await apiFetch(`/api/personal-tasks/${t.id}/micro-step`, { method: 'POST' });
      await load();
    } finally {
      setGeneratingId(null);
    }
  }

  async function removeTask(id: string) {
    await apiFetch(`/api/personal-tasks/${id}`, { method: 'DELETE' });
    load().catch(console.error);
  }

  const todayTasks = tasks.filter((t) => t.status === 'OPEN' && t.bucket === 'TODAY_FOCUS');
  const inboxTasks = tasks.filter((t) => t.status === 'OPEN' && t.bucket !== 'TODAY_FOCUS');
  const doneTasks = tasks.filter((t) => t.status === 'DONE');

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-white flex items-center gap-2.5">
          <CheckSquare className="w-5 h-5 text-amber-400" />
          Mis Tareas (Modo Anti-Dispersión)
        </h1>
        <p className="text-xs text-zinc-400 mt-1">
          Mantén máximo 3 tareas en Foco de Hoy. Usa el botón de Micro-paso para vencer la procrastinación en 5 minutos.
        </p>
      </div>

      {/* Quick Capture */}
      <form
        onSubmit={handleAdd}
        className="bg-[#111113] border border-white/[0.08] rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Captura rápida (Brain Dump): ¿qué necesitas hacer?"
          className="flex-1 bg-[#09090b] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500"
        />
        <select
          value={bucket}
          onChange={(e) => setBucket(e.target.value as 'TODAY_FOCUS' | 'INBOX')}
          className="bg-[#09090b] border border-white/[0.08] rounded-xl px-3 py-2.5 text-xs text-slate-200"
        >
          <option value="TODAY_FOCUS">Foco de Hoy</option>
          <option value="INBOX">Bandeja Rápida</option>
        </select>
        <button
          type="submit"
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          Agregar
        </button>
      </form>

      {/* Foco de Hoy */}
      <section className="glass-card border border-amber-500/30 rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-amber-300 flex items-center gap-2">
            <Flame className="w-4 h-4" />
            Foco de Hoy ({todayTasks.length}/3 recomendadas)
          </h2>
        </div>
        {todayTasks.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Sin prioridades de hoy aún. Agrega 1 a 3 tareas clave arriba o muévelas desde la bandeja.
          </p>
        ) : (
          <div className="space-y-2.5">
            {todayTasks.map((t) => (
              <div
                key={t.id}
                className="p-3.5 rounded-xl bg-[#09090b] border border-white/[0.08] flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <button
                    onClick={() => toggleDone(t)}
                    className="mt-0.5 text-zinc-500 hover:text-emerald-400"
                  >
                    <Circle className="w-5 h-5" />
                  </button>
                  <div>
                    <div className="text-sm font-medium text-white">{t.title}</div>
                    {t.micro_step && (
                      <div className="text-xs text-amber-300 mt-1">⚡ Primer paso (5 min): {t.micro_step}</div>
                    )}
                    <div className="text-[11px] text-zinc-500 mt-1">Origen: {t.source}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => generateMicroStep(t)}
                    disabled={generatingId === t.id}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 text-xs flex items-center gap-1"
                    title="Generar micro-paso de 5 minutos con IA"
                  >
                    {generatingId === t.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    5 min
                  </button>
                  <button
                    onClick={() => removeTask(t.id)}
                    className="p-1.5 text-zinc-500 hover:text-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bandeja Rápida */}
      <section className="glass-card border border-white/[0.08] rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
          <Inbox className="w-4 h-4 text-zinc-400" />
          Bandeja Rápida / Próximas ({inboxTasks.length})
        </h2>
        {inboxTasks.length === 0 ? (
          <p className="text-xs text-zinc-500">Bandeja limpia.</p>
        ) : (
          <div className="space-y-2">
            {inboxTasks.map((t) => (
              <div
                key={t.id}
                className="p-3 rounded-xl bg-[#09090b]/70 border border-white/[0.08]/80 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <button onClick={() => toggleDone(t)} className="text-zinc-500 hover:text-emerald-400">
                    <Circle className="w-4 h-4" />
                  </button>
                  <span className="text-sm text-slate-200">{t.title}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => moveToFocus(t)}
                    className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                  >
                    Subir a Hoy
                  </button>
                  <button onClick={() => removeTask(t.id)} className="p-1 text-zinc-500 hover:text-rose-400">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Completadas */}
      {doneTasks.length > 0 && (
        <section className="glass-card border border-white/[0.08]/70 rounded-2xl p-5 space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Completadas ({doneTasks.length})
          </h2>
          {doneTasks.slice(0, 10).map((t) => (
            <div key={t.id} className="flex items-center gap-2.5 text-xs text-zinc-500 line-through">
              <CheckCircle2 className="w-4 h-4 text-emerald-500/70 shrink-0" />
              <span>{t.title}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
