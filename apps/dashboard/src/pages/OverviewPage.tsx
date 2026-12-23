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
  Square,
  Volume2,
  VolumeX,
  Stethoscope,
  Paperclip,
  X,
  RotateCcw,
  History,
  Cpu,
  PhoneCall,
} from 'lucide-react';
import { apiFetch, fetchHarmonVoiceBlob } from '../lib/api';
import { ArtifactViewerModal } from '../components/ArtifactViewerModal';
import { HarmonCallModal } from '../components/HarmonCallModal';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions_json?: string;
  actions?: Array<{ type: string; label: string }>;
  attachments_json?: string;
  model?: string;
  created_at: string;
}

interface ModelOption {
  key: string;
  label: string;
  provider: string;
  tier: 'FREE' | 'PAID';
  speed: string;
  description: string;
  available: boolean;
}

interface UploadedDoc {
  id: string;
  name: string;
  charCount: number;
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
  const [archivedCount, setArchivedCount] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [openArtifactId, setOpenArtifactId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('artifact');
  });
  const [callOpen, setCallOpen] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('call') === '1';
  });
  const [archivedMessages, setArchivedMessages] = useState<ChatMessage[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState<string>(
    () => localStorage.getItem('orquesta_model_key') || 'gemini-flash'
  );

  const [input, setInput] = useState('');
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);

  const [focusTasks, setFocusTasks] = useState<PersonalTask[]>([]);
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [financeSummary, setFinanceSummary] = useState<FinanceSummary>({
    total_active_debt_clp: 0,
    estimated_monthly_income_clp: 0,
  });
  const [memoryCount, setMemoryCount] = useState(0);

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceReply, setVoiceReply] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  const chatEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);

  const daysToInternado = Math.max(
    0,
    Math.ceil((new Date('2027-01-04T08:00:00-03:00').getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  async function loadAll() {
    const [chatRes, modelsRes, tasksRes, inboxRes, projectsRes, finRes] = await Promise.all([
      apiFetch<{ messages: ChatMessage[]; archived_count: number; memories: unknown[] }>('/api/chat'),
      apiFetch<{ defaultModelKey: string; models: ModelOption[] }>('/api/chat/models'),
      apiFetch<{ tasks: PersonalTask[] }>('/api/personal-tasks?status=OPEN'),
      apiFetch<{ emails: EmailItem[] }>('/api/inbox'),
      apiFetch<{ projects: ProjectItem[] }>('/api/projects?status=ACTIVE'),
      apiFetch<{ summary: FinanceSummary }>('/api/finances'),
    ]);
    setMessages(chatRes.messages);
    setArchivedCount(chatRes.archived_count ?? 0);
    setMemoryCount(chatRes.memories.length);
    setModels(modelsRes.models);
    const savedKey = localStorage.getItem('orquesta_model_key');
    const savedStillValid = savedKey && modelsRes.models.some((m) => m.key === savedKey && m.available);
    if (!savedStillValid && modelsRes.defaultModelKey) {
      setSelectedModelKey(modelsRes.defaultModelKey);
      localStorage.setItem('orquesta_model_key', modelsRes.defaultModelKey);
    }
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
    const onRefresh = () => loadAll().catch(console.error);
    window.addEventListener('orquesta:refresh', onRefresh);
    return () => {
      window.removeEventListener('orquesta:refresh', onRefresh);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      mediaRecorderRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function handleModelChange(key: string) {
    setSelectedModelKey(key);
    localStorage.setItem('orquesta_model_key', key);
  }

  function stopProVoice() {
    if (voiceAudioRef.current) {
      voiceAudioRef.current.pause();
      voiceAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  function toggleVoiceReply() {
    setVoiceReply((prev) => {
      const next = !prev;
      if (!next) stopProVoice();
      return next;
    });
  }

  async function speakText(text: string) {
    if (!voiceReply) return;
    stopProVoice();
    try {
      const blob = await fetchHarmonVoiceBlob(text);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      voiceAudioRef.current = audio;
      audio.onended = () => URL.revokeObjectURL(url);
      audio.onerror = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const utter = new SpeechSynthesisUtterance(text);
        const bestVoice = pickBestSpanishVoice();
        if (bestVoice) utter.voice = bestVoice;
        utter.lang = bestVoice?.lang || 'es-MX';
        window.speechSynthesis.speak(utter);
      }
    }
  }

  /**
   * Server-side Whisper voice dictation (zero browser Google network dependency!).
   */
  async function toggleRecording() {
    setStatusNotice('');
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatusNotice('Este navegador no permite acceso al micrófono.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'].find(
        (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)
      );
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      const effectiveMime = recorder.mimeType || preferredMime || 'audio/mp4';
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: effectiveMime });
        if (blob.size < 300) return;

        setTranscribing(true);
        try {
          const form = new FormData();
          const ext = effectiveMime.includes('webm') ? 'webm' : effectiveMime.includes('ogg') ? 'ogg' : 'mp4';
          form.append('audio', blob, `voice.${ext}`);
          const res = await apiFetch<{ text: string }>('/api/chat/transcribe', {
            method: 'POST',
            body: form,
          });
          if (res.text) {
            setInput((prev) => (prev ? `${prev} ${res.text}` : res.text));
          } else {
            setStatusNotice('No se detectó voz clara en la grabación.');
          }
        } catch (err) {
          setStatusNotice(`Error al transcribir: ${(err as Error).message}`);
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setStatusNotice('Permiso de micrófono denegado. Habilítalo en tu navegador.');
    }
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    setStatusNotice('');

    try {
      const newlyUploaded: UploadedDoc[] = [];
      for (const file of Array.from(files).slice(0, 3)) {
        const form = new FormData();
        form.append('file', file);
        const res = await apiFetch<UploadedDoc>('/api/chat/upload', {
          method: 'POST',
          body: form,
        });
        newlyUploaded.push(res);
      }
      setUploadedDocs((prev) => [...prev, ...newlyUploaded].slice(0, 3));
      setMemoryCount((c) => c + newlyUploaded.length);
    } catch (err) {
      setStatusNotice(`Error al subir archivo: ${(err as Error).message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleArchiveChat() {
    if (messages.length === 0) return;
    await apiFetch('/api/chat/archive', { method: 'POST' });
    setMessages([]);
    setArchivedCount((c) => c + messages.length);
    setStatusNotice('Conversación archivada en tu historial (nada se borró).');
  }

  async function openHistory() {
    const res = await apiFetch<{ messages: ChatMessage[] }>('/api/chat/history');
    setArchivedMessages(res.messages);
    setShowHistory(true);
  }

  async function handleSend(e: FormEvent, preset?: string) {
    e.preventDefault();
    const text = (preset ?? input).trim();
    const currentDocs = preset ? [] : uploadedDocs;
    if ((!text && currentDocs.length === 0) || sending) return;

    setInput('');
    setUploadedDocs([]);
    setStatusNotice('');
    setSending(true);

    const optimistic: ChatMessage = {
      id: `tmp_${Date.now()}`,
      role: 'user',
      content: text || `Analiza: ${currentDocs.map((d) => d.name).join(', ')}`,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const reply = await apiFetch<ChatMessage>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: text,
          modelKey: selectedModelKey,
          attachmentIds: currentDocs.map((d) => d.id),
        }),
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
          content: `Error: ${(err as Error).message}`,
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
            Harmon tiene control real sobre tus tareas, finanzas, proyectos y memoria en Orquesta.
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
        {/* Left: Harmon Chat (7 cols) */}
        <section className="lg:col-span-7 flex flex-col glass-card rounded-2xl overflow-hidden h-[66dvh] min-h-[420px] lg:h-[calc(100dvh-10.5rem)]">
          {/* Chat Header: Harmon + Model Picker + Archive + History + Mute */}
          <div className="px-3.5 py-3 border-b border-white/[0.06] space-y-2.5 sm:space-y-0 sm:flex sm:items-center sm:justify-between gap-2">
            <div className="flex items-center justify-between sm:justify-start gap-2.5">
              <div className="flex items-center gap-2.5">
                <img src="/logo.jpg" alt="Harmon" className="w-8 h-8 rounded-lg object-cover ring-1 ring-white/15" />
                <div>
                  <div className="text-sm font-semibold text-white">Harmon</div>
                  <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                    <Brain className="w-3 h-3 text-cyan-400" />
                    {memoryCount} memorias
                  </div>
                </div>
              </div>

              <div className="flex sm:hidden items-center gap-1.5">
                <button
                  onClick={() => setCallOpen(true)}
                  title="Llamar a Harmon (Voz Pro)"
                  className="p-2 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={openHistory}
                  title="Historial"
                  className="p-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-300"
                >
                  <History className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={handleArchiveChat}
                  disabled={messages.length === 0}
                  title="Nuevo chat"
                  className="p-2 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-300 disabled:opacity-30"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={toggleVoiceReply}
                  className={`p-2 rounded-lg border ${
                    voiceReply
                      ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-400'
                  }`}
                >
                  {voiceReply ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Antigravity-style Model Selector */}
              <div className="flex-1 sm:flex-initial flex items-center gap-1.5 bg-white/[0.04] border border-white/[0.08] rounded-lg px-2.5 py-1.5 sm:py-1">
                <Cpu className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <select
                  value={selectedModelKey}
                  onChange={(e) => handleModelChange(e.target.value)}
                  className="w-full sm:w-auto bg-transparent text-xs sm:text-[11px] text-zinc-200 focus:outline-none cursor-pointer sm:max-w-[155px]"
                  title="Elegir modelo de IA"
                >
                  {models.map((m) => (
                    <option key={m.key} value={m.key} disabled={!m.available} className="bg-zinc-900 text-zinc-100">
                      {m.label} {m.available ? (m.tier === 'FREE' ? '($0)' : '(Pago)') : '(sin key)'}
                    </option>
                  ))}
                </select>
              </div>

              <button
                onClick={openHistory}
                title="Ver conversaciones archivadas"
                className="hidden sm:flex px-2 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-white text-[11px] items-center gap-1"
              >
                <History className="w-3.5 h-3.5" />
                <span>{archivedCount}</span>
              </button>

              <button
                onClick={handleArchiveChat}
                disabled={messages.length === 0}
                title="Limpiar pantalla (guarda el chat en el historial)"
                className="hidden sm:flex px-2 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-white disabled:opacity-30 text-[11px] items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Nuevo</span>
              </button>

              <button
                onClick={() => setCallOpen(true)}
                title="Llamada en vivo con Harmon (Voz Pro)"
                className="hidden sm:flex px-2 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/25 text-[11px] items-center gap-1"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Llamar</span>
              </button>

              <button
                onClick={toggleVoiceReply}
                title={voiceReply ? 'Silenciar voz al instante' : 'Activar voz'}
                className={`hidden sm:flex p-1.5 rounded-lg border transition-colors ${
                  voiceReply
                    ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                    : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-white'
                }`}
              >
                {voiceReply ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 && (
              <div className="text-center py-8 space-y-3">
                <p className="text-sm text-zinc-200 font-medium">
                  Hola Christopher, soy Harmon.
                </p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Puedo completar tus tareas de Foco de Hoy, descontar abonos de tus deudas en CLP, crear proyectos y leer tus PDFs.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  {[
                    '¿Qué tengo pendiente hoy?',
                    '¿Cuánto debo en total en CLP?',
                    'Dame un micro-paso de 5 min para estudiar Medicina Interna',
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
              const parsedActions: Array<{ type?: string; label: string; resourceId?: string }> =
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
                      {parsedActions.map((a, i) => {
                        const isDoc =
                          (a.type === 'ARTIFACT_PRESENTATION' || a.type === 'ARTIFACT_PDF') && a.resourceId;
                        const isProject = a.type === 'CREATE_PROJECT' && a.resourceId;
                        if (isDoc) {
                          return (
                            <button
                              key={i}
                              onClick={() => setOpenArtifactId(a.resourceId!)}
                              className="text-[11px] px-3 py-1 rounded-full bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 border border-amber-400/40 font-medium transition-colors"
                            >
                              ⬇ Abrir / Descargar: {a.label}
                            </button>
                          );
                        }
                        if (isProject) {
                          return (
                            <Link
                              key={i}
                              to={`/projects/${a.resourceId}`}
                              className="text-[11px] px-3 py-1 rounded-full bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 font-medium transition-colors"
                            >
                              ⚡ Abrir flujo n8n: {a.label} →
                            </Link>
                          );
                        }
                        return (
                          <span
                            key={i}
                            className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          >
                            ✓ {a.label}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {sending && (
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                Harmon está ejecutando...
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {statusNotice && (
            <div className="px-4 py-1.5 bg-amber-500/10 border-t border-amber-500/20 text-[11px] text-amber-300 flex items-center justify-between">
              <span>{statusNotice}</span>
              <button onClick={() => setStatusNotice('')} className="hover:text-white">
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {uploadedDocs.length > 0 && (
            <div className="px-3.5 pt-2.5 flex flex-wrap gap-1.5 border-t border-white/[0.06] bg-zinc-950/60">
              {uploadedDocs.map((doc) => (
                <span
                  key={doc.id}
                  className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-200 border border-emerald-500/30"
                >
                  📎 {doc.name} ({doc.charCount.toLocaleString('es-CL')} car.)
                  <button
                    type="button"
                    onClick={() => setUploadedDocs((prev) => prev.filter((d) => d.id !== doc.id))}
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
              accept=".pdf,.txt,.md,.csv,.json,.doc,.docx"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              title="Adjuntar PDF / documento (se lee en Cloudflare y se guarda en memoria)"
              className="p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-zinc-400 hover:text-white transition-colors"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Paperclip className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={transcribing}
              onClick={toggleRecording}
              title={recording ? 'Detener grabación y transcribir' : 'Grabar voz (Whisper Cloudflare $0)'}
              className={`p-2.5 rounded-xl border transition-colors ${
                recording
                  ? 'bg-rose-500/25 border-rose-500/60 text-rose-200 animate-pulse'
                  : 'bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              {transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin text-indigo-300" />
              ) : recording ? (
                <Square className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                recording
                  ? 'Grabando... toca detener'
                  : transcribing
                  ? 'Transcribiendo...'
                  : 'Habla con Harmon...'
              }
              className="flex-1 min-w-0 bg-transparent px-1.5 py-2 text-[16px] md:text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || uploading || (!input.trim() && uploadedDocs.length === 0)}
              className="p-2.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-30 text-zinc-950 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>

        {/* Right: Exact order requested — 1. Foco de Hoy, 2. Correos, 3. Proyectos, 4. Finanzas */}
        <aside className="lg:col-span-5 space-y-4">
          {/* 1. Foco de Hoy */}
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
              <p className="text-xs text-zinc-500">Sin pendientes urgentes. ¡Todo al día!</p>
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

          {/* 2. Correos */}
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
                    <div className="text-xs font-medium text-zinc-100 leading-snug">
                      {em.ai_summary || em.subject}
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate mt-0.5">
                      {em.provider} · {em.sender.replace(/<[^>]+>/g, '').trim()}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* 3. Proyectos */}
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

          {/* 4. Finanzas */}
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
        </aside>
      </div>

      {/* Presentation / PDF Viewer Modal */}
      {openArtifactId && (
        <ArtifactViewerModal artifactId={openArtifactId} onClose={() => setOpenArtifactId(null)} />
      )}

      {callOpen && (
        <HarmonCallModal
          onClose={() => {
            setCallOpen(false);
            if (window.location.search.includes('call=1')) {
              window.history.replaceState({}, '', '/');
            }
          }}
          onActionExecuted={() => loadAll().catch(console.error)}
        />
      )}

      {/* Archived Chat History Modal */}
      {showHistory && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[80vh] glass-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <History className="w-4 h-4 text-indigo-400" />
                Historial de Conversaciones con Harmon ({archivedMessages.length})
              </div>
              <button onClick={() => setShowHistory(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {archivedMessages.length === 0 ? (
                <p className="text-xs text-zinc-500 text-center py-8">
                  Aún no tienes conversaciones archivadas.
                </p>
              ) : (
                archivedMessages.map((m) => (
                  <div key={m.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                    <div className="text-[10px] uppercase text-zinc-500 mb-1">
                      {m.role === 'user' ? 'Christopher' : 'Harmon'} · {new Date(m.created_at).toLocaleString('es-CL')}
                    </div>
                    <div className="text-xs text-zinc-200 whitespace-pre-wrap">{m.content}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
