import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Mic, Square, Loader2, X, ArrowRight, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface VoiceAction {
  type: string;
  label: string;
  resourceId: string;
}

const SECTION_LABELS: Record<string, string> = {
  '/': 'Inicio',
  '/projects': 'Proyectos (n8n)',
  '/tasks': 'Mis Tareas',
  '/inbox': 'Correos',
  '/finances': 'Finanzas CLP',
  '/library': 'Documentos',
  '/agents': 'Agentes',
};

export function FloatingVoiceOrb() {
  const location = useLocation();
  const navigate = useNavigate();
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState<'idle' | 'transcribing' | 'thinking' | 'done' | 'error'>('idle');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [actions, setActions] = useState<VoiceAction[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  const sectionPath = location.pathname.startsWith('/projects/') ? '/projects' : location.pathname;
  const sectionLabel = SECTION_LABELS[sectionPath] || 'Orquesta';

  async function toggleRecord() {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setErrorMsg('Este navegador no permite acceso al micrófono.');
      return;
    }

    setErrorMsg('');
    setReply('');
    setActions([]);
    setTranscript('');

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
        if (blob.size < 300) {
          setStatus('idle');
          return;
        }

        setStatus('transcribing');
        try {
          const form = new FormData();
          const ext = effectiveMime.includes('webm') ? 'webm' : effectiveMime.includes('ogg') ? 'ogg' : 'mp4';
          form.append('audio', blob, `voice.${ext}`);
          const tr = await apiFetch<{ text: string }>('/api/chat/transcribe', {
            method: 'POST',
            body: form,
          });
          const spoken = (tr.text || '').trim();
          if (!spoken) {
            setStatus('error');
            setErrorMsg('No escuché voz clara. Intenta de nuevo.');
            return;
          }

          setTranscript(spoken);
          setStatus('thinking');

          const modelKey = localStorage.getItem('orquesta_model_key') || 'gemini-flash';
          const res = await apiFetch<{ content: string; actions?: VoiceAction[] }>('/api/chat', {
            method: 'POST',
            body: JSON.stringify({
              message: spoken,
              modelKey,
              currentSection: `${location.pathname} (${sectionLabel})`,
            }),
          });

          setReply(res.content);
          setActions(res.actions || []);
          setStatus('done');

          // Notify active page to refresh its live data immediately!
          window.dispatchEvent(new Event('orquesta:refresh'));
        } catch (err) {
          setStatus('error');
          setErrorMsg((err as Error).message);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setStatus('error');
      setErrorMsg('Permiso de micrófono denegado.');
    }
  }

  const createdProject = actions.find((a) => a.type === 'CREATE_PROJECT');
  const createdDoc = actions.find((a) => a.type === 'ARTIFACT_PDF' || a.type === 'ARTIFACT_PRESENTATION');

  return (
    <>
      {/* Result / Processing Popover */}
      {status !== 'idle' && (
        <div className="fixed z-50 left-3 right-3 bottom-[calc(8.75rem+env(safe-area-inset-bottom))] md:left-auto md:right-6 md:bottom-24 md:w-96 glass-card rounded-2xl p-4 shadow-2xl border border-white/15 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Harmon · {sectionLabel}
            </span>
            <button onClick={() => setStatus('idle')} className="text-zinc-400 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>

          {status === 'transcribing' && (
            <div className="flex items-center gap-2 text-xs text-zinc-300 py-1">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              Transcribiendo tu voz...
            </div>
          )}

          {status === 'thinking' && (
            <div className="space-y-1.5">
              <div className="text-xs text-zinc-400 italic">🎤 "{transcript}"</div>
              <div className="flex items-center gap-2 text-xs text-zinc-200">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                Harmon está ejecutando en {sectionLabel}...
              </div>
            </div>
          )}

          {status === 'error' && <div className="text-xs text-rose-300">{errorMsg}</div>}

          {status === 'done' && (
            <div className="space-y-2.5">
              {transcript && <div className="text-[11px] text-zinc-400 italic">🎤 "{transcript}"</div>}
              <p className="text-xs text-zinc-100 leading-relaxed whitespace-pre-wrap">{reply}</p>
              {actions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {actions.map((a, i) => (
                    <span
                      key={i}
                      className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    >
                      ✓ {a.label}
                    </span>
                  ))}
                </div>
              )}
              {createdProject && (
                <button
                  onClick={() => {
                    setStatus('idle');
                    navigate(`/projects/${createdProject.resourceId}`);
                  }}
                  className="w-full py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  Abrir flujo n8n creado <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {createdDoc && (
                <button
                  onClick={() => {
                    setStatus('idle');
                    navigate(`/?artifact=${createdDoc.resourceId}`);
                  }}
                  className="w-full py-2 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  Abrir / Descargar documento <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Floating Voice Orb Button (Every Section!) */}
      <button
        onClick={toggleRecord}
        disabled={status === 'transcribing' || status === 'thinking'}
        title={recording ? 'Detener y ejecutar' : `Dictar comando a Harmon en ${sectionLabel}`}
        className={`fixed z-50 right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:right-6 md:bottom-6 w-13 h-13 p-3.5 rounded-full shadow-2xl border flex items-center justify-center transition-all active:scale-95 ${
          recording
            ? 'bg-rose-600 border-rose-300 text-white animate-pulse scale-110'
            : 'bg-[#111113]/95 hover:bg-zinc-800 border-amber-400/60 text-amber-300 ring-2 ring-amber-400/20'
        }`}
      >
        {status === 'transcribing' || status === 'thinking' ? (
          <Loader2 className="w-5 h-5 animate-spin text-amber-300" />
        ) : recording ? (
          <Square className="w-5 h-5 fill-current" />
        ) : (
          <Mic className="w-5 h-5" />
        )}
      </button>
    </>
  );
}
