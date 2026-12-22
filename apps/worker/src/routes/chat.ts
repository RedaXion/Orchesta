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
  type: 'CREATE_PERSONAL_TASK' | 'CREATE_PROJECT' | 'SAVE_MEMORY';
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

  // Gather compact situational context (anti-bloat: only top items!)
  const [recentHistory, focusTasks, urgentEmails, activeProjects, memories] = await Promise.all([
    c.env.DB.prepare(
      `SELECT role, content FROM (SELECT role, content, created_at FROM chat_messages ORDER BY created_at DESC LIMIT 10) ORDER BY created_at ASC`
    ).all<{ role: 'user' | 'assistant'; content: string }>(),
    c.env.DB.prepare(
      `SELECT title, bucket, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 8`
    ).all<{ title: string; bucket: string; micro_step: string }>(),
    c.env.DB.prepare(
      `SELECT provider, sender, subject, urgency, ai_summary FROM emails WHERE is_read = 0 ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 5`
    ).all<{ provider: string; sender: string; subject: string; urgency: string; ai_summary: string }>(),
    c.env.DB.prepare(
      `SELECT id, name, status, objective FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string; status: string; objective: string }>(),
    c.env.DB.prepare(
      `SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 6`
    ).all<{ title: string; content: string }>(),
  ]);

  const contextBlock = [
    `=== CONTEXTO ACTUAL DEL PROPIETARIO ===`,
    `TAREAS PERSONALES ABIERTAS (${focusTasks.results.length}):`,
    ...focusTasks.results.map((t) => `- [${t.bucket}] ${t.title}${t.micro_step ? ` (micro-paso: ${t.micro_step})` : ''}`),
    ``,
    `CORREOS NO LEIDOS IMPORTANTES (${urgentEmails.results.length}):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}/${e.urgency}] ${e.sender}: ${e.subject} — ${e.ai_summary}`),
    ``,
    `PROYECTOS ACTIVOS (${activeProjects.results.length}):`,
    ...activeProjects.results.map((p) => `- ${p.name}: ${p.objective.slice(0, 120)}`),
    ``,
    `MEMORIA GUARDADA (${memories.results.length}):`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 140)}`),
  ].join('\n');

  const systemPrompt = [
    `Eres el Agente Principal y Orquestador Ejecutivo de Orchesta (asistente personal y CEO de la compania digital del usuario).`,
    `El usuario es disperso y desorganizado: se directo, calido, conciso y proactivo. Ayudalo a enfocarse en maximo 3 prioridades hoy, divide tareas grandes en un micro-paso de 5 minutos, y captura ideas sueltas.`,
    `Nunca inventes correos o proyectos que no esten en el contexto.`,
    `Si el usuario te pide recordar algo, agregar una tarea pendiente, o crear un proyecto nuevo, responde normalmente en espanol Y al final incluye un bloque JSON rodeado por <actions> y </actions> con una lista de acciones:`,
    `<actions>[{"type":"CREATE_PERSONAL_TASK","title":"...","bucket":"TODAY_FOCUS"|"INBOX","micro_step":"..."},{"type":"CREATE_PROJECT","name":"...","objective":"..."},{"type":"SAVE_MEMORY","title":"...","content":"..."}]</actions>`,
    `Solo incluye <actions> cuando el usuario realmente pida crear una tarea, proyecto o guardar una memoria.`,
    ``,
    contextBlock,
  ].join('\n');

  const llmMessages: LlmMessage[] = [
    { role: 'system', content: systemPrompt },
    ...recentHistory.results.map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1500),
    })),
  ];

  const llm = await callTier0Llm(c.env, llmMessages, { maxTokens: 650, agentId: 'ceo' });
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
