import { Hono } from 'hono';
import type { Env } from '../types/env';
import { nowIso } from '../lib/ids';
import { computeNextRunUtc } from '../lib/cron-parser';
import {
  buildDefaultStarterGraph,
  executeProjectGraph,
  topologicalSort,
  type GraphEdge,
  type GraphNode,
} from '../engine/graph-runner';

export const graphsRouter = new Hono<{ Bindings: Env }>();

graphsRouter.get('/:id/graph', async (c) => {
  const projectId = c.req.param('id');
  const project = await c.env.DB.prepare(`SELECT id, name, objective, status FROM projects WHERE id = ?`)
    .bind(projectId)
    .first<{ id: string; name: string; objective: string; status: string }>();
  if (!project) return c.json({ error: 'Project not found' }, 404);

  let graph = await c.env.DB.prepare(`SELECT * FROM project_graphs WHERE project_id = ?`)
    .bind(projectId)
    .first<{ nodes_json: string; edges_json: string; viewport_json: string; version: number; updated_at: string }>();

  if (!graph) {
    const starter = buildDefaultStarterGraph(project.name, project.objective);
    const now = nowIso();
    await c.env.DB.prepare(
      `INSERT INTO project_graphs (project_id, nodes_json, edges_json, viewport_json, version, updated_at)
       VALUES (?, ?, ?, '{"x":0,"y":0,"zoom":0.9}', 1, ?)`
    )
      .bind(projectId, JSON.stringify(starter.nodes), JSON.stringify(starter.edges), now)
      .run();

    graph = {
      nodes_json: JSON.stringify(starter.nodes),
      edges_json: JSON.stringify(starter.edges),
      viewport_json: '{"x":0,"y":0,"zoom":0.9}',
      version: 1,
      updated_at: now,
    };
  }

  const { results: runs } = await c.env.DB.prepare(
    `SELECT * FROM graph_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT 10`
  )
    .bind(projectId)
    .all<{ id: string; status: string; started_at: string; completed_at: string | null; summary: string | null }>();

  let latestNodeRuns: unknown[] = [];
  if (runs.length > 0) {
    const nr = await c.env.DB.prepare(
      `SELECT * FROM graph_node_runs WHERE run_id = ? ORDER BY executed_at ASC`
    )
      .bind(runs[0].id)
      .all();
    latestNodeRuns = nr.results;
  }

  return c.json({
    project,
    nodes: JSON.parse(graph.nodes_json) as GraphNode[],
    edges: JSON.parse(graph.edges_json) as GraphEdge[],
    viewport: JSON.parse(graph.viewport_json),
    version: graph.version,
    updated_at: graph.updated_at,
    runs,
    latest_node_runs: latestNodeRuns,
  });
});

graphsRouter.put('/:id/graph', async (c) => {
  const projectId = c.req.param('id');
  const body = await c.req
    .json<{ nodes?: GraphNode[]; edges?: GraphEdge[]; viewport?: Record<string, number> }>()
    .catch(() => null);

  if (!body || !Array.isArray(body.nodes) || !Array.isArray(body.edges)) {
    return c.json({ error: 'nodes and edges arrays are required' }, 400);
  }

  // Validate DAG has no cycles before saving
  try {
    topologicalSort(body.nodes, body.edges);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO project_graphs (project_id, nodes_json, edges_json, viewport_json, version, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       nodes_json = excluded.nodes_json,
       edges_json = excluded.edges_json,
       viewport_json = excluded.viewport_json,
       version = project_graphs.version + 1,
       updated_at = excluded.updated_at`
  )
    .bind(
      projectId,
      JSON.stringify(body.nodes),
      JSON.stringify(body.edges),
      JSON.stringify(body.viewport ?? { x: 0, y: 0, zoom: 0.9 }),
      now
    )
    .run();

  // Sync optional Cron Trigger from trigger node into `schedules` table so Master Cron runs the graph 24/7!
  const triggerNode = body.nodes.find((n) => n.data?.nodeType === 'trigger');
  const cronExpr = (triggerNode?.data?.cronExpression ?? '').trim();
  const scheduleId = `sch_graph_${projectId}`;
  if (cronExpr) {
    try {
      const nextRunAt = computeNextRunUtc(cronExpr, new Date());
      await c.env.DB.prepare(
        `INSERT INTO schedules (id, name, cron_expression, project_id, target_agent_id, task_template_json, enabled, next_run_at, created_at)
         VALUES (?, ?, ?, ?, 'ceo', ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET cron_expression = excluded.cron_expression, enabled = 1, next_run_at = excluded.next_run_at`
      )
        .bind(
          scheduleId,
          `Flujo Automático: ${projectId}`,
          cronExpr,
          projectId,
          JSON.stringify({ type: 'RUN_PROJECT_GRAPH', project_id: projectId }),
          nextRunAt,
          now
        )
        .run();
    } catch {
      return c.json({ error: `Expresión cron inválida en el nodo Trigger: "${cronExpr}" (usa 5 campos, ej: "0 12 * * 0")` }, 400);
    }
  } else {
    await c.env.DB.prepare(`UPDATE schedules SET enabled = 0 WHERE id = ?`).bind(scheduleId).run();
  }

  return c.json({ project_id: projectId, saved: true, cron_enabled: Boolean(cronExpr), updated_at: now });
});

graphsRouter.post('/:id/graph/run', async (c) => {
  const projectId = c.req.param('id');
  const project = await c.env.DB.prepare(`SELECT id, name, objective FROM projects WHERE id = ?`)
    .bind(projectId)
    .first<{ id: string; name: string; objective: string }>();
  if (!project) return c.json({ error: 'Project not found' }, 404);

  const graph = await c.env.DB.prepare(`SELECT nodes_json, edges_json FROM project_graphs WHERE project_id = ?`)
    .bind(projectId)
    .first<{ nodes_json: string; edges_json: string }>();

  const { nodes, edges } = graph
    ? { nodes: JSON.parse(graph.nodes_json) as GraphNode[], edges: JSON.parse(graph.edges_json) as GraphEdge[] }
    : buildDefaultStarterGraph(project.name, project.objective);

  try {
    const result = await executeProjectGraph(c.env, project, nodes, edges, 'MANUAL');
    return c.json(result);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

graphsRouter.get('/:id/graph/runs/:runId', async (c) => {
  const runId = c.req.param('runId');
  const run = await c.env.DB.prepare(`SELECT * FROM graph_runs WHERE id = ?`).bind(runId).first();
  if (!run) return c.json({ error: 'Run not found' }, 404);

  const { results: nodeRuns } = await c.env.DB.prepare(
    `SELECT * FROM graph_node_runs WHERE run_id = ? ORDER BY executed_at ASC`
  )
    .bind(runId)
    .all();

  return c.json({ run, node_runs: nodeRuns });
});
