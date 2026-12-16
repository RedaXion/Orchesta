import { Hono } from 'hono';
import { CreateScheduleSchema } from '@orchesta/shared';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { computeNextRunUtc } from '../lib/cron-parser';
import { recordAudit } from '../lib/audit';

export const schedulesRouter = new Hono<{ Bindings: Env }>();

schedulesRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM schedules ORDER BY enabled DESC, next_run_at ASC`
  ).all();
  return c.json({ schedules: results });
});

schedulesRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateScheduleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid schedule payload', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  let nextRunAt: string;
  try {
    nextRunAt = computeNextRunUtc(data.cron_expression);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const id = newId('sch');
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO schedules (id, name, cron_expression, project_id, target_agent_id, task_template_json, enabled, next_run_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      data.name,
      data.cron_expression,
      data.project_id,
      data.target_agent_id,
      JSON.stringify(data.task_template),
      data.enabled ? 1 : 0,
      nextRunAt,
      now
    )
    .run();

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'SCHEDULE_CREATED',
    resourceType: 'schedule',
    resourceId: id,
    metadata: { name: data.name, cron_expression: data.cron_expression, next_run_at: nextRunAt },
  });

  return c.json({ id, next_run_at: nextRunAt }, 201);
});

schedulesRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(`DELETE FROM schedules WHERE id = ?`).bind(id).run();
  if (res.meta.changes === 0) return c.json({ error: 'Schedule not found' }, 404);
  return c.json({ id, deleted: true });
});
