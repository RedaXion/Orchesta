import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';
import {
  callModel,
  DEFAULT_MODEL_KEY,
  extractJsonObject,
  getModelOption,
  isModelAvailable,
  MODEL_OPTIONS,
} from '../lib/models';
import {
  detectFallbackActions,
  executeHarmonActions,
  type FinanceCtx,
  type HarmonAction,
  type TaskCtx,
} from '../engine/harmon-actions';

export const chatRouter = new Hono<{ Bindings: Env }>();

const SendChatSchema = z.object({
  message: z.string().max(6000).optional().default(''),
  modelKey: z.string().optional(),
  attachmentIds: z.array(z.string()).max(3).optional().default([]),
});

const HARMON_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'COMPLETE_TASK',
              'MOVE_TASK_TO_FOCUS',
              'CREATE_TASK',
              'PAY_DEBT',
              'RECORD_FINANCE',
              'UPDATE_FINANCE_AMOUNT',
              'CREATE_PROJECT',
              'SAVE_MEMORY',
            ],
          },
          id: { type: 'string' },
          title: { type: 'string' },
          bucket: { type: 'string', enum: ['TODAY_FOCUS', 'INBOX'] },
          micro_step: { type: 'string' },
          amount_clp: { type: 'number' },
          entry_type: { type: 'string', enum: ['INCOME', 'EXPENSE', 'DEBT'] },
          counterparty: { type: 'string' },
          recurrence: { type: 'string', enum: ['ONCE', 'WEEKLY', 'MONTHLY'] },
          name: { type: 'string' },
          objective: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['type'],
      },
    },
  },
  required: ['reply', 'actions'],
};

chatRouter.get('/models', (c) => {
  const models = MODEL_OPTIONS.map((m) => ({
    key: m.key,
    label: m.label,
    provider: m.provider,
    tier: m.tier,
    speed: m.speed,
    description: m.description,
    available: isModelAvailable(c.env, m),
  }));
  return c.json({ defaultModelKey: DEFAULT_MODEL_KEY, models });
});

chatRouter.get('/', async (c) => {
  const [visibleRes, archivedCountRes, memoriesRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM (SELECT * FROM chat_messages WHERE archived = 0 ORDER BY created_at DESC LIMIT 40) ORDER BY created_at ASC`
    ).all(),
    c.env.DB.prepare(`SELECT COUNT(*) AS count FROM chat_messages WHERE archived = 1`).first<{
      count: number;
    }>(),
    c.env.DB.prepare(
      `SELECT id, scope, title, content, tags, updated_at FROM knowledge_items ORDER BY updated_at DESC LIMIT 15`
    ).all(),
  ]);

  return c.json({
    messages: visibleRes.results,
    archived_count: archivedCountRes?.count ?? 0,
    memories: memoriesRes.results,
  });
});

chatRouter.get('/history', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM chat_messages WHERE archived = 1 ORDER BY created_at DESC LIMIT 100`
  ).all();
  return c.json({ messages: results });
});

/**
 * Clears the visible chat screen WITHOUT deleting history (marks archived = 1).
 */
chatRouter.post('/archive', async (c) => {
  const res = await c.env.DB.prepare(`UPDATE chat_messages SET archived = 1 WHERE archived = 0`).run();
  return c.json({ archived: true, count: res.meta.changes ?? 0 });
});

/**
 * Real server-side document upload (PDF, DOCX, TXT, MD, CSV, JSON) using Cloudflare Workers AI `toMarkdown`.
 * Stores extracted text immediately in D1 `knowledge_items` so Harmon actually reads and remembers it!
 */
