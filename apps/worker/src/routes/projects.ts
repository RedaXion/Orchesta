import { Hono } from 'hono';
import { CreateProjectSchema, UpdateProjectSchema } from '@orchesta/shared';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';

export const projectsRouter = new Hono<{ Bindings: Env }>();

projectsRouter.get('/', async (c) => {
  const status = c.req.query('status');
  const query = status
    ? c.env.DB.prepare(`SELECT * FROM projects WHERE status = ? ORDER BY priority DESC, created_at DESC`).bind(status)
    : c.env.DB.prepare(`SELECT * FROM projects ORDER BY priority DESC, created_at DESC LIMIT 100`);

  const { results } = await query.all();
  return c.json({ projects: results });
});

projectsRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const project = await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ?`).bind(id).first();
  if (!project) return c.json({ error: 'Project not found' }, 404);

  const { results: tasks } = await c.env.DB.prepare(
    `SELECT id, title, assigned_agent_id, status, priority, current_step, max_steps, spent_usd, created_at
     FROM tasks WHERE project_id = ? ORDER BY priority DESC, created_at ASC`
  )
    .bind(id)
    .all();

  const { results: artifacts } = await c.env.DB.prepare(
    `SELECT id, title, artifact_type, mime_type, r2_key, size_bytes, summary, created_at
     FROM artifacts WHERE project_id = ? ORDER BY created_at DESC`
  )
    .bind(id)
    .all();

  return c.json({ project, tasks, artifacts });
});

projectsRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid project payload', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  const projectId = newId('prj');
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO projects (id, name, objective, context_summary, status, priority, owner_agent_id, budget_usd, data_sensitivity, repo_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      projectId,
      data.name,
      data.objective,
      data.context_summary,
      data.priority,
      data.owner_agent_id,
      data.budget_usd,
      data.data_sensitivity,
      data.repo_url ?? null,
      now,
      now
    )
    .run();

  let kickoffTaskId: string | null = null;
  if (data.auto_kickoff) {
    kickoffTaskId = newId('tsk');
    await c.env.DB.prepare(
      `INSERT INTO tasks (id, project_id, assigned_agent_id, title, description, verifiable_goal, priority, status, complexity, max_budget_usd, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ASSIGNED', 'MEDIUM', ?, ?, ?)`
    )
      .bind(
        kickoffTaskId,
        projectId,
        data.owner_agent_id,
        `Planificar proyecto: ${data.name}`,
        `Objetivo general: ${data.objective}`,
        'Generar plan estructurado (DAG de subtareas) y asignar departamentos responsables.',
        data.priority,
        data.budget_usd,
        now,
        now
      )
      .run();

    await c.env.TASK_QUEUE.send({
      type: 'EXECUTE_TASK',
      taskId: kickoffTaskId,
      projectId,
      agentId: data.owner_agent_id,
      enqueuedAt: now,
    });
  }

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'PROJECT_CREATED',
    resourceType: 'project',
    resourceId: projectId,
    metadata: { name: data.name, kickoffTaskId },
  });

  return c.json({ id: projectId, kickoff_task_id: kickoffTaskId, status: 'ACTIVE' }, 201);
});

projectsRouter.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid update payload', details: parsed.error.flatten() }, 400);
  }

  const existing = await c.env.DB.prepare(`SELECT id FROM projects WHERE id = ?`).bind(id).first();
  if (!existing) return c.json({ error: 'Project not found' }, 404);

  const updates: string[] = [];
  const values: unknown[] = [];

  for (const [key, val] of Object.entries(parsed.data)) {
    if (val !== undefined) {
      updates.push(`${key} = ?`);
      values.push(val);
    }
  }

  if (updates.length === 0) return c.json({ error: 'No fields to update' }, 400);

  updates.push(`updated_at = ?`);
  values.push(nowIso(), id);

  await c.env.DB.prepare(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`)
    .bind(...values)
    .run();

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'PROJECT_UPDATED',
    resourceType: 'project',
    resourceId: id,
    metadata: parsed.data as Record<string, unknown>,
  });

  return c.json({ id, updated: true });
});
