import type { Env } from '../types/env';
import { newId } from '../lib/ids';
import { callTier0Llm } from '../lib/llm';

export interface HarmonToolCall {
  name: string;
  args: Record<string, unknown>;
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

export const HARMON_TOOL_DEFINITIONS = [
  {
    name: 'create_task',
    description: 'Crea una nueva tarea personal en Orquesta (en Foco de Hoy o Bandeja).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título claro de la tarea' },
        bucket: { type: 'string', enum: ['TODAY_FOCUS', 'INBOX'], description: 'TODAY_FOCUS para hoy, INBOX para después' },
        micro_step: { type: 'string', description: 'Primer paso concreto de 5 minutos' },
      },
      required: ['title'],
    },
  },
  {
    name: 'complete_task',
    description: 'Marca una tarea personal existente como completada (la quita de Foco de Hoy).',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID exacto de la tarea (ej: ptk_...)' },
        title: { type: 'string', description: 'Título o palabras clave de la tarea si no tienes el ID' },
      },
    },
  },
  {
    name: 'move_task_to_focus',
    description: 'Mueve una tarea existente a Foco de Hoy.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
      },
    },
  },
  {
    name: 'delete_task',
    description: 'Elimina una tarea personal existente.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
      },
    },
  },
  {
    name: 'pay_debt',
    description: 'Descuenta un abono parcial o salda completamente una deuda existente en CLP.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID exacto de la deuda (ej: fin_debt_ifdp_ma)' },
        query: { type: 'string', description: 'Nombre o contraparte de la deuda (ej: IFDP MA, Vicente, Railway)' },
        amount_paid_clp: { type: 'number', description: 'Monto abonado o pagado en pesos chilenos (CLP)' },
      },
      required: ['amount_paid_clp'],
    },
  },
  {
    name: 'record_finance',
    description: 'Registra un nuevo ingreso, gasto/egreso o deuda nueva en CLP.',
    parameters: {
      type: 'object',
      properties: {
        entry_type: { type: 'string', enum: ['INCOME', 'EXPENSE', 'DEBT'] },
        title: { type: 'string', description: 'Concepto del movimiento' },
        counterparty: { type: 'string', description: 'Persona o entidad' },
        amount_clp: { type: 'number', description: 'Monto en CLP' },
        recurrence: { type: 'string', enum: ['ONCE', 'WEEKLY', 'MONTHLY'] },
      },
      required: ['entry_type', 'title', 'amount_clp'],
    },
  },
  {
    name: 'update_finance',
    description: 'Modifica el monto total o el estado (ACTIVE/PAID) de un registro financiero existente en CLP.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID exacto del registro financiero (ej: fin_...)' },
        query: { type: 'string', description: 'Nombre o contraparte si no tienes el ID' },
        amount_clp: { type: 'number', description: 'Nuevo monto en CLP' },
        status: { type: 'string', enum: ['ACTIVE', 'PAID', 'CANCELLED'] },
      },
    },
  },
  {
    name: 'create_project',
    description: 'Crea un nuevo proyecto en Orquesta Y construye automáticamente su flujo visual completo estilo n8n (nodos, agentes, herramientas y conexiones) según lo que describa Christopher.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nombre corto y claro del proyecto' },
        objective: { type: 'string', description: 'Objetivo detallado del proyecto' },
        workflow_requirements: {
          type: 'string',
          description: 'Pasos, agentes, triggers (ej: cron semanal), herramientas (Telegram, PDF, PPT, tarea) o aprobaciones que debe tener el flujo estilo n8n',
        },
      },
      required: ['name', 'objective'],
    },
  },
  {
    name: 'save_memory',
    description: 'Guarda un dato, preferencia o decisión importante en la memoria permanente (NO usar para archivos adjuntos ya guardados).',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['title', 'content'],
    },
  },
  {
    name: 'search_emails',
    description: 'Busca correos sincronizados de Gmail y Outlook por remitente, asunto o palabra clave.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Palabra clave, remitente o asunto a buscar (vacío para listar los últimos)' },
        provider: { type: 'string', enum: ['GMAIL', 'OUTLOOK'], description: 'Opcional: filtrar solo GMAIL u OUTLOOK' },
      },
    },
  },
  {
    name: 'manage_email',
    description: 'Archiva, marca como leído o mueve a la papelera un correo (actualiza Orquesta y encola la acción para Gmail real).',
    parameters: {
      type: 'object',
      properties: {
        email_id: { type: 'string', description: 'ID del correo (ej: eml_...) o external_id' },
        query: { type: 'string', description: 'Asunto o remitente si no tienes el email_id exacto' },
        action: { type: 'string', enum: ['TRASH', 'ARCHIVE', 'MARK_READ'] },
      },
      required: ['action'],
    },
  },
  {
    name: 'create_email_draft',
    description: 'Crea un borrador de correo real en Gmail (nunca envía el correo automáticamente, queda en Borradores para que Christopher lo revise).',
    parameters: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Dirección de correo del destinatario' },
        subject: { type: 'string', description: 'Asunto del borrador' },
        body: { type: 'string', description: 'Cuerpo del mensaje en texto claro' },
      },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'generate_presentation',
    description: 'Genera una presentación de diapositivas profesional (.pptx y PDF). Solo pasa el título y el tema detallado; el motor redacta todas las diapositivas.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título principal de la presentación' },
        topic: { type: 'string', description: 'Tema, enfoque clínico/técnico y puntos clave a cubrir' },
        slide_count: { type: 'number', description: 'Cantidad de diapositivas (default 7)' },
      },
      required: ['title', 'topic'],
    },
  },
  {
    name: 'generate_pdf_report',
    description: 'Genera un informe o guía profesional lista para descargar en PDF. Solo pasa el título y el tema; el motor redacta todo el documento en profundidad.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título del informe o guía PDF' },
        topic: { type: 'string', description: 'Tema, enfoque, guías clínicas o extensión deseada' },
      },
      required: ['title', 'topic'],
    },
  },
] as const;