chatRouter.post('/upload', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const rawField = form?.get('file') as unknown;
  if (!rawField || typeof rawField === 'string') {
    return c.json({ error: 'Se requiere un archivo en el campo "file".' }, 400);
  }
  const file = rawField as File;

  const name = file.name || 'documento.txt';
  const mimeType = file.type || 'application/octet-stream';
  let extractedText = '';

  const isPlainText =
    mimeType.startsWith('text/') || /\.(txt|md|csv|json|ts|tsx|js|html|css)$/i.test(name);

  if (isPlainText) {
    extractedText = (await file.text()).trim();
  } else {
    // Use Cloudflare Workers AI native toMarkdown() for PDFs, DOCX, XLSX, etc.
    try {
      const ai = c.env.AI as unknown as {
        toMarkdown?: (
          docs: Array<{ name: string; blob: Blob }>
        ) => Promise<Array<{ data?: string; error?: string }>>;
      };
      if (typeof ai.toMarkdown === 'function') {
        const converted = await ai.toMarkdown([{ name, blob: file }]);
        const md = converted?.[0]?.data?.trim() ?? '';
        if (md.length > 0) extractedText = md;
      }
    } catch (err) {
      console.error('toMarkdown failed:', err);
    }

    if (!extractedText) {
      const raw = await file.text().catch(() => '');
      const clean = raw
        .replace(/[^\x20-\x7E\u00C0-\u024F\n\r\t]/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      extractedText =
        clean.length > 100
          ? clean
          : `Archivo "${name}" (${Math.round(file.size / 1024)} KB) recibido, pero es un archivo escaneado o binario sin capa de texto.`;
    }
  }

  const now = nowIso();
  const knwId = newId('knw');
  const storedContent = extractedText.slice(0, 30000);

  await c.env.DB.prepare(
    `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
     VALUES (?, 'ORGANIZATIONAL', ?, ?, 'attachment,upload', ?, ?)`
  )
    .bind(knwId, `Documento: ${name}`.slice(0, 120), storedContent, now, now)
    .run();

  return c.json(
    {
      id: knwId,
      name,
      mimeType,
      charCount: storedContent.length,
      preview: storedContent.slice(0, 260),
    },
    201
  );
});

/**
 * Server-side voice transcription using Cloudflare Workers AI Whisper ($0 free tier).
 * Works on every browser & embedded webview without relying on Google Web Speech servers!
 */
chatRouter.post('/transcribe', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const rawAudio = form?.get('audio') as unknown;
  if (!rawAudio || typeof rawAudio === 'string') {
    return c.json({ error: 'Se requiere un audio en el campo "audio".' }, 400);
  }
  const audio = rawAudio as File;

  const bytes = new Uint8Array(await audio.arrayBuffer());
  if (bytes.byteLength === 0) {
    return c.json({ error: 'Audio vacío.' }, 400);
  }

  const ai = c.env.AI as unknown as {
    run: (model: string, input: Record<string, unknown>) => Promise<{ text?: string }>;
  };

  let text = '';
  let lastErr: Error | null = null;

  // Try whisper-large-v3-turbo (base64) first, fallback to @cf/openai/whisper (uint8 array)
  try {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const base64 = btoa(binary);
    const res = await ai.run('@cf/openai/whisper-large-v3-turbo', {
      audio: base64,
      language: 'es',
    });
    text = (res?.text ?? '').trim();
  } catch (err) {
    lastErr = err as Error;
    try {
      const res = await ai.run('@cf/openai/whisper', {
        audio: [...bytes],
      });
      text = (res?.text ?? '').trim();
    } catch (err2) {
      lastErr = err2 as Error;
    }
  }

  if (!text && lastErr) {
    return c.json({ error: `No se pudo transcribir el audio: ${lastErr.message}` }, 500);
  }

  return c.json({ text });
});

chatRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = SendChatSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid chat payload' }, 400);
  }

  const userText = parsed.data.message.trim();
  const attachmentIds = parsed.data.attachmentIds;
  if (!userText && attachmentIds.length === 0) {
    return c.json({ error: 'Escribe un mensaje o adjunta un archivo.' }, 400);
  }

  const selectedModel = getModelOption(parsed.data.modelKey ?? DEFAULT_MODEL_KEY);
  if (!isModelAvailable(c.env, selectedModel)) {
    return c.json(
      { error: `El modelo "${selectedModel.label}" requiere configurar su API key (${selectedModel.secret}) en Cloudflare Secrets.` },
      400
    );
  }

  const now = nowIso();
  const userMsgId = newId('msg');

  // Load any freshly attached documents from knowledge_items
  const attachedDocs: Array<{ id: string; title: string; content: string }> = [];
  for (const attId of attachmentIds) {
    const doc = await c.env.DB.prepare(`SELECT id, title, content FROM knowledge_items WHERE id = ?`)
      .bind(attId)
      .first<{ id: string; title: string; content: string }>();
    if (doc) attachedDocs.push(doc);
  }

  const storedUserContent = userText || `Analiza los documentos adjuntos: ${attachedDocs.map((d) => d.title).join(', ')}`;
  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, attachments_json, archived, created_at) VALUES (?, 'user', ?, ?, 0, ?)`
  )
    .bind(
      userMsgId,
      storedUserContent,
      JSON.stringify(attachedDocs.map((d) => ({ id: d.id, title: d.title }))),
      now
    )
    .run();

  const [recentHistory, focusTasks, urgentEmails, activeProjects, memories, finances] = await Promise.all([
    c.env.DB.prepare(
      `SELECT role, content FROM (SELECT role, content, created_at FROM chat_messages WHERE archived = 0 ORDER BY created_at DESC LIMIT 8) ORDER BY created_at ASC`
    ).all<{ role: 'user' | 'assistant'; content: string }>(),
    c.env.DB.prepare(
      `SELECT id, title, bucket FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 12`
    ).all<TaskCtx>(),
    c.env.DB.prepare(
      `SELECT provider, sender, subject, urgency FROM emails WHERE is_read = 0 ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 4`
    ).all<{ provider: string; sender: string; subject: string; urgency: string }>(),
    c.env.DB.prepare(
      `SELECT id, name FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string }>(),
    c.env.DB.prepare(
      `SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 8`
    ).all<{ title: string; content: string }>(),
    c.env.DB.prepare(
      `SELECT id, entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 12`
    ).all<FinanceCtx>(),
  ]);

  const contextBlock = [
    `=== ESTADO ACTUAL EN BASE DE DATOS DE ORQUESTA ===`,
    `TAREAS ABIERTAS (${focusTasks.results.length}):`,
    ...focusTasks.results.map((t) => `- id="${t.id}" | bucket="${t.bucket}" | titulo="${t.title}"`),
    `FINANZAS ACTIVAS CLP (${finances.results.length}):`,
    ...finances.results.map(
      (f) =>
        `- id="${f.id}" | tipo="${f.entry_type}" | titulo="${f.title}" | contraparte="${f.counterparty}" | monto=${f.amount_clp} CLP | recurrencia="${f.recurrence}"`
    ),
    `CORREOS NO LEIDOS (${urgentEmails.results.length}):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}/${e.urgency}] ${e.sender}: ${e.subject}`),
    `PROYECTOS ACTIVOS:`,
    ...activeProjects.results.map((p) => `- id="${p.id}" | nombre="${p.name}"`),
    `MEMORIA GUARDADA:`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`),
    ...(attachedDocs.length > 0
      ? [
          `\nDOCUMENTOS RECIEN ADJUNTOS (YA GUARDADOS EN TU MEMORIA PERMANENTE — NO NECESITAS EMITIR SAVE_MEMORY PARA ELLOS):`,
          ...attachedDocs.map((d) => `--- ${d.title} ---\n${d.content.slice(0, 4500)}`),
        ]
      : []),
  ].join('\n');

  const systemPrompt = [
    `Tu nombre es Harmon. Eres el Agente Principal y Orquestador de Orquesta, el exocerebro personal de Christopher Rodriguez Valdenegro.`,
    `Responde SIEMPRE en español claro, cálido, directo y conciso (2 a 3 párrafos cortos).`,
    `IMPORTANTE: Tienes poder real sobre la base de datos de Orquesta. Los archivos adjuntos YA fueron guardados automáticamente en tu memoria permanente (nunca digas que no puedes guardar archivos ni emitas SAVE_MEMORY para archivos adjuntos).`,
    `Responde SIEMPRE en formato JSON estricto con exactamente dos campos: {"reply": "tu respuesta en español limpio, SIN bloques técnicos ni JSON adentro", "actions": [...]}.`,
    `Reglas de "actions":`,
    `- Si Christopher dice que ya completó/revisó/hizo/envió una tarea abierta: emite {"type":"COMPLETE_TASK","id":"<id exacto>","title":"<titulo>"}.`,
    `- Si Christopher dice que pagó o abonó una deuda: emite {"type":"PAY_DEBT","id":"<id exacto>","counterparty":"<nombre>","amount_clp":<numero>}.`,
    `- Si pide agregar una tarea nueva: emite {"type":"CREATE_TASK","title":"...","bucket":"TODAY_FOCUS"|"INBOX","micro_step":"..."}.`,
    `- Si pide subir una tarea existente a Foco de Hoy: emite {"type":"MOVE_TASK_TO_FOCUS","id":"<id exacto>"}.`,
    `- Si pide registrar un gasto/ingreso/deuda nueva: emite {"type":"RECORD_FINANCE","entry_type":"EXPENSE"|"INCOME"|"DEBT","title":"...","counterparty":"...","amount_clp":<numero>,"recurrence":"ONCE"|"WEEKLY"|"MONTHLY"}.`,
    `- Si pide crear un proyecto: emite {"type":"CREATE_PROJECT","name":"...","objective":"..."}.`,
    `- Si no hay cambios que hacer en la base de datos, devuelve "actions": [].`,
    ``,
    contextBlock,
  ].join('\n');

  const llmMessages = [
    { role: 'system' as const, content: systemPrompt },
    ...recentHistory.results.map((m) => ({
      role: m.role,
      content: m.content.slice(0, 1200),
    })),
  ];

  const { text: rawOutput, durationMs } = await callModel(c.env, selectedModel, llmMessages, {
    maxTokens: 550,
    jsonSchema: HARMON_RESPONSE_SCHEMA,
    agentId: 'ceo',
  });

  // Parse structured JSON response cleanly — NEVER leak raw JSON or "(actions)" to the user
  let replyText = '';
  let llmActions: HarmonAction[] = [];

  const parsedJson = extractJsonObject(rawOutput);
  if (parsedJson && typeof parsedJson.reply === 'string') {
    replyText = parsedJson.reply.trim();
    if (Array.isArray(parsedJson.actions)) {
      llmActions = parsedJson.actions as HarmonAction[];
    }
  } else {
    // Strip any accidental (actions) or <actions> text if a model ignored json_schema
    replyText = rawOutput
      .replace(/<actions>[\s\S]*?<\/actions>/gi, '')
      .replace(/\(actions\)[\s\S]*$/gi, '')
      .trim();
  }

  // Combine LLM actions + deterministic safety net so tasks & debts ALWAYS update reliably
  const fallbackActions = detectFallbackActions(storedUserContent, focusTasks.results, finances.results);
  const combinedActions = [...llmActions, ...fallbackActions];

  const executedActions = await executeHarmonActions(
    c.env.DB,
    combinedActions,
    {
      tasks: focusTasks.results,
      finances: finances.results,
      userMessage: storedUserContent,
    },
    now
  );

  const assistantMsgId = newId('msg');
  const replyNow = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, actions_json, model, archived, created_at) VALUES (?, 'assistant', ?, ?, ?, 0, ?)`
  )
    .bind(
      assistantMsgId,
      replyText || 'Listo, Christopher. Actualicé tu información en Orquesta.',
      JSON.stringify(executedActions),
      `${selectedModel.provider}/${selectedModel.model}`,
      replyNow
    )
    .run();

  if (executedActions.length > 0) {
    await recordAudit(c.env.DB, {
      actorType: 'AGENT',
      actorId: 'ceo',
      action: 'HARMON_ACTIONS_EXECUTED',
      resourceType: 'chat',
      resourceId: assistantMsgId,
      metadata: { count: executedActions.length, actions: executedActions },
    });
  }

  return c.json({
    id: assistantMsgId,
    role: 'assistant',
    content: replyText || 'Listo, Christopher. Actualicé tu información en Orquesta.',
    actions: executedActions,
    model: selectedModel.label,
    modelKey: selectedModel.key,
    durationMs,
    created_at: replyNow,
  });
});

chatRouter.delete('/', async (c) => {
  await c.env.DB.prepare(`UPDATE chat_messages SET archived = 1 WHERE archived = 0`).run();
  return c.json({ archived: true });
});
