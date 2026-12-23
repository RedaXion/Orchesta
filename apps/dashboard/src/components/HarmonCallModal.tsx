import { useEffect, useRef, useState } from 'react';
import { Mic, PhoneOff, Square, Loader2, Volume2 } from 'lucide-react';
import { apiFetch, fetchHarmonVoiceBlob } from '../lib/api';

interface HarmonCallModalProps {
  onClose: () => void;
  onActionExecuted: () => void;
}

export function HarmonCallModal({ onClose, onActionExecuted }: HarmonCallModalProps) {
  const [phase, setPhase] = useState<'ready' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('ready');
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('Toca el micrófono para hablar con Harmon.');
  const [actions, setActions] = useState<Array<{ label: string }>>([]);
  const [error, setError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      mediaRecorderRef.current?.stop();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  function stopPlayback() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }

  async function playHarmonVoice(text: string) {
    stopPlayback();
    setPhase('speaking');
    try {
      const blob = await fetchHarmonVoiceBlob(text);
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPhase('ready');
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setPhase('ready');
      };
      await audio.play();
    } catch {
      setPhase('ready');
    }
  }

  async function toggleTalk() {
    setError('');
    stopPlayback();

    if (phase === 'listening' && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Tu navegador no permite acceso al micrófono.');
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
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: effectiveMime });
        if (blob.size < 300) {
          setPhase('ready');
          return;
        }

        setPhase('transcribing');
        try {
          const form = new FormData();
          const ext = effectiveMime.includes('webm') ? 'webm' : effectiveMime.includes('ogg') ? 'ogg' : 'mp4';
          form.append('audio', blob, `call.${ext}`);
          const tr = await apiFetch<{ text: string }>('/api/chat/transcribe', {
            method: 'POST',
            body: form,
          });
          const spoken = (tr.text || '').trim();
          if (!spoken) {
            setError('No escuché voz clara. Intenta de nuevo.');
            setPhase('ready');
            return;
          }

          setTranscript(spoken);
          setPhase('thinking');

          const modelKey = localStorage.getItem('orquesta_model_key') || 'gemini-flash';
          const res = await apiFetch<{ content: string; actions?: Array<{ label: string }> }>('/api/chat', {
            method: 'POST',
            body: JSON.stringify({
              message: spoken,
              modelKey,
              currentSection: 'Llamada de Voz en Vivo',
            }),
          });

          setReply(res.content);
          setActions(res.actions || []);
          onActionExecuted();
          await playHarmonVoice(res.content);
        } catch (err) {
          setError((err as Error).message);
          setPhase('ready');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setPhase('listening');
    } catch {
      setError('Permiso de micrófono denegado.');
      setPhase('ready');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#09090b]/96 backdrop-blur-2xl flex flex-col items-center justify-between px-6 py-10 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="text-center space-y-1">
        <div className="text-xs uppercase tracking-[0.2em] text-amber-300/90 font-semibold">
          Llamada en vivo · Orquesta
        </div>
        <h2 className="text-2xl font-semibold text-white tracking-tight">Harmon</h2>
        <p className="text-xs text-zinc-400">
          {phase === 'listening'
            ? 'Escuchándote... toca detener al terminar'
            : phase === 'transcribing'
            ? 'Transcribiendo...'
            : phase === 'thinking'
            ? 'Harmon está pensando y ejecutando...'
            : phase === 'speaking'
            ? 'Harmon está hablando (Voz Pro)...'
            : 'Conectado · Voz neural Deepgram Aura-2'}
        </p>
      </div>

      {/* Center Animated Orb */}
      <div className="flex flex-col items-center gap-6 max-w-md w-full">
        <div
          className={`w-36 h-36 rounded-full p-1.5 flex items-center justify-center transition-all duration-300 ${
            phase === 'listening'
              ? 'bg-rose-500/25 ring-4 ring-rose-500/40 scale-105 animate-pulse'
              : phase === 'speaking'
              ? 'bg-amber-400/25 ring-4 ring-amber-400/40 scale-105 animate-pulse'
              : 'bg-white/5 ring-2 ring-white/15'
          }`}
        >
          <img
            src="/logo.jpg"
            alt="Harmon"
            className="w-full h-full rounded-full object-cover shadow-2xl"
          />
        </div>

        <div className="w-full glass-card rounded-2xl p-4 space-y-2 text-center max-h-48 overflow-y-auto">
          {transcript && <p className="text-xs text-zinc-400 italic">Tú: "{transcript}"</p>}
          <p className="text-sm text-zinc-100 leading-relaxed">{reply}</p>
          {actions.length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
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
          {error && <p className="text-xs text-rose-300">{error}</p>}
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-6">
        <button
          onClick={toggleTalk}
          disabled={phase === 'transcribing' || phase === 'thinking'}
          className={`w-16 h-16 rounded-full flex items-center justify-center shadow-2xl transition-all active:scale-95 ${
            phase === 'listening'
              ? 'bg-rose-600 text-white ring-4 ring-rose-500/30'
              : phase === 'speaking'
              ? 'bg-amber-400 text-zinc-950'
              : 'bg-white text-zinc-950 hover:bg-zinc-200'
          }`}
          title={phase === 'listening' ? 'Enviar lo que dijiste' : 'Hablar'}
        >
          {phase === 'transcribing' || phase === 'thinking' ? (
            <Loader2 className="w-7 h-7 animate-spin" />
          ) : phase === 'listening' ? (
            <Square className="w-6 h-6 fill-current" />
          ) : phase === 'speaking' ? (
            <Volume2 className="w-7 h-7" />
          ) : (
            <Mic className="w-7 h-7" />
          )}
        </button>

        <button
          onClick={() => {
            stopPlayback();
            onClose();
          }}
          className="w-14 h-14 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white flex items-center justify-center shadow-xl"
          title="Colgar llamada"
        >
          <PhoneOff className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
