import type { Env } from '../types/env';
import { logUsage, runWorkersAi, type LlmMessage } from './llm';
import {
  HARMON_TOOL_DEFINITIONS,
  type ExecutedAction,
  type FinanceCtx,
  type HarmonToolCall,
  type TaskCtx,
  executeSingleTool,
} from '../engine/harmon-actions';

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
    key: 'gemini-flash',
    label: 'Gemini 2.5 Flash',
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    tier: 'FREE',
    speed: 'Potente',
    secret: 'GEMINI_API_KEY',
    description: 'Google AI Studio · Principal (Tool Calling nativo + PDFs/PPTX pro)',
  },
  {
    key: 'gemini-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    provider: 'gemini',
    model: 'gemini-2.5-flash-lite',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GEMINI_API_KEY',
    description: 'Google AI Studio · Ultra rápido y máxima cuota gratuita diaria',
  },
  {
    key: 'groq-gpt-oss-120b',
    label: 'GPT-OSS 120B (Groq)',
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    tier: 'FREE',
    speed: 'Potente',
    secret: 'GROQ_API_KEY',
    description: 'Groq Free · 120B ultra rápido + Tool Calling nativo',
  },
  {
    key: 'groq-qwen-3.8-27b',
    label: 'Qwen 3.8 27B (Groq)',
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GROQ_API_KEY',
    description: 'Groq Free · Excelente español y rapidez',
  },
  {
    key: 'groq-gpt-oss-20b',
    label: 'GPT-OSS 20B (Groq)',
    provider: 'groq',
    model: 'openai/gpt-oss-20b',
    tier: 'FREE',
    speed: 'Rápido',
    secret: 'GROQ_API_KEY',
    description: 'Groq Free · Respuesta casi instantánea',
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
    description: 'Anthropic · Máxima precisión en acciones y contexto',
  },
  {
    key: 'wai-llama-3.3-70b',
    label: 'Llama 3.3 70B (Cloudflare)',
    provider: 'workers_ai',
    model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    tier: 'FREE',
    speed: 'Equilibrado',
    description: 'Cloudflare Workers AI · 100% privado y gratuito',
  },
  {
    key: 'wai-llama-3.1-8b',
    label: 'Llama 3.1 8B Fast',
    provider: 'workers_ai',
    model: '@cf/meta/llama-3.1-8b-instruct-fast',
    tier: 'FREE',
    speed: 'Rápido',
    description: 'Cloudflare Workers AI · Instantáneo',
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
];

export function isModelAvailable(env: Env, opt: ModelOption): boolean {
  if (!opt.secret) return true;
  return Boolean(env[opt.secret]);
}

export function getDefaultModelKey(env: Env): string {
  if (env.GEMINI_API_KEY) return 'gemini-flash';
  if (env.GROQ_API_KEY) return 'groq-gpt-oss-120b';
  return 'wai-llama-3.3-70b';
}

export function getModelOption(env: Env, key?: string): ModelOption {
  const chosen = key ? MODEL_OPTIONS.find((m) => m.key === key) : undefined;
  if (chosen && isModelAvailable(env, chosen)) return chosen;
  return MODEL_OPTIONS.find((m) => m.key === getDefaultModelKey(env)) ?? MODEL_OPTIONS[3];
}

const OPENAI_TOOLS = HARMON_TOOL_DEFINITIONS.map((t) => ({
  type: 'function',
  function: { name: t.name, description: t.description, parameters: t.parameters },
}));

const ANTHROPIC_TOOLS = HARMON_TOOL_DEFINITIONS.map((t) => ({
  name: t.name,
  description: t.description,
  input_schema: t.parameters,
}));

const GEMINI_TOOLS = [
  {
    functionDeclarations: HARMON_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    })),
  },
];

/**
 * Runs Harmon with REAL NATIVE FUNCTION CALLING (Tool Loop):
 * 1. Sends prompt + tools to the chosen provider.
 * 2. Executes every requested tool directly in Cloudflare D1.
 * 3. Sends real DB results back to the model so Harmon only confirms what actually happened!
 */