const STOPWORDS = new Set([
  'que', 'los', 'las', 'del', 'con', 'para', 'por', 'una', 'uno', 'mis', 'tus', 'hoy', 'este',
  'esta', 'ya', 'yo', 'mas', 'pero', 'como', 'todo', 'muy', 'bien', 'deuda', 'deudas', 'tarea',
  'tareas', 'harmon', 'favor', 'porfa', 'gracias', 'hice', 'listo', 'pague', 'pagar', 'abone',
  'clp', 'pesos', 'mil', 'lucas', 'tengo', 'debo', 'hola', 'quiero', 'puedes', 'marca', 'completa',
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
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map((w) => w.slice(0, 5));
}

export function findBestMatch<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  minScore = 1
): T | null {
  const qNorm = normalizeText(query);
  // Direct substring match first (super reliable for "IFDP MA", "Railway", "Vicente")
  for (const item of items) {
    const tNorm = normalizeText(getText(item));
    if (qNorm && (tNorm.includes(qNorm) || qNorm.includes(tNorm))) return item;
  }

  const q = new Set(stemTokens(query));
  let best: T | null = null;
  let bestScore = 0;

  for (const item of items) {
    const toks = new Set(stemTokens(getText(item)));
    let score = 0;
    for (const t of toks) if (q.has(t)) score++;
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }

  return best && bestScore >= minScore ? best : null;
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

export function detectFallbackActions(
  message: string,
  tasks: TaskCtx[],
  finances: FinanceCtx[]
): HarmonToolCall[] {
  const calls: HarmonToolCall[] = [];

  if (PAY_INTENT_RE.test(message)) {
    const debts = finances.filter((f) => f.entry_type === 'DEBT');
    const debt = findBestMatch(message, debts, (d) => `${d.title} ${d.counterparty}`, 1);
    if (debt) {
      const verbIndex = message.search(PAY_INTENT_RE);
      const amount = parseClpAmount(message.slice(verbIndex));
      const full = /\b(tod[ao]|complet[ao]|total|entera)\b/i.test(message) || /sald[eé]/i.test(message);
      if (amount) calls.push({ name: 'pay_debt', args: { id: debt.id, amount_paid_clp: amount } });
      else if (full) calls.push({ name: 'pay_debt', args: { id: debt.id, amount_paid_clp: debt.amount_clp } });
    }
  }

  if (COMPLETE_INTENT_RE.test(message) && !PAY_INTENT_RE.test(message)) {
    const task = findBestMatch(message, tasks, (t) => t.title, 2);
    if (task) calls.push({ name: 'complete_task', args: { id: task.id } });
  }

  return calls;
}

async function generateRichJson(env: Env, systemPrompt: string, userPrompt: string): Promise<Record<string, unknown>> {
  let raw = '';

  // 1. Prioritize Gemini 2.5 Flash (native JSON mode, 4096 output tokens, Antigravity-grade quality)
  if (env.GEMINI_API_KEY) {
    for (const geminiModel of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: {
                maxOutputTokens: 4096,
                responseMimeType: 'application/json',
              },
            }),
          }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
          if (text) {
            raw = text;
            break;
          }
        }
      } catch {
        // try next model
      }
    }
  }

  // 2. Fallback to Groq
  if (!raw && env.GROQ_API_KEY) {
    for (const groqModel of ['qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b']) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
          body: JSON.stringify({
            model: groqModel,
            response_format: { type: 'json_object' },
            max_tokens: 2200,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (res.ok) {
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
          const text = data.choices?.[0]?.message?.content?.trim() ?? '';
          if (text) {
            raw = text;
            break;
          }
        }
      } catch {
        // try next model
      }
    }
  }

  // 3. Final fallback to Cloudflare Workers AI
  if (!raw) {
    const fallback = await callTier0Llm(
      env,
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      { maxTokens: 2000, speed: 'smart' }
    );
    raw = fallback.text;
  }
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('El generador no devolvió JSON válido.');
  return JSON.parse(match[0]) as Record<string, unknown>;
}

