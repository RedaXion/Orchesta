import { Hono } from 'hono';
import { CreateTaskSchema } from '@orchesta/shared';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';
import { areDependenciesSatisfied, wouldCreateCycle } from '../lib/dag';

export const tasksRouter = new Hono<{ Bindings: Env }>();

tasksRouter.get('/', async (c) => {
  const status = c.req.query('status');
  const projectId = c.req.query('project_id');
  const agentId = c.req.query('agent_id');

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (status) {
    conditions.push('status = ?');
    bindings.push(status);
  }
  if (projectId) {
    conditions.push('project_id = ?');
    bindings.push(projectId);
  }
  if (agentId) {
    conditions.push('assigned_agent_id = ?');
    bindings.push(agentId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM tasks ${where} ORDER BY priority DESC, created_at DESC LIMIT 100`
  )
    .bind(...bindings)
    .all();

  return c.json({ tasks: results });
});

tasksRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const task = await c.env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(id).first();
  if (!task) return c.json({ error: 'Task not found' }, 404);

  const { results: steps } = await c.env.DB.prepare(
    `SELECT * FROM task_steps WHERE task_id = ? ORDER BY step_number ASC`
  )
    .bind(id)
    .all();

  const { results: dependencies } = await c.env.DB.prepare(
    `SELECT td.depends_on_task_id, t.title, t.status
     FROM task_dependencies td
     JOIN tasks t ON t.id = td.depends_on_task_id
     WHERE td.task_id = ?`
  )
    .bind(id)
    .all();

  return c.json({ task, steps, dependencies });
});

tasksRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid task payload', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  let delegationDepth = 0;

  if (data.parent_task_id) {
    const parent = await c.env.DB.prepare(
      `SELECT delegation_depth FROM tasks WHERE id = ?`
    )
      .bind(data.parent_task_id)
      .first<{ delegation_depth: number }>();

    if (!parent) return c.json({ error: 'Parent task not found' }, 404);
    delegationDepth = parent.delegation_depth + 1;
    if (delegationDepth > 3) {
      return c.json({ error: 'Maximum delegation depth (3) exceeded — loop prevention triggered' }, 400);
    }
  }

  const taskId = newId('tsk');
  if (data.depends_on.length > 0) {
    const createsCycle = await wouldCreateCycle(c.env.DB, taskId, data.depends_on);
    if (createsCycle) {
      return c.json({ error: 'Task dependencies would create a cycle in the DAG' }, 400);
    }
  }

  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO tasks (
       id, project_id, parent_task_id, assigned_agent_id, title, description, verifiable_goal,
       priority, status, complexity, delegation_depth, max_steps, max_retries, max_budget_usd,
       due_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      taskId,
      data.project_id,
      data.parent_task_id ?? null,
      data.assigned_agent_id,
      data.title,
      data.description,
      data.verifiable_goal,
      data.priority,
      data.complexity,
      delegationDepth,
      data.max_steps,
      data.max_retries,
      data.max_budget_usd,
      data.due_at ?? null,
      now,
      now
    )
    .run();

  for (const depId of data.depends_on) {
    await c.env.DB.prepare(
      `INSERT INTO task_dependencies (task_id, depends_on_task_id, created_at) VALUES (?, ?, ?)`
    )
      .bind(taskId, depId, now)
      .run();
  }

  let enqueued = false;
  if (data.enqueue_immediately) {
    const ready = await areDependenciesSatisfied(c.env.DB, taskId);
    if (ready) {
      await c.env.DB.prepare(`UPDATE tasks SET status = 'ASSIGNED', updated_at = ? WHERE id = ?`)
        .bind(now, taskId)
        .run();
      await c.env.TASK_QUEUE.send({
        type: 'EXECUTE_TASK',
        taskId,
        projectId: data.project_id,
        agentId: data.assigned_agent_id,
        enqueuedAt: now,
      });
      enqueued = true;
    }
  }

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'TASK_CREATED',
    resourceType: 'task',
    resourceId: taskId,
    metadata: { project_id: data.project_id, assigned_agent_id: data.assigned_agent_id, enqueued },
  });

  return c.json({ id: taskId, status: enqueued ? 'ASSIGNED' : 'PENDING', enqueued }, 201);
});

tasksRouter.post('/:id/cancel', async (c) => {
  const id = c.req.param('id');
  const now = nowIso();
  const res = await c.env.DB.prepare(
    `UPDATE tasks SET status = 'CANCELLED', updated_at = ? WHERE id = ? AND status NOT IN ('COMPLETED', 'CANCELLED')`
  )
    .bind(now, id)
    .run();

  if (res.meta.changes === 0) {
    return c.json({ error: 'Task not found or already finalized' }, 404);
  }

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'TASK_CANCELLED',
    resourceType: 'task',
    resourceId: id,
  });

  return c.json({ id, status: 'CANCELLED' });
});

tasksRouter.post('/:id/retry', async (c) => {
  const id = c.req.param('id');
  const task = await c.env.DB.prepare(
    `SELECT id, project_id, assigned_agent_id, status FROM tasks WHERE id = ?`
  )
    .bind(id)
    .first<{ id: string; project_id: string; assigned_agent_id: string; status: string }>();

  if (!task) return c.json({ error: 'Task not found' }, 404);
  if (task.status !== 'FAILED' && task.status !== 'CANCELLED') {
    return c.json({ error: `Cannot retry task in status ${task.status}` }, 400);
  }

  const now = nowIso();
  await c.env.DB.prepare(
    `UPDATE tasks SET status = 'ASSIGNED', last_error = NULL, updated_at = ? WHERE id = ?`
  )
    .bind(now, id)
    .run();

  await c.env.TASK_QUEUE.send({
    type: 'EXECUTE_TASK',
    taskId: task.id,
    projectId: task.project_id,
    agentId: task.assigned_agent_id,
    enqueuedAt: now,
  });

  return c.json({ id, status: 'ASSIGNED', enqueued: true });
});
