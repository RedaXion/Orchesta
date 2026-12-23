import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Workflow, ArrowRight, FolderKanban } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface Project {
  id: string;
  name: string;
  objective: string;
  status: string;
  priority: number;
  created_at: string;
}

export function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('');
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  async function load() {
    const res = await apiFetch<{ projects: Project[] }>('/api/projects');
    setProjects(res.projects);
  }

  useEffect(() => {
    load().catch(console.error);
    const onRefresh = () => load().catch(console.error);
    window.addEventListener('orquesta:refresh', onRefresh);
    return () => window.removeEventListener('orquesta:refresh', onRefresh);
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !objective.trim()) return;
    setCreating(true);
    try {
      const created = await apiFetch<{ id: string }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          objective: objective.trim(),
          auto_kickoff: false,
        }),
      });
      setShowNew(false);
      setName('');
      setObjective('');
      navigate(`/projects/${created.id}`);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-white flex items-center gap-2.5">
            <Workflow className="w-5 h-5 text-indigo-400" />
            Proyectos — Flujos Visuales estilo n8n
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Cada proyecto tiene su propio canvas de nodos conectados ejecutado en Cloudflare.
          </p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          Nuevo Proyecto
        </button>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className="bg-[#111113] border border-indigo-500/40 rounded-2xl p-5 space-y-4"
        >
          <h2 className="text-sm font-semibold text-white">Crear Proyecto con Flujo n8n</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Nombre del Proyecto</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Análisis de Competidores SaaS"
                required
                className="w-full px-3.5 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Objetivo Verificable</label>
              <input
                type="text"
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Ej: Investigar 5 competidores y generar informe de precios"
                required
                className="w-full px-3.5 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-sm text-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-3.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              {creating ? 'Creando...' : 'Crear y Abrir Canvas →'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {projects.map((p) => (
          <Link
            key={p.id}
            to={`/projects/${p.id}`}
            className="glass-card border border-white/[0.08] hover:border-indigo-500/50 rounded-2xl p-5 flex flex-col justify-between transition-all group"
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="p-2 rounded-lg bg-indigo-500/15 text-indigo-300">
                  <FolderKanban className="w-4 h-4" />
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                  {p.status}
                </span>
              </div>
              <h3 className="text-base font-semibold text-white group-hover:text-indigo-300 transition-colors">
                {p.name}
              </h3>
              <p className="text-xs text-zinc-400 mt-1.5 line-clamp-3">{p.objective}</p>
            </div>
            <div className="mt-4 pt-3 border-t border-white/[0.08]/80 flex items-center justify-between text-xs text-indigo-400 font-medium">
              <span>Abrir Editor de Flujo</span>
              <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
