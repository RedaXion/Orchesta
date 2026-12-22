import type { Env } from '../types/env';
import { newId, nowIso } from './ids';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResult {
  text: string;
  provider: string;
  model: string;
  durationMs: number;
}

/**
 * Tier 0 ($0/month) LLM helper for Entrega 1.
 * Prioritizes Cloudflare Workers AI (10,000 neurons/day free, private inside Cloudflare),
 * with optional fallback to Gemini Free Tier if GEMINI_API_KEY is configured.
 */
const FAST_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.2-3b-instruct',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
];

const SMART_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.2-3b-instruct',
];

export async function callTier0Llm(
  env: Env,
  messages: LlmMessage[],
  options?: {
    maxTokens?: number;
    agentId?: string;
    projectId?: string;
    taskId?: string;
    speed?: 'fast' | 'smart';
  }
): Promise<LlmResult> {
  const started = Date.now();
  const maxTokens = options?.maxTokens ?? 500;
  const models = options?.speed === 'smart' ? SMART_MODELS : FAST_MODELS;
  let lastError: Error | null = null;

  for (const model of models) {
    try {
      const response = (await env.AI.run(model as Parameters<Ai['run']>[0], {
        messages,
        max_tokens: maxTokens,
      })) as { response?: string };

      const text = (response?.response ?? '').trim();
      const durationMs = Date.now() - started;

      await logUsage(env.DB, {
        agentId: options?.agentId ?? 'ceo',
        projectId: options?.projectId,
        taskId: options?.taskId,
        provider: 'workers_ai',
        model,
        durationMs,
        status: 'SUCCESS',
        approxIn: Math.ceil(messages.reduce((acc, m) => acc + m.content.length, 0) / 4),
        approxOut: Math.ceil(text.length / 4),
      });

      return { text, provider: 'workers_ai', model, durationMs };
    } catch (err) {
      lastError = err as Error;
    }
  }

  // Optional fallback to Gemini Free Tier if configured
  if (env.GEMINI_API_KEY) {
    const geminiModel = 'gemini-2.5-flash';
    const systemText = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined,
          contents,
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      }
    );

    if (res.ok) {
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
      const durationMs = Date.now() - started;
      await logUsage(env.DB, {
        agentId: options?.agentId ?? 'ceo',
        projectId: options?.projectId,
        taskId: options?.taskId,
        provider: 'gemini',
        model: geminiModel,
        durationMs,
        status: 'SUCCESS',
        approxIn: 0,
        approxOut: Math.ceil(text.length / 4),
      });
      return { text, provider: 'gemini', model: geminiModel, durationMs };
    }
  }

  const durationMs = Date.now() - started;
  await logUsage(env.DB, {
    agentId: options?.agentId ?? 'ceo',
    projectId: options?.projectId,
    taskId: options?.taskId,
    provider: 'workers_ai',
    model: models[0],
    durationMs,
    status: 'ERROR',
    errorMessage: lastError?.message ?? 'Unknown AI error',
    approxIn: 0,
    approxOut: 0,
  });
  throw lastError ?? new Error('No Tier 0 LLM model available');
}

async function logUsage(
  db: D1Database,
  params: {
    agentId: string;
    projectId?: string;
    taskId?: string;
    provider: string;
    model: string;
    durationMs: number;
    status: 'SUCCESS' | 'ERROR';
    errorMessage?: string;
    approxIn: number;
    approxOut: number;
  }
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO llm_usage_logs (
        id, task_id, project_id, agent_id, provider, model, tier,
        input_tokens, output_tokens, cost_usd, duration_ms, status, error_message,
        usage_date, usage_month, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'TIER_0_FREE', ?, ?, 0.0, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('usg'),
      params.taskId ?? null,
      params.projectId ?? null,
      params.agentId,
      params.provider,
      params.model,
      params.approxIn,
      params.approxOut,
      params.durationMs,
      params.status,
      params.errorMessage ?? null,
      now.slice(0, 10),
      now.slice(0, 7),
      now
    )
    .run();
}
