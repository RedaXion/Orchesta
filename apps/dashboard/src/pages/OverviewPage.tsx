import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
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
  Paperclip,
  X,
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

interface PendingAttachment {
  name: string;
  mimeType: string;
  textContent: string;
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

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  start: () => void;
  stop: () => void;
}

function pickBestSpanishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  const preferred = ['Paulina', 'Mónica', 'Monica', 'Google español', 'Elena', 'Sabina', 'Luciana'];
  for (const name of preferred) {
    const found = voices.find((v) => v.name.includes(name) && v.lang.toLowerCase().startsWith('es'));
    if (found) return found;
  }
  return voices.find((v) => v.lang.toLowerCase().startsWith('es')) ?? null;
}

export function OverviewPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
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
  const [micNotice, setMicNotice] = useState('');

  const chatEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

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
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function toggleVoiceReply() {
    setVoiceReply((prev) => {
      const next = !prev;
      if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  }

  function speakText(text: string) {
    if (!voiceReply || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const bestVoice = pickBestSpanishVoice();
    if (bestVoice) utter.voice = bestVoice;
    utter.lang = bestVoice?.lang || 'es-MX';
    utter.rate = 1.0;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  }

  function toggleVoiceInput() {
    setMicNotice('');
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const SpeechRec =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicNotice('Dictado por voz no soportado en este navegador. Úsalo en Chrome o Safari.');
      return;
    }

    try {
      const rec = new (SpeechRec as new () => SpeechRecognitionInstance)();
      rec.lang = 'es-CL';
      rec.continuous = false;
      rec.interimResults = true;
      rec.onstart = () => setListening(true);
      rec.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      rec.onerror = (ev) => {
        setListening(false);
        recognitionRef.current = null;
        if (ev.error === 'not-allowed') {
          setMicNotice('Permiso de micrófono bloqueado. Actívalo en el candado de la barra de dirección.');
        } else if (ev.error === 'no-speech') {
          setMicNotice('No escuché voz. Intenta hablar justo al presionar el micrófono.');
        } else {
          setMicNotice(`Error de dictado: ${ev.error}`);
        }
      };
      rec.onresult = (ev) => {
        let finalText = '';
        for (let i = 0; i < ev.results.length; i++) {
          finalText += ev.results[i][0].transcript;
        }
        if (finalText.trim()) {
          setInput(finalText.trim());
        }
      };
      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      setMicNotice(`No se pudo iniciar el micrófono: ${(err as Error).message}`);
    }
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const loaded: PendingAttachment[] = [];
    for (const file of Array.from(files).slice(0, 3)) {
      const isTextLike =
        file.type.startsWith('text/') ||
        /\.(txt|md|csv|json|ts|tsx|js|html|css)$/i.test(file.name);

      let textContent = '';
      if (isTextLike) {
        textContent = (await file.text()).slice(0, 45000);
      } else {
        // Basic readable text extraction fallback for PDFs/docs or metadata notice
        const raw = await file.text().catch(() => '');
        const readable = raw.replace(/[^\x20-\x7E\u00C0-\u024F\n\r\t]/g, ' ').replace(/\s{2,}/g, ' ').trim();
        textContent =
          readable.length > 80
            ? readable.slice(0, 45000)
            : `Archivo binario adjunto (${file.name}, ${Math.round(file.size / 1024)} KB). Para PDFs complejos, copia y pega el texto o súbelo en .txt/.md para lectura 100% exacta.`;
      }

      loaded.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        textContent,
      });
    }

    setAttachments((prev) => [...prev, ...loaded].slice(0, 3));
    e.target.value = '';
  }

  async function handleSend(e: FormEvent, preset?: string) {
    e.preventDefault();
    const text = (preset ?? input).trim();
    const currentAttachments = preset ? [] : attachments;
    if ((!text && currentAttachments.length === 0) || sending) return;

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
    }

    setInput('');
    setAttachments([]);
    setMicNotice('');
    setSending(true);

    const optimistic: ChatMessage = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      content: [
        text,
        currentAttachments.length > 0 ? `📎 Adjuntos: ${currentAttachments.map((a) => a.name).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const reply = await apiFetch<ChatMessage>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: text, attachments: currentAttachments }),
      });
      setMessages((prev) => [...prev, reply]);
      speakText(reply.content);
      await loadAll();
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
      {/* Hero Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-semibold tracking-tight text-white">
            Hola, Christopher
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Tu centro de mando personal — enfócate en 3 cosas hoy y deja que Orquesta coordine el resto.
          </p>
        </div>
        <Link
          to="/projects/prj_internado_mi"
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-400/25 text-xs text-indigo-200 hover:bg-indigo-500/20 transition-colors"
        >
          <Stethoscope className="w-3.5 h-3.5 text-indigo-400" />
          <span>Internado Med. Interna en {daysToInternado} días</span>
        </Link>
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
              onClick={toggleVoiceReply}
              title={voiceReply ? 'Silenciar voz inmediatamente' : 'Activar lectura en voz alta'}
              className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
                voiceReply
                  ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                  : 'bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              {voiceReply ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{voiceReply ? 'Voz ON' : 'Silenciado'}</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 && (
              <div className="text-center py-8 space-y-3">
                <p className="text-sm text-zinc-200 font-medium">
                  ¿En qué nos enfocamos hoy, Christopher?
                </p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Pídeme completar tareas, abonar deudas, adjunta tu temario de Medicina Interna con el clip 📎 o dicta con el micrófono.
                </p>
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

          {micNotice && (
            <div className="px-4 py-1.5 bg-amber-500/10 border-t border-amber-500/20 text-[11px] text-amber-300">
              {micNotice}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5 border-t border-white/[0.06] bg-zinc-950/60">
              {attachments.map((att, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-200 border border-indigo-400/30"
                >
                  📎 {att.name}
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSend}
            className="p-3 border-t border-white/[0.06] bg-zinc-950/60 flex items-center gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".txt,.md,.csv,.json,.pdf,.doc,.docx,image/*"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Adjuntar archivo (temario, apuntes, PDF/TXT)"
              className="p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleVoiceInput}
              title={listening ? 'Detener dictado' : 'Dictar por micrófono'}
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
              placeholder={listening ? 'Escuchando... habla ahora' : 'Escribe, dicta o adjunta un archivo...'}
              className="flex-1 bg-transparent px-2 py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || (!input.trim() && attachments.length === 0)}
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

          {/* Card 3: Proyectos */}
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
