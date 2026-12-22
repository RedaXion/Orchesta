import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Send,
  Sparkles,
  ArrowRight,
  CheckCircle2,
  Circle,
  Mail,
  Workflow,
  Brain,
  Loader2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions_json?: string;
  actions?: Array<{ type: string; label: string }>;
  created_at: string;
}

interface PersonalTask {
  id: string;
  title: string;
  micro_step: string;
  bucket: string;
  status: string;
}

interface EmailItem {
  id: string;
  provider: 'GMAIL' | 'OUTLOOK';
  sender: string;
  subject: string;
  ai_summary: string;
  urgency: string;
}

interface ProjectItem {
  id: string;
  name: string;
  objective: string;
  status: string;
}

export function OverviewPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [focusTasks, setFocusTasks] = useState<PersonalTask[]>([]);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const chatEndRef = useRef<HTMLDivElement>(null);

  async function loadAll() {
    const [chatRes, tasksRes, inboxRes, projectsRes] = await Promise.all([
      apiFetch<{ messages: ChatMessage[]; memories: unknown[] }>('/api/chat'),
      apiFetch<{ tasks: PersonalTask[] }>('/api/personal-tasks?status=OPEN'),
      apiFetch<{ emails: EmailItem[] }>('/api/inbox'),
      apiFetch<{ projects: ProjectItem[] }>('/api/projects?status=ACTIVE'),
    ]);
    setMessages(chatRes.messages);
    setMemoryCount(chatRes.memories.length);
    setFocusTasks(
      tasksRes.tasks
        .filter((t) => t.bucket === 'TODAY_FOCUS' || t.bucket === 'INBOX')
        .slice(0, 3)
    );
    setEmails(inboxRes.emails.slice(0, 3));
    setProjects(projectsRes.projects.slice(0, 4));
  }

  useEffect(() => {
    loadAll().catch(console.error);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function handleSend(e: FormEvent, preset?: string) {
    e.preventDefault();
    const text = (preset ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);

    const optimistic: ChatMessage = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const reply = await apiFetch<ChatMessage>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: text }),
      });
      setMessages((prev) => [...prev, reply]);
      // Refresh right-hand cards in case the agent created tasks/projects/memories
      loadAll().catch(console.error);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: `Error al responder: ${(err as Error).message}`,
          created_at: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function toggleTaskDone(task: PersonalTask) {
    await apiFetch(`/api/personal-tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'DONE', bucket: 'DONE' }),
    });
    loadAll().catch(console.error);
  }

  return (
    <div className="p-6 max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 h-full">
      {/* Left: Principal Agent Chat (7 cols) */}
      <section className="lg:col-span-7 flex flex-col bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden min-h-[560px] max-h-[calc(100vh-3rem)]">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-white">Agente Principal (Orquestador)</h1>
              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <Brain className="w-3 h-3 text-cyan-400" />
                {memoryCount} memorias activas · Captura ideas, tareas o proyectos aquí
              </p>
            </div>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
            Workers AI · $0
          </span>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 && (
            <div className="text-center py-10 space-y-3">
              <p className="text-sm text-slate-300 font-medium">
                Hola. Soy tu agente principal y tu exocerebro.
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Escríbeme cualquier cosa desordenada: pendientes, ideas de proyectos o pídeme que
                organice tus 3 prioridades de hoy.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {[
                  'Organiza mis 3 prioridades de hoy',
                  'Recuérdame revisar los correos de la universidad hoy',
                  'Crea un proyecto para analizar ideas de SaaS rentables',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    onClick={(e) => handleSend(e, prompt)}
                    className="text-xs px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            const parsedActions: Array<{ label: string }> =
              m.actions ??
              (() => {
                try {
                  return m.actions_json ? JSON.parse(m.actions_json) : [];
                } catch {
                  return [];
                }
              })();

            return (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-indigo-600 text-white rounded-br-sm'
                      : 'bg-slate-800/90 text-slate-100 border border-slate-700/80 rounded-bl-sm'
                  }`}
                >
                  {m.content}
                </div>
                {parsedActions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {parsedActions.map((a, i) => (
                      <span
                        key={i}
                        className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                      >
                        ✓ {a.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {sending && (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
              Pensando y revisando tu contexto...
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Input */}
        <form onSubmit={handleSend} className="p-3.5 border-t border-slate-800 bg-slate-900 flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Suelta una idea, tarea, recordatorio o instruccion..."
            className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white flex items-center gap-1.5 text-sm font-medium transition-colors"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </section>

      {/* Right: 3 Clickable Executive Cards (5 cols) */}
      <aside className="lg:col-span-5 space-y-5">
        {/* Card 1: Foco de Hoy (Max 3 Tasks) */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-amber-400" />
              Foco de Hoy (máx. 3)
            </h2>
            <Link
              to="/tasks"
              className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
            >
              Ver todas <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {focusTasks.length === 0 ? (
            <p className="text-xs text-slate-400">
              Sin tareas pendientes. Escribe una en el chat o en{' '}
              <Link to="/tasks" className="text-indigo-400 underline">
                Mis Tareas
              </Link>
              .
            </p>
          ) : (
            <ul className="space-y-2.5">
              {focusTasks.map((t) => (
                <li
                  key={t.id}
                  className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80"
                >
                  <button
                    onClick={() => toggleTaskDone(t)}
                    title="Marcar completada"
                    className="mt-0.5 text-slate-500 hover:text-emerald-400"
                  >
                    <Circle className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm text-slate-100 leading-snug">{t.title}</div>
                    {t.micro_step && (
                      <div className="text-[11px] text-amber-300/90 mt-0.5">
                        ⚡ 5 min: {t.micro_step}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Card 2: Correos Importantes */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Mail className="w-4 h-4 text-cyan-400" />
              Correos Importantes
            </h2>
            <Link
              to="/inbox"
              className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
            >
              Abrir bandeja <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {emails.length === 0 ? (
            <p className="text-xs text-slate-400">
              Aún no hay correos sincronizados. Entra a{' '}
              <Link to="/inbox" className="text-indigo-400 underline">
                Correos
              </Link>{' '}
              para ver la conexión Gmail + Outlook (@estudiantes.uv.cl).
            </p>
          ) : (
            <ul className="space-y-2.5">
              {emails.map((em) => (
                <Link
                  key={em.id}
                  to="/inbox"
                  className="block p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-slate-700 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200 truncate">{em.subject}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                        em.provider === 'GMAIL'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {em.provider}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{em.ai_summary}</p>
                </Link>
              ))}
            </ul>
          )}
        </div>

        {/* Card 3: Proyectos (Estilo n8n) */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Workflow className="w-4 h-4 text-indigo-400" />
              Proyectos Activos (Flujos n8n)
            </h2>
            <Link
              to="/projects"
              className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
            >
              Ver todos <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {projects.length === 0 ? (
            <p className="text-xs text-slate-400">
              Crea tu primer proyecto en{' '}
              <Link to="/projects" className="text-indigo-400 underline">
                Proyectos
              </Link>
              .
            </p>
          ) : (
            <div className="space-y-2">
              {projects.map((p) => (
                <Link
                  key={p.id}
                  to={`/projects/${p.id}`}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-indigo-500/50 transition-colors group"
                >
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-medium text-slate-100 truncate">{p.name}</div>
                    <div className="text-[11px] text-slate-400 truncate">{p.objective}</div>
                  </div>
                  <span className="text-xs text-indigo-400 group-hover:translate-x-0.5 transition-transform shrink-0">
                    Canvas →
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
