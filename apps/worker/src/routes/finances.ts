import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { recordAudit } from '../lib/audit';

export const financesRouter = new Hono<{ Bindings: Env }>();

const CreateFinanceSchema = z.object({
  entry_type: z.enum(['INCOME', 'EXPENSE', 'DEBT']),
  title: z.string().min(2).max(160),
  counterparty: z.string().max(120).optional().default(''),
  amount_clp: z.number().int().positive(),
  recurrence: z.enum(['ONCE', 'WEEKLY', 'MONTHLY']).optional().default('ONCE'),
  notes: z.string().max(1000).optional().default(''),
});

const UpdateFinanceSchema = z.object({
  title: z.string().min(2).max(160).optional(),
  counterparty: z.string().max(120).optional(),
  status: z.enum(['ACTIVE', 'PAID', 'CANCELLED']).optional(),
  amount_clp: z.number().int().min(0).optional(),
  abono_clp: z.number().int().positive().optional(),
  recurrence: z.enum(['ONCE', 'WEEKLY', 'MONTHLY']).optional(),
  notes: z.string().max(1000).optional(),
});

interface FinanceRow {
  id: string;
  entry_type: 'INCOME' | 'EXPENSE' | 'DEBT';
  title: string;
  counterparty: string;
  amount_clp: number;
  recurrence: 'ONCE' | 'WEEKLY' | 'MONTHLY';
  status: 'ACTIVE' | 'PAID' | 'CANCELLED';
  notes: string;
  created_at: string;
}

financesRouter.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM personal_finances ORDER BY CASE status WHEN 'ACTIVE' THEN 1 ELSE 2 END, created_at DESC LIMIT 100`
  ).all<FinanceRow>();

  let totalActiveDebtClp = 0;
  let totalPaidDebtClp = 0;
  let estimatedMonthlyIncomeClp = 0;
  let totalExpensesClp = 0;

  for (const row of results) {
    if (row.entry_type === 'DEBT') {
      if (row.status === 'ACTIVE') totalActiveDebtClp += row.amount_clp;
      if (row.status === 'PAID') totalPaidDebtClp += row.amount_clp;
    } else if (row.entry_type === 'INCOME' && row.status === 'ACTIVE') {
      if (row.recurrence === 'WEEKLY') estimatedMonthlyIncomeClp += row.amount_clp * 4;
      else estimatedMonthlyIncomeClp += row.amount_clp;
    } else if (row.entry_type === 'EXPENSE' && row.status === 'ACTIVE') {
      totalExpensesClp += row.amount_clp;
    }
  }

  return c.json({
    entries: results,
    summary: {
      currency: 'CLP',
      total_active_debt_clp: totalActiveDebtClp,
      total_paid_debt_clp: totalPaidDebtClp,
      estimated_monthly_income_clp: estimatedMonthlyIncomeClp,
      total_expenses_clp: totalExpensesClp,
    },
  });
});

financesRouter.post('/', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateFinanceSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid finance entry', details: parsed.error.flatten() }, 400);
  }

  const d = parsed.data;
  const id = newId('fin');
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO personal_finances (id, entry_type, title, counterparty, amount_clp, recurrence, status, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)`
  )
    .bind(id, d.entry_type, d.title, d.counterparty, d.amount_clp, d.recurrence, d.notes, now, now)
    .run();

  await recordAudit(c.env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'FINANCE_ENTRY_CREATED',
    resourceType: 'personal_finance',
    resourceId: id,
    metadata: { type: d.entry_type, amount_clp: d.amount_clp },
  });

  return c.json({ id, status: 'ACTIVE' }, 201);
});

financesRouter.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateFinanceSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid update' }, 400);

  const now = nowIso();

  // Support partial debt payment (abono_clp) cleanly
  if (parsed.data.abono_clp) {
    const existing = await c.env.DB.prepare(
      `SELECT amount_clp, notes FROM personal_finances WHERE id = ?`
    )
      .bind(id)
      .first<{ amount_clp: number; notes: string }>();
    if (!existing) return c.json({ error: 'Not found' }, 404);
    const remaining = Math.max(0, existing.amount_clp - parsed.data.abono_clp);
    const nextStatus = remaining === 0 ? 'PAID' : 'ACTIVE';
    const nextNotes = `${existing.notes ? existing.notes + ' | ' : ''}Abono $${parsed.data.abono_clp.toLocaleString('es-CL')} CLP`;
    await c.env.DB.prepare(
      `UPDATE personal_finances SET amount_clp = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?`
    )
      .bind(remaining, nextStatus, nextNotes, now, id)
      .run();
    return c.json({ id, amount_clp: remaining, status: nextStatus });
  }

  const updates: string[] = [];
  const binds: unknown[] = [];
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined && k !== 'abono_clp') {
      updates.push(`${k} = ?`);
      binds.push(v);
    }
  }
  if (updates.length === 0) return c.json({ error: 'No changes' }, 400);
  updates.push('updated_at = ?');
  binds.push(now, id);

  const res = await c.env.DB.prepare(`UPDATE personal_finances SET ${updates.join(', ')} WHERE id = ?`)
    .bind(...binds)
    .run();

  if (res.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ id, updated: true });
});

financesRouter.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(`DELETE FROM personal_finances WHERE id = ?`).bind(id).run();
  if (res.meta.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ id, deleted: true });
});
