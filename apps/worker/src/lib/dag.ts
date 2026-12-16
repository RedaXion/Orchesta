/**
 * DAG (Directed Acyclic Graph) utilities for task dependencies.
 * Prevents circular task chains before inserting dependencies into D1.
 */

export async function wouldCreateCycle(
  db: D1Database,
  taskId: string,
  dependsOnIds: string[]
): Promise<boolean> {
  if (dependsOnIds.length === 0) return false;
  if (dependsOnIds.includes(taskId)) return true;

  // BFS/DFS upward from dependsOnIds to verify none transitively depends on taskId
  const visited = new Set<string>();
  const queue = [...dependsOnIds];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);

    const { results } = await db
      .prepare(`SELECT depends_on_task_id FROM task_dependencies WHERE task_id = ?`)
      .bind(current)
      .all<{ depends_on_task_id: string }>();

    for (const row of results) {
      if (row.depends_on_task_id === taskId) return true;
      if (!visited.has(row.depends_on_task_id)) {
        queue.push(row.depends_on_task_id);
      }
    }
  }

  return false;
}

export async function areDependenciesSatisfied(
  db: D1Database,
  taskId: string
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS pending_count
       FROM task_dependencies td
       JOIN tasks dep ON dep.id = td.depends_on_task_id
       WHERE td.task_id = ? AND dep.status <> 'COMPLETED'`
    )
    .bind(taskId)
    .first<{ pending_count: number }>();

  return (row?.pending_count ?? 0) === 0;
}

/**
 * Finds PENDING tasks whose dependencies are all COMPLETED and whose project/agent are ACTIVE.
 */
export async function findReadyPendingTasks(
  db: D1Database,
  limit = 10
): Promise<Array<{ id: string; project_id: string; assigned_agent_id: string }>> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.project_id, t.assigned_agent_id
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN agents a ON a.id = t.assigned_agent_id
       WHERE t.status = 'PENDING'
         AND p.status = 'ACTIVE'
         AND a.status = 'ACTIVE'
         AND NOT EXISTS (
           SELECT 1
           FROM task_dependencies td
           JOIN tasks dep ON dep.id = td.depends_on_task_id
           WHERE td.task_id = t.id AND dep.status <> 'COMPLETED'
         )
       ORDER BY t.priority DESC, t.created_at ASC
       LIMIT ?`
    )
    .bind(limit)
    .all<{ id: string; project_id: string; assigned_agent_id: string }>();

  return results;
}
