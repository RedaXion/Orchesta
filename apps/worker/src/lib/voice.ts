import type { Env } from '../types/env';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Cleans markdown, emojis, URLs and technical IDs so Harmon sounds natural and human when speaking.
 */
export function cleanTextForSpeech(raw: string, maxChars = 900): string {
  const cleaned = raw
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[`*_~#|>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\b(?:ptk|prj|fin|art|eml|msg|knw)_[a-zA-Z0-9_-]+\b/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars);
  const lastStop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
  return lastStop > 120 ? cut.slice(0, lastStop + 1) : `${cut}...`;
}

/**
 * Bulletproof Spanish audio transcription for Web (WebM), iOS Safari (MP4/AAC), and Telegram (OGG/Opus).
 * 1) Cloudflare Whisper Large v3 Turbo ($0)
 * 2) Gemini 2.5 Flash native multimodal audio fallback (handles iOS MP4/AAC flawlessly)
 * 3) Cloudflare standard Whisper fallback
 */
export async function transcribeAudio(
  env: Env,
  bytes: Uint8Array,
  mimeType = 'audio/ogg'
): Promise<string> {
  if (bytes.byteLength === 0) throw new Error('Audio vacío');

  const base64 = bytesToBase64(bytes);
  const ai = env.AI as unknown as {
    run: (model: string, input: Record<string, unknown>) => Promise<{ text?: string }>;
  };

  let lastErr: Error | null = null;

  // 1. Primary: Cloudflare Whisper Large v3 Turbo ($0)
  try {
    const res = await ai.run('@cf/openai/whisper-large-v3-turbo', {
      audio: base64,
      language: 'es',
    });
    const text = (res?.text ?? '').trim();
    if (text && text.length > 1) return text;
  } catch (err) {
    lastErr = err as Error;
  }

  // 2. Fallback: Gemini 2.5 Flash native audio (rock-solid on iOS Safari audio/mp4 & noisy voice notes)
  if (env.GEMINI_API_KEY) {
    try {
      const normalizedMime = mimeType.split(';')[0]?.trim() || 'audio/mp4';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: base64,
                  },
                },
                {
                  text: 'Transcribe exactamente lo que dice este audio en español. Devuelve SOLO la transcripción limpia, sin comillas ni explicaciones.',
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.0, maxOutputTokens: 512 },
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = (data.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
        if (text) return text;
      }
    } catch (err) {
      lastErr = err as Error;
    }
  }

  // 3. Final fallback: Cloudflare standard Whisper
  try {
    const res = await ai.run('@cf/openai/whisper', { audio: [...bytes] });
    const text = (res?.text ?? '').trim();
    if (text) return text;
  } catch (err) {
    lastErr = err as Error;
  }

  if (lastErr) throw lastErr;
  return '';
}

/**
 * Generates studio-quality Spanish neural voice using Cloudflare Workers AI Deepgram Aura-2 ($0 Free Tier).
 * Default speaker: 'javier' (warm, natural Latin American Spanish male voice for Harmon).
 */
export async function synthesizeProVoice(
  env: Env,
  rawText: string,
  format: 'mp3' | 'ogg' = 'mp3',
  speaker = 'javier'
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const text = cleanTextForSpeech(rawText);
  if (!text) throw new Error('Texto vacío para sintetizar voz.');

  const ai = env.AI as unknown as {
    run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  };

  const input =
    format === 'ogg'
      ? { text, speaker, encoding: 'opus', container: 'ogg' }
      : { text, speaker, encoding: 'mp3' };

  const out = await ai.run('@cf/deepgram/aura-2-es', input);

  let bytes: Uint8Array;
  if (out instanceof Uint8Array) {
    bytes = out;
  } else if (out instanceof ArrayBuffer) {
    bytes = new Uint8Array(out);
  } else if (out instanceof Response) {
    bytes = new Uint8Array(await out.arrayBuffer());
  } else if (out && typeof (out as ReadableStream).getReader === 'function') {
    const ab = await new Response(out as ReadableStream).arrayBuffer();
    bytes = new Uint8Array(ab);
  } else if (out && typeof out === 'object' && 'audio' in out && typeof (out as { audio?: string }).audio === 'string') {
    const bin = atob((out as { audio: string }).audio!);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else {
    throw new Error('Formato de audio inesperado desde Deepgram Aura-2.');
  }

  if (bytes.byteLength < 100) {
    throw new Error('Audio sintetizado vacío.');
  }

  return {
    bytes,
    contentType: format === 'ogg' ? 'audio/ogg' : 'audio/mpeg',
  };
}
