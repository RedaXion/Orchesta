import type { Env } from '../types/env';
import { isGlobalPaused, recordAudit } from '../lib/audit';
import { findReadyPendingTasks } from '../lib/dag';
import { computeNextRunUtc } from '../lib/cron-parser';
import { newId, nowIso } from '../lib/ids';
import { getOwnerTelegramChatId, sendTelegramMessage } from '../routes/telegram';
import { executeProjectGraph, type GraphEdge, type GraphNode } from './graph-runner';

interface DueSchedule {
  id: string;
  name: string;
  cron_expression: string;
  project_id: string;
  target_agent_id: string;
  task_template_json: string;
}

interface StalledTask {
  id: string;
  project_id: string;
  assigned_agent_id: string;
  retry_count: number;
  max_retries: number;
}

/**
 * Master Heartbeat Cron (runs every 5 minutes via a single Cloudflare Cron Trigger).
 * 1. Checks Global Kill Switch.
 * 2. Fires due recurring schedules from D1.
 * 3. Dispatches ready PENDING tasks whose DAG dependencies are COMPLETED.
 * 4. Recovers stalled RUNNING tasks with expired heartbeats.
 */
export async function runMasterHeartbeat(env: Env): Promise<{
  skipped: boolean;
  schedulesTriggered: number;
  tasksDispatched: number;
  stalledRecovered: number;
}> {
  if (await isGlobalPaused(env.DB)) {
    return { skipped: true, schedulesTriggered: 0, tasksDispatched: 0, stalledRecovered: 0 };
  }

  const now = nowIso();
  let schedulesTriggered = 0;
  let tasksDispatched = 0;
  let stalledRecovered = 0;

  // 1. Evaluate due schedules
  const { results: dueSchedules } = await env.DB.prepare(
    `SELECT id, name, cron_expression, project_id, target_agent_id, task_template_json
     FROM schedules
     WHERE enabled = 1 AND next_run_at <= ?
     ORDER BY next_run_at ASC
     LIMIT 10`
  )
    .bind(now)
    .all<DueSchedule>();

  for (const sch of dueSchedules) {
    try {
      const tpl = JSON.parse(sch.task_template_json) as {
        type?: string;
        project_id?: string;
        title?: string;
        description?: string;
        verifiable_goal?: string;
        priority?: number;
        complexity?: string;
      };
      const nextRunAt = computeNextRunUtc(sch.cron_expression, new Date());

      if (tpl.type === 'RUN_PROJECT_GRAPH' && sch.project_id) {
        const [project, graph] = await Promise.all([
          env.DB.prepare(`SELECT id, name, objective FROM projects WHERE id = ?`)
            .bind(sch.project_id)
            .first<{ id: string; name: string; objective: string }>(),
          env.DB.prepare(`SELECT nodes_json, edges_json FROM project_graphs WHERE project_id = ?`)
            .bind(sch.project_id)
            .first<{ nodes_json: string; edges_json: string }>(),
        ]);
        if (project && graph) {
          await executeProjectGraph(
            env,
            project,
            JSON.parse(graph.nodes_json) as GraphNode[],
            JSON.parse(graph.edges_json) as GraphEdge[],
            'CRON'
          );
        }
      } else {
        const taskId = newId('tsk');
        await env.DB.prepare(
          `INSERT INTO tasks (id, project_id, assigned_agent_id, title, description, verifiable_goal, priority, status, complexity, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`
        )
          .bind(
            taskId,
            sch.project_id,
            sch.target_agent_id,
            tpl.title ?? sch.name,
            tpl.description ?? sch.name,
            tpl.verifiable_goal ?? 'Completar tarea programada',
            tpl.priority ?? 5,
            tpl.complexity ?? 'LOW',
            now,
            now
          )
          .run();
      }

      await env.DB.prepare(
        `UPDATE schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?`
      )
        .bind(now, nextRunAt, sch.id)
        .run();

      schedulesTriggered++;
    } catch (err) {
      await recordAudit(env.DB, {
        actorType: 'SYSTEM',
        actorId: 'master_cron',
        action: 'SCHEDULE_TRIGGER_ERROR',
        resourceType: 'schedule',
        resourceId: sch.id,
        metadata: { error: (err as Error).message },
      });
    }
  }

  // 2. Dispatch ready PENDING tasks (all DAG dependencies satisfied)
  const readyTasks = await findReadyPendingTasks(env.DB, 10);
  for (const t of readyTasks) {
    const updated = await env.DB.prepare(
      `UPDATE tasks SET status = 'ASSIGNED', updated_at = ? WHERE id = ? AND status = 'PENDING'`
    )
      .bind(now, t.id)
      .run();

    if (updated.meta.changes > 0) {
      await env.TASK_QUEUE.send({
        type: 'EXECUTE_TASK',
        taskId: t.id,
        projectId: t.project_id,
        agentId: t.assigned_agent_id,
        enqueuedAt: now,
      });
      tasksDispatched++;
    }
  }

  // 3. Recover stalled RUNNING tasks (heartbeat older than 15 minutes)
  const cutoffIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { results: stalledTasks } = await env.DB.prepare(
    `SELECT id, project_id, assigned_agent_id, retry_count, max_retries
     FROM tasks
     WHERE status = 'RUNNING' AND heartbeat_at IS NOT NULL AND heartbeat_at < ?
     LIMIT 10`
  )
    .bind(cutoffIso)
    .all<StalledTask>();

  for (const st of stalledTasks) {
    if (st.retry_count < st.max_retries) {
      await env.DB.prepare(
        `UPDATE tasks
         SET status = 'ASSIGNED', retry_count = retry_count + 1, last_error = 'Recovered from stalled heartbeat', updated_at = ?
         WHERE id = ?`
      )
        .bind(now, st.id)
        .run();

      await env.TASK_QUEUE.send({
        type: 'EXECUTE_TASK',
        taskId: st.id,
        projectId: st.project_id,
        agentId: st.assigned_agent_id,
        enqueuedAt: now,
      });
    } else {
      await env.DB.prepare(
        `UPDATE tasks
         SET status = 'FAILED', last_error = 'Max retries exceeded after stalled heartbeat', updated_at = ?
         WHERE id = ?`
      )
        .bind(now, st.id)
        .run();
    }
    stalledRecovered++;
  }

  // 4. Proactive Morning Briefing on Telegram at 08:00 Chile (11:00 UTC) once per day
  const nowDate = new Date();
  const todayUtc = now.slice(0, 10);
  if (nowDate.getUTCHours() === 11 && nowDate.getUTCMinutes() < 15) {
    const ownerChatId = await getOwnerTelegramChatId(env);
    if (ownerChatId) {
      const lastSent = await env.DB.prepare(
        `SELECT value_json FROM system_settings WHERE key = 'telegram.last_briefing_date'`
      ).first<{ value_json: string }>();
      const lastDate = lastSent ? JSON.parse(lastSent.value_json) : '';
      if (lastDate !== todayUtc) {
        const [tasksRes, emailsRes, debtsRes] = await Promise.all([
          env.DB.prepare(
            `SELECT title, micro_step FROM personal_tasks WHERE status = 'OPEN' ORDER BY CASE bucket WHEN 'TODAY_FOCUS' THEN 1 ELSE 2 END, priority DESC LIMIT 3`
          ).all<{ title: string; micro_step: string }>(),
          env.DB.prepare(
            `SELECT provider, subject FROM emails WHERE is_read = 0 ORDER BY received_at DESC LIMIT 3`
          ).all<{ provider: string; subject: string }>(),
          env.DB.prepare(
            `SELECT COALESCE(SUM(amount_clp), 0) AS total FROM personal_finances WHERE entry_type = 'DEBT' AND status = 'ACTIVE'`
          ).first<{ total: number }>(),
        ]);

        const daysToInternado = Math.max(
          0,
          Math.ceil((new Date('2027-01-04T08:00:00-03:00').getTime() - Date.now()) / (1000 * 60 * 60 * 24))
        );

        const briefing = [
          `☀️ Buenos días Christopher (Internado Med. Interna en ${daysToInternado} días)`,
          ``,
          `🔥 Tu Foco de Hoy:`,
          ...(tasksRes.results.length > 0
            ? tasksRes.results.map((t, i) => `${i + 1}. ${t.title}${t.micro_step ? ` (⚡ ${t.micro_step})` : ''}`)
            : ['• Sin pendientes urgentes.']),
          ``,
          `📬 Correos sin leer (${emailsRes.results.length}):`,
          ...(emailsRes.results.length > 0
            ? emailsRes.results.map((e) => `• [${e.provider}] ${e.subject}`)
            : ['• Bandeja limpia.']),
          ``,
          `💰 Deudas activas: $${(debtsRes?.total ?? 0).toLocaleString('es-CL')} CLP`,
        ].join('\n');

        await sendTelegramMessage(env, briefing, ownerChatId);
        await env.DB.prepare(
          `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('telegram.last_briefing_date', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
        )
          .bind(JSON.stringify(todayUtc), now)
          .run();
      }
    }
  }

  return { skipped: false, schedulesTriggered, tasksDispatched, stalledRecovered };
}
