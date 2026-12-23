import type { Env } from '../types/env';
import { newId, nowIso } from '../lib/ids';
import { callTier0Llm } from '../lib/llm';
import { recordAudit } from '../lib/audit';
import { sendTelegramMessage } from '../routes/telegram';
import { executeSingleTool } from './harmon-actions';

export interface GraphNodeData {
  label: string;
  nodeType: 'trigger' | 'agent' | 'tool' | 'condition' | 'approval' | 'output';
  agentId?: string;
  prompt?: string;
  toolName?: 'create_personal_task' | 'send_telegram' | 'generate_pdf' | 'generate_ppt' | 'web_fetch';
  toolUrl?: string;
  cronExpression?: string;
  conditionKeyword?: string;
  description?: string;
}

export interface GraphNode {
  id: string;
  type?: string;
  position: { x: number; y: number };
  data: GraphNodeData;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  animated?: boolean;
}

export function buildDefaultStarterGraph(projectName: string, objective: string): {
  nodes: GraphNode[];
  edges: GraphEdge[];
} {
  return {
    nodes: [
      {
        id: 'node_trigger',
        type: 'orchestaNode',
        position: { x: 60, y: 150 },
        data: {
          label: 'Trigger Manual / Cron',
          nodeType: 'trigger',
          description: `Inicia el flujo de "${projectName}"`,
        },
      },
      {
        id: 'node_ceo',
        type: 'orchestaNode',
        position: { x: 340, y: 150 },
        data: {
          label: 'Agente CEO — Planificar',
          nodeType: 'agent',
          agentId: 'ceo',
          prompt: `Analiza el objetivo del proyecto "${projectName}": ${objective}. Genera un plan concreto en 3 puntos clave y define el entregable principal.`,
        },
      },
      {
        id: 'node_research',
        type: 'orchestaNode',
        position: { x: 650, y: 70 },
        data: {
          label: 'Agente Research — Investigar',
          nodeType: 'agent',
          agentId: 'research',
          prompt: `A partir del plan recibido, redacta un análisis práctico de oportunidades, riesgos y recomendaciones accionables en Markdown.`,
        },
      },
      {
        id: 'node_qa',
        type: 'orchestaNode',
        position: { x: 650, y: 240 },
        data: {
          label: 'Agente QA — Auditar',
          nodeType: 'agent',
          agentId: 'qa',
          prompt: `Evalúa el plan recibido: detecta huecos, riesgos de costo o seguridad y da un veredicto claro (APROBADO o AJUSTAR).`,
        },
      },
      {
        id: 'node_output',
        type: 'orchestaNode',
        position: { x: 960, y: 150 },
        data: {
          label: 'Guardar Entregable',
          nodeType: 'output',
          description: 'Consolida las salidas en un reporte guardado en Biblioteca',
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_trigger', target: 'node_ceo', animated: true },
      { id: 'e2', source: 'node_ceo', target: 'node_research', animated: true },
      { id: 'e3', source: 'node_ceo', target: 'node_qa', animated: true },
      { id: 'e4', source: 'node_research', target: 'node_output', animated: true },
      { id: 'e5', source: 'node_qa', target: 'node_output', animated: true },
    ],
  };
}

export function topologicalSort(nodes: GraphNode[], edges: GraphEdge[]): GraphNode[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const adj = new Map<string, string[]>(nodes.map((n) => [n.id, []]));

  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue;
    adj.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const ordered: GraphNode[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    ordered.push(nodeMap.get(id)!);
    for (const next of adj.get(id) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (ordered.length !== nodes.length) {
    throw new Error('El flujo contiene un ciclo infinito. Elimina la conexión circular antes de ejecutar.');
  }

  return ordered;
}

/**
 * Executes an n8n-style project workflow graph node-by-node in topological order with:
 * - Real IF condition branching (skips downstream nodes if condition is false)
 * - 5 real tools: send_telegram, create_personal_task, generate_pdf, generate_ppt, web_fetch
 * - Real HITL pause + resume support (`resumeAfterNodeId`)
 */
export async function executeProjectGraph(
  env: Env,
  project: { id: string; name: string; objective: string },
  nodes: GraphNode[],
  edges: GraphEdge[],
  triggerType = 'MANUAL',
  options?: { resumeAfterNodeId?: string; seedOutputs?: Record<string, Record<string, unknown>> }
): Promise<{
  runId: string;
  status: 'COMPLETED' | 'WAITING_APPROVAL' | 'FAILED';
  nodeRuns: Array<{
    node_id: string;
    node_label: string;
    node_type: string;
    status: string;
    output: Record<string, unknown>;
    duration_ms: number;
  }>;
}> {
  const ordered = topologicalSort(nodes, edges);
  const runId = newId('run');
  const startedAt = nowIso();

  await env.DB.prepare(
    `INSERT INTO graph_runs (id, project_id, status, trigger_type, started_at) VALUES (?, ?, 'RUNNING', ?, ?)`
  )
    .bind(runId, project.id, triggerType, startedAt)
    .run();

  const outputsByNode = new Map<string, Record<string, unknown>>(
    Object.entries(options?.seedOutputs ?? {})
  );
  const blockedNodes = new Set<string>();
  const nodeRuns: Array<{
    node_id: string;
    node_label: string;
    node_type: string;
    status: string;
    output: Record<string, unknown>;
    duration_ms: number;
  }> = [];

  let finalStatus: 'COMPLETED' | 'WAITING_APPROVAL' | 'FAILED' = 'COMPLETED';
  let errorMessage: string | null = null;
  let skippingUntilResume = Boolean(options?.resumeAfterNodeId);

  for (const node of ordered) {
    if (skippingUntilResume) {
      if (node.id === options?.resumeAfterNodeId) {
        skippingUntilResume = false;
      }
      continue;
    }

    const incomingIds = edges.filter((e) => e.target === node.id).map((e) => e.source);

    // Real IF branching: if ALL upstream parents were blocked/failed condition, skip this node
    if (incomingIds.length > 0 && incomingIds.every((id) => blockedNodes.has(id))) {
      blockedNodes.add(node.id);
      await env.DB.prepare(
        `INSERT INTO graph_node_runs (id, run_id, node_id, node_type, node_label, status, input_json, output_json, duration_ms, executed_at)
         VALUES (?, ?, ?, ?, ?, 'SKIPPED', '{}', '{"reason":"Rama condicional no cumplida"}', 0, ?)`
      )
        .bind(newId('gnr'), runId, node.id, node.data.nodeType, node.data.label, nowIso())
        .run();
      nodeRuns.push({
        node_id: node.id,
        node_label: node.data.label,
        node_type: node.data.nodeType,
        status: 'SKIPPED',
        output: { reason: 'Rama condicional no cumplida' },
        duration_ms: 0,
      });
      continue;
    }

    const nodeStart = Date.now();
    const inputPayload: Record<string, unknown> = {
      project: project.name,
      upstream: incomingIds.map((id) => ({
        from: id,
        output: outputsByNode.get(id) ?? null,
      })),
    };

    const upstreamReadableText = incomingIds
      .map((id) => {
        const prev = outputsByNode.get(id);
        if (!prev) return '';
        if (typeof prev.text === 'string') return prev.text;
        if (typeof prev.markdown === 'string') return prev.markdown;
        return JSON.stringify(prev);
      })
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 3500);

    try {
      let nodeStatus: 'COMPLETED' | 'WAITING_APPROVAL' | 'SKIPPED' = 'COMPLETED';
      let output: Record<string, unknown> = {};

      if (node.data.nodeType === 'trigger') {
        output = {
          triggered_at: nowIso(),
          trigger_type: triggerType,
          project_objective: project.objective,
          cron: node.data.cronExpression || 'manual',
        };
      } else if (node.data.nodeType === 'agent') {
        const llm = await callTier0Llm(
          env,
          [
            {
              role: 'system',
              content: `Eres el agente "${node.data.agentId ?? 'ceo'}" ejecutando el nodo "${node.data.label}" dentro del flujo visual del proyecto "${project.name}". Responde en español de forma estructurada, concreta y útil.`,
            },
            {
              role: 'user',
              content: `Instrucción del nodo: ${node.data.prompt || project.objective}\n\n${upstreamReadableText ? `Contexto de nodos anteriores:\n${upstreamReadableText}` : ''}`,
            },
          ],
          { maxTokens: 650, agentId: node.data.agentId ?? 'ceo', projectId: project.id, speed: 'fast' }
        );
        output = {
          agent: node.data.agentId ?? 'ceo',
          model: `${llm.provider}/${llm.model}`,
          text: llm.text,
        };
      } else if (node.data.nodeType === 'tool') {
        const toolName = node.data.toolName ?? 'create_personal_task';

        if (toolName === 'send_telegram') {
          const msg = `⚡ *Flujo ${project.name}* (${node.data.label}):\n\n${(upstreamReadableText || project.objective).slice(0, 1500)}`;
          const sent = await sendTelegramMessage(env, msg);
          output = { tool: 'send_telegram', sent };
        } else if (toolName === 'create_personal_task') {
          const ptkId = newId('ptk');
          await env.DB.prepare(
            `INSERT INTO personal_tasks (id, title, notes, bucket, priority, source, source_ref_id, status, created_at, updated_at)
             VALUES (?, ?, ?, 'TODAY_FOCUS', 8, 'AGENT', ?, 'OPEN', ?, ?)`
          )
            .bind(
              ptkId,
              `[${project.name}] ${node.data.label}`.slice(0, 180),
              upstreamReadableText.slice(0, 800),
              runId,
              nowIso(),
              nowIso()
            )
            .run();
          output = { tool: 'create_personal_task', created_personal_task_id: ptkId };
        } else if (toolName === 'generate_pdf' || toolName === 'generate_ppt') {
          const toolCallName = toolName === 'generate_ppt' ? 'generate_presentation' : 'generate_pdf_report';
          const { result } = await executeSingleTool(
            env,
            {
              name: toolCallName,
              args: {
                title: `${project.name} — ${node.data.label}`,
                topic: upstreamReadableText || project.objective,
              },
            },
            { tasks: [], finances: [] },
            nowIso()
          );
          output = { tool: toolName, ...result };
        } else if (toolName === 'web_fetch') {
          const targetUrl = (node.data.toolUrl || '').trim();
          if (!targetUrl) throw new Error('Configura una URL en el nodo web_fetch.');
          const res = await fetch(`https://r.jina.ai/${targetUrl}`, {
            headers: { Accept: 'text/plain' },
          });
          const md = res.ok ? (await res.text()).slice(0, 3500) : `HTTP ${res.status}`;
          output = { tool: 'web_fetch', url: targetUrl, markdown: md };
        } else {
          output = { tool: toolName, status: 'executed' };
        }
      } else if (node.data.nodeType === 'condition') {
        const keyword = (node.data.conditionKeyword ?? 'APROBADO').toLowerCase();
        const combined = (upstreamReadableText || JSON.stringify(inputPayload.upstream)).toLowerCase();
        const passed = combined.includes(keyword);
        output = { keyword, passed };
        if (!passed) {
          blockedNodes.add(node.id);
        }
      } else if (node.data.nodeType === 'approval') {
        const approvalTaskId = newId('tsk');
        const approvalId = newId('apr');
        const now = nowIso();
        await env.DB.prepare(
          `INSERT INTO tasks (id, project_id, assigned_agent_id, title, description, verifiable_goal, priority, status, created_at, updated_at)
           VALUES (?, ?, 'ceo', ?, ?, 'Aprobación humana en flujo visual', 8, 'WAITING_APPROVAL', ?, ?)`
        )
          .bind(approvalTaskId, project.id, `Aprobación: ${node.data.label}`, node.data.description ?? project.objective, now, now)
          .run();

        const serializedOutputs = Object.fromEntries(outputsByNode.entries());
        await env.DB.prepare(
          `INSERT INTO approvals (id, task_id, project_id, requesting_agent_id, action_type, title, description, risk_level, payload_json, status, created_at)
           VALUES (?, ?, ?, 'ceo', 'WORKFLOW_GATE', ?, ?, 'HIGH', ?, 'PENDING', ?)`
        )
          .bind(
            approvalId,
            approvalTaskId,
            project.id,
            `${project.name}: ${node.data.label}`,
            node.data.description ?? 'El flujo requiere tu aprobación para continuar.',
            JSON.stringify({ runId, projectId: project.id, nodeId: node.id, seedOutputs: serializedOutputs }),
            now
          )
          .run();

        await sendTelegramMessage(
          env,
          `🛑 *Aprobación pendiente en Orquesta*\nProyecto: ${project.name}\nPaso: ${node.data.label}\nRevísalo en: https://orchesta-dashboard.pages.dev/agents`
        );

        nodeStatus = 'WAITING_APPROVAL';
        finalStatus = 'WAITING_APPROVAL';
        output = { approval_id: approvalId, waiting_for: 'OWNER' };
      } else if (node.data.nodeType === 'output') {
        const sections = incomingIds.map((id) => {
          const prev = outputsByNode.get(id);
          const text = typeof prev?.text === 'string' ? prev.text : JSON.stringify(prev ?? {}, null, 2);
          return { heading: `Salida de ${id}`, body: text };
        });
        const payload = JSON.stringify({
          title: `Reporte: ${project.name}`,
          subtitle: `Ejecución ${runId} · ${nowIso().slice(0, 10)}`,
          sections,
        });
        const artId = newId('art');
        const r2Key = `projects/${project.id}/runs/${runId}/report.json`;

        if (env.ARTIFACTS) {
          await env.ARTIFACTS.put(r2Key, payload, {
            httpMetadata: { contentType: 'application/json; charset=utf-8' },
          });
        }

        await env.DB.prepare(
          `INSERT INTO artifacts (id, project_id, created_by_agent_id, title, artifact_type, mime_type, r2_key, size_bytes, summary, content, created_at)
           VALUES (?, ?, 'ceo', ?, 'PDF_REPORT', 'application/json', ?, ?, ?, ?, ?)`
        )
          .bind(
            artId,
            project.id,
            `Reporte Flujo: ${project.name}`,
            r2Key,
            new TextEncoder().encode(payload).byteLength,
            `Reporte generado por flujo visual (${sections.length} secciones).`,
            env.ARTIFACTS ? null : payload,
            nowIso()
          )
          .run();

        output = { artifact_id: artId, r2_key: r2Key, sections_count: sections.length };
      }

      const durationMs = Date.now() - nodeStart;
      outputsByNode.set(node.id, output);

      await env.DB.prepare(
        `INSERT INTO graph_node_runs (id, run_id, node_id, node_type, node_label, status, input_json, output_json, duration_ms, executed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          newId('gnr'),
          runId,
          node.id,
          node.data.nodeType,
          node.data.label,
          nodeStatus,
          JSON.stringify(inputPayload).slice(0, 6000),
          JSON.stringify(output).slice(0, 8000),
          durationMs,
          nowIso()
        )
        .run();

      nodeRuns.push({
        node_id: node.id,
        node_label: node.data.label,
        node_type: node.data.nodeType,
        status: nodeStatus,
        output,
        duration_ms: durationMs,
      });

      if (nodeStatus === 'WAITING_APPROVAL') {
        break;
      }
    } catch (err) {
      const durationMs = Date.now() - nodeStart;
      errorMessage = (err as Error).message;
      finalStatus = 'FAILED';

      await env.DB.prepare(
        `INSERT INTO graph_node_runs (id, run_id, node_id, node_type, node_label, status, input_json, output_json, duration_ms, error_message, executed_at)
         VALUES (?, ?, ?, ?, ?, 'FAILED', ?, '{}', ?, ?, ?)`
      )
        .bind(
          newId('gnr'),
          runId,
          node.id,
          node.data.nodeType,
          node.data.label,
          JSON.stringify(inputPayload).slice(0, 4000),
          durationMs,
          errorMessage,
          nowIso()
        )
        .run();

      nodeRuns.push({
        node_id: node.id,
        node_label: node.data.label,
        node_type: node.data.nodeType,
        status: 'FAILED',
        output: { error: errorMessage },
        duration_ms: durationMs,
      });
      break;
    }
  }

  const summary =
    finalStatus === 'COMPLETED'
      ? `Flujo completado (${nodeRuns.length}/${ordered.length} nodos procesados).`
      : finalStatus === 'WAITING_APPROVAL'
      ? `Flujo pausado esperando aprobación humana.`
      : `Flujo detenido por error: ${errorMessage}`;

  await env.DB.prepare(
    `UPDATE graph_runs SET status = ?, completed_at = ?, summary = ?, error_message = ? WHERE id = ?`
  )
    .bind(finalStatus, nowIso(), summary, errorMessage, runId)
    .run();

  await recordAudit(env.DB, {
    actorType: 'OWNER',
    actorId: 'owner',
    action: 'PROJECT_GRAPH_EXECUTED',
    resourceType: 'project',
    resourceId: project.id,
    metadata: { runId, status: finalStatus, nodesExecuted: nodeRuns.length },
  });

  return { runId, status: finalStatus, nodeRuns };
}
