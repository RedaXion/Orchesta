import { Hono } from 'hono';
import type { Env } from '../types/env';
import { getModelOption, runHarmonWithTools } from '../lib/models';
import { nowIso } from '../lib/ids';
import type { FinanceCtx, TaskCtx } from '../engine/harmon-actions';

export const telegramRouter = new Hono<{ Bindings: Env }>();

export async function sendTelegramMessage(env: Env, text: string, chatId?: string): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const targetChat = chatId ?? env.OWNER_TELEGRAM_CHAT_ID;
  if (!token || !targetChat) return false;

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: targetChat,
      text: text.slice(0, 4000),
      parse_mode: 'Markdown',
    }),
  });
  return res.ok;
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
        from?: { first_name?: string };
      };
    }>()
    .catch(() => null);

  const chatId = update?.message?.chat?.id ? String(update.message.chat.id) : '';
  const text = (update?.message?.text ?? '').trim();
  if (!chatId || !text) return c.json({ ok: true });

  // Strict owner whitelist (auto-claims on owner's very first /start if not yet bound)
  const storedOwner = await c.env.DB.prepare(
    `SELECT value_json FROM system_settings WHERE key = 'telegram.owner_chat_id'`
  ).first<{ value_json: string }>();
  const ownerChatId = c.env.OWNER_TELEGRAM_CHAT_ID || (storedOwner ? JSON.parse(storedOwner.value_json) : '');

  if (ownerChatId && chatId !== String(ownerChatId)) {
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

  // Fast built-in commands
  if (text === '/start' || text === '/help') {
    await sendTelegramMessage(
      c.env,
      `👋 Hola Christopher, soy *Harmon* (Orquesta).\n\nComandos rápidos:\n• /hoy — Tus tareas de Foco de Hoy\n• /deudas — Tus finanzas en CLP\n• /correos — Últimos correos importantes\n• /proyectos — Proyectos activos\n\nO escríbeme normal: puedo completar tareas, abonar deudas, buscar correos y crear presentaciones o informes.`,
      chatId
    );
    return c.json({ ok: true });
  }

  if (text === '/hoy') {
    const { results } = await c.env.DB.prepare(
      `SELECT title, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 5`
    ).all<{ title: string; micro_step: string }>();
    const msg =
      results.length === 0
        ? '✅ ¡Sin pendientes urgentes hoy, Christopher!'
        : `🔥 *Foco de Hoy:*\n` +
          results.map((t, i) => `${i + 1}. ${t.title}${t.micro_step ? `\n   ⚡ _${t.micro_step}_` : ''}`).join('\n');
    await sendTelegramMessage(c.env, msg, chatId);
    return c.json({ ok: true });
  }

  if (text === '/deudas') {
    const { results } = await c.env.DB.prepare(
      `SELECT entry_type, title, counterparty, amount_clp FROM personal_finances WHERE status = 'ACTIVE'`
    ).all<{ entry_type: string; title: string; counterparty: string; amount_clp: number }>();
    const debts = results.filter((r) => r.entry_type === 'DEBT');
    const total = debts.reduce((a, b) => a + b.amount_clp, 0);
    const msg =
      `💰 *Deudas Activas: $${total.toLocaleString('es-CL')} CLP*\n` +
      debts.map((d) => `• ${d.counterparty || d.title}: $${d.amount_clp.toLocaleString('es-CL')} CLP`).join('\n');
    await sendTelegramMessage(c.env, msg, chatId);
    return c.json({ ok: true });
  }

  if (text === '/correos') {
    const { results } = await c.env.DB.prepare(
      `SELECT provider, sender, subject, ai_summary FROM emails ORDER BY received_at DESC LIMIT 5`
    ).all<{ provider: string; sender: string; subject: string; ai_summary: string }>();
    const msg =
      results.length === 0
        ? '📭 Sin correos sincronizados aún.'
        : `📬 *Últimos Correos:*\n` +
          results.map((e) => `• *[${e.provider}]* ${e.subject}\n  _${e.ai_summary}_`).join('\n\n');
    await sendTelegramMessage(c.env, msg, chatId);
    return c.json({ ok: true });
  }

  // Natural conversation with Harmon (full native tools!)
  const [tasksRes, financesRes] = await Promise.all([
    c.env.DB.prepare(`SELECT id, title, bucket FROM personal_tasks WHERE status = 'OPEN' LIMIT 15`).all<TaskCtx>(),
    c.env.DB.prepare(
      `SELECT id, entry_type, title, counterparty, amount_clp, recurrence FROM personal_finances WHERE status = 'ACTIVE' LIMIT 15`
    ).all<FinanceCtx>(),
  ]);

  const model = getModelOption(c.env);
  const systemPrompt = [
    `Tu nombre es Harmon. Hablas con Christopher Rodriguez Valdenegro por Telegram. Sé breve, cálido y usa tus herramientas reales para tareas, finanzas, correos y documentos.`,
    `TAREAS ABIERTAS: ${tasksRes.results.map((t) => `[${t.id}] ${t.title}`).join(' | ')}`,
    `FINANZAS ACTIVAS: ${financesRes.results.map((f) => `[${f.id}] ${f.title} (${f.counterparty}) $${f.amount_clp}`).join(' | ')}`,
  ].join('\n');

  const { reply, executed } = await runHarmonWithTools(
    c.env,
    model,
    systemPrompt,
    [{ role: 'user', content: text }],
    { tasks: [...tasksRes.results], finances: [...financesRes.results] },
    nowIso()
  );

  const badgeText = executed.length > 0 ? `\n\n${executed.map((e) => `✓ ${e.label}`).join('\n')}` : '';
  await sendTelegramMessage(c.env, `${reply}${badgeText}`, chatId);
  return c.json({ ok: true });
});
