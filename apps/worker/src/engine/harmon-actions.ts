import { newId } from '../lib/ids';

export interface HarmonAction {
  type: string;
  id?: string;
  title?: string;
  bucket?: string;
  micro_step?: string;
  amount_clp?: number;
  entry_type?: string;
  counterparty?: string;
  recurrence?: string;
  name?: string;
  objective?: string;
  content?: string;
}

export interface ExecutedAction {
  type: string;
  label: string;
  resourceId: string;
}

export interface TaskCtx {
  id: string;
  title: string;
  bucket: string;
}

export interface FinanceCtx {
  id: string;
  entry_type: string;
  title: string;
  counterparty: string;
  amount_clp: number;
  recurrence: string;
}

const STOPWORDS = new Set([
  'que', 'los', 'las', 'del', 'con', 'para', 'por', 'una', 'uno', 'unos', 'unas', 'mis', 'tus',
  'sus', 'hoy', 'este', 'esta', 'esto', 'eso', 'esa', 'ese', 'ya', 'yo', 'tu', 'mas', 'pero',
  'como', 'cuando', 'donde', 'todo', 'toda', 'todos', 'todas', 'muy', 'bien', 'tambien', 'sobre',
  'deuda', 'deudas', 'tarea', 'tareas', 'harmon', 'favor', 'porfa', 'gracias', 'hice', 'listo',
  'lista', 'pague', 'pagar', 'abone', 'abonar', 'clp', 'pesos', 'mil', 'lucas', 'luca', 'tengo',
  'debo', 'acabo', 'recien', 'hola', 'quiero', 'puedes', 'marca', 'marcar', 'completa',
  'completar', 'complete', 'termine', 'terminar', 'quita', 'quitar', 'saca', 'sacar',
]);

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stemTokens(s: string): string[] {
  return normalizeText(s)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map((w) => w.slice(0, 5));
}

