import { Hono } from 'hono';
import type { Env } from '../types/env';
import { getModelOption, runHarmonWithTools } from '../lib/models';
import { newId, nowIso } from '../lib/ids';
import {
  detectFallbackActions,
  executeSingleTool,
  type FinanceCtx,
  type TaskCtx,
} from '../engine/harmon-actions';
import { synthesizeProVoice, transcribeAudio } from '../lib/voice';

export const telegramRouter = new Hono<{ Bindings: Env }>();

const DASHBOARD_URL = 'https://orchesta-dashboard.pages.dev';

export async function getOwnerTelegramChatId(env: Env): Promise<string> {
  if (env.OWNER_TELEGRAM_CHAT_ID) return env.OWNER_TELEGRAM_CHAT_ID;
  const row = await env.DB.prepare(
    `SELECT value_json FROM system_settings WHERE key = 'telegram.owner_chat_id'`
  ).first<{ value_json: string }>();
  if (!row) return '';
  try {
    return String(JSON.parse(row.value_json) ?? '');
  } catch {
    return '';
  }
}

export async function sendTelegramChatAction(env: Env, chatId: string, action = 'typing'): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN || !chatId) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendChatAction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, action }),
  }).catch(() => undefined);
}

/**
 * Sends a Telegram message with automatic plain-text fallback if Markdown entity parsing fails
 * (prevents silent message drops when IDs contain underscores like `ptk_...` or `art_...`).
 */
export async function sendTelegramMessage(
  env: Env,
  text: string,
  chatId?: string,
  replyMarkup?: Record<string, unknown>
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const targetChat = chatId ?? (await getOwnerTelegramChatId(env));
  if (!token || !targetChat) return false;

  const trimmed = text.slice(0, 4000);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: targetChat,
      text: trimmed,
      parse_mode: 'Markdown',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  });

  if (res.ok) return true;

  // Fallback without parse_mode so Telegram NEVER silently drops a reply
  const fallback = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: targetChat,
      text: trimmed,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  });
  return fallback.ok;
}

/**
 * Sends a real downloadable document directly into Christopher's Telegram chat.
 */
async function sendTelegramDocument(
  env: Env,
  chatId: string,
  filename: string,
  content: string,
  mimeType: string,
  caption: string
): Promise<boolean> {
  if (!env.TELEGRAM_BOT_TOKEN) return false;
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('caption', caption.slice(0, 900));
  form.append('document', new Blob([content], { type: mimeType }), filename);

  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
    method: 'POST',
    body: form,
  });
  return res.ok;
}

/**
 * Sends a studio-quality Spanish neural voice note (OGG/Opus waveform bubble) directly in Telegram.
 */
export async function sendTelegramVoice(
  env: Env,
  text: string,
  chatId?: string,
  caption?: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ ok: boolean; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const targetChat = chatId ?? (await getOwnerTelegramChatId(env));
  if (!token || !targetChat) return { ok: false, error: 'Telegram no configurado' };

  try {
    await sendTelegramChatAction(env, targetChat, 'record_voice');
    const { bytes } = await synthesizeProVoice(env, text, 'ogg', 'javier');
    const form = new FormData();
    form.append('chat_id', targetChat);
    form.append('voice', new Blob([bytes], { type: 'audio/ogg' }), 'harmon-voice.ogg');
    if (caption) form.append('caption', caption.slice(0, 900));
    if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));

    const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `Telegram sendVoice ${res.status}: ${errText.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/**
 * Downloads a Telegram voice note (.ogg) and transcribes it in Spanish via Cloudflare Whisper + Gemini fallback.
 */
async function transcribeTelegramVoice(env: Env, fileId: string): Promise<string> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN no configurado');

  const metaRes = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`);
  if (!metaRes.ok) throw new Error('No se pudo obtener metadata del audio de Telegram');
  const meta = (await metaRes.json()) as { ok: boolean; result?: { file_path?: string } };
  const filePath = meta.result?.file_path;
  if (!filePath) throw new Error('Ruta de archivo de voz vacía');

  const audioRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!audioRes.ok) throw new Error('No se pudo descargar el audio desde Telegram');
  const bytes = new Uint8Array(await audioRes.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error('Audio vacío');

  return transcribeAudio(env, bytes, 'audio/ogg');
}

