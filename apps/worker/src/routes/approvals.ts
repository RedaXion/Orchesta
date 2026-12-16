import { Hono } from 'hono';
import { DecideApprovalSchema } from '@orchesta/shared';
import type { Env } from '../types/env';
import { nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';

export const approvalsRouter = new Hono<{ Bindings: Env }>();

approvalsRouter.get('/', async (c) => {
  const status = c.req.query('status') ?? 'PENDING';
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC LIMIT 50`
  )
    .bind(status)
    .all();

  return c.json({ approvals: results });
});

approvalsRouter.post('/:id/decide', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = DecideApprovalSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid decision payload', details: parsed.error.flatten() }, 400);
  }

  const approval = await c.env.DB.prepare(
    `SELECT a.id, a.task_id, a.status, t.workflow_instance_id
     FROM approvals a
     JOIN tasks t ON t.id = a.task_id
     WHERE a.id = ?`
  )
    .bind(id)
    .first<{ id: string; task_id: string; status: string; workflow_instance_id: string | null }>();

  if (!approval) return c.json({ error: 'Approval not found' }, 404);
  if (approval.status !== 'PENDING') {
    return c.json({ error: `Approval already decided (${approval.status})` }, 409);
  }

  const now = nowIso();
  await c.env.DB.prepare(
    `UPDATE approvals SET status = ?, decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?`
  )
    .bind(parsed.data.decision, parsed.data.decided_by, parsed.data.decision_note ?? null, now, id)
    .run();

  const nextTaskStatus = parsed.data.decision === 'APPROVED' ? 'RUNNING' : 'CANCELLED';
  await c.env.DB.prepare(`UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?`)
    .bind(nextTaskStatus, now, approval.task_id)
    .run();

  // Signal paused Cloudflare Workflow if attached
  if (approval.workflow_instance_id) {
    try {
      const instance = await c.env.AGENT_WORKFLOW.get(approval.workflow_instance_id);
      await instance.sendEvent({
        type: 'approval-decision',
        payload: {
          approvalId: id,
          decision: parsed.data.decision,
          note: parsed.data.decision_note ?? null,
        },
      });
    } catch {
      // Workflow may already have finished or expired; state is already persisted in D1
    }
  }

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: parsed.data.decided_by,
    action: `APPROVAL_${parsed.data.decision}`,
    resourceType: 'approval',
    resourceId: id,
    metadata: { task_id: approval.task_id, note: parsed.data.decision_note },
  });

  return c.json({ id, status: parsed.data.decision, task_status: nextTaskStatus });
});
