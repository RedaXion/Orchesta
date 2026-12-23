import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { callTier0Llm } from '../lib/llm';

export const inboxRouter = new Hono<{ Bindings: Env }>();

const IngestEmailSchema = z.object({
  provider: z.enum(['GMAIL', 'OUTLOOK']),
  account_email: z.string().optional().default(''),
  external_id: z.string().min(1),
  sender: z.string().min(1),
  subject: z.string().min(1),
  snippet: z.string().optional().default(''),
  body_text: z.string().optional().default(''),
  received_at: z.string().optional(),
});

const SyncBatchSchema = z.object({
  emails: z.array(IngestEmailSchema).min(1).max(20),
});

async function summarizeEmailCrisp(
  env: Env,
  data: { provider: string; sender: string; subject: string; snippet: string; body_text: string }
): Promise<{ urgency: 'CRITICAL' | 'ACTION_REQUIRED' | 'FYI'; summary: string; action: string }> {
  let summary = data.subject.slice(0, 90);
  let urgency: 'CRITICAL' | 'ACTION_REQUIRED' | 'FYI' = 'FYI';
  let action = '';

  const systemPrompt = [
    `Resume este correo de Christopher en UNA frase ultra-corta, humana y directa en español (MÁXIMO 12 palabras, cero relleno).`,
    `Ejemplos ideales:`,
    `- "Transferiste $2.200 a Danitza Valdenegro (BancoEstado)"`,
    `- "Juan Pérez te transfirió $20.000 (Scotiabank)"`,
    `- "Compra de $64.900 con débito BancoEstado"`,
    `- "Vet Fisio Care rechazó tu propuesta web"`,
    `- "Rebotó tu correo a contigodental@gmail.com"`,
    `- "Google: Alerta de acceso de tu script a Gmail"`,
    `REGLAS: NO digas "Se ha realizado una transferencia electrónica..." ni "compra no autorizada" si es un aviso normal del banco. Usa lenguaje directo ("Transferiste...", "Te transfirió...", "Compra de...").`,
    `Marca CRITICAL solo para urgencias reales (universidad/salud/fraude), ACTION_REQUIRED si requiere respuesta o pago, FYI para notificaciones informativas/rebotes/duolingo.`,
    `Responde SOLO JSON válido: {"urgency":"CRITICAL"|"ACTION_REQUIRED"|"FYI","summary":"...","action":"acción corta o cadena vacía"}`,
  ].join('\n');

  const userContent = `De: ${data.sender}\nAsunto: ${data.subject}\nContenido: ${(data.body_text || data.snippet).slice(0, 1600)}`;

  let rawText = '';
  if (env.GEMINI_API_KEY) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userContent }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 200, responseMimeType: 'application/json' },
        }),
      });
      if (res.ok) {
        const j = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        rawText = j.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      }
    } catch {
      // Fall back to Workers AI
    }
  }

  if (!rawText) {
    try {
      const llm = await callTier0Llm(
        env,
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        { maxTokens: 180, agentId: 'ceo', speed: 'fast' }
      );
      rawText = llm.text;
    } catch {
      // Graceful fallback
    }
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as { urgency?: string; summary?: string; action?: string };
      if (obj.urgency === 'CRITICAL' || obj.urgency === 'ACTION_REQUIRED' || obj.urgency === 'FYI') {
        urgency = obj.urgency;
      }
      if (obj.summary) summary = obj.summary.trim().slice(0, 140);
      if (obj.action) action = obj.action.trim().slice(0, 140);
    } catch {
      // ignore parse error
    }
  }

  return { urgency, summary, action };
}

inboxRouter.get('/', async (c) => {
  const provider = c.req.query('provider');
  const urgency = c.req.query('urgency');

  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (provider && (provider === 'GMAIL' || provider === 'OUTLOOK')) {
    clauses.push('provider = ?');
    binds.push(provider);
  }
  if (urgency) {
    clauses.push('urgency = ?');
    binds.push(urgency);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM emails ${where} ORDER BY CASE urgency WHEN 'CRITICAL' THEN 1 WHEN 'ACTION_REQUIRED' THEN 2 ELSE 3 END, received_at DESC LIMIT 60`
  )
    .bind(...binds)
    .all();

  return c.json({ emails: results });
});

inboxRouter.post('/ingest', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = IngestEmailSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid email payload', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  const now = nowIso();
  const id = newId('eml');

  const { urgency, summary: aiSummary, action: actionExtracted } = await summarizeEmailCrisp(c.env, data);

  await c.env.DB.prepare(
    `INSERT INTO emails (id, provider, account_email, external_id, sender, subject, snippet, body_text, ai_summary, urgency, action_extracted, received_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_id) DO UPDATE SET ai_summary = excluded.ai_summary, urgency = excluded.urgency, action_extracted = excluded.action_extracted`
  )
    .bind(
      id,
      data.provider,
      data.account_email,
      data.external_id,
      data.sender,
      data.subject,
      data.snippet,
      data.body_text.slice(0, 8000),
      aiSummary,
      urgency,
      actionExtracted,
      data.received_at ?? now,
      now
    )
    .run();

  return c.json({ id, urgency, ai_summary: aiSummary, action_extracted: actionExtracted }, 201);
});

inboxRouter.post('/sync-batch', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = SyncBatchSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid sync-batch payload', details: parsed.error.flatten() }, 400);
  }

  const now = nowIso();
  let synced = 0;
  let skipped = 0;

  for (const data of parsed.data.emails) {
    const existing = await c.env.DB.prepare(`SELECT id FROM emails WHERE external_id = ?`)
      .bind(data.external_id)
      .first();
    if (existing) {
      skipped++;
      continue;
    }

    const { urgency, summary: aiSummary, action: actionExtracted } = await summarizeEmailCrisp(c.env, data);

    const detectedProvider: 'GMAIL' | 'OUTLOOK' =
      data.provider === 'OUTLOOK' ||
      /uv\.cl/i.test(data.sender) ||
      /estudiantes\.uv\.cl/i.test(data.body_text) ||
      /estudiantes\.uv\.cl/i.test(data.subject)
        ? 'OUTLOOK'
        : 'GMAIL';

    await c.env.DB.prepare(
      `INSERT INTO emails (id, provider, account_email, external_id, sender, subject, snippet, body_text, ai_summary, urgency, action_extracted, received_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        newId('eml'),
        detectedProvider,
        detectedProvider === 'OUTLOOK' ? 'estudiantes.uv.cl' : data.account_email,
        data.external_id,
        data.sender,
        data.subject,
        data.snippet.slice(0, 500),
        data.body_text.slice(0, 8000),
        aiSummary,
        urgency,
        actionExtracted,
        data.received_at ?? now,
        now
      )
      .run();
    synced++;
  }

  return c.json({ synced, skipped, total: parsed.data.emails.length });
});

