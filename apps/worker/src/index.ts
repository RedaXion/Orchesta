import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { TaskQueueMessage } from '@orchesta/shared';
import type { Env } from './types/env';
import { requireAuth } from './middleware/auth';
import { projectsRouter } from './routes/projects';
import { tasksRouter } from './routes/tasks';
import { agentsRouter } from './routes/agents';
import { schedulesRouter } from './routes/schedules';
import { approvalsRouter } from './routes/approvals';
import { systemRouter } from './routes/system';
import { chatRouter } from './routes/chat';
import { personalTasksRouter } from './routes/personal-tasks';
import { inboxRouter } from './routes/inbox';
import { graphsRouter } from './routes/graphs';
import { financesRouter } from './routes/finances';
import { artifactsRouter } from './routes/artifacts';
import { telegramRouter } from './routes/telegram';
import { runMasterHeartbeat } from './engine/cron';
import { isGlobalPaused } from './lib/audit';
import { nowIso } from './lib/ids';

export { AgentTaskWorkflow } from './engine/workflow';

const app = new Hono<{ Bindings: Env }>();

// Strict CORS for Orquesta Dashboard (Cloudflare Pages) & local Vite dev
app.use(
  '/api/*',
  cors({
    origin: (origin) => {
      if (!origin) return 'https://orchesta-dashboard.pages.dev';
      if (
        origin === 'https://orchesta-dashboard.pages.dev' ||
        origin.endsWith('.orchesta-dashboard.pages.dev') ||
        origin.startsWith('http://localhost:')
      ) {
        return origin;
      }
      return 'https://orchesta-dashboard.pages.dev';
    },
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'Cf-Access-Jwt-Assertion'],
  })
);

// Root status page (full interactive Dashboard will be deployed on Cloudflare Pages in Phase 4)
app.get('/', (c) => {
  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Orchesta — Autonomous AI Company</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b0f19; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; }
    .card { max-width: 560px; width: 90%; background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 28px; box-shadow: 0 12px 40px rgba(0,0,0,0.45); }
    .badge { display: inline-flex; align-items: center; gap: 8px; background: rgba(16,185,129,0.12); color: #34d399; border: 1px solid rgba(16,185,129,0.3); padding: 4px 12px; border-radius: 999px; font-size: 13px; font-weight: 600; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; }
    h1 { margin: 16px 0 8px; font-size: 24px; color: #f8fafc; }
    p { margin: 0 0 16px; color: #94a3b8; line-height: 1.55; font-size: 15px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 18px 0; }
    .box { background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 12px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; }
    .value { font-size: 15px; font-weight: 600; color: #f1f5f9; margin-top: 4px; }
    a { color: #38bdf8; text-decoration: none; font-weight: 500; }
    a:hover { text-decoration: underline; }
    .footer { font-size: 13px; color: #64748b; border-top: 1px solid #1f2937; padding-top: 14px; margin-top: 14px; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge"><span class="dot"></span> Control Plane Operativo</span>
    <h1>Orchesta — Autonomous AI Company</h1>
    <p>Este endpoint es el <strong>Control Plane API</strong> serverless en Cloudflare Workers (Fase 1 completada). El Dashboard interactivo completo se desplegará en Cloudflare Pages en la Fase 4.</p>
    <div class="grid">
      <div class="box"><div class="label">Entorno</div><div class="value">${c.env.ENVIRONMENT}</div></div>
      <div class="box"><div class="label">Modo Presupuesto</div><div class="value">${c.env.BUDGET_MODE}</div></div>
      <div class="box"><div class="label">Heartbeat Cron</div><div class="value">*/5 * * * * (activo)</div></div>
      <div class="box"><div class="label">Healthcheck</div><div class="value"><a href="/health">/health &rarr;</a></div></div>
    </div>
    <div class="footer">
      Los endpoints <code>/api/*</code> están protegidos mediante <code>Authorization: Bearer</code> / Cloudflare Zero Trust.
    </div>
  </main>
</body>
</html>`;
  return c.html(html);
});

// Public liveness probe (never exposes sensitive data)
app.get('/health', (c) => {
  return c.json({
    service: 'orchesta-control-plane',
    status: 'ok',
    environment: c.env.ENVIRONMENT,
    budget_mode: c.env.BUDGET_MODE,
    timestamp: nowIso(),
  });
});

// Telegram Bot Webhook (authenticated via X-Telegram-Bot-Api-Secret-Token + Owner Chat ID)
app.route('/api/telegram', telegramRouter);

// Authenticated Control Plane API
app.use('/api/*', requireAuth);
app.route('/api/projects', graphsRouter);
app.route('/api/projects', projectsRouter);
app.route('/api/tasks', tasksRouter);
app.route('/api/agents', agentsRouter);
app.route('/api/schedules', schedulesRouter);
app.route('/api/approvals', approvalsRouter);
app.route('/api/system', systemRouter);
app.route('/api/chat', chatRouter);
app.route('/api/personal-tasks', personalTasksRouter);
app.route('/api/inbox', inboxRouter);
app.route('/api/finances', financesRouter);
app.route('/api/artifacts', artifactsRouter);

app.notFound((c) => c.json({ error: 'Not Found' }, 404));

app.onError((err, c) => {
  console.error('Unhandled Worker error:', err);
  return c.json({ error: err.message || 'Internal Server Error' }, 500);
});

export default {
  fetch: app.fetch,

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runMasterHeartbeat(env));
  },

  async queue(batch: MessageBatch<TaskQueueMessage>, env: Env): Promise<void> {
    if (await isGlobalPaused(env.DB)) {
      batch.retryAll({ delaySeconds: 60 });
      return;
    }

    for (const msg of batch.messages) {
      const payload = msg.body;
      if (payload.type !== 'EXECUTE_TASK') {
        msg.ack();
        continue;
      }

      try {
        await env.AGENT_WORKFLOW.create({
          id: `wf_${payload.taskId}_${Date.now().toString(36)}`,
          params: { taskId: payload.taskId },
        });
        msg.ack();
      } catch (err) {
        console.error(`Failed to start workflow for task ${payload.taskId}:`, err);
        msg.retry({ delaySeconds: 30 });
      }
    }
  },
};
