import type { Env } from '../types/env';
import { logUsage, runWorkersAi, type LlmMessage } from './llm';

export type ProviderId = 'workers_ai' | 'gemini' | 'groq' | 'openrouter' | 'openai' | 'anthropic';
type SecretKey =
  | 'GEMINI_API_KEY'
  | 'GROQ_API_KEY'
  | 'OPENROUTER_API_KEY'
  | 'OPENAI_API_KEY'
  | 'ANTHROPIC_API_KEY';

export interface ModelOption {
  key: string;
  label: string;
  provider: ProviderId;
  model: string;
  tier: 'FREE' | 'PAID';
  speed: 'Rápido' | 'Equilibrado' | 'Potente';
  description: string;
  secret?: SecretKey;
  priceInPerM?: number;
  priceOutPerM?: number;
}

export const MODEL_OPTIONS: ModelOption[] = [
  {
    key: 'wai-llama-3.3-70b',
    label: 'Llama 3.3 70B',
    provider: 'workers_ai',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    tier: 'FREE',
    speed: 'Equilibrado',
    description: 'Cloudflare Workers AI · Recomendado (acciones fiables)',
  },
  {
    key: 'wai-llama-3.1-8b',
    label: 'Llama 3.1 8B Fast',
    provider: 'workers_ai',
    model: '@cf/meta/llama-3.1-8b-instruct-fast',
    tier: 'FREE',
    speed: 'Rápido',
    description: 'Cloudflare Workers AI · Instantáneo, menos preciso',
  },
  {
    key: 'gemini-flash',
    label: 'Gemini Flash',
    provider: 'gemini',
    model: 'gemini-flash-latest',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GEMINI_API_KEY',
    description: 'Google AI Studio (free tier: no usar datos sensibles)',
  },
  {
    key: 'gemini-flash-lite',
    label: 'Gemini Flash-Lite',
    provider: 'gemini',
    model: 'gemini-flash-lite-latest',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GEMINI_API_KEY',
    description: 'Google AI Studio · máxima cuota gratuita',
  },
  {
    key: 'groq-llama-3.3-70b',
    label: 'Llama 3.3 70B (Groq)',
    provider: 'groq',
    model: 'llama-3.3-70b-versatile',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GROQ_API_KEY',
    description: 'Groq free tier · muy veloz',
  },
  {
    key: 'openrouter-free',
    label: 'OpenRouter (gratis)',
    provider: 'openrouter',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    tier: 'FREE',
    speed: 'Equilibrado',
    secret: 'OPENROUTER_API_KEY',
    description: 'Modelos :free de OpenRouter',
  },
  {
    key: 'openai-gpt-5-mini',
    label: 'GPT-5 mini',
    provider: 'openai',
    model: 'gpt-5-mini',
    tier: 'PAID',
    speed: 'Equilibrado',
    secret: 'OPENAI_API_KEY',
    priceInPerM: 0.25,
    priceOutPerM: 2.0,
    description: 'OpenAI API (de pago)',
  },
  {
    key: 'anthropic-haiku',
    label: 'Claude Haiku 4.5',
    provider: 'anthropic',
    model: 'claude-haiku-4-5',
    tier: 'PAID',
    speed: 'Rápido',
    secret: 'ANTHROPIC_API_KEY',
    priceInPerM: 1.0,
    priceOutPerM: 5.0,
    description: 'Anthropic API (de pago)',
  },
];

export const DEFAULT_MODEL_KEY = 'wai-llama-3.3-70b';

export function getModelOption(key?: string): ModelOption {
  return MODEL_OPTIONS.find((m) => m.key === key) ?? MODEL_OPTIONS[0];
}

export function isModelAvailable(env: Env, opt: ModelOption): boolean {
  if (!opt.secret) return true;
  return Boolean(env[opt.secret]);
}

export function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    const v = JSON.parse(cleaned) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // continue to substring extraction
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const v = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

