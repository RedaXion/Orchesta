import { useEffect, useRef, useState } from 'react';
import { Mic, PhoneOff, Square, Loader2, Volume2, RotateCw } from 'lucide-react';
import { apiFetch, fetchHarmonVoiceBlob } from '../lib/api';

interface HarmonCallModalProps {
  onClose: () => void;
  onActionExecuted: () => void;
}

// 44-byte valid silent WAV to synchronously unlock iOS Safari <audio> inside user gesture
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export function HarmonCallModal({ onClose, onActionExecuted }: HarmonCallModalProps) {
  const [phase, setPhase] = useState<'ready' | 'listening' | 'transcribing' | 'thinking' | 'speaking'>('ready');
  const [handsFree, setHandsFree] = useState(true);
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('Toca el botón blanco para empezar a conversar con Harmon.');
  const [actions, setActions] = useState<Array<{ label: string }>>([]);
  const [error, setError] = useState('');
  const [lastAudioUrl, setLastAudioUrl] = useState<string | null>(null);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupVad();
      mediaRecorderRef.current?.stop();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
    };
  }, []);

  function cleanupVad() {
    if (vadTimerRef.current) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }

  /**
   * Unlocks the persistent <audio> element synchronously inside a user tap so iOS Safari
   * ALWAYS allows Harmon's TTS voice to play after the async API round-trip finishes.
   */
  function unlockAudioElement() {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.src = SILENT_WAV;
    el.muted = false;
    el.volume = 1;
    el.play().catch(() => undefined);
  }

  async function playHarmonVoice(text: string) {
    const el = audioRef.current;
    if (!el || !mountedRef.current) {
      setPhase('ready');
      return;
    }

    setPhase('speaking');
    setNeedsTapToPlay(false);

    try {
      const blob = await fetchHarmonVoiceBlob(text);
      if (!mountedRef.current) return;

      if (lastAudioUrl) URL.revokeObjectURL(lastAudioUrl);
      const url = URL.createObjectURL(blob);
      setLastAudioUrl(url);

      el.onended = () => {
        if (!mountedRef.current) return;
        setPhase('ready');
        // Smooth hands-free loop: automatically listen again after Harmon finishes speaking!
        if (handsFreeRef.current) {
          window.setTimeout(() => {
            if (mountedRef.current) startListening();
          }, 350);
        }
      };
      el.onerror = () => {
        if (mountedRef.current) setPhase('ready');
      };

      el.src = url;
      el.load();
      await el.play();
    } catch {
      if (mountedRef.current) {
        setNeedsTapToPlay(true);
        setPhase('ready');
      }
    }
  }

  async function replayLastAudio() {
    const el = audioRef.current;
    if (!el || !lastAudioUrl) return;
    setNeedsTapToPlay(false);
    setPhase('speaking');
    el.src = lastAudioUrl;
    el.load();
    try {
      await el.play();
    } catch {
      setPhase('ready');
    }
  }

  async function startListening() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Este navegador bloquea el micrófono. Abre Orquesta directo desde Safari o el ícono en tu pantalla de inicio.');
      setPhase('ready');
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

      // Voice Activity Detection (auto-stop after 1.6s of silence once user has spoken)
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          src.connect(analyser);
          const data = new Uint8Array(analyser.fftSize);
          let hasSpoken = false;
          let silenceMs = 0;
          const startedAt = Date.now();

          vadTimerRef.current = window.setInterval(() => {
            if (recorder.state !== 'recording') return;
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / data.length);
            if (rms > 0.028) {
              hasSpoken = true;
              silenceMs = 0;
            } else if (hasSpoken) {
              silenceMs += 150;
              if (silenceMs >= 1650 && Date.now() - startedAt > 1400) {
                cleanupVad();
                if (recorder.state === 'recording') recorder.stop();
              }
            }
          }, 150);
        }
      } catch {
        // Manual stop still works if AudioContext is unavailable
      }

      recorder.onstop = async () => {
        cleanupVad();
        stream.getTracks().forEach((t) => t.stop());
        if (!mountedRef.current) return;

        const blob = new Blob(chunksRef.current, { type: effectiveMime });
        if (blob.size < 350) {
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
            setError('No escuché voz clara. Toca el micrófono para hablar.');
            setPhase('ready');
            return;
          }

          setTranscript(spoken);
          setPhase('thinking');

          // Use Gemini Flash for fast, smart conversational replies + real tool execution
          const res = await apiFetch<{ content: string; actions?: Array<{ label: string }> }>('/api/chat', {
            method: 'POST',
            body: JSON.stringify({
              message: spoken,
              modelKey: 'gemini-flash',
              currentSection: 'Llamada de Voz en Vivo',
            }),
          });

          if (!mountedRef.current) return;
          setReply(res.content);
          setActions(res.actions || []);
          onActionExecuted();
          await playHarmonVoice(res.content);
        } catch (err) {
          if (mountedRef.current) {
            setError((err as Error).message);
            setPhase('ready');
          }
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setPhase('listening');
    } catch {
      setError('Permiso de micrófono denegado. Si abriste desde Telegram, abre el ícono de Orquesta en Safari/inicio.');
      setPhase('ready');
    }
  }

  function handleMainButton() {
    // CRITICAL FOR iOS: Always unlock <audio> synchronously inside user tap!
    unlockAudioElement();

    if (phase === 'listening' && mediaRecorderRef.current) {
      cleanupVad();
      mediaRecorderRef.current.stop();
      return;
    }

    if (phase === 'speaking') {
      // Interrupt Harmon and start talking immediately
      if (audioRef.current) audioRef.current.pause();
      startListening();
      return;
    }

    if (phase === 'ready') {
      startListening();
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#09090b]/98 backdrop-blur-2xl flex flex-col items-center justify-between px-6 py-8 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      {/* Persistent unlocked <audio> element for iOS Safari / PWA */}
      <audio ref={audioRef} playsInline className="hidden" />

      <div className="text-center space-y-1.5">
        <div className="text-[11px] uppercase tracking-[0.2em] text-amber-300/90 font-semibold">
          Llamada en vivo · Orquesta
        </div>
        <h2 className="text-2xl font-semibold text-white tracking-tight">Harmon</h2>
        <p className="text-xs text-zinc-400">
          {phase === 'listening'
            ? 'Te escucho... al hacer pausa envío automático'
            : phase === 'transcribing'
            ? 'Entendiendo lo que dijiste...'
            : phase === 'thinking'
            ? 'Harmon está respondiendo...'
            : phase === 'speaking'
            ? 'Harmon está hablando (toca el botón para interrumpir)'
            : 'Voz neural Pro lista'}
        </p>

        <button
          type="button"
          onClick={() => setHandsFree((v) => !v)}
          className={`mt-1 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] border transition-colors ${
            handsFree
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
              : 'bg-white/[0.04] border-white/10 text-zinc-400'
          }`}
        >
          <RotateCw className="w-3 h-3" />
          Conversación continua: {handsFree ? 'Activada' : 'Manual'}
        </button>
      </div>

      {/* Center Animated Orb + Transcript */}
      <div className="flex flex-col items-center gap-5 max-w-md w-full">
        <div
          className={`w-32 h-32 rounded-full p-1.5 flex items-center justify-center transition-all duration-300 ${
            phase === 'listening'
              ? 'bg-rose-500/25 ring-4 ring-rose-500/45 scale-105 animate-pulse'
              : phase === 'speaking'
              ? 'bg-amber-400/25 ring-4 ring-amber-400/45 scale-105 animate-pulse'
              : 'bg-white/5 ring-2 ring-white/15'
          }`}
        >
          <img
            src="/logo.jpg"
            alt="Harmon"
            className="w-full h-full rounded-full object-cover shadow-2xl"
          />
        </div>

        <div className="w-full glass-card rounded-2xl p-4 space-y-2 text-center max-h-44 overflow-y-auto">
          {transcript && <p className="text-xs text-zinc-400 italic">Tú: "{transcript}"</p>}
          <p className="text-sm text-zinc-100 leading-relaxed">{reply}</p>
          {needsTapToPlay && lastAudioUrl && (
            <button
              type="button"
              onClick={replayLastAudio}
              className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 text-zinc-950 text-xs font-semibold"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Tocar para escuchar a Harmon
            </button>
          )}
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
          type="button"
          onClick={handleMainButton}
          disabled={phase === 'transcribing' || phase === 'thinking'}
          className={`w-16 h-16 rounded-full flex items-center justify-center shadow-2xl transition-all active:scale-95 ${
            phase === 'listening'
              ? 'bg-rose-600 text-white ring-4 ring-rose-500/30'
              : phase === 'speaking'
              ? 'bg-amber-400 text-zinc-950'
              : 'bg-white text-zinc-950 hover:bg-zinc-200'
          }`}
          title={phase === 'listening' ? 'Enviar ahora' : 'Hablar con Harmon'}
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
          type="button"
          onClick={() => {
            cleanupVad();
            mediaRecorderRef.current?.stop();
            if (audioRef.current) audioRef.current.pause();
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
