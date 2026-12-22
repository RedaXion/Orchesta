import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  Send,
  ArrowRight,
  CheckCircle2,
  Circle,
  Mail,
  Workflow,
  Brain,
  Loader2,
  Wallet,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Stethoscope,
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

interface FinanceSummary {
  total_active_debt_clp: number;
  estimated_monthly_income_clp: number;
}

export function OverviewPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [focusTasks, setFocusTasks] = useState<PersonalTask[]>([]);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [financeSummary, setFinanceSummary] = useState<FinanceSummary>({
    total_active_debt_clp: 0,
    estimated_monthly_income_clp: 0,
  });
  const [memoryCount, setMemoryCount] = useState(0);
  const [listening, setListening] = useState(false);
  const [voiceReply, setVoiceReply] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const daysToInternado = Math.max(
    0,
    Math.ceil((new Date('2027-01-04T08:00:00-03:00').getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  async function loadAll() {
    const [chatRes, tasksRes, inboxRes, projectsRes, finRes] = await Promise.all([
      apiFetch<{ messages: ChatMessage[]; memories: unknown[] }>('/api/chat'),
      apiFetch<{ tasks: PersonalTask[] }>('/api/personal-tasks?status=OPEN'),
      apiFetch<{ emails: EmailItem[] }>('/api/inbox'),
      apiFetch<{ projects: ProjectItem[] }>('/api/projects?status=ACTIVE'),
      apiFetch<{ summary: FinanceSummary }>('/api/finances'),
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
    setFinanceSummary(finRes.summary);
  }

  useEffect(() => {
    loadAll().catch(console.error);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function speakText(text: string) {
    if (!voiceReply || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'es-CL';
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  }

  function startVoiceInput() {
    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Tu navegador no soporta dictado por voz. Prueba en Chrome o Safari.');
      return;
    }
    const rec = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      onstart: () => void;
      onend: () => void;
      onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      start: () => void;
    })();
    rec.lang = 'es-CL';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript;
      if (transcript) {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.start();
  }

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
      speakText(reply.content);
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
    <div className="p-4 md:p-7 max-w-7xl mx-auto space-y-5">
      {/* Apple / Linear Minimal Hero Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-white">
            Hola, Christopher
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Tu centro de mando personal — enfócate en 3 cosas hoy y deja que Orquesta coordine el resto.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/projects/prj_internado_mi"
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-400/25 text-xs text-indigo-200 hover:bg-indigo-500/20 transition-colors"
          >
            <Stethoscope className="w-3.5 h-3.5 text-indigo-400" />
            <span>Internado Med. Interna en {daysToInternado} días</span>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Principal Agent Chat (7 cols) */}
        <section className="lg:col-span-7 flex flex-col glass-card rounded-2xl overflow-hidden min-h-[520px] max-h-[calc(100vh-11rem)]">
          <div className="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <img src="/icon.svg" alt="Agente" className="w-8 h-8 rounded-lg ring-1 ring-white/15" />
              <div>
                <div className="text-sm font-semibold text-white">Agente Principal · Orquesta</div>
                <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                  <Brain className="w-3 h-3 text-cyan-400" />
                  {memoryCount} memorias activas · Modo Rápido ($0)
                </div>
              </div>
            </div>
            <button
              onClick={() => setVoiceReply((v) => !v)}
              title={voiceReply ? 'Silenciar respuestas por voz' : 'Leer respuestas en voz alta'}
              className={`p-2 rounded-lg border text-xs transition-colors ${
                voiceReply
                  ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                  : 'bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              {voiceReply ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 && (
              <div className="text-center py-8 space-y-3">
                <p className="text-sm text-zinc-200 font-medium">
                  ¿En qué nos enfocamos hoy, Christopher?
                </p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Ya conozco tu internado del 4 de enero, IFDP, tus deudas en CLP y tus clases de piano. Dicta o escribe lo que tengas en mente.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {[
                    'Dame mis 3 prioridades de hoy',
                    '¿Cómo van mis deudas en CLP?',
                    'Ayúdame a armar un micro-paso para estudiar Medicina Interna',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      onClick={(e) => handleSend(e, prompt)}
                      className="text-xs px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/[0.08] transition-colors"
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
                    className={`max-w-[88%] rounded-2xl px-4 py-2.5 text-[13.5px] whitespace-pre-wrap leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-white text-zinc-950 font-medium rounded-br-sm'
                        : 'bg-white/[0.06] text-zinc-100 border border-white/[0.08] rounded-bl-sm'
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
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                Respondiendo...
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form
            onSubmit={handleSend}
            className="p-3 border-t border-white/[0.06] bg-zinc-950/60 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={startVoiceInput}
              title="Hablar con el agente"
              className={`p-2.5 rounded-xl border transition-colors ${
                listening
                  ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 animate-pulse'
                  : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribe o dicta una tarea, gasto o idea..."
              className="flex-1 bg-transparent px-2 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="p-2.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-30 text-zinc-950 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>

        {/* Right: 4 Clickable Summary Cards (5 cols) */}
        <aside className="lg:col-span-5 space-y-4">
          {/* Card 1: Foco de Hoy */}
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-amber-400" />
                Foco de Hoy (máx. 3)
              </h2>
              <Link to="/tasks" className="text-xs text-zinc-400 hover:text-white flex items-center gap-1">
                Abrir <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
            {focusTasks.length === 0 ? (
              <p className="text-xs text-zinc-500">Sin pendientes urgentes.</p>
            ) : (
              <ul className="space-y-2">
                {focusTasks.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                  >
                    <button
                      onClick={() => toggleTaskDone(t)}
                      className="mt-0.5 text-zinc-500 hover:text-emerald-400"
                    >
                      <Circle className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-zinc-100 leading-snug">{t.title}</div>
                      {t.micro_step && (
                        <div className="text-[11px] text-amber-300/90 mt-0.5">⚡ {t.micro_step}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Card 2: Finanzas CLP */}
          <Link
            to="/finances"
            className="block glass-card rounded-2xl p-4 hover:border-white/20 transition-colors"
          >
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-400" />
                Finanzas (CLP)
              </h2>
              <span className="text-xs text-zinc-400 flex items-center gap-1">
                Detalle <ArrowRight className="w-3 h-3" />
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] text-zinc-400 uppercase">Deudas Activas</div>
                <div className="text-base font-semibold text-rose-300 mt-0.5">
                  ${financeSummary.total_active_debt_clp.toLocaleString('es-CL')}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <div className="text-[10px] text-zinc-400 uppercase">Ingreso Mes Est.</div>
                <div className="text-base font-semibold text-emerald-300 mt-0.5">
                  ${financeSummary.estimated_monthly_income_clp.toLocaleString('es-CL')}
                </div>
              </div>
            </div>
          </Link>

          {/* Card 3: Proyectos (Estilo n8n) */}
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                <Workflow className="w-4 h-4 text-indigo-400" />
                Proyectos (Flujos n8n)
              </h2>
              <Link to="/projects" className="text-xs text-zinc-400 hover:text-white flex items-center gap-1">
                Todos <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
            <div className="space-y-1.5">
              {projects.map((p) => (
                <Link
                  key={p.id}
                  to={`/projects/${p.id}`}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] transition-colors group"
                >
                  <span className="text-xs font-medium text-zinc-100 truncate pr-2">{p.name}</span>
                  <span className="text-[11px] text-indigo-300 shrink-0 group-hover:translate-x-0.5 transition-transform">
                    Flujo →
                  </span>
                </Link>
              ))}
            </div>
          </div>

          {/* Card 4: Correos */}
          <div className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                <Mail className="w-4 h-4 text-cyan-400" />
                Correos (Gmail + UV)
              </h2>
              <Link to="/inbox" className="text-xs text-zinc-400 hover:text-white flex items-center gap-1">
                Bandeja <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
            {emails.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Listo para conectar Gmail personal y Outlook @estudiantes.uv.cl.
              </p>
            ) : (
              <div className="space-y-1.5">
                {emails.map((em) => (
                  <Link
                    key={em.id}
                    to="/inbox"
                    className="block px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06]"
                  >
                    <div className="text-xs font-medium text-zinc-100 truncate">{em.subject}</div>
                    <div className="text-[11px] text-zinc-400 truncate">{em.ai_summary}</div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
