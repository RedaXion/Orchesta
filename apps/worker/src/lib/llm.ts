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

const FAST_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.2-3b-instruct',
];

const SMART_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.2-3b-instruct',
];

/**
 * Runs a Workers AI text model. Supports optional JSON Schema structured output.
 */
export async function runWorkersAi(
  env: Env,
  model: string,
  messages: LlmMessage[],
  maxTokens: number,
  jsonSchema?: Record<string, unknown>
): Promise<string> {
  const ai = env.AI as unknown as {
    run: (m: string, input: Record<string, unknown>) => Promise<unknown>;
  };
  const input: Record<string, unknown> = { messages, max_tokens: maxTokens };
  if (jsonSchema) {
    input.response_format = { type: 'json_schema', json_schema: jsonSchema };
  }
  const res = (await ai.run(model, input)) as { response?: unknown } | null;
  const raw = res?.response;
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') return JSON.stringify(raw);
  return '';
}

/**
 * Tier 0 ($0) helper used by background agents (inbox, micro-steps, workflow nodes).
 */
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
  const approxIn = Math.ceil(messages.reduce((acc, m) => acc + m.content.length, 0) / 4);
  let lastError: Error | null = null;

  // Prioritize Gemini 2.5 Flash / Flash-Lite for background agents (Inbox, micro-steps, n8n workflow nodes)
  if (env.GEMINI_API_KEY) {
    const geminiModel = options?.speed === 'smart' ? 'gemini-2.5-flash' : 'gemini-2.5-flash-lite';
    try {
      const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
          body: JSON.stringify({
            systemInstruction: systemText ? { parts: [{ text: systemText }] } : undefined,
            contents,
            generationConfig: { maxOutputTokens: Math.max(maxTokens, 800) },
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
        if (text) {
          const durationMs = Date.now() - started;
          await logUsage(env.DB, {
            agentId: options?.agentId ?? 'ceo',
            projectId: options?.projectId,
            taskId: options?.taskId,
            provider: 'gemini',
            model: geminiModel,
            durationMs,
            status: 'SUCCESS',
            approxIn,
            approxOut: Math.ceil(text.length / 4),
          });
          return { text, provider: 'gemini', model: geminiModel, durationMs };
        }
      }
    } catch (err) {
      lastError = err as Error;
    }
  }

  for (const model of models) {
    try {
      const text = await runWorkersAi(env, model, messages, maxTokens);
      const durationMs = Date.now() - started;
      await logUsage(env.DB, {
        agentId: options?.agentId ?? 'ceo',
        projectId: options?.projectId,
        taskId: options?.taskId,
        provider: 'workers_ai',
        model,
        durationMs,
        status: 'SUCCESS',
        approxIn,
        approxOut: Math.ceil(text.length / 4),
      });
      return { text, provider: 'workers_ai', model, durationMs };
    } catch (err) {
      lastError = err as Error;
    }
  }

  await logUsage(env.DB, {
    agentId: options?.agentId ?? 'ceo',
    projectId: options?.projectId,
    taskId: options?.taskId,
    provider: 'workers_ai',
    model: models[0],
    durationMs: Date.now() - started,
    status: 'ERROR',
    errorMessage: lastError?.message ?? 'Unknown AI error',
    approxIn,
    approxOut: 0,
  });
  throw lastError ?? new Error('No Tier 0 LLM model available');
}

export async function logUsage(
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
    tier?: 'TIER_0_FREE' | 'TIER_1_ECON' | 'TIER_2_PRO';
    costUsd?: number;
  }
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO llm_usage_logs (
        id, task_id, project_id, agent_id, provider, model, tier,
        input_tokens, output_tokens, cost_usd, duration_ms, status, error_message,
        usage_date, usage_month, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('usg'),
      params.taskId ?? null,
      params.projectId ?? null,
      params.agentId,
      params.provider,
      params.model,
      params.tier ?? 'TIER_0_FREE',
      params.approxIn,
      params.approxOut,
      params.costUsd ?? 0,
      params.durationMs,
      params.status,
      params.errorMessage ?? null,
      now.slice(0, 10),
      now.slice(0, 7),
      now
    )
    .run();
}