export function findBestMatch<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  minScore = 1
): T | null {
  const q = new Set(stemTokens(query));
  let best: T | null = null;
  let bestScore = 0;
  let tie = false;

  for (const item of items) {
    const toks = new Set(stemTokens(getText(item)));
    let score = 0;
    for (const t of toks) if (q.has(t)) score++;
    if (score > bestScore) {
      best = item;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }

  if (!best || bestScore < minScore || tie) return null;
  return best;
}

export function parseClpAmount(fragment: string): number | null {
  const m = fragment
    .toLowerCase()
    .match(/(\d{1,3}(?:[.\s]\d{3})+|\d+(?:[.,]\d+)?)\s*(mil|k|lucas|luca)?/);
  if (!m) return null;
  const n = m[2]
    ? parseFloat(m[1].replace(',', '.')) * 1000
    : parseInt(m[1].replace(/[.\s]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

const PAY_INTENT_RE = /(pagu[eé]|abon[eé]|transfer[ií]|devolv[ií]|deposit[eé]|sald[eé]|cancel[eé] la deuda)/i;
const COMPLETE_INTENT_RE =
  /(\bya\s|hice|list[oa]\b|termin[eé]|complet[eé]|revis[eé]|envi[eé]|mand[eé]|realic[eé]|estudi[eé]|marca|tacha|quita|saca|hecho)/i;

export function hasPayIntent(message: string): boolean {
  return PAY_INTENT_RE.test(message);
}

export function hasCompleteIntent(message: string): boolean {
  return COMPLETE_INTENT_RE.test(message);
}

function matchTaskForCompletion(message: string, tasks: TaskCtx[]): TaskCtx | null {
  const candidate = findBestMatch(message, tasks, (t) => t.title, 1);
  if (!candidate) return null;
  const taskTokens = new Set(stemTokens(candidate.title));
  const q = new Set(stemTokens(message));
  let overlap = 0;
  for (const t of taskTokens) if (q.has(t)) overlap++;
  return overlap >= 2 || taskTokens.size <= 2 ? candidate : null;
}

/**
 * Deterministic safety net: detects "ya hice X" / "pagué Y de la deuda Z" even if the LLM fails to emit actions.
 */
export function detectFallbackActions(
  message: string,
  tasks: TaskCtx[],
  finances: FinanceCtx[]
): HarmonAction[] {
  const actions: HarmonAction[] = [];

  if (hasPayIntent(message)) {
    const debts = finances.filter((f) => f.entry_type === 'DEBT');
    const debt = findBestMatch(message, debts, (d) => `${d.title} ${d.counterparty}`, 1);
    if (debt) {
      const verbIndex = message.search(PAY_INTENT_RE);
      const amount = parseClpAmount(message.slice(verbIndex));
      const full = /\b(tod[ao]|complet[ao]|total|entera)\b/i.test(message) || /sald[eé]/i.test(message);
      if (amount) actions.push({ type: 'PAY_DEBT', id: debt.id, amount_clp: amount });
      else if (full) actions.push({ type: 'PAY_DEBT', id: debt.id, amount_clp: debt.amount_clp });
    }
  }

  if (hasCompleteIntent(message) && !hasPayIntent(message)) {
    const task = matchTaskForCompletion(message, tasks);
    if (task) actions.push({ type: 'COMPLETE_TASK', id: task.id });
  }

  return actions;
}

/**
 * Executes validated Harmon actions against D1. Sensitive state changes (completing tasks, paying debts)
 * require an explicit user intent signal to prevent hallucinated changes.
 */
export async function executeHarmonActions(
  db: D1Database,
  actions: HarmonAction[],
  ctx: { tasks: TaskCtx[]; finances: FinanceCtx[]; userMessage: string },
  now: string
): Promise<ExecutedAction[]> {
  const executed: ExecutedAction[] = [];
  const touched = new Set<string>();
  const payAllowed = hasPayIntent(ctx.userMessage);
  const completeAllowed = hasCompleteIntent(ctx.userMessage);

  for (const act of actions.slice(0, 8)) {
    const type = String(act.type ?? '').toUpperCase();

    if (type === 'COMPLETE_TASK' || type === 'COMPLETE_PERSONAL_TASK') {
      if (!completeAllowed) continue;
      let task = ctx.tasks.find((t) => t.id === act.id) ?? null;
      if (!task && act.title) task = findBestMatch(act.title, ctx.tasks, (t) => t.title, 1);
      if (!task) task = matchTaskForCompletion(ctx.userMessage, ctx.tasks);
      if (!task || touched.has(task.id)) continue;
      await db
        .prepare(
          `UPDATE personal_tasks SET status = 'DONE', bucket = 'DONE', completed_at = ?, updated_at = ? WHERE id = ?`
        )
        .bind(now, now, task.id)
        .run();
      touched.add(task.id);
      executed.push({ type: 'COMPLETE_TASK', label: `Tarea completada: ${task.title}`, resourceId: task.id });
    } else if (type === 'MOVE_TASK_TO_FOCUS') {
      let task = ctx.tasks.find((t) => t.id === act.id) ?? null;
      if (!task && act.title) task = findBestMatch(act.title, ctx.tasks, (t) => t.title, 1);
      if (!task || touched.has(task.id)) continue;
      await db
        .prepare(`UPDATE personal_tasks SET bucket = 'TODAY_FOCUS', updated_at = ? WHERE id = ?`)
        .bind(now, task.id)
        .run();
      touched.add(task.id);
      executed.push({ type: 'MOVE_TASK_TO_FOCUS', label: `Movida a Foco de Hoy: ${task.title}`, resourceId: task.id });
    } else if (type === 'CREATE_TASK' || type === 'CREATE_PERSONAL_TASK') {
      if (!act.title || act.title.length < 2) continue;
      const id = newId('ptk');
      const bucket = act.bucket === 'INBOX' ? 'INBOX' : 'TODAY_FOCUS';
      await db
        .prepare(
          `INSERT INTO personal_tasks (id, title, micro_step, bucket, priority, source, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 7, 'CHAT', 'OPEN', ?, ?)`
        )
        .bind(id, act.title.slice(0, 180), (act.micro_step ?? '').slice(0, 240), bucket, now, now)
        .run();
      executed.push({ type: 'CREATE_TASK', label: `Tarea creada: ${act.title}`, resourceId: id });
    } else if (type === 'PAY_DEBT') {
      if (!payAllowed) continue;
      const debts = ctx.finances.filter((f) => f.entry_type === 'DEBT' && f.amount_clp > 0);
      let debt = debts.find((d) => d.id === act.id) ?? null;
      const hint = `${act.title ?? ''} ${act.counterparty ?? ''}`.trim();
      if (!debt && hint) debt = findBestMatch(hint, debts, (d) => `${d.title} ${d.counterparty}`, 1);
      if (!debt) debt = findBestMatch(ctx.userMessage, debts, (d) => `${d.title} ${d.counterparty}`, 1);
      const amount = Math.round(Number(act.amount_clp ?? 0));
      if (!debt || touched.has(debt.id) || !(amount > 0)) continue;

      const remaining = Math.max(0, debt.amount_clp - amount);
      const status = remaining === 0 ? 'PAID' : 'ACTIVE';
      await db
        .prepare(
          `UPDATE personal_finances SET amount_clp = ?, status = ?, notes = CASE WHEN notes = '' THEN ? ELSE notes || ' | ' || ? END, updated_at = ? WHERE id = ?`
        )
        .bind(
          remaining,
          status,
          `Abono $${amount.toLocaleString('es-CL')} CLP`,
          `Abono $${amount.toLocaleString('es-CL')} CLP`,
          now,
          debt.id
        )
        .run();
      debt.amount_clp = remaining;
      touched.add(debt.id);
      executed.push({
        type: 'PAY_DEBT',
        label:
          remaining === 0
            ? `Deuda saldada: ${debt.counterparty || debt.title}`
            : `Abono $${amount.toLocaleString('es-CL')} a ${debt.counterparty || debt.title} · resta $${remaining.toLocaleString('es-CL')}`,
        resourceId: debt.id,
      });
    } else if (type === 'RECORD_FINANCE') {
      const amount = Math.round(Number(act.amount_clp ?? 0));
      if (!act.title || !(amount > 0)) continue;
      const entryType = act.entry_type === 'INCOME' || act.entry_type === 'DEBT' ? act.entry_type : 'EXPENSE';
      const recurrence = act.recurrence === 'WEEKLY' || act.recurrence === 'MONTHLY' ? act.recurrence : 'ONCE';
      const id = newId('fin');
      await db
        .prepare(
          `INSERT INTO personal_finances (id, entry_type, title, counterparty, amount_clp, recurrence, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
        )
        .bind(id, entryType, act.title.slice(0, 140), (act.counterparty ?? '').slice(0, 100), amount, recurrence, now, now)
        .run();
      const labelType = entryType === 'INCOME' ? 'Ingreso' : entryType === 'DEBT' ? 'Deuda' : 'Gasto';
      executed.push({
        type: 'RECORD_FINANCE',
        label: `${labelType} registrado: ${act.title} ($${amount.toLocaleString('es-CL')})`,
        resourceId: id,
      });
    } else if (type === 'UPDATE_FINANCE_AMOUNT') {
      const amount = Math.round(Number(act.amount_clp ?? -1));
      const entry = ctx.finances.find((f) => f.id === act.id);
      if (!entry || amount < 0 || touched.has(entry.id)) continue;
      await db
        .prepare(`UPDATE personal_finances SET amount_clp = ?, status = ?, updated_at = ? WHERE id = ?`)
        .bind(amount, amount === 0 ? 'PAID' : 'ACTIVE', now, entry.id)
        .run();
      touched.add(entry.id);
      executed.push({
        type: 'UPDATE_FINANCE_AMOUNT',
        label: `Monto actualizado: ${entry.title} → $${amount.toLocaleString('es-CL')}`,
        resourceId: entry.id,
      });
    } else if (type === 'CREATE_PROJECT') {
      if (!act.name || act.name.length < 2) continue;
      const id = newId('prj');
      await db
        .prepare(
          `INSERT INTO projects (id, name, objective, status, priority, owner_agent_id, created_at, updated_at)
           VALUES (?, ?, ?, 'ACTIVE', 7, 'ceo', ?, ?)`
        )
        .bind(id, act.name.slice(0, 120), (act.objective ?? act.name).slice(0, 2000), now, now)
        .run();
      executed.push({ type: 'CREATE_PROJECT', label: `Proyecto creado: ${act.name}`, resourceId: id });
    } else if (type === 'SAVE_MEMORY') {
      const content = (act.content ?? '').trim();
      if (!act.title || content.length < 15 || /contenido del archivo/i.test(content)) continue;
      const id = newId('knw');
      await db
        .prepare(
          `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
           VALUES (?, 'ORGANIZATIONAL', ?, ?, 'chat,memory', ?, ?)`
        )
        .bind(id, act.title.slice(0, 120), content.slice(0, 2000), now, now)
        .run();
      executed.push({ type: 'SAVE_MEMORY', label: `Memoria guardada: ${act.title}`, resourceId: id });
    }
  }

  return executed;
}
