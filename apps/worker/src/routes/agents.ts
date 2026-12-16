import { Hono } from 'hono';
import { AgentStatusSchema } from '@orchesta/shared';
import type { Env } from '../types/env';
import { nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';

export const agentsRouter = new Hono<{ Bindings: Env }>();

agentsRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.*,
            (SELECT COUNT(*) FROM tasks t WHERE t.assigned_agent_id = a.id AND t.status IN ('ASSIGNED', 'RUNNING')) AS active_tasks,
            (SELECT COUNT(*) FROM tasks t WHERE t.assigned_agent_id = a.id AND t.status = 'COMPLETED') AS completed_tasks
     FROM agents a
     ORDER BY a.department ASC, a.id ASC`
  ).all();

  return c.json({ agents: results });
});

agentsRouter.patch('/:id/status', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ status?: string }>().catch((): { status?: string } => ({}));
  const parsed = AgentStatusSchema.safeParse(body.status);
  if (!parsed.success) {
    return c.json({ error: 'Invalid status' }, 400);
  }

  const res = await c.env.DB.prepare(
    `UPDATE agents SET status = ?, consecutive_errors = CASE WHEN ? = 'ACTIVE' THEN 0 ELSE consecutive_errors END, updated_at = ? WHERE id = ?`
  )
    .bind(parsed.data, parsed.data, nowIso(), id)
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Agent not found' }, 404);

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'AGENT_STATUS_CHANGED',
    resourceType: 'agent',
    resourceId: id,
    metadata: { status: parsed.data },
  });

  return c.json({ id, status: parsed.data });
});
