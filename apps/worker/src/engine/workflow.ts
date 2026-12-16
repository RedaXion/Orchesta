import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { Env } from '../types/env';
import { isGlobalPaused, recordAudit } from '../lib/audit';
import { findReadyPendingTasks } from '../lib/dag';
import { newId, nowIso } from '../lib/ids';

export interface AgentWorkflowParams {
  taskId: string;
}

interface TaskRow {
  id: string;
  project_id: string;
  assigned_agent_id: string;
  title: string;
  description: string;
  verifiable_goal: string;
  status: string;
  max_steps: number;
  current_step: number;
}

/**
 * Durable multi-step task runner on Cloudflare Workflows.
 * Phase 1: Verifies durable checkpointing, D1 state transitions, R2 artifact persistence,
 * and automatic downstream DAG unblocking.
 * Phase 2 will plug the Multi-Agent LLM Loop + Tool Gateway directly into `execute-step`.
 */
export class AgentTaskWorkflow extends WorkflowEntrypoint<Env, AgentWorkflowParams> {
  async run(event: WorkflowEvent<AgentWorkflowParams>, step: WorkflowStep) {
    const { taskId } = event.payload;

    const context = await step.do('load-task-context', async () => {
      if (await isGlobalPaused(this.env.DB)) {
        return { aborted: true, reason: 'GLOBAL_PAUSE_ACTIVE' as const, task: null };
      }

      const task = await this.env.DB.prepare(
        `SELECT id, project_id, assigned_agent_id, title, description, verifiable_goal, status, max_steps, current_step
         FROM tasks WHERE id = ?`
      )
        .bind(taskId)
        .first<TaskRow>();

      if (!task) {
        return { aborted: true, reason: 'TASK_NOT_FOUND' as const, task: null };
      }
      if (task.status === 'CANCELLED' || task.status === 'COMPLETED') {
        return { aborted: true, reason: `TASK_ALREADY_${task.status}` as const, task: null };
      }

      const now = nowIso();
      await this.env.DB.prepare(
        `UPDATE tasks
         SET status = 'RUNNING', started_at = COALESCE(started_at, ?), heartbeat_at = ?, workflow_instance_id = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(now, now, event.instanceId, now, taskId)
        .run();

      return { aborted: false, reason: null, task };
    });

    if (context.aborted || !context.task) {
      return { taskId, status: 'SKIPPED', reason: context.reason };
    }

    const task = context.task;

    // Durable execution step (Phase 1 checkpoint + R2 artifact verification; Phase 2 plugs LLM agent loop)
    const executionResult = await step.do('execute-agent-step', async () => {
      const started = Date.now();
      const now = nowIso();
      const nextStepNum = task.current_step + 1;
      const summary = `[Phase 1 Engine] Durable checkpoint executed by agent "${task.assigned_agent_id}" for "${task.title}" at ${now}.`;

      const r2Key = `projects/${task.project_id}/tasks/${task.id}/step-${nextStepNum}.md`;
      const artifactBody = [
        `# Execution Checkpoint — ${task.title}`,
        ``,
        `- **Task ID:** ${task.id}`,
        `- **Project ID:** ${task.project_id}`,
        `- **Agent:** ${task.assigned_agent_id}`,
        `- **Executed At (UTC):** ${now}`,
        `- **Verifiable Goal:** ${task.verifiable_goal}`,
        ``,
        `## Output`,
        summary,
      ].join('\n');

      if (this.env.ARTIFACTS) {
        await this.env.ARTIFACTS.put(r2Key, artifactBody, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      }

      await this.env.DB.prepare(
        `INSERT INTO task_steps (id, task_id, step_number, step_type, summary, payload_r2_key, status, duration_ms, created_at)
         VALUES (?, ?, ?, 'CHECKPOINT', ?, ?, 'OK', ?, ?)`
      )
        .bind(newId('stp'), task.id, nextStepNum, summary, r2Key, Date.now() - started, now)
        .run();

      await this.env.DB.prepare(
        `INSERT INTO artifacts (id, project_id, task_id, created_by_agent_id, title, artifact_type, mime_type, r2_key, size_bytes, summary, content, created_at)
         VALUES (?, ?, ?, ?, ?, 'REPORT', 'text/markdown', ?, ?, ?, ?, ?)`
      )
        .bind(
          newId('art'),
          task.project_id,
          task.id,
          task.assigned_agent_id,
          `Output: ${task.title}`,
          r2Key,
          new TextEncoder().encode(artifactBody).byteLength,
          summary,
          this.env.ARTIFACTS ? null : artifactBody,
          now
        )
        .run();

      return { nextStepNum, summary, r2Key };
    });

    // Finalize task & unblock any dependent DAG tasks
    await step.do('finalize-and-unblock-dag', async () => {
      const now = nowIso();
      await this.env.DB.prepare(
        `UPDATE tasks
         SET status = 'COMPLETED', current_step = ?, result_summary = ?, result_r2_key = ?,
             heartbeat_at = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(
          executionResult.nextStepNum,
          executionResult.summary,
          executionResult.r2Key,
          now,
          now,
          now,
          task.id
        )
        .run();

      await recordAudit(this.env.DB, {
        actorType: 'AGENT',
        actorId: task.assigned_agent_id,
        action: 'TASK_COMPLETED',
        resourceType: 'task',
        resourceId: task.id,
        metadata: { r2_key: executionResult.r2Key },
      });

      // Immediately dispatch newly unblocked tasks in the DAG
      const unblocked = await findReadyPendingTasks(this.env.DB, 5);
      for (const nextTask of unblocked) {
        const res = await this.env.DB.prepare(
          `UPDATE tasks SET status = 'ASSIGNED', updated_at = ? WHERE id = ? AND status = 'PENDING'`
        )
          .bind(now, nextTask.id)
          .run();

        if (res.meta.changes > 0) {
          await this.env.TASK_QUEUE.send({
            type: 'EXECUTE_TASK',
            taskId: nextTask.id,
            projectId: nextTask.project_id,
            agentId: nextTask.assigned_agent_id,
            enqueuedAt: now,
          });
        }
      }
    });

    return { taskId, status: 'COMPLETED', artifact: executionResult.r2Key };
  }
}
