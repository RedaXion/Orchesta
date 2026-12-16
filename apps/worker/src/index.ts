import { Hono } from 'hono';
import type { TaskQueueMessage } from '@orchesta/shared';
import type { Env } from './types/env';
import { requireAuth } from './middleware/auth';
import { projectsRouter } from './routes/projects';
import { tasksRouter } from './routes/tasks';
import { agentsRouter } from './routes/agents';
import { schedulesRouter } from './routes/schedules';
import { approvalsRouter } from './routes/approvals';
import { systemRouter } from './routes/system';
import { runMasterHeartbeat } from './engine/cron';
import { isGlobalPaused } from './lib/audit';
import { nowIso } from './lib/ids';

export { AgentTaskWorkflow } from './engine/workflow';

const app = new Hono<{ Bindings: Env }>();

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

// Authenticated Control Plane API
app.use('/api/*', requireAuth);
app.route('/api/projects', projectsRouter);
app.route('/api/tasks', tasksRouter);
app.route('/api/agents', agentsRouter);
app.route('/api/schedules', schedulesRouter);
app.route('/api/approvals', approvalsRouter);
app.route('/api/system', systemRouter);

app.notFound((c) => c.json({ error: 'Not Found' }, 404));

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