function buildPrintableHtml(
  title: string,
  subtitle: string,
  artifactType: string,
  parsed: { slides?: Array<{ title: string; bullets: string[]; note?: string }>; sections?: Array<{ heading: string; body: string }> }
): string {
  const bodyHtml =
    artifactType === 'PRESENTATION' && Array.isArray(parsed.slides)
      ? parsed.slides
          .map(
            (s, i) => `
          <section class="card">
            <div class="num">DIAPOSITIVA ${i + 1}</div>
            <h2>${s.title}</h2>
            <ul>${(s.bullets || []).map((b) => `<li>${b}</li>`).join('')}</ul>
            ${s.note ? `<p class="note">Nota: ${s.note}</p>` : ''}
          </section>`
          )
          .join('')
      : (parsed.sections || [])
          .map(
            (sec) => `
          <section class="card">
            <h2>${sec.heading}</h2>
            <p>${sec.body.replace(/\n/g, '<br/>')}</p>
          </section>`
          )
          .join('');

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${title}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; color: #111827; max-width: 820px; margin: 32px auto; padding: 0 20px; line-height: 1.65; }
  header { border-bottom: 2px solid #111827; padding-bottom: 14px; margin-bottom: 24px; }
  .brand { font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: #92711f; font-weight: 700; }
  h1 { margin: 8px 0 4px; font-size: 26px; }
  .sub { color: #52525b; font-size: 14px; }
  .card { margin-bottom: 22px; page-break-inside: avoid; }
  .num { font-size: 10px; font-weight: 700; color: #92711f; letter-spacing: 0.08em; }
  h2 { font-size: 18px; margin: 4px 0 8px; }
  ul { padding-left: 20px; }
  li { margin-bottom: 6px; }
  .note { font-size: 12px; color: #71717a; font-style: italic; }
</style></head><body>
<header><div class="brand">ORQUESTA · HARMON</div><h1>${title}</h1><div class="sub">${subtitle}</div></header>
${bodyHtml}
</body></html>`;
}

const QUICK_KEYBOARD = {
  keyboard: [
    [{ text: '/hoy' }, { text: '/deudas' }, { text: '/llamar' }],
    [{ text: '/correos' }, { text: '/proyectos' }],
  ],
  resize_keyboard: true,
};

async function processTelegramUpdate(
  env: Env,
  chatId: string,
  rawText: string,
  voiceFileId?: string
): Promise<void> {
  await sendTelegramChatAction(env, chatId, 'typing');

  let text = rawText.trim();
  let heardPrefix = '';

  if (!text && voiceFileId) {
    try {
      const transcript = await transcribeTelegramVoice(env, voiceFileId);
      if (!transcript) {
        await sendTelegramMessage(env, 'No logré escuchar voz clara en ese audio. Intenta grabarlo de nuevo.', chatId);
        return;
      }
      text = transcript;
      heardPrefix = `🎤 _"${transcript}"_\n\n`;
    } catch (err) {
      await sendTelegramMessage(env, `No pude transcribir tu audio: ${(err as Error).message}`, chatId);
      return;
    }
  }

  if (!text) return;

  // Fast built-in commands
  if (text === '/start' || text === '/help' || text === '/menu') {
    await sendTelegramMessage(
      env,
      `Hola Christopher, soy Harmon (Orquesta).\n\nPuedes escribirme o enviarme notas de voz 🎤 para:\n• Crear o completar tareas de Foco de Hoy\n• Abonar deudas o registrar gastos en CLP\n• Buscar, archivar o crear borradores de correos\n• Pedirme un PDF o una presentación PPT (te la envío directo aquí)\n\nTambién puedes usar los botones rápidos de abajo.`,
      chatId,
      QUICK_KEYBOARD
    );
    return;
  }

  if (text === '/llamar' || text === '/voz') {
    await sendTelegramVoice(
      env,
      'Hola Christopher, soy Harmon. Ya estoy escuchándote con mi voz profesional. Mándame una nota de voz aquí mismo en Telegram y te respondo hablando de inmediato, o abre tu app de Orquesta en la pantalla de inicio para nuestra llamada continua.',
      chatId,
      '🎙️ Responde con una nota de voz aquí en Telegram (o abre el ícono de Orquesta en tu celular y toca 📞 Llamar).'
    );
    return;
  }

  if (text === '/hoy') {
    const { results } = await env.DB.prepare(
      `SELECT title, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 6`
    ).all<{ title: string; micro_step: string }>();
    const msg =
      results.length === 0
        ? '✅ ¡Sin pendientes urgentes hoy, Christopher!'
        : `🔥 Foco de Hoy:\n\n` +
          results.map((t, i) => `${i + 1}. ${t.title}${t.micro_step ? `\n   ⚡ ${t.micro_step}` : ''}`).join('\n');
    await sendTelegramMessage(env, msg, chatId, QUICK_KEYBOARD);
    return;
  }

  if (text === '/deudas') {
    const { results } = await env.DB.prepare(
      `SELECT entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE'`
    ).all<{ entry_type: string; title: string; counterparty: string; amount_clp: number; recurrence: string }>();
    const debts = results.filter((r) => r.entry_type === 'DEBT');
    const total = debts.reduce((a, b) => a + b.amount_clp, 0);
    const msg =
      `💰 Deudas Activas: $${total.toLocaleString('es-CL')} CLP\n\n` +
      debts.map((d) => `• ${d.counterparty || d.title}: $${d.amount_clp.toLocaleString('es-CL')} CLP`).join('\n');
    await sendTelegramMessage(env, msg, chatId, QUICK_KEYBOARD);
    return;
  }

  if (text === '/correos') {
    const { results } = await env.DB.prepare(
      `SELECT provider, ai_summary, urgency FROM emails ORDER BY received_at DESC LIMIT 6`
    ).all<{ provider: string; ai_summary: string; urgency: string }>();
    const msg =
      results.length === 0
        ? '📭 Sin correos sincronizados aún.'
        : `📬 Lo último en tus correos:\n\n` +
          results
            .map((e) => `${e.urgency === 'CRITICAL' ? '🔴' : e.urgency === 'ACTION_REQUIRED' ? '🟡' : '•'} ${e.ai_summary}`)
            .join('\n');
    await sendTelegramMessage(env, msg, chatId, QUICK_KEYBOARD);
    return;
  }

  if (text === '/proyectos') {
    const { results } = await env.DB.prepare(
      `SELECT id, name, objective FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`
    ).all<{ id: string; name: string; objective: string }>();
    const msg =
      `🧩 Proyectos Activos:\n\n` +
      results.map((p, i) => `${i + 1}. ${p.name}\n   ${DASHBOARD_URL}/projects/${p.id}`).join('\n\n');
    await sendTelegramMessage(env, msg, chatId, QUICK_KEYBOARD);
    return;
  }

  // Unified Harmon Brain (shared memory & history with Dashboard!)
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO chat_messages (id, role, content, archived, created_at) VALUES (?, 'user', ?, 0, ?)`
  )
    .bind(newId('msg'), `[Telegram] ${text}`, now)
    .run();

  const [recentHistory, focusTasks, urgentEmails, activeProjects, memories, finances] = await Promise.all([
    env.DB.prepare(
      `SELECT role, content FROM (SELECT role, content, created_at FROM chat_messages WHERE archived = 0 ORDER BY created_at DESC LIMIT 8) ORDER BY created_at ASC`
    ).all<{ role: 'user' | 'assistant'; content: string }>(),
    env.DB.prepare(
      `SELECT id, title, bucket FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 15`
    ).all<TaskCtx>(),
    env.DB.prepare(
      `SELECT provider, sender, subject, ai_summary, urgency FROM emails WHERE is_read = 0 ORDER BY received_at DESC LIMIT 6`
    ).all<{ provider: string; sender: string; subject: string; ai_summary: string; urgency: string }>(),
    env.DB.prepare(`SELECT id, name FROM projects WHERE status = 'ACTIVE' ORDER BY priority DESC LIMIT 6`).all<{
      id: string;
      name: string;
    }>(),
    env.DB.prepare(`SELECT title, content FROM knowledge_items ORDER BY updated_at DESC LIMIT 6`).all<{
      title: string;
      content: string;
    }>(),
    env.DB.prepare(
      `SELECT id, entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' LIMIT 15`
    ).all<FinanceCtx>(),
  ]);

  const contextBlock = [
    `=== ESTADO REAL DE ORQUESTA (Cloudflare D1) ===`,
    `TAREAS ABIERTAS:`,
    ...focusTasks.results.map((t) => `- id="${t.id}" | bucket="${t.bucket}" | titulo="${t.title}"`),
    `FINANZAS ACTIVAS (CLP):`,
    ...finances.results.map(
      (f) => `- id="${f.id}" | tipo="${f.entry_type}" | titulo="${f.title}" | contraparte="${f.counterparty}" | monto=${f.amount_clp} CLP`
    ),
    `CORREOS NO LEIDOS (resumen corto):`,
    ...urgentEmails.results.map((e) => `- [${e.provider}] ${e.ai_summary || e.subject}`),
    `PROYECTOS ACTIVOS:`,
    ...activeProjects.results.map((p) => `- id="${p.id}" | nombre="${p.name}"`),
    `MEMORIA:`,
    ...memories.results.map((m) => `- ${m.title}: ${m.content.slice(0, 180)}`),
  ].join('\n');

  const wantsVoice =
    Boolean(voiceFileId) || /\b(audio|voz|háblame|hablame|llámame|llamame|dímelo|dimelo|habla conmigo)\b/i.test(text);

  const systemPrompt = [
    `Tu nombre es Harmon. Hablas con Christopher Rodriguez Valdenegro por Telegram.`,
    `CAPACIDAD DE VOZ REAL: SÍ tienes voz propia profesional (Deepgram Aura-2 en español). Cuando Christopher te envía un audio o te dice "háblame", tu respuesta se convierte automáticamente en una nota de voz real con tu voz. NUNCA digas que eres solo texto ni que no puedes hablar.`,
    wantsVoice
      ? `MODO CONVERSACIÓN HABLADA: Responde de forma cálida, natural, directa y breve (máximo 2 a 3 frases, como hablando por teléfono). Sin listas largas ni Markdown.`
      : `Responde en español claro, cálido y conciso. NO uses sintaxis Markdown compleja ni guiones bajos sueltos.`,
    `Cuando resumas correos, sé ultra-breve (1 frase corta por correo, ej: "Danitza te transfirió $2.200 en BancoEstado").`,
    `REGLA DE ORO: SIEMPRE usa tus herramientas reales (create_task, complete_task, pay_debt, record_finance, update_finance, search_emails, manage_email, create_email_draft, generate_pdf_report, generate_presentation, create_project, save_memory) antes de confirmar cualquier cambio.`,
    `Si Christopher pide un PDF o una presentación PPT, llama a generate_pdf_report o generate_presentation inmediatamente.`,
    ``,
    contextBlock,
  ].join('\n');

  const ctx = { tasks: [...focusTasks.results], finances: [...finances.results] };
  const model = getModelOption(env);

  try {
    const { reply, executed } = await runHarmonWithTools(
      env,
      model,
      systemPrompt,
      recentHistory.results.map((m) => ({ role: m.role, content: m.content.slice(0, 1000) })),
      ctx,
      now
    );

    if (executed.length === 0) {
      const fallbacks = detectFallbackActions(text, ctx.tasks, ctx.finances);
      for (const fb of fallbacks) {
        const { executed: ex } = await executeSingleTool(env, fb, ctx, now);
        if (ex) executed.push(ex);
      }
    }

    const cleanReply = (reply || 'Listo, Christopher. Cambios aplicados en Orquesta.').trim();

    await env.DB.prepare(
      `INSERT INTO chat_messages (id, role, content, actions_json, model, archived, created_at) VALUES (?, 'assistant', ?, ?, ?, 0, ?)`
    )
      .bind(newId('msg'), cleanReply, JSON.stringify(executed), `${model.provider}/${model.model}`, nowIso())
      .run();

    const badges = executed.length > 0 ? `\n\n${executed.map((e) => `✅ ${e.label}`).join('\n')}` : '';
    const projectLinks = executed
      .filter((e) => e.type === 'CREATE_PROJECT' && e.resourceId)
      .map((e) => `⚡ Abrir flujo n8n: ${DASHBOARD_URL}/projects/${e.resourceId}`)
      .join('\n');
    const extraLinks = projectLinks ? `\n\n${projectLinks}` : '';

    if (wantsVoice) {
      // Send Harmon's Pro Voice Note FIRST (natural conversation!) with crisp caption of actions if any
      const captionParts = [
        executed.length > 0 ? executed.map((e) => `✅ ${e.label}`).join('\n') : '',
        projectLinks,
      ].filter(Boolean);
      const voiceRes = await sendTelegramVoice(
        env,
        cleanReply,
        chatId,
        captionParts.length > 0 ? captionParts.join('\n') : undefined
      );
      if (!voiceRes.ok) {
        await sendTelegramMessage(env, `${heardPrefix}${cleanReply}${badges}${extraLinks}`, chatId);
      }
    } else {
      await sendTelegramMessage(env, `${heardPrefix}${cleanReply}${badges}${extraLinks}`, chatId);
    }

    // If Harmon generated a PDF or Presentation, deliver the document RIGHT HERE in Telegram + deep link!
    for (const act of executed) {
      if (act.type === 'ARTIFACT_PDF' || act.type === 'ARTIFACT_PRESENTATION') {
        const art = await env.DB.prepare(
          `SELECT id, title, artifact_type, summary, content FROM artifacts WHERE id = ?`
        )
          .bind(act.resourceId)
          .first<{ id: string; title: string; artifact_type: string; summary: string; content: string | null }>();
        if (art?.content) {
          try {
            const parsed = JSON.parse(art.content);
            const htmlDoc = buildPrintableHtml(
              parsed.title || art.title,
              parsed.subtitle || art.summary,
              art.artifact_type,
              parsed
            );
            const safeName = (parsed.title || 'documento-orquesta')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .slice(0, 45);
            await sendTelegramDocument(
              env,
              chatId,
              `${safeName}.html`,
              htmlDoc,
              'text/html; charset=utf-8',
              `📄 ${art.title}\nAbrir en Orquesta (descargar .PPTX / PDF):\n${DASHBOARD_URL}/?artifact=${art.id}`
            );
          } catch {
            await sendTelegramMessage(
              env,
              `📄 Abre y descarga tu documento aquí:\n${DASHBOARD_URL}/?artifact=${art.id}`,
              chatId
            );
          }
        }
      }
    }
  } catch (err) {
    await sendTelegramMessage(env, `${heardPrefix}⚠️ Ocurrió un error al procesar tu solicitud: ${(err as Error).message}`, chatId);
  }
}