inboxRouter.post('/resummarize', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, provider, sender, subject, snippet, body_text FROM emails ORDER BY received_at DESC LIMIT 25`
  ).all<{ id: string; provider: string; sender: string; subject: string; snippet: string; body_text: string }>();

  let updated = 0;
  for (const row of results) {
    const res = await summarizeEmailCrisp(c.env, row);
    await c.env.DB.prepare(
      `UPDATE emails SET ai_summary = ?, urgency = ?, action_extracted = ? WHERE id = ?`
    )
      .bind(res.summary, res.urgency, res.action, row.id)
      .run();
    updated++;
  }
  return c.json({ updated });
});

inboxRouter.patch('/:id/read', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare(`UPDATE emails SET is_read = 1 WHERE id = ?`).bind(id).run();
  return c.json({ id, is_read: true });
});

inboxRouter.post('/:id/to-task', async (c) => {
  const id = c.req.param('id');
  const email = await c.env.DB.prepare(`SELECT * FROM emails WHERE id = ?`)
    .bind(id)
    .first<{ id: string; subject: string; sender: string; ai_summary: string; action_extracted: string; urgency: string }>();
  if (!email) return c.json({ error: 'Email not found' }, 404);

  const taskId = newId('ptk');
  const now = nowIso();
  const title = email.action_extracted || `Responder correo: ${email.subject}`;
  const bucket = email.urgency === 'CRITICAL' ? 'TODAY_FOCUS' : 'INBOX';

  await c.env.DB.prepare(
    `INSERT INTO personal_tasks (id, title, notes, bucket, priority, source, source_ref_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'EMAIL', ?, 'OPEN', ?, ?)`
  )
    .bind(
      taskId,
      title.slice(0, 180),
      `De: ${email.sender}\nAsunto: ${email.subject}\nResumen: ${email.ai_summary}`,
      bucket,
      email.urgency === 'CRITICAL' ? 9 : 6,
      email.id,
      now,
      now
    )
    .run();

  return c.json({ task_id: taskId, bucket, title }, 201);
});

inboxRouter.post('/:id/draft-reply', async (c) => {
  const id = c.req.param('id');
  const email = await c.env.DB.prepare(`SELECT sender, subject, body_text, snippet FROM emails WHERE id = ?`)
    .bind(id)
    .first<{ sender: string; subject: string; body_text: string; snippet: string }>();
  if (!email) return c.json({ error: 'Email not found' }, 404);

  const llm = await callTier0Llm(
    c.env,
    [
      {
        role: 'system',
        content:
          'Redacta un borrador de respuesta breve, cordial y profesional en espanol para el siguiente correo. Este borrador sera revisado por el usuario antes de enviarse.',
      },
      {
        role: 'user',
        content: `De: ${email.sender}\nAsunto: ${email.subject}\nMensaje: ${(email.body_text || email.snippet).slice(0, 2000)}`,
      },
    ],
    { maxTokens: 350, agentId: 'ceo' }
  );

  await c.env.DB.prepare(`UPDATE emails SET draft_reply = ? WHERE id = ?`).bind(llm.text, id).run();
  return c.json({ id, draft_reply: llm.text });
});

inboxRouter.get('/pending-actions', async (c) => {
  const provider = c.req.query('provider') ?? 'GMAIL';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM email_actions WHERE provider = ? AND status = 'PENDING' ORDER BY created_at ASC LIMIT 20`
  )
    .bind(provider)
    .all();
  return c.json({ actions: results });
});

inboxRouter.post('/actions/:id/complete', async (c) => {
  const id = c.req.param('id');
  const body = await c.req
    .json<{ status?: 'DONE' | 'FAILED'; error_message?: string }>()
    .catch((): { status?: 'DONE' | 'FAILED'; error_message?: string } => ({}));
  const status = body.status === 'FAILED' ? 'FAILED' : 'DONE';
  await c.env.DB.prepare(
    `UPDATE email_actions SET status = ?, error_message = ?, executed_at = ? WHERE id = ?`
  )
    .bind(status, body.error_message ?? null, nowIso(), id)
    .run();
  return c.json({ id, status });
});