/**
 * Executes a single Harmon tool call against Cloudflare D1 and returns both
 * the structured tool result (sent back to the LLM) and an ExecutedAction badge for the UI.
 */
export async function executeSingleTool(
  env: Env,
  call: HarmonToolCall,
  ctx: { tasks: TaskCtx[]; finances: FinanceCtx[] },
  now: string
): Promise<{ result: Record<string, unknown>; executed: ExecutedAction | null }> {
  const db = env.DB;
  const args = call.args ?? {};

  switch (call.name) {
    case 'create_task': {
      const title = String(args.title ?? '').trim();
      if (!title) return { result: { ok: false, error: 'title requerido' }, executed: null };
      const id = newId('ptk');
      const bucket = args.bucket === 'INBOX' ? 'INBOX' : 'TODAY_FOCUS';
      const microStep = String(args.micro_step ?? '').slice(0, 240);
      await db
        .prepare(
          `INSERT INTO personal_tasks (id, title, micro_step, bucket, priority, source, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 8, 'CHAT', 'OPEN', ?, ?)`
        )
        .bind(id, title.slice(0, 180), microStep, bucket, now, now)
        .run();
      ctx.tasks.unshift({ id, title, bucket });
      return {
        result: { ok: true, id, title, bucket },
        executed: { type: 'CREATE_TASK', label: `Tarea creada (${bucket === 'TODAY_FOCUS' ? 'Hoy' : 'Bandeja'}): ${title}`, resourceId: id },
      };
    }

    case 'complete_task': {
      let task = ctx.tasks.find((t) => t.id === args.id) ?? null;
      if (!task && typeof args.title === 'string') {
        task = findBestMatch(args.title, ctx.tasks, (t) => t.title, 1);
      }
      if (!task) return { result: { ok: false, error: 'No encontré esa tarea abierta' }, executed: null };
      await db
        .prepare(`UPDATE personal_tasks SET status = 'DONE', bucket = 'DONE', completed_at = ?, updated_at = ? WHERE id = ?`)
        .bind(now, now, task.id)
        .run();
      ctx.tasks = ctx.tasks.filter((t) => t.id !== task!.id);
      return {
        result: { ok: true, completed_id: task.id, title: task.title },
        executed: { type: 'COMPLETE_TASK', label: `Tarea completada: ${task.title}`, resourceId: task.id },
      };
    }

    case 'move_task_to_focus': {
      let task = ctx.tasks.find((t) => t.id === args.id) ?? null;
      if (!task && typeof args.title === 'string') {
        task = findBestMatch(args.title, ctx.tasks, (t) => t.title, 1);
      }
      if (!task) return { result: { ok: false, error: 'Tarea no encontrada' }, executed: null };
      await db
        .prepare(`UPDATE personal_tasks SET bucket = 'TODAY_FOCUS', updated_at = ? WHERE id = ?`)
        .bind(now, task.id)
        .run();
      task.bucket = 'TODAY_FOCUS';
      return {
        result: { ok: true, id: task.id, bucket: 'TODAY_FOCUS' },
        executed: { type: 'MOVE_TASK_TO_FOCUS', label: `En Foco de Hoy: ${task.title}`, resourceId: task.id },
      };
    }

    case 'delete_task': {
      let task = ctx.tasks.find((t) => t.id === args.id) ?? null;
      if (!task && typeof args.title === 'string') {
        task = findBestMatch(args.title, ctx.tasks, (t) => t.title, 1);
      }
      if (!task) return { result: { ok: false, error: 'Tarea no encontrada' }, executed: null };
      await db.prepare(`DELETE FROM personal_tasks WHERE id = ?`).bind(task.id).run();
      return {
        result: { ok: true, deleted_id: task.id },
        executed: { type: 'DELETE_TASK', label: `Tarea eliminada: ${task.title}`, resourceId: task.id },
      };
    }

    case 'pay_debt': {
      const debts = ctx.finances.filter((f) => f.entry_type === 'DEBT' && f.amount_clp > 0);
      let debt = debts.find((d) => d.id === args.id) ?? null;
      if (!debt && typeof args.query === 'string') {
        debt = findBestMatch(args.query, debts, (d) => `${d.title} ${d.counterparty}`, 1);
      }
      const paid = Math.round(Number(args.amount_paid_clp ?? 0));
      if (!debt || !(paid > 0)) {
        return { result: { ok: false, error: 'Deuda o monto inválido' }, executed: null };
      }
      const remaining = Math.max(0, debt.amount_clp - paid);
      const status = remaining === 0 ? 'PAID' : 'ACTIVE';
      const note = `Abono $${paid.toLocaleString('es-CL')} CLP`;
      await db
        .prepare(
          `UPDATE personal_finances SET amount_clp = ?, status = ?, notes = CASE WHEN notes = '' THEN ? ELSE notes || ' | ' || ? END, updated_at = ? WHERE id = ?`
        )
        .bind(remaining, status, note, note, now, debt.id)
        .run();
      debt.amount_clp = remaining;
      return {
        result: { ok: true, id: debt.id, counterparty: debt.counterparty, paid_clp: paid, remaining_clp: remaining, status },
        executed: {
          type: 'PAY_DEBT',
          label:
            remaining === 0
              ? `Deuda saldada: ${debt.counterparty || debt.title}`
              : `Abono $${paid.toLocaleString('es-CL')} a ${debt.counterparty || debt.title} · resta $${remaining.toLocaleString('es-CL')}`,
          resourceId: debt.id,
        },
      };
    }

    case 'record_finance': {
      const title = String(args.title ?? '').trim();
      const amount = Math.round(Number(args.amount_clp ?? 0));
      if (!title || !(amount > 0)) return { result: { ok: false, error: 'title y amount_clp requeridos' }, executed: null };
      const entryType = args.entry_type === 'INCOME' || args.entry_type === 'DEBT' ? args.entry_type : 'EXPENSE';
      const recurrence = args.recurrence === 'WEEKLY' || args.recurrence === 'MONTHLY' ? args.recurrence : 'ONCE';
      const counterparty = String(args.counterparty ?? '').slice(0, 100);
      const id = newId('fin');
      await db
        .prepare(
          `INSERT INTO personal_finances (id, entry_type, title, counterparty, amount_clp, recurrence, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
        )
        .bind(id, entryType, title.slice(0, 140), counterparty, amount, recurrence, now, now)
        .run();
      const labelType = entryType === 'INCOME' ? 'Ingreso' : entryType === 'DEBT' ? 'Deuda' : 'Gasto';
      return {
        result: { ok: true, id, entry_type: entryType, title, amount_clp: amount },
        executed: {
          type: 'RECORD_FINANCE',
          label: `${labelType}: ${title} ($${amount.toLocaleString('es-CL')} CLP)`,
          resourceId: id,
        },
      };
    }

    case 'update_finance': {
      let entry = ctx.finances.find((f) => f.id === args.id) ?? null;
      if (!entry && typeof args.query === 'string') {
        entry = findBestMatch(args.query, ctx.finances, (f) => `${f.title} ${f.counterparty}`, 1);
      }
      if (!entry) return { result: { ok: false, error: 'Registro financiero no encontrado' }, executed: null };
      const nextAmount = args.amount_clp !== undefined ? Math.max(0, Math.round(Number(args.amount_clp))) : entry.amount_clp;
      const nextStatus =
        args.status === 'PAID' || args.status === 'CANCELLED' || args.status === 'ACTIVE'
          ? args.status
          : nextAmount === 0
          ? 'PAID'
          : 'ACTIVE';
      await db
        .prepare(`UPDATE personal_finances SET amount_clp = ?, status = ?, updated_at = ? WHERE id = ?`)
        .bind(nextAmount, nextStatus, now, entry.id)
        .run();
      entry.amount_clp = nextAmount;
      return {
        result: { ok: true, id: entry.id, title: entry.title, amount_clp: nextAmount, status: nextStatus },
        executed: {
          type: 'UPDATE_FINANCE',
          label: `Finanzas actualizadas: ${entry.title} → $${nextAmount.toLocaleString('es-CL')} CLP (${nextStatus})`,
          resourceId: entry.id,
        },
      };
    }

    case 'create_project': {
      const name = String(args.name ?? '').trim();
      const objective = String(args.objective ?? name).trim();
      const wfReq = String(args.workflow_requirements ?? objective).trim();
      if (!name) return { result: { ok: false, error: 'name requerido' }, executed: null };
      const id = newId('prj');
      await db
        .prepare(
          `INSERT INTO projects (id, name, objective, status, priority, owner_agent_id, created_at, updated_at)
           VALUES (?, ?, ?, 'ACTIVE', 8, 'ceo', ?, ?)`
        )
        .bind(id, name.slice(0, 120), objective.slice(0, 2000), now, now)
        .run();

      // Auto-build a custom tailored n8n visual graph for this project using Gemini 2.5 Flash!
      let builtNodesCount = 0;
      try {
        const graphDoc = await generateRichJson(
          env,
          `Eres arquitecto de flujos visuales estilo n8n en Orquesta. Diseña un grafo DAG acíclico (sin ciclos) de 4 a 6 nodos a medida para el proyecto.
Responde SOLO JSON válido con esta estructura exacta:
{
  "nodes": [
    { "id": "n1", "type": "orchestaNode", "position": { "x": 60, "y": 150 }, "data": { "label": "...", "nodeType": "trigger", "description": "...", "cronExpression": "" } },
    { "id": "n2", "type": "orchestaNode", "position": { "x": 340, "y": 150 }, "data": { "label": "...", "nodeType": "agent", "agentId": "ceo|research|software_factory|qa|bizdev|marketing|finance", "prompt": "instrucción concreta y útil" } },
    { "id": "n3", "type": "orchestaNode", "position": { "x": 640, "y": 150 }, "data": { "label": "...", "nodeType": "tool", "toolName": "send_telegram|create_personal_task|generate_pdf|generate_ppt|web_fetch", "description": "..." } },
    { "id": "n4", "type": "orchestaNode", "position": { "x": 940, "y": 150 }, "data": { "label": "Guardar Entregable", "nodeType": "output", "description": "..." } }
  ],
  "edges": [
    { "id": "e1", "source": "n1", "target": "n2", "animated": true }
  ]
}
Usa posiciones limpias de izquierda a derecha (x: 60, 340, 640, 940; si hay ramas paralelas usa y: 70 y y: 240). Todo en español.`,
          `Proyecto: "${name}"\nObjetivo: ${objective}\nRequisitos del flujo: ${wfReq}`
        );

        const nodes = Array.isArray(graphDoc.nodes) ? graphDoc.nodes : [];
        const edges = Array.isArray(graphDoc.edges) ? graphDoc.edges : [];
        if (nodes.length >= 2) {
          builtNodesCount = nodes.length;
          await db
            .prepare(
              `INSERT INTO project_graphs (project_id, nodes_json, edges_json, viewport_json, version, updated_at)
               VALUES (?, ?, ?, '{"x":0,"y":0,"zoom":0.85}', 1, ?)`
            )
            .bind(id, JSON.stringify(nodes), JSON.stringify(edges), now)
            .run();
        }
      } catch {
        // If graph auto-generation fails, GET /graph will cleanly fall back to starter template
      }

      return {
        result: { ok: true, id, name, nodes_created: builtNodesCount },
        executed: {
          type: 'CREATE_PROJECT',
          label:
            builtNodesCount > 0
              ? `Proyecto + flujo n8n (${builtNodesCount} nodos): ${name}`
              : `Proyecto creado: ${name}`,
          resourceId: id,
        },
      };
    }

    case 'save_memory': {
      const title = String(args.title ?? '').trim();
      const content = String(args.content ?? '').trim();
      if (!title || content.length < 10) return { result: { ok: false, error: 'title y content requeridos' }, executed: null };
      const id = newId('knw');
      await db
        .prepare(
          `INSERT INTO knowledge_items (id, scope, title, content, tags, created_at, updated_at)
           VALUES (?, 'ORGANIZATIONAL', ?, ?, 'chat,memory', ?, ?)`
        )
        .bind(id, title.slice(0, 120), content.slice(0, 2000), now, now)
        .run();
      return {
        result: { ok: true, id, title },
        executed: { type: 'SAVE_MEMORY', label: `Memoria guardada: ${title}`, resourceId: id },
      };
    }

    case 'search_emails': {
      const q = String(args.query ?? '').trim();
      const provider = args.provider === 'GMAIL' || args.provider === 'OUTLOOK' ? args.provider : null;
      const clauses: string[] = [];
      const binds: unknown[] = [];
      if (provider) {
        clauses.push('provider = ?');
        binds.push(provider);
      }
      if (q) {
        clauses.push('(sender LIKE ? OR subject LIKE ? OR ai_summary LIKE ? OR body_text LIKE ?)');
        const pat = `%${q}%`;
        binds.push(pat, pat, pat, pat);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const { results } = await db
        .prepare(
          `SELECT id, provider, external_id, sender, subject, urgency, ai_summary, is_read, received_at
           FROM emails ${where} ORDER BY received_at DESC LIMIT 10`
        )
        .bind(...binds)
        .all();
      return {
        result: { ok: true, count: results.length, emails: results },
        executed: null,
      };
    }

    case 'manage_email': {
      const action = args.action === 'TRASH' || args.action === 'ARCHIVE' ? args.action : 'MARK_READ';
      const emailId = String(args.email_id ?? '').trim();
      const query = String(args.query ?? '').trim();

      let email: { id: string; provider: string; external_id: string; subject: string; sender: string } | null = null;
      if (emailId) {
        email = await db
          .prepare(`SELECT id, provider, external_id, subject, sender FROM emails WHERE id = ? OR external_id = ?`)
          .bind(emailId, emailId)
          .first();
      } else if (query) {
        const pat = `%${query}%`;
        email = await db
          .prepare(
            `SELECT id, provider, external_id, subject, sender FROM emails WHERE sender LIKE ? OR subject LIKE ? ORDER BY received_at DESC LIMIT 1`
          )
          .bind(pat, pat)
          .first();
      }

      if (!email) {
        return { result: { ok: false, error: 'No encontré ese correo en la bandeja sincronizada.' }, executed: null };
      }

      // Queue real action for Google Apps Script / Power Automate
      const actId = newId('ema');
      await db
        .prepare(
          `INSERT INTO email_actions (id, provider, external_id, action_type, payload_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'PENDING', ?)`
        )
        .bind(actId, email.provider, email.external_id, action, JSON.stringify({ subject: email.subject }), now)
        .run();

      // Update local D1 inbox immediately so Dashboard reflects it right away
      if (action === 'TRASH' || action === 'ARCHIVE') {
        await db.prepare(`DELETE FROM emails WHERE id = ?`).bind(email.id).run();
      } else {
        await db.prepare(`UPDATE emails SET is_read = 1 WHERE id = ?`).bind(email.id).run();
      }

      const verb = action === 'TRASH' ? 'A papelera' : action === 'ARCHIVE' ? 'Archivado' : 'Marcado leído';
      return {
        result: { ok: true, action, subject: email.subject, queued_for_provider: email.provider },
        executed: {
          type: 'MANAGE_EMAIL',
          label: `${verb}: ${email.subject.slice(0, 48)}`,
          resourceId: actId,
        },
      };
    }

    case 'create_email_draft': {
      const to = String(args.to ?? '').trim();
      const subject = String(args.subject ?? '').trim();
      const body = String(args.body ?? '').trim();
      if (!to || !subject || !body) {
        return { result: { ok: false, error: 'to, subject y body son requeridos' }, executed: null };
      }
      const actId = newId('ema');
      await db
        .prepare(
          `INSERT INTO email_actions (id, provider, external_id, action_type, payload_json, status, created_at)
           VALUES (?, 'GMAIL', '', 'CREATE_DRAFT', ?, 'PENDING', ?)`
        )
        .bind(actId, JSON.stringify({ to, subject, body }), now)
        .run();
      return {
        result: { ok: true, action_id: actId, to, subject, note: 'Borrador encolado para aparecer en Gmail Borradores.' },
        executed: {
          type: 'CREATE_EMAIL_DRAFT',
          label: `Borrador Gmail encolado para ${to}: ${subject.slice(0, 40)}`,
          resourceId: actId,
        },
      };
    }

    case 'generate_presentation': {
      const title = String(args.title ?? '').trim();
      const topic = String(args.topic ?? title).trim();
      const slideCount = Math.min(10, Math.max(4, Math.round(Number(args.slide_count ?? 7))));
      if (!title) return { result: { ok: false, error: 'title requerido' }, executed: null };

      const doc = await generateRichJson(
        env,
        `Eres un diseñador de presentaciones médicas y ejecutivas de nivel Apple/McKinsey. Responde SOLO JSON válido con esta estructura exacta: {"title":"...","subtitle":"...","slides":[{"title":"...","bullets":["punto concreto 1","punto concreto 2","punto concreto 3","punto concreto 4"],"note":"nota breve del orador"}]}. Todo en español impecable, riguroso y actualizado.`,
        `Crea una presentación de ${slideCount} diapositivas titulada "${title}". Enfoque y contenido solicitado: ${topic}.`
      );
      const slides = Array.isArray(doc.slides) ? doc.slides : [];
      const subtitle = String(doc.subtitle ?? 'Preparado por Harmon · Orquesta');
      const artId = newId('art');
      const payload = JSON.stringify({ title: String(doc.title ?? title), subtitle, slides });
      const projectRow = await db.prepare(`SELECT id FROM projects ORDER BY priority DESC LIMIT 1`).first<{ id: string }>();
      const projectId = projectRow?.id ?? 'prj_internado_mi';
      await db
        .prepare(
          `INSERT INTO artifacts (id, project_id, created_by_agent_id, title, artifact_type, mime_type, r2_key, size_bytes, summary, content, created_at)
           VALUES (?, ?, 'ceo', ?, 'PRESENTATION', 'application/json', ?, ?, ?, ?, ?)`
        )
        .bind(
          artId,
          projectId,
          title.slice(0, 140),
          `presentations/${artId}.json`,
          new TextEncoder().encode(payload).byteLength,
          `Presentación de ${slides.length} diapositivas: ${subtitle.slice(0, 140)}`,
          payload,
          now
        )
        .run();
      return {
        result: { ok: true, artifact_id: artId, title, slide_count: slides.length },
        executed: {
          type: 'ARTIFACT_PRESENTATION',
          label: `PPT listo (${slides.length} slides): ${title}`,
          resourceId: artId,
        },
      };
    }

    case 'generate_pdf_report': {
      const title = String(args.title ?? '').trim();
      const topic = String(args.topic ?? title).trim();
      if (!title) return { result: { ok: false, error: 'title requerido' }, executed: null };

      const doc = await generateRichJson(
        env,
        `Eres un redactor médico y ejecutivo de excelencia. Responde SOLO JSON válido con esta estructura exacta: {"title":"...","subtitle":"...","sections":[{"heading":"1. Título de sección","body":"contenido claro, riguroso, con viñetas (•) y datos clínicos/técnicos concretos"}]}. Genera entre 5 y 7 secciones bien desarrolladas (~2 páginas limpias) en español impecable.`,
        `Redacta un documento profesional listo para PDF titulado "${title}". Tema y requisitos: ${topic}.`
      );
      const sections = Array.isArray(doc.sections) ? doc.sections : [];
      const subtitle = String(doc.subtitle ?? 'Documento generado por Harmon · Orquesta');
      const artId = newId('art');
      const payload = JSON.stringify({ title: String(doc.title ?? title), subtitle, sections });
      const projectRow = await db.prepare(`SELECT id FROM projects ORDER BY priority DESC LIMIT 1`).first<{ id: string }>();
      const projectId = projectRow?.id ?? 'prj_internado_mi';
      await db
        .prepare(
          `INSERT INTO artifacts (id, project_id, created_by_agent_id, title, artifact_type, mime_type, r2_key, size_bytes, summary, content, created_at)
           VALUES (?, ?, 'ceo', ?, 'PDF_REPORT', 'application/json', ?, ?, ?, ?, ?)`
        )
        .bind(
          artId,
          projectId,
          title.slice(0, 140),
          `reports/${artId}.json`,
          new TextEncoder().encode(payload).byteLength,
          `Informe PDF (${sections.length} secciones): ${subtitle.slice(0, 140)}`,
          payload,
          now
        )
        .run();
      return {
        result: { ok: true, artifact_id: artId, title, section_count: sections.length },
        executed: {
          type: 'ARTIFACT_PDF',
          label: `PDF listo (${sections.length} secciones): ${title}`,
          resourceId: artId,
        },
      };
    }

    default:
      return { result: { ok: false, error: `Herramienta desconocida: ${call.name}` }, executed: null };
  }
}