telegramRouter.post('/webhook', async (c) => {
  const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET;
  const headerSecret = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (expectedSecret && headerSecret !== expectedSecret) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const update = await c.req
    .json<{
      message?: {
        chat?: { id: number };
        text?: string;
        caption?: string;
        voice?: { file_id: string };
        audio?: { file_id: string };
      };
    }>()
    .catch(() => null);

  const chatId = update?.message?.chat?.id ? String(update.message.chat.id) : '';
  const text = (update?.message?.text ?? update?.message?.caption ?? '').trim();
  const voiceFileId = update?.message?.voice?.file_id ?? update?.message?.audio?.file_id;
  if (!chatId || (!text && !voiceFileId)) return c.json({ ok: true });

  // Strict owner whitelist (auto-claims on owner's first message if not yet bound)
  const ownerChatId = await getOwnerTelegramChatId(c.env);
  if (ownerChatId && chatId !== ownerChatId) {
    return c.json({ ok: true });
  }
  if (!ownerChatId) {
    await c.env.DB.prepare(
      `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('telegram.owner_chat_id', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(chatId), nowIso())
      .run();
  }

  // Return 200 OK to Telegram immediately while processing asynchronously via waitUntil
  // (prevents Telegram webhook timeout retries on longer PDF/voice tasks!)
  c.executionCtx.waitUntil(processTelegramUpdate(c.env, chatId, text, voiceFileId));
  return c.json({ ok: true });
});
