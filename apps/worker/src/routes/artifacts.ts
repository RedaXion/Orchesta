import { Hono } from 'hono';
import type { Env } from '../types/env';

export const artifactsRouter = new Hono<{ Bindings: Env }>();

artifactsRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, project_id, created_by_agent_id, title, artifact_type, mime_type, size_bytes, summary, created_at
     FROM artifacts ORDER BY created_at DESC LIMIT 50`
  ).all();
  return c.json({ artifacts: results });
});

artifactsRouter.get('/:id', async (c) => {
  const id = c.req.param('id');
  const art = await c.env.DB.prepare(`SELECT * FROM artifacts WHERE id = ?`)
    .bind(id)
    .first<{
      id: string;
      title: string;
      artifact_type: string;
      mime_type: string;
      r2_key: string;
      summary: string;
      content: string | null;
      created_at: string;
    }>();

  if (!art) return c.json({ error: 'Artifact not found' }, 404);

  let content = art.content ?? '';
  if (!content && c.env.ARTIFACTS) {
    const obj = await c.env.ARTIFACTS.get(art.r2_key);
    if (obj) content = await obj.text();
  }

  return c.json({
    artifact: {
      id: art.id,
      title: art.title,
      artifact_type: art.artifact_type,
      mime_type: art.mime_type,
      summary: art.summary,
      content,
      created_at: art.created_at,
    },
  });
});

artifactsRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(`DELETE FROM artifacts WHERE id = ?`).bind(id).run();
  if (res.meta.changes === 0) return c.json({ error: 'Artifact not found' }, 404);
  return c.json({ id, deleted: true });
});
