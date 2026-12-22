import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { callTier0Llm, type LlmMessage } from '../lib/llm';
import { recordAudit } from '../lib/audit';

export const chatRouter = new Hono<{ Bindings: Env }>();

const SendChatSchema = z.object({
  message: z.string().min(1).max(4000),
});

interface ExecutedAction {
  type: 'CREATE_PERSONAL_TASK' | 'CREATE_PROJECT' | 'SAVE_MEMORY' | 'RECORD_FINANCE';
  label: string;
  resourceId: string;
}

chatRouter.get('/', async (c) => {
  const { results: messages } = await c.env.DB.prepare(
    `SELECT * FROM (SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 40) ORDER BY created_at ASC`
  ).all();

  const { results: memories } = await c.env.DB.prepare(
    `SELECT id, scope, title, content, updated_at FROM knowledge_items ORDER BY updated_at DESC LIMIT 10`
  ).all();

  return c.json({ messages, memories });
});

chatRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = SendChatSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid chat message' }, 400);
  }

  const userText = parsed.data.message.trim();
  const now = nowIso();
  const userMsgId = newId('msg');

  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, created_at) VALUES (?, 'user', ?, ?)`
  )
    .bind(userMsgId, userText, now)
    .run();

  // Gather compact situational context (anti-bloat: fast & focused!)
  const [recentHistory, focusTasks, urgentEmails, activeProjects, memories, finances] = await Promise.all([
    c.env.DB.prepare(
      `SELECT role, content FROM (SELECT role, content, created_at FROM chat_messages ORDER BY created_at DESC LIMIT 8) ORDER BY created_at ASC`
    ).all<{ role: 'user' | 'assistant'; content: string }>(),
    c.env.DB.prepare(
      `SELECT title, bucket, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 6`
    ).all<{ title: string; bucket: string; micro_step: string }>(),
    c.env.DB.prepare(
      `SELECT provider, sender, subject, urgency, ai_summary FROM emails WHERE is_read = 0 ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 4`
    ).all<{ provider: string; sender: string; subject: string; urgency: string; ai_summary: string }>(),
    c.env.DB.prepare(
      `SELECT id, name, status, objective FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string; status: string; objective: string }>(),
    c.env.DB.prepare(
      `SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 5`
    ).all<{ title: string; content: string }>(),
    c.env.DB.prepare(
      `SELECT entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 10`
    ).all<{ entry_type: string; title: string; counterparty: string; amount_clp: number; recurrence: string }>(),
  ]);

  const contextBlock = [
    `=== CONTEXTO DE CHRISTOPHER (PROPIETARIO DE ORQUESTA) ===`,
    `TAREAS ABIERTAS (${focusTasks.results.length}):`,
    ...focusTasks.results.map((t) => `- [${t.bucket}] ${t.title}${t.micro_step ? ` (5min: ${t.micro_step})` : ''}`),
    `FINANZAS ACTIVAS (CLP):`,
    ...finances.results.map((f) => `- [${f.entry_type}/${f.recurrence}] ${f.title} (${f.counterparty}): $${f.amount_clp.toLocaleString('es-CL')} CLP`),
    `CORREOS NO LEIDOS (${urgentEmails.results.length}):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}/${e.urgency}] ${e.sender}: ${e.subject}`),
    `PROYECTOS ACTIVOS (${activeProjects.results.length}):`,
    ...activeProjects.results.map((p) => `- ${p.name}`),
    `MEMORIA GUARDADA:`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`),
  ].join('\n');

  const systemPrompt = [
    `Eres el Agente Principal y Orquestador de Orquesta, el exocerebro personal de Christopher Rodriguez Valdenegro.`,
    `Llamalo Christopher. Responde en espanol de forma rapida, calida, clara y concisa (maximo 2-3 parrafos cortos).`,
    `Conoces su fe cristiana (IFDP, lider de adoracion, director escuela de discipulado), su internado de Medicina Interna el 04/01/2027, sus proyectos, sus habitos y sus finanzas en CLP.`,
    `Como Christopher es disperso, ayudalo a enfocarse en maximo 3 prioridades hoy y propon micro-pasos de 5 minutos.`,
    `Si Christopher pide crear una tarea, proyecto, guardar memoria o registrar un ingreso/gasto/deuda en CLP, responde normalmente Y al final incluye:`,
    `<actions>[{"type":"CREATE_PERSONAL_TASK","title":"...","bucket":"TODAY_FOCUS"|"INBOX","micro_step":"..."},{"type":"CREATE_PROJECT","name":"...","objective":"..."},{"type":"SAVE_MEMORY","title":"...","content":"..."},{"type":"RECORD_FINANCE","entry_type":"INCOME"|"EXPENSE"|"DEBT","title":"...","counterparty":"...","amount_clp":10000,"recurrence":"ONCE"|"WEEKLY"|"MONTHLY"}]</actions>`,
    `Solo incluye <actions> cuando realmente corresponda registrar algo.`,
    ``,
    contextBlock,
  ].join('\n');

  const llmMessages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    ...recentHistory.results.map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1200),
    })),
  ];

  const llm = await callTier0Llm(c.env, llmMessages, { maxTokens: 420, agentId: 'ceo', speed: 'fast' });
  let replyText = llm.text;
  const executedActions: ExecutedAction[] = [];

  const actionMatch = replyText.match(/<actions>([\s\S]*?)<\/actions>/);
  if (actionMatch) {
    replyText = replyText.replace(/<actions>[\s\S]*?<\/actions>/, '').trim();
    try {
      const parsedActions = JSON.parse(actionMatch[1]) as Array<Record<string, string>>;
      if (Array.isArray(parsedActions)) {
        for (const act of parsedActions.slice(0, 5)) {
          if (act.type === 'CREATE_PERSONAL_TASK' && act.title) {
            const id = newId('ptk');
            const bucket = act.bucket === 'TODAY_FOCUS' ? 'TODAY_FOCUS' : 'INBOX';
            await c.env.DB.prepare(
              `INSERT INTO personal_tasks (id, title, micro_step, bucket, priority, source, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, 7, 'CHAT', 'OPEN', ?, ?)`
            )
              .bind(id, act.title.slice(0, 180), (act.micro_step ?? '').slice(0, 240), bucket, now, now)
              .run();
            executedActions.push({ type: 'CREATE_PERSONAL_TASK', label: `Tarea creada: ${act.title}`, resourceId: id });
          } else if (act.type === 'CREATE_PROJECT' && act.name) {
            const id = newId('prj');
            await c.env.DB.prepare(
              `INSERT INTO projects (id, name, objective, status, priority, owner_agent_id, created_at, updated_at)
               VALUES (?, ?, ?, 'ACTIVE', 7, 'ceo', ?, ?)`
            )
              .bind(id, act.name.slice(0, 120), (act.objective ?? act.name).slice(0, 2000), now, now)
              .run();
            executedActions.push({ type: 'CREATE_PROJECT', label: `Proyecto creado: ${act.name}`, resourceId: id });
          } else if (act.type === 'SAVE_MEMORY' && act.title && act.content) {
            const id = newId('knw');
            await c.env.DB.prepare(
              `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
               VALUES (?, 'ORGANIZATIONAL', ?, ?, 'chat,memory', ?, ?)`
            )
              .bind(id, act.title.slice(0, 120), act.content.slice(0, 1500), now, now)
              .run();
            executedActions.push({ type: 'SAVE_MEMORY', label: `Memoria guardada: ${act.title}`, resourceId: id });
          } else if (act.type === 'RECORD_FINANCE' && act.title && Number(act.amount_clp) > 0) {
            const id = newId('fin');
            const entryType =
              act.entry_type === 'INCOME' || act.entry_type === 'DEBT' ? act.entry_type : 'EXPENSE';
            const recurrence =
              act.recurrence === 'WEEKLY' || act.recurrence === 'MONTHLY' ? act.recurrence : 'ONCE';
            const amount = Math.round(Number(act.amount_clp));
            await c.env.DB.prepare(
              `INSERT INTO personal_finances (id, entry_type, title, counterparty, amount_clp, recurrence, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
            )
              .bind(id, entryType, act.title.slice(0, 140), (act.counterparty ?? '').slice(0, 100), amount, recurrence, now, now)
              .run();
            executedActions.push({
              type: 'RECORD_FINANCE',
              label: `${entryType}: ${act.title} ($${amount.toLocaleString('es-CL')} CLP)`,
              resourceId: id,
            });
          }
        }
      }
    } catch {
      // Ignore malformed action block gracefully
    }
  }

  const assistantMsgId = newId('msg');
  const replyNow = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, actions_json, model, created_at) VALUES (?, 'assistant', ?, ?, ?, ?)`
  )
    .bind(assistantMsgId, replyText, JSON.stringify(executedActions), `${llm.provider}/${llm.model}`, replyNow)
    .run();

  if (executedActions.length > 0) {
    await recordAudit(c.env.DB, {
      actorType: 'AGENT',
      actorId: 'ceo',
      action: 'CHAT_ACTIONS_EXECUTED',
      resourceType: 'chat',
      resourceId: assistantMsgId,
      metadata: { count: executedActions.length, actions: executedActions },
    });
  }

  return c.json({
    id: assistantMsgId,
    role: 'assistant',
    content: replyText,
    actions: executedActions,
    model: `${llm.provider}/${llm.model}`,
    created_at: replyNow,
  });
});

chatRouter.delete('/', async (c) => {
  await c.env.DB.prepare(`DELETE FROM chat_messages`).run();
  return c.json({ cleared: true });
});
