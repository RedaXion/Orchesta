import { Hono } from 'hono';
import type { Env } from '../types/env';
import { nowIso } from '../lib/ids';
import { isGlobalPaused, recordAudit } from '../lib/audit';
import { getOwnerTelegramChatId, sendTelegramMessage, sendTelegramVoice } from './telegram';

export const systemRouter = new Hono<{ Bindings: Env }>();

systemRouter.get('/overview', async (c) => {
  const [paused, taskCounts, activeAgents, pendingApprovals, todaySpend] = await Promise.all([
    isGlobalPaused(c.env.DB),
    c.env.DB.prepare(`SELECT status, COUNT(*) AS count FROM tasks GROUP BY status`).all<{
      status: string;
      count: number;
    }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS count FROM agents WHERE status = 'ACTIVE'`).first<{
      count: number;
    }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS count FROM approvals WHERE status = 'PENDING'`).first<{
      count: number;
    }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS total_usd, COALESCE(SUM(input_tokens + output_tokens), 0) AS total_tokens
       FROM llm_usage_logs WHERE usage_date = ?`
    )
      .bind(nowIso().slice(0, 10))
      .first<{ total_usd: number; total_tokens: number }>(),
  ]);

  return c.json({
    status: paused ? 'PAUSED' : 'OPERATIONAL',
    budget_mode: c.env.BUDGET_MODE,
    global_pause: paused,
    active_agents: activeAgents?.count ?? 0,
    pending_approvals: pendingApprovals?.count ?? 0,
    tasks_by_status: Object.fromEntries(taskCounts.results.map((r) => [r.status, r.count])),
    today_usage: todaySpend ?? { total_usd: 0, total_tokens: 0 },
    timestamp: nowIso(),
  });
});

systemRouter.post('/emergency-stop', async (c) => {
  const body = await c.req.json<{ paused?: boolean }>().catch((): { paused?: boolean } => ({}));
  const paused = body.paused ?? true;
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('system.global_pause', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  )
    .bind(JSON.stringify(paused), now)
    .run();

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: paused ? 'EMERGENCY_STOP_ACTIVATED' : 'EMERGENCY_STOP_RELEASED',
    resourceType: 'system',
    resourceId: 'global_pause',
  });

  return c.json({ global_pause: paused, updated_at: now });
});

systemRouter.get('/audit-logs', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50`
  ).all();
  return c.json({ audit_logs: results });
});

systemRouter.post('/setup-telegram', async (c) => {
  const token = c.env.TELEGRAM_BOT_TOKEN;
  const secret = c.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token) return c.json({ error: 'TELEGRAM_BOT_TOKEN not configured' }, 400);

  const origin = new URL(c.req.url).origin;
  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: `${origin}/api/telegram/webhook`,
      ...(secret ? { secret_token: secret } : {}),
    }),
  });
  const data = await res.json();
  return c.json({ webhook_url: `${origin}/api/telegram/webhook`, telegram: data });
});

systemRouter.post('/test-briefing', async (c) => {
  const ownerChatId = await getOwnerTelegramChatId(c.env);
  if (!ownerChatId) {
    return c.json({ error: 'Aún no has enviado /start a @Harmon_O_bot' }, 400);
  }
  const [tasksRes, emailsRes, debtsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT title, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 3`
    ).all<{ title: string; micro_step: string }>(),
    c.env.DB.prepare(
      `SELECT provider, subject FROM emails WHERE is_read = 0 ORDER BY received_at DESC LIMIT 3`
    ).all<{ provider: string; subject: string }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_clp), 0) AS total FROM personal_finances WHERE entry_type = 'DEBT' AND status = 'ACTIVE'`
    ).first<{ total: number }>(),
  ]);

  const daysToInternado = Math.max(
    0,
    Math.ceil((new Date('2027-01-04T08:00:00-03:00').getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  const briefing = [
    `☀️ Briefing Orquesta — Internado Med. Interna en ${daysToInternado} días`,
    ``,
    `🔥 Foco de Hoy:`,
    ...(tasksRes.results.length > 0
      ? tasksRes.results.map((t, i) => `${i + 1}. ${t.title}${t.micro_step ? ` (⚡ ${t.micro_step})` : ''}`)
      : ['• Sin pendientes urgentes.']),
    ``,
    `📬 Correos sin leer (${emailsRes.results.length}):`,
    ...(emailsRes.results.length > 0
      ? emailsRes.results.map((e) => `• [${e.provider}] ${e.subject}`)
      : ['• Bandeja limpia.']),
    ``,
    `💰 Deudas activas: $${(debtsRes?.total ?? 0).toLocaleString('es-CL')} CLP`,
  ].join('\n');

  const ok = await sendTelegramMessage(c.env, briefing, ownerChatId);
  return c.json({ sent: ok });
});

systemRouter.post('/test-telegram-voice', async (c) => {
  const ownerChatId = await getOwnerTelegramChatId(c.env);
  if (!ownerChatId) {
    return c.json({ error: 'Aún no has enviado /start a @Harmon_O_bot' }, 400);
  }
  const body = await c.req.json<{ text?: string }>().catch(() => ({ text: undefined }));
  const text =
    body?.text?.trim() ||
    'Hola Christopher, soy Harmon. Esta es una prueba en vivo de mi nueva voz profesional en Telegram. Ya puedo escucharte, modificar tus tareas, finanzas y proyectos en Orquesta, y responderte con voz natural. Si quieres una llamada continua conmigo, toca el botón de abajo.';

  const res = await sendTelegramVoice(
    c.env,
    text,
    ownerChatId,
    '🎙️ Prueba de Voz Pro de Harmon (Deepgram Aura-2) · Toca abajo para llamada continua:',
    {
      inline_keyboard: [
        [{ text: '📞 Abrir Llamada en Vivo con Harmon', url: 'https://orchesta-dashboard.pages.dev/?call=1' }],
      ],
    }
  );
  return c.json(res, res.ok ? 200 : 500);
});
