import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { callTier0Llm } from '../lib/llm';
import { recordAudit } from '../lib/audit';

export const personalTasksRouter = new Hono<{ Bindings: Env }>();

const CreatePersonalTaskSchema = z.object({
  title: z.string().min(2).max(200),
  notes: z.string().max(2000).optional().default(''),
  micro_step: z.string().max(300).optional().default(''),
  bucket: z.enum(['TODAY_FOCUS', 'INBOX', 'UPCOMING', 'DONE']).optional().default('INBOX'),
  priority: z.number().int().min(1).max(10).optional().default(5),
  due_at: z.string().optional(),
  reminder_at: z.string().optional(),
  source: z.enum(['MANUAL', 'CHAT', 'EMAIL', 'AGENT']).optional().default('MANUAL'),
});

const UpdatePersonalTaskSchema = z.object({
  title: z.string().min(2).max(200).optional(),
  notes: z.string().max(2000).optional(),
  micro_step: z.string().max(300).optional(),
  bucket: z.enum(['TODAY_FOCUS', 'INBOX', 'UPCOMING', 'DONE']).optional(),
  priority: z.number().int().min(1).max(10).optional(),
  due_at: z.string().nullable().optional(),
  reminder_at: z.string().nullable().optional(),
  status: z.enum(['OPEN', 'DONE', 'ARCHIVED']).optional(),
});

personalTasksRouter.get('/', async (c) => {
  const bucket = c.req.query('bucket');
  const status = c.req.query('status');

  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (bucket) {
    clauses.push('bucket = ?');
    binds.push(bucket);
  }
  if (status) {
    clauses.push('status = ?');
    binds.push(status);
  } else {
    clauses.push(`status <> 'ARCHIVED'`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM personal_tasks ${where} ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 WHEN 'INBOX' THEN 2 WHEN 'UPCOMING' THEN 3 ELSE 4 END, priority DESC, created_at DESC LIMIT 100`
  )
    .bind(...binds)
    .all();

  return c.json({ tasks: results });
});

personalTasksRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreatePersonalTaskSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid personal task', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  const id = newId('ptk');
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO personal_tasks (id, title, notes, micro_step, bucket, priority, due_at, reminder_at, source, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
  )
    .bind(
      id,
      data.title,
      data.notes,
      data.micro_step,
      data.bucket,
      data.priority,
      data.due_at ?? null,
      data.reminder_at ?? null,
      data.source,
      now,
      now
    )
    .run();

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'PERSONAL_TASK_CREATED',
    resourceType: 'personal_task',
    resourceId: id,
    metadata: { title: data.title, bucket: data.bucket },
  });

  return c.json({ id, status: 'OPEN', bucket: data.bucket }, 201);
});

personalTasksRouter.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdatePersonalTaskSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid update', details: parsed.error.flatten() }, 400);
  }

  const updates: string[] = [];
  const binds: unknown[] = [];
  const now = nowIso();

  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) {
      updates.push(`${k} = ?`);
      binds.push(v);
    }
  }

  if (parsed.data.status === 'DONE' || parsed.data.bucket === 'DONE') {
    updates.push(`status = 'DONE'`, `bucket = 'DONE'`, `completed_at = ?`);
    binds.push(now);
  } else if (parsed.data.status === 'OPEN') {
    updates.push(`completed_at = NULL`);
  }

  if (updates.length === 0) return c.json({ error: 'No changes' }, 400);
  updates.push(`updated_at = ?`);
  binds.push(now, id);

  const res = await c.env.DB.prepare(`UPDATE personal_tasks SET ${updates.join(', ')} WHERE id = ?`)
    .bind(...binds)
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ id, updated: true });
});

personalTasksRouter.post('/:id/micro-step', async (c) => {
  const id = c.req.param('id');
  const task = await c.env.DB.prepare(`SELECT title, notes FROM personal_tasks WHERE id = ?`)
    .bind(id)
    .first<{ title: string; notes: string }>();
  if (!task) return c.json({ error: 'Not found' }, 404);

  const llm = await callTier0Llm(
    c.env,
    [
      {
        role: 'system',
        content:
          'Eres un coach anti-procrastinacion. Dada una tarea, responde SOLO con una unica accion fisica concreta que tome menos de 5 minutos para empezar hoy. Maximo 18 palabras, en espanol, sin comillas.',
      },
      { role: 'user', content: `Tarea: ${task.title}\nNotas: ${task.notes}` },
    ],
    { maxTokens: 80, agentId: 'ceo' }
  );

  const microStep = llm.text.replace(/^["']|["']$/g, '').slice(0, 240);
  await c.env.DB.prepare(`UPDATE personal_tasks SET micro_step = ?, updated_at = ? WHERE id = ?`)
    .bind(microStep, nowIso(), id)
    .run();

  return c.json({ id, micro_step: microStep });
});

personalTasksRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(`DELETE FROM personal_tasks WHERE id = ?`).bind(id).run();
  if (res.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ id, deleted: true });
});
