import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';
import {
  getDefaultModelKey,
  getModelOption,
  isModelAvailable,
  MODEL_OPTIONS,
  runHarmonWithTools,
} from '../lib/models';
import {
  detectFallbackActions,
  executeSingleTool,
  type FinanceCtx,
  type TaskCtx,
} from '../engine/harmon-actions';
import { synthesizeProVoice, transcribeAudio } from '../lib/voice';

export const chatRouter = new Hono<{ Bindings: Env }>();

const SendChatSchema = z.object({
  message: z.string().max(6000).optional().default(''),
  modelKey: z.string().optional(),
  attachmentIds: z.array(z.string()).max(3).optional().default([]),
  currentSection: z.string().max(80).optional(),
});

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
  return c.json({ defaultModelKey: getDefaultModelKey(c.env), models });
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

chatRouter.post('/archive', async (c) => {
  const res = await c.env.DB.prepare(`UPDATE chat_messages SET archived = 1 WHERE archived = 0`).run();
  return c.json({ archived: true, count: res.meta.changes ?? 0 });
});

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
          : `Archivo "${name}" (${Math.round(file.size / 1024)} KB) recibido sin capa de texto extraíble.`;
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

chatRouter.post('/transcribe', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const rawAudio = form?.get('audio') as unknown;
  if (!rawAudio || typeof rawAudio === 'string') {
    return c.json({ error: 'Se requiere un audio en el campo "audio".' }, 400);
  }
  const audio = rawAudio as File;
  const bytes = new Uint8Array(await audio.arrayBuffer());
  if (bytes.byteLength === 0) return c.json({ error: 'Audio vacío.' }, 400);

  try {
    const text = await transcribeAudio(c.env, bytes, audio.type || 'audio/mp4');
    return c.json({ text });
  } catch (err) {
    return c.json({ error: `No se pudo transcribir el audio: ${(err as Error).message}` }, 500);
  }
});

chatRouter.post('/tts', async (c) => {
  const body = await c.req.json<{ text?: string; speaker?: string }>().catch(() => null);
  const text = (body?.text ?? '').trim();
  if (!text) return c.json({ error: 'Se requiere "text".' }, 400);

  try {
    const { bytes, contentType } = await synthesizeProVoice(
      c.env,
      text,
      'mp3',
      body?.speaker || 'javier'
    );
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return c.json({ error: `Error sintetizando voz: ${(err as Error).message}` }, 500);
  }
});

chatRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = SendChatSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid chat payload' }, 400);

  const userText = parsed.data.message.trim();
  const attachmentIds = parsed.data.attachmentIds;
  if (!userText && attachmentIds.length === 0) {
    return c.json({ error: 'Escribe un mensaje o adjunta un archivo.' }, 400);
  }

  const selectedModel = getModelOption(c.env, parsed.data.modelKey);
  const now = nowIso();
  const userMsgId = newId('msg');

  const attachedDocs: Array<{ id: string; title: string; content: string }> = [];
  for (const attId of attachmentIds) {
    const doc = await c.env.DB.prepare(`SELECT id, title, content FROM knowledge_items WHERE id = ?`)
      .bind(attId)
      .first<{ id: string; title: string; content: string }>();
    if (doc) attachedDocs.push(doc);
  }

  const storedUserContent =
    userText || `Analiza los documentos adjuntos: ${attachedDocs.map((d) => d.title).join(', ')}`;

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
      `SELECT id, title, bucket FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 15`
    ).all<TaskCtx>(),
    c.env.DB.prepare(
      `SELECT provider, sender, subject, ai_summary, urgency FROM emails WHERE is_read = 0 ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 6`
    ).all<{ provider: string; sender: string; subject: string; ai_summary: string; urgency: string }>(),
    c.env.DB.prepare(
      `SELECT id, name FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string }>(),
    c.env.DB.prepare(
      `SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 8`
    ).all<{ title: string; content: string }>(),
    c.env.DB.prepare(
      `SELECT id, entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 15`
    ).all<FinanceCtx>(),
  ]);

  const contextBlock = [
    `=== ESTADO REAL EN LA BASE DE DATOS DE ORQUESTA (Cloudflare D1) ===`,
    `TAREAS ABIERTAS:`,
    ...focusTasks.results.map((t) => `- id="${t.id}" | bucket="${t.bucket}" | titulo="${t.title}"`),
    `FINANZAS ACTIVAS (CLP):`,
    ...finances.results.map(
      (f) =>
        `- id="${f.id}" | tipo="${f.entry_type}" | titulo="${f.title}" | contraparte="${f.counterparty}" | monto=${f.amount_clp} CLP | recurrencia="${f.recurrence}"`
    ),
    `CORREOS NO LEIDOS (resumen corto):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}/${e.urgency}] ${e.ai_summary || e.subject}`),
    `PROYECTOS ACTIVOS:`,
    ...activeProjects.results.map((p) => `- id="${p.id}" | nombre="${p.name}"`),
    `MEMORIA GUARDADA:`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 220)}`),
    ...(attachedDocs.length > 0
      ? [
          `\nDOCUMENTOS RECIEN ADJUNTOS (YA GUARDADOS EN D1):`,
          ...attachedDocs.map((d) => `--- ${d.title} ---\n${d.content.slice(0, 4500)}`),
        ]
      : []),
  ].join('\n');

  const systemPrompt = [
    `Tu nombre es Harmon. Eres el Agente Principal de Orquesta, asistente personal de Christopher Rodriguez Valdenegro.`,
    `CAPACIDAD DE VOZ REAL: SÍ tienes voz propia profesional (Deepgram Aura-2). NUNCA digas que no puedes hablar ni que eres solo texto.`,
    `Responde siempre en español claro, cálido y conciso. Al resumir correos, usa 1 sola frase corta y directa por correo (ej: "Danitza te transfirió $2.200 en BancoEstado").`,
    ...(parsed.data.currentSection?.includes('Llamada')
      ? [`MODO LLAMADA EN VIVO: Estás en una llamada telefónica real con Christopher. Responde en MÁXIMO 2 frases cortas, cálidas y naturales (sin listas, sin asteriscos, sin relleno) para que la conversación sea fluida.`]
      : parsed.data.currentSection
      ? [`SECCIÓN ACTUAL DEL USUARIO EN LA APP: "${parsed.data.currentSection}". Prioriza las herramientas relevantes a esta sección si el pedido es contextual (ej: en /projects crea proyectos con su flujo n8n, en /finances modifica finanzas CLP, en /tasks crea/completa tareas, en /inbox busca/archiva correos, en /library genera PDF/PPT).`]
      : []),
    `REGLA DE ORO: NUNCA digas "ya lo agregué", "ya lo marqué" o "ya actualicé la deuda" SIN haber llamado antes a la herramienta correspondiente (create_task, complete_task, pay_debt, record_finance, update_finance, search_emails, manage_email, create_email_draft, generate_pdf_report, generate_presentation, create_project, save_memory).`,
    `Usa SIEMPRE las herramientas reales provistas para modificar la base de datos de Orquesta. Usa los IDs exactos del contexto cuando existan.`,
    ``,
    contextBlock,
  ].join('\n');

  const ctx = { tasks: [...focusTasks.results], finances: [...finances.results] };
  const { reply: rawReply, executed, durationMs } = await runHarmonWithTools(
    c.env,
    selectedModel,
    systemPrompt,
    recentHistory.results.map((m) => ({ role: m.role, content: m.content.slice(0, 1200) })),
    ctx,
    now
  );

  // Safety net if a free model skipped calling a tool on obvious complete/pay commands
  if (executed.length === 0) {
    const fallbacks = detectFallbackActions(storedUserContent, ctx.tasks, ctx.finances);
    for (const fb of fallbacks) {
      const { executed: ex } = await executeSingleTool(c.env, fb, ctx, now);
      if (ex) executed.push(ex);
    }
  }

  const replyText = (rawReply || 'Listo, Christopher. Cambios aplicados en Orquesta.')
    .replace(/<actions>[\s\S]*?<\/actions>/gi, '')
    .replace(/\(actions\)[\s\S]*$/gi, '')
    .trim();

  const assistantMsgId = newId('msg');
  const replyNow = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, actions_json, model, archived, created_at) VALUES (?, 'assistant', ?, ?, ?, 0, ?)`
  )
    .bind(
      assistantMsgId,
      replyText,
      JSON.stringify(executed),
      `${selectedModel.provider}/${selectedModel.model}`,
      replyNow
    )
    .run();

  if (executed.length > 0) {
    await recordAudit(c.env.DB, {
      actorType: 'AGENT',
      actorId: 'ceo',
      action: 'HARMON_TOOLS_EXECUTED',
      resourceType: 'chat',
      resourceId: assistantMsgId,
      metadata: { count: executed.length, actions: executed },
    });
  }

  return c.json({
    id: assistantMsgId,
    role: 'assistant',
    content: replyText,
    actions: executed,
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
