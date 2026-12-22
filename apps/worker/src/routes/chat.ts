import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { callTier0Llm, type LlmMessage } from '../lib/llm';
import { recordAudit } from '../lib/audit';

export const chatRouter = new Hono<{ Bindings: Env }>();

const AttachmentSchema = z.object({
  name: z.string().min(1).max(200),
  mimeType: z.string().max(120).optional().default('text/plain'),
  textContent: z.string().max(50000).optional().default(''),
});

const SendChatSchema = z.object({
  message: z.string().max(6000).optional().default(''),
  attachments: z.array(AttachmentSchema).max(3).optional().default([]),
});

interface ExecutedAction {
  type:
    | 'CREATE_PERSONAL_TASK'
    | 'COMPLETE_PERSONAL_TASK'
    | 'CREATE_PROJECT'
    | 'SAVE_MEMORY'
    | 'RECORD_FINANCE'
    | 'PAY_DEBT';
  label: string;
  resourceId: string;
}

chatRouter.get('/', async (c) => {
  const { results: messages } = await c.env.DB.prepare(
    `SELECT * FROM (SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 40) ORDER BY created_at ASC`
  ).all();

  const { results: memories } = await c.env.DB.prepare(
    `SELECT id, scope, title, content, updated_at FROM knowledge_items ORDER BY updated_at DESC LIMIT 12`
  ).all();

  return c.json({ messages, memories });
});

chatRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = SendChatSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid chat payload' }, 400);
  }

  const userText = parsed.data.message.trim();
  const attachments = parsed.data.attachments;
  if (!userText && attachments.length === 0) {
    return c.json({ error: 'Message or attachment is required' }, 400);
  }

  const now = nowIso();
  const userMsgId = newId('msg');
  const executedActions: ExecutedAction[] = [];

  // Persist any uploaded text attachments into organizational memory (knowledge_items)
  const attachmentSnippets: string[] = [];
  for (const att of attachments) {
    const cleanText = att.textContent.trim();
    if (cleanText) {
      const knwId = newId('knw');
      await c.env.DB.prepare(
        `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
         VALUES (?, 'ORGANIZATIONAL', ?, ?, 'attachment,upload', ?, ?)`
      )
        .bind(knwId, `Archivo adjunto: ${att.name}`.slice(0, 120), cleanText.slice(0, 12000), now, now)
        .run();
      executedActions.push({
        type: 'SAVE_MEMORY',
        label: `Archivo guardado en memoria: ${att.name}`,
        resourceId: knwId,
      });
      attachmentSnippets.push(`[Archivo adjunto "${att.name}"]:\n${cleanText.slice(0, 3500)}`);
    } else {
      attachmentSnippets.push(`[Archivo adjunto "${att.name}" (${att.mimeType}) — sin texto extraíble]`);
    }
  }

  const storedUserContent = [
    userText,
    attachments.length > 0 ? `📎 Adjuntos: ${attachments.map((a) => a.name).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, created_at) VALUES (?, 'user', ?, ?)`
  )
    .bind(userMsgId, storedUserContent, now)
    .run();

  // Gather compact situational context WITH IDs so the agent can update/complete exact records
  const [recentHistory, focusTasks, urgentEmails, activeProjects, memories, finances] = await Promise.all([
    c.env.DB.prepare(
      `SELECT role, content FROM (SELECT role, content, created_at FROM chat_messages ORDER BY created_at DESC LIMIT 8) ORDER BY created_at ASC`
    ).all<{ role: 'user' | 'assistant'; content: string }>(),
    c.env.DB.prepare(
      `SELECT id, title, bucket, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 10`
    ).all<{ id: string; title: string; bucket: string; micro_step: string }>(),
    c.env.DB.prepare(
      `SELECT provider, sender, subject, urgency FROM emails WHERE is_read = 0 ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 4`
    ).all<{ provider: string; sender: string; subject: string; urgency: string }>(),
    c.env.DB.prepare(
      `SELECT id, name FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string }>(),
    c.env.DB.prepare(
      `SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 6`
    ).all<{ title: string; content: string }>(),
    c.env.DB.prepare(
      `SELECT id, entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 12`
    ).all<{ id: string; entry_type: string; title: string; counterparty: string; amount_clp: number; recurrence: string }>(),
  ]);

  const contextBlock = [
    `=== CONTEXTO DE CHRISTOPHER (ORQUESTA) ===`,
    `TAREAS ABIERTAS (usa el id exacto para completarlas):`,
    ...focusTasks.results.map((t) => `- [id=${t.id}] [${t.bucket}] ${t.title}`),
    `FINANZAS ACTIVAS EN CLP (usa el id exacto para abonar o pagar deudas):`,
    ...finances.results.map(
      (f) => `- [id=${f.id}] [${f.entry_type}/${f.recurrence}] ${f.title} (${f.counterparty}): $${f.amount_clp.toLocaleString('es-CL')} CLP`
    ),
    `CORREOS NO LEIDOS (${urgentEmails.results.length}):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}/${e.urgency}] ${e.sender}: ${e.subject}`),
    `PROYECTOS ACTIVOS:`,
    ...activeProjects.results.map((p) => `- [id=${p.id}] ${p.name}`),
    `MEMORIA GUARDADA:`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`),
    ...(attachmentSnippets.length > 0 ? [`\nCONTENIDO DE ARCHIVOS RECIEN ADJUNTOS:\n${attachmentSnippets.join('\n\n')}`] : []),
  ].join('\n');

  const systemPrompt = [
    `Eres el Agente Principal de Orquesta, asistente personal de Christopher Rodriguez Valdenegro.`,
    `Llamalo Christopher. Responde en espanol claro, calido y conciso (2-3 parrafos cortos).`,
    `TIENES BRAZOS REALES EN LA BASE DE DATOS. Cuando Christopher te diga que ya completo una tarea, que pago o abono parte de una deuda, o que quiere agregar una tarea/gasto/ingreso/proyecto/memoria, DEBES emitir el bloque <actions>[...]</actions> al final de tu respuesta.`,
    `Acciones disponibles (JSON valido estricto dentro de <actions>...</actions>):`,
    `1. Completar tarea existente: {"type":"COMPLETE_PERSONAL_TASK","id":"ptk_...","title":"texto aproximado"}`,
    `2. Abonar o pagar deuda existente: {"type":"PAY_DEBT","id":"fin_...","query":"IFDP MA","amount_paid_clp":10000}`,
    `3. Crear tarea nueva: {"type":"CREATE_PERSONAL_TASK","title":"...","bucket":"TODAY_FOCUS"|"INBOX","micro_step":"..."}`,
    `4. Registrar ingreso/gasto/deuda nueva: {"type":"RECORD_FINANCE","entry_type":"INCOME"|"EXPENSE"|"DEBT","title":"...","counterparty":"...","amount_clp":10000,"recurrence":"ONCE"|"WEEKLY"|"MONTHLY"}`,
    `5. Crear proyecto: {"type":"CREATE_PROJECT","name":"...","objective":"..."}`,
    `6. Guardar memoria: {"type":"SAVE_MEMORY","title":"...","content":"..."}`,
    `REGLA CRITICA: Si Christopher dice "ya hice X" o "pague Y de la deuda Z", NUNCA solo digas "listo" — SIEMPRE incluye el bloque <actions> para que el sistema actualice la base de datos de verdad.`,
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

  const llm = await callTier0Llm(c.env, llmMessages, { maxTokens: 500, agentId: 'ceo', speed: 'fast' });
  let replyText = llm.text;

  const actionMatch = replyText.match(/<actions>([\s\S]*?)<\/actions>/);
  if (actionMatch) {
    replyText = replyText.replace(/<actions>[\s\S]*?<\/actions>/, '').trim();
    try {
      const parsedActions = JSON.parse(actionMatch[1]) as Array<Record<string, unknown>>;
      if (Array.isArray(parsedActions)) {
        for (const act of parsedActions.slice(0, 6)) {
          const type = String(act.type ?? '');

          if (type === 'COMPLETE_PERSONAL_TASK') {
            const targetId = typeof act.id === 'string' ? act.id : '';
            const targetTitle = typeof act.title === 'string' ? act.title.toLowerCase() : '';
            let matched = focusTasks.results.find((t) => t.id === targetId);
            if (!matched && targetTitle) {
              matched = focusTasks.results.find(
                (t) =>
                  t.title.toLowerCase().includes(targetTitle) ||
                  targetTitle.includes(t.title.toLowerCase())
              );
            }
            if (matched) {
              await c.env.DB.prepare(
                `UPDATE personal_tasks SET status = 'DONE', bucket = 'DONE', completed_at = ?, updated_at = ? WHERE id = ?`
              )
                .bind(now, now, matched.id)
                .run();
              executedActions.push({
                type: 'COMPLETE_PERSONAL_TASK',
                label: `Tarea completada: ${matched.title}`,
                resourceId: matched.id,
              });
            }
          } else if (type === 'PAY_DEBT') {
            const targetId = typeof act.id === 'string' ? act.id : '';
            const query = String(act.query ?? act.title ?? act.counterparty ?? '').toLowerCase();
            const paidAmount = Math.round(Number(act.amount_paid_clp ?? 0));
            const activeDebts = finances.results.filter((f) => f.entry_type === 'DEBT');
            let debt = activeDebts.find((d) => d.id === targetId);
            if (!debt && query) {
              debt = activeDebts.find(
                (d) =>
                  d.title.toLowerCase().includes(query) ||
                  d.counterparty.toLowerCase().includes(query)
              );
            }
            if (debt && paidAmount > 0) {
              const remaining = debt.amount_clp - paidAmount;
              if (remaining <= 0) {
                await c.env.DB.prepare(
                  `UPDATE personal_finances SET status = 'PAID', amount_clp = 0, notes = notes || ' | Pagada totalmente', updated_at = ? WHERE id = ?`
                )
                  .bind(now, debt.id)
                  .run();
                executedActions.push({
                  type: 'PAY_DEBT',
                  label: `Deuda saldada: ${debt.title}`,
                  resourceId: debt.id,
                });
              } else {
                await c.env.DB.prepare(
                  `UPDATE personal_finances SET amount_clp = ?, notes = notes || ?, updated_at = ? WHERE id = ?`
                )
                  .bind(remaining, ` | Abono $${paidAmount.toLocaleString('es-CL')} CLP`, now, debt.id)
                  .run();
                executedActions.push({
                  type: 'PAY_DEBT',
                  label: `Abono $${paidAmount.toLocaleString('es-CL')} a ${debt.counterparty || debt.title} (resta $${remaining.toLocaleString('es-CL')} CLP)`,
                  resourceId: debt.id,
                });
              }
            }
          } else if (type === 'CREATE_PERSONAL_TASK' && typeof act.title === 'string' && act.title) {
            const id = newId('ptk');
            const bucket = act.bucket === 'TODAY_FOCUS' ? 'TODAY_FOCUS' : 'INBOX';
            await c.env.DB.prepare(
              `INSERT INTO personal_tasks (id, title, micro_step, bucket, priority, source, status, created_at, updated_at)
               VALUES (?, ?, ?, ?, 7, 'CHAT', 'OPEN', ?, ?)`
            )
              .bind(id, act.title.slice(0, 180), String(act.micro_step ?? '').slice(0, 240), bucket, now, now)
              .run();
            executedActions.push({
              type: 'CREATE_PERSONAL_TASK',
              label: `Tarea creada: ${act.title}`,
              resourceId: id,
            });
          } else if (type === 'RECORD_FINANCE' && typeof act.title === 'string' && Number(act.amount_clp) > 0) {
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
              .bind(
                id,
                entryType,
                act.title.slice(0, 140),
                String(act.counterparty ?? '').slice(0, 100),
                amount,
                recurrence,
                now,
                now
              )
              .run();
            executedActions.push({
              type: 'RECORD_FINANCE',
              label: `${entryType}: ${act.title} ($${amount.toLocaleString('es-CL')} CLP)`,
              resourceId: id,
            });
          } else if (type === 'CREATE_PROJECT' && typeof act.name === 'string' && act.name) {
            const id = newId('prj');
            await c.env.DB.prepare(
              `INSERT INTO projects (id, name, objective, status, priority, owner_agent_id, created_at, updated_at)
               VALUES (?, ?, ?, 'ACTIVE', 7, 'ceo', ?, ?)`
            )
              .bind(id, act.name.slice(0, 120), String(act.objective ?? act.name).slice(0, 2000), now, now)
              .run();
            executedActions.push({
              type: 'CREATE_PROJECT',
              label: `Proyecto creado: ${act.name}`,
              resourceId: id,
            });
          } else if (type === 'SAVE_MEMORY' && typeof act.title === 'string' && typeof act.content === 'string') {
            const id = newId('knw');
            await c.env.DB.prepare(
              `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
               VALUES (?, 'ORGANIZATIONAL', ?, ?, 'chat,memory', ?, ?)`
            )
              .bind(id, act.title.slice(0, 120), act.content.slice(0, 1500), now, now)
              .run();
            executedActions.push({
              type: 'SAVE_MEMORY',
              label: `Memoria guardada: ${act.title}`,
              resourceId: id,
            });
          }
        }
      }
    } catch {
      // Ignore malformed JSON gracefully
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