export async function runHarmonWithTools(
  env: Env,
  opt: ModelOption,
  systemPrompt: string,
  history: LlmMessage[],
  ctx: { tasks: TaskCtx[]; finances: FinanceCtx[] },
  now: string
): Promise<{ reply: string; executed: ExecutedAction[]; durationMs: number }> {
  const started = Date.now();
  const executed: ExecutedAction[] = [];
  let reply = '';

  try {
    if (opt.provider === 'groq' || opt.provider === 'openai' || opt.provider === 'openrouter') {
      const url =
        opt.provider === 'groq'
          ? 'https://api.groq.com/openai/v1/chat/completions'
          : opt.provider === 'openai'
          ? 'https://api.openai.com/v1/chat/completions'
          : 'https://openrouter.ai/api/v1/chat/completions';
      const apiKey =
        opt.provider === 'groq'
          ? env.GROQ_API_KEY!
          : opt.provider === 'openai'
          ? env.OPENAI_API_KEY!
          : env.OPENROUTER_API_KEY!;

      const msgs: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        ...history,
      ];

      for (let turn = 0; turn < 3; turn++) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: opt.model,
            messages: msgs,
            tools: OPENAI_TOOLS,
            tool_choice: 'auto',
            max_tokens: 900,
          }),
        });
        if (!res.ok) throw new Error(`${opt.label} HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
        const data = (await res.json()) as {
          choices?: Array<{
            message?: {
              role: string;
              content?: string | null;
              tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
            };
          }>;
        };
        const msg = data.choices?.[0]?.message;
        if (!msg) break;

        if (msg.tool_calls && msg.tool_calls.length > 0) {
          msgs.push(msg);
          for (const tc of msg.tool_calls) {
            let args: Record<string, unknown> = {};
            try {
              args = JSON.parse(tc.function.arguments || '{}');
            } catch {
              args = {};
            }
            const { result, executed: ex } = await executeSingleTool(
              env,
              { name: tc.function.name, args },
              ctx,
              now
            );
            if (ex) executed.push(ex);
            msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
          }
          continue;
        }

        reply = (msg.content ?? '').trim();
        break;
      }
    } else if (opt.provider === 'gemini') {
      const contents: Array<Record<string, unknown>> = history.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

      for (let turn = 0; turn < 3; turn++) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${opt.model}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY! },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents,
              tools: GEMINI_TOOLS,
              generationConfig: { maxOutputTokens: 700 },
            }),
          }
        );
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
        const data = (await res.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }>;
            };
          }>;
        };
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const fnCalls = parts.filter((p) => p.functionCall);
        if (fnCalls.length > 0) {
          contents.push({ role: 'model', parts });
          const fnResponses: Array<Record<string, unknown>> = [];
          for (const p of fnCalls) {
            const fc = p.functionCall!;
            const { result, executed: ex } = await executeSingleTool(
              env,
              { name: fc.name, args: fc.args ?? {} },
              ctx,
              now
            );
            if (ex) executed.push(ex);
            fnResponses.push({ functionResponse: { name: fc.name, response: result } });
          }
          contents.push({ role: 'user', parts: fnResponses });
          continue;
        }
        reply = parts.map((p) => p.text ?? '').join('').trim();
        break;
      }
    } else if (opt.provider === 'anthropic') {
      const msgs: Array<Record<string, unknown>> = history.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      for (let turn = 0; turn < 3; turn++) {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': env.ANTHROPIC_API_KEY!,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: opt.model,
            system: systemPrompt,
            tools: ANTHROPIC_TOOLS,
            max_tokens: 700,
            messages: msgs,
          }),
        });
        if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
        const data = (await res.json()) as {
          content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
        };
        const blocks = data.content ?? [];
        const toolUses = blocks.filter((b) => b.type === 'tool_use');
        if (toolUses.length > 0) {
          msgs.push({ role: 'assistant', content: blocks });
          const toolResults: Array<Record<string, unknown>> = [];
          for (const tu of toolUses) {
            const { result, executed: ex } = await executeSingleTool(
              env,
              { name: tu.name!, args: tu.input ?? {} },
              ctx,
              now
            );
            if (ex) executed.push(ex);
            toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(result) });
          }
          msgs.push({ role: 'user', content: toolResults });
          continue;
        }
        reply = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('').trim();
        break;
      }
    } else {
      // Cloudflare Workers AI native tool calling
      const ai = env.AI as unknown as {
        run: (model: string, input: Record<string, unknown>) => Promise<{
          response?: string;
          tool_calls?: Array<{ name: string; arguments?: Record<string, unknown> | string }>;
        }>;
      };
      const msgs: Array<Record<string, unknown>> = [
        { role: 'system', content: systemPrompt },
        ...history,
      ];
      const first = await ai.run(opt.model, {
        messages: msgs,
        tools: OPENAI_TOOLS,
        max_tokens: 550,
      });
      if (first.tool_calls && first.tool_calls.length > 0) {
        const resultsSummary: string[] = [];
        for (const tc of first.tool_calls) {
          const parsedArgs: Record<string, unknown> =
            typeof tc.arguments === 'string'
              ? (() => {
                  try {
                    return JSON.parse(tc.arguments);
                  } catch {
                    return {};
                  }
                })()
              : (tc.arguments ?? {});
          const call: HarmonToolCall = { name: tc.name, args: parsedArgs };
          const { result, executed: ex } = await executeSingleTool(env, call, ctx, now);
          if (ex) executed.push(ex);
          resultsSummary.push(`${tc.name} => ${JSON.stringify(result)}`);
        }
        reply = await runWorkersAi(
          env,
          opt.model,
          [
            { role: 'system', content: systemPrompt },
            ...history,
            { role: 'assistant', content: `Resultados ejecutados en la base de datos:\n${resultsSummary.join('\n')}` },
            { role: 'user', content: 'Confirma brevemente a Christopher los cambios realizados.' },
          ],
          350
        );
      } else {
        reply = (first.response ?? '').trim();
      }
    }

    const durationMs = Date.now() - started;
    await logUsage(env.DB, {
      agentId: 'ceo',
      provider: opt.provider,
      model: opt.model,
      durationMs,
      status: 'SUCCESS',
      approxIn: Math.ceil((systemPrompt.length + history.reduce((a, m) => a + m.content.length, 0)) / 4),
      approxOut: Math.ceil(reply.length / 4),
      tier: opt.tier === 'PAID' ? 'TIER_1_ECON' : 'TIER_0_FREE',
    });

    return { reply, executed, durationMs };
  } catch (err) {
    const errMsg = (err as Error).message || '';
    await logUsage(env.DB, {
      agentId: 'ceo',
      provider: opt.provider,
      model: opt.model,
      durationMs: Date.now() - started,
      status: 'ERROR',
      errorMessage: errMsg,
      approxIn: 0,
      approxOut: 0,
    });

    // Automatic 429 / 5xx fallback chain so Harmon NEVER fails on rate limits!
    const isRateOrServerErr = /429|rate_limit|RESOURCE_EXHAUSTED|500|502|503|504/i.test(errMsg);
    if (isRateOrServerErr) {
      const fallbackOrder = [
        'gemini-flash-lite',
        'groq-gpt-oss-120b',
        'groq-qwen-3.8-27b',
        'wai-llama-3.3-70b',
      ];
      const currentIdx = fallbackOrder.indexOf(opt.key);
      const nextKey = fallbackOrder.find((k, idx) => idx > currentIdx && k !== opt.key);
      if (nextKey) {
        const nextOpt = MODEL_OPTIONS.find((m) => m.key === nextKey);
        if (nextOpt && isModelAvailable(env, nextOpt)) {
          return runHarmonWithTools(env, nextOpt, systemPrompt, history, ctx, now);
        }
      }
    }

    throw err;
  }
}