async function callOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  messages: LlmMessage[],
  maxTokens: number,
  json: boolean,
  tokenParam: 'max_tokens' | 'max_completion_tokens'
): Promise<string> {
  const body: Record<string, unknown> = { model, messages, [tokenParam]: maxTokens };
  if (json) body.response_format = { type: 'json_object' };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content?.trim() ?? '';
}

async function callGemini(
  apiKey: string,
  model: string,
  messages: LlmMessage[],
  maxTokens: number,
  json: boolean
): Promise<string> {
  const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined,
        contents,
        generationConfig: {
          maxOutputTokens: Math.max(maxTokens, 1500),
          ...(json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    }
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
}

async function callAnthropic(
  apiKey: string,
  model: string,
  messages: LlmMessage[],
  maxTokens: number
): Promise<string> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      system,
      max_tokens: maxTokens,
      messages: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content })),
    }),
  });
  if (!res.ok) throw new Error(`Anthropic HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
  return (data.content ?? []).map((b) => b.text ?? '').join('').trim();
}

/**
 * Unified model call used by Harmon's chat (user-selectable model, like Antigravity).
 */
export async function callModel(
  env: Env,
  opt: ModelOption,
  messages: LlmMessage[],
  options: { maxTokens: number; jsonSchema?: Record<string, unknown>; agentId?: string }
): Promise<{ text: string; durationMs: number }> {
  const started = Date.now();
  const approxIn = Math.ceil(messages.reduce((acc, m) => acc + m.content.length, 0) / 4);
  const json = Boolean(options.jsonSchema);
  let text = '';

  try {
    switch (opt.provider) {
      case 'workers_ai':
        try {
          text = await runWorkersAi(env, opt.model, messages, options.maxTokens, options.jsonSchema);
        } catch (err) {
          if (!json) throw err;
          text = await runWorkersAi(env, opt.model, messages, options.maxTokens);
        }
        break;
      case 'gemini':
        text = await callGemini(env.GEMINI_API_KEY!, opt.model, messages, options.maxTokens, json);
        break;
      case 'groq':
        text = await callOpenAiCompatible(
          'https://api.groq.com/openai/v1/chat/completions',
          env.GROQ_API_KEY!,
          opt.model,
          messages,
          options.maxTokens,
          json,
          'max_tokens'
        );
        break;
      case 'openrouter':
        text = await callOpenAiCompatible(
          'https://openrouter.ai/api/v1/chat/completions',
          env.OPENROUTER_API_KEY!,
          opt.model,
          messages,
          options.maxTokens,
          false,
          'max_tokens'
        );
        break;
      case 'openai':
        text = await callOpenAiCompatible(
          'https://api.openai.com/v1/chat/completions',
          env.OPENAI_API_KEY!,
          opt.model,
          messages,
          options.maxTokens * 3,
          json,
          'max_completion_tokens'
        );
        break;
      case 'anthropic':
        text = await callAnthropic(env.ANTHROPIC_API_KEY!, opt.model, messages, options.maxTokens);
        break;
    }

    const durationMs = Date.now() - started;
    const approxOut = Math.ceil(text.length / 4);
    const costUsd =
      opt.tier === 'PAID'
        ? (approxIn * (opt.priceInPerM ?? 0) + approxOut * (opt.priceOutPerM ?? 0)) / 1_000_000
        : 0;

    await logUsage(env.DB, {
      agentId: options.agentId ?? 'ceo',
      provider: opt.provider,
      model: opt.model,
      durationMs,
      status: 'SUCCESS',
      approxIn,
      approxOut,
      tier: opt.tier === 'PAID' ? 'TIER_1_ECON' : 'TIER_0_FREE',
      costUsd,
    });
    return { text, durationMs };
  } catch (err) {
    await logUsage(env.DB, {
      agentId: options.agentId ?? 'ceo',
      provider: opt.provider,
      model: opt.model,
      durationMs: Date.now() - started,
      status: 'ERROR',
      errorMessage: (err as Error).message,
      approxIn,
      approxOut: 0,
    });
    throw err;
  }
}
