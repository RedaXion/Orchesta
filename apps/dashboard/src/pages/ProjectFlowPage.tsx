import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeft,
  Play,
  Save,
  Plus,
  Trash2,
  Zap,
  Bot,
  Wrench,
  GitBranch,
  ShieldAlert,
  FileOutput,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
} from 'lucide-react';
import { apiFetch } from '../lib/api';

type NodeKind = 'trigger' | 'agent' | 'tool' | 'condition' | 'approval' | 'output';

interface OrchestaNodeData extends Record<string, unknown> {
  label: string;
  nodeType: NodeKind;
  agentId?: string;
  prompt?: string;
  toolName?: 'create_personal_task' | 'send_telegram' | 'generate_pdf' | 'generate_ppt' | 'web_fetch';
  toolUrl?: string;
  cronExpression?: string;
  conditionKeyword?: string;
  description?: string;
  runStatus?: 'COMPLETED' | 'WAITING_APPROVAL' | 'FAILED' | 'RUNNING' | 'SKIPPED';
}

interface NodeRunRecord {
  node_id: string;
  node_label: string;
  status: 'COMPLETED' | 'WAITING_APPROVAL' | 'FAILED' | 'RUNNING' | 'SKIPPED';
  output_json?: string;
  output?: Record<string, unknown>;
  duration_ms: number;
}

const NODE_STYLE: Record<NodeKind, { border: string; badge: string; icon: typeof Zap }> = {
  trigger: { border: 'border-amber-500/60', badge: 'bg-amber-500/20 text-amber-300', icon: Zap },
  agent: { border: 'border-indigo-500/60', badge: 'bg-indigo-500/20 text-indigo-300', icon: Bot },
  tool: { border: 'border-cyan-500/60', badge: 'bg-cyan-500/20 text-cyan-300', icon: Wrench },
  condition: { border: 'border-purple-500/60', badge: 'bg-purple-500/20 text-purple-300', icon: GitBranch },
  approval: { border: 'border-rose-500/60', badge: 'bg-rose-500/20 text-rose-300', icon: ShieldAlert },
  output: { border: 'border-emerald-500/60', badge: 'bg-emerald-500/20 text-emerald-300', icon: FileOutput },
};

function OrchestaNode({ data, selected }: NodeProps<Node<OrchestaNodeData>>) {
  const kind = data.nodeType || 'agent';
  const style = NODE_STYLE[kind] || NODE_STYLE.agent;
  const Icon = style.icon;

  return (
    <div
      className={`min-w-[210px] max-w-[240px] rounded-xl bg-[#111113] border-2 ${style.border} ${
        selected ? 'ring-2 ring-white/50 shadow-xl' : 'shadow-lg'
      } transition-all`}
    >
      {kind !== 'trigger' && (
        <Handle type="target" position={Position.Left} className="!w-3 !h-3 !bg-slate-400 !border-slate-900" />
      )}
      <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md ${style.badge}`}>
          <Icon className="w-3 h-3" />
          {kind}
        </span>
        {data.runStatus === 'COMPLETED' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
        {data.runStatus === 'FAILED' && <XCircle className="w-4 h-4 text-rose-400" />}
        {data.runStatus === 'WAITING_APPROVAL' && <Clock className="w-4 h-4 text-amber-400" />}
      </div>
      <div className="px-3 py-2.5">
        <div className="text-xs font-semibold text-white truncate">{data.label}</div>
        {data.agentId && (
          <div className="text-[11px] text-indigo-300 mt-0.5">Agente: {data.agentId}</div>
        )}
        {data.description && (
          <div className="text-[11px] text-zinc-400 mt-1 line-clamp-2">{data.description}</div>
        )}
      </div>
      {kind !== 'output' && (
        <Handle type="source" position={Position.Right} className="!w-3 !h-3 !bg-indigo-400 !border-slate-900" />
      )}
    </div>
  );
}

const nodeTypes = { orchestaNode: OrchestaNode };

export function ProjectFlowPage() {
  const { id } = useParams<{ id: string }>();
  const [projectName, setProjectName] = useState('Cargando...');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<OrchestaNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeOutputs, setNodeOutputs] = useState<Record<string, NodeRunRecord>>({});
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadGraph = useCallback(async () => {
    if (!id) return;
    const res = await apiFetch<{
      project: { name: string };
      nodes: Node<OrchestaNodeData>[];
      edges: Edge[];
      latest_node_runs: NodeRunRecord[];
    }>(`/api/projects/${id}/graph`);

    setProjectName(res.project.name);
    const runMap: Record<string, NodeRunRecord> = {};
    for (const nr of res.latest_node_runs || []) {
      runMap[nr.node_id] = nr;
    }
    setNodeOutputs(runMap);
    setNodes(
      res.nodes.map((n) => ({
        ...n,
        type: 'orchestaNode',
        data: { ...n.data, runStatus: runMap[n.id]?.status },
      }))
    );
    setEdges(res.edges);
  }, [id, setEdges, setNodes]);

  useEffect(() => {
    loadGraph().catch(console.error);
  }, [loadGraph]);

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge({ ...params, animated: true }, eds)),
    [setEdges]
  );

  function addNewNode(kind: NodeKind) {
    const newId = `node_${Date.now().toString(36)}`;
    const defaults: Record<NodeKind, OrchestaNodeData> = {
      trigger: { label: 'Nuevo Trigger', nodeType: 'trigger', description: 'Dispara el flujo' },
      agent: { label: 'Agente IA', nodeType: 'agent', agentId: 'research', prompt: 'Analiza la entrada y genera un resumen.' },
      tool: { label: 'Crear Tarea Personal', nodeType: 'tool', toolName: 'create_personal_task', description: 'Agrega pendiente a Foco de Hoy' },
      condition: { label: 'Condición IF', nodeType: 'condition', conditionKeyword: 'APROBADO' },
      approval: { label: 'Aprobación Humana', nodeType: 'approval', description: 'Pausa hasta tu visto bueno' },
      output: { label: 'Guardar Entregable', nodeType: 'output', description: 'Guarda reporte en D1/R2' },
    };
    const newNode: Node<OrchestaNodeData> = {
      id: newId,
      type: 'orchestaNode',
      position: { x: 250 + Math.random() * 200, y: 120 + Math.random() * 180 },
      data: defaults[kind],
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(newId);
  }

  async function handleSave() {
    if (!id) return;
    setSaving(true);
    setBanner(null);
    try {
      await apiFetch(`/api/projects/${id}/graph`, {
        method: 'PUT',
        body: JSON.stringify({
          nodes: nodes.map(({ id: nid, type, position, data }) => {
            const { runStatus: _ignore, ...cleanData } = data;
            return { id: nid, type, position, data: cleanData };
          }),
          edges,
        }),
      });
      setBanner({ type: 'ok', text: 'Flujo guardado en Cloudflare D1.' });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleRun() {
    if (!id) return;
    setRunning(true);
    setBanner(null);
    try {
      await handleSave();
      const res = await apiFetch<{ status: string; nodeRuns: NodeRunRecord[] }>(
        `/api/projects/${id}/graph/run`,
        { method: 'POST' }
      );
      const runMap: Record<string, NodeRunRecord> = {};
      for (const nr of res.nodeRuns) {
        runMap[nr.node_id] = nr;
      }
      setNodeOutputs(runMap);
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data, runStatus: runMap[n.id]?.status },
        }))
      );
      setBanner({
        type: res.status === 'FAILED' ? 'err' : 'ok',
        text: `Ejecución finalizada: ${res.status} (${res.nodeRuns.length} nodos ejecutados). Haz clic en cualquier nodo para ver su salida.`,
      });
    } catch (err) {
      setBanner({ type: 'err', text: (err as Error).message });
    } finally {
      setRunning(false);
    }
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  function updateSelectedData(patch: Partial<OrchestaNodeData>) {
    if (!selectedNodeId) return;
    setNodes((nds) =>
      nds.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n))
    );
  }

  function deleteSelectedNode() {
    if (!selectedNodeId) return;
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
  }

  const selectedOutput = selectedNode ? nodeOutputs[selectedNode.id] : undefined;
  const formattedOutput = selectedOutput
    ? selectedOutput.output
      ? JSON.stringify(selectedOutput.output, null, 2)
      : selectedOutput.output_json || ''
    : '';

  return (
    <div className="h-[calc(100dvh-7.5rem)] md:h-[100dvh] flex flex-col bg-[#09090b]">
      {/* Top Toolbar */}
      <header className="px-3 md:px-4 py-2.5 md:py-3 border-b border-white/[0.08] bg-[#0c0c0e]/95 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/projects"
            className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white truncate">{projectName}</h1>
            <p className="hidden sm:block text-[11px] text-zinc-400">
              Editor Visual estilo n8n · Arrastra nodos, conéctalos y ejecuta en Cloudflare
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-3 py-1.5 md:px-3.5 md:py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-zinc-100 flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '...' : 'Guardar'}
          </button>
          <button
            onClick={handleRun}
            disabled={running}
            className="px-3.5 py-1.5 md:px-4 md:py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {running ? 'Corriendo...' : 'Ejecutar'}
          </button>
        </div>
      </header>

      {banner && (
        <div
          className={`px-4 py-2 text-xs border-b ${
            banner.type === 'ok'
              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
              : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Main Editor Area: Mobile horizontal node bar + desktop sidebar */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
        {/* Node Palette */}
        <aside className="flex md:flex-col gap-1.5 md:gap-2 overflow-x-auto md:overflow-y-auto md:w-48 border-b md:border-b-0 md:border-r border-white/[0.08] bg-[#0c0c0e]/80 p-2 md:p-3 shrink-0">
          <div className="hidden md:block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1 mb-1">
            Agregar Nodo
          </div>
          {(
            [
              ['trigger', 'Trigger'],
              ['agent', 'Agente IA'],
              ['tool', 'Herramienta'],
              ['condition', 'Condición IF'],
              ['approval', 'Aprobación HITL'],
              ['output', 'Entregable'],
            ] as Array<[NodeKind, string]>
          ).map(([kind, label]) => (
            <button
              key={kind}
              onClick={() => addNewNode(kind)}
              className="shrink-0 md:w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 md:px-3 md:py-2 rounded-lg bg-[#09090b] hover:bg-white/[0.08] border border-white/[0.08] text-xs text-zinc-200 transition-colors"
            >
              <span>{label}</span>
              <Plus className="w-3.5 h-3.5 text-zinc-400" />
            </button>
          ))}
        </aside>

        {/* React Flow Canvas */}
        <div className="flex-1 relative min-h-[280px]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
          >
            <Background color="#1e293b" gap={20} />
            <Controls />
            <MiniMap
              className="hidden md:block"
              nodeColor="#6366f1"
              maskColor="rgba(2, 6, 23, 0.7)"
              style={{ backgroundColor: '#0f172a' }}
            />
          </ReactFlow>
        </div>

        {/* Right Node Inspector (Bottom Sheet on Mobile, Right Panel on Desktop) */}
        {selectedNode && (
          <aside className="fixed inset-x-0 bottom-0 z-50 max-h-[68dvh] rounded-t-2xl border-t md:static md:w-80 md:max-h-none md:rounded-none md:border-t-0 md:border-l border-white/15 bg-[#0c0c0e]/98 backdrop-blur-xl p-4 overflow-y-auto space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Inspector de Nodo
              </h2>
              <div className="flex items-center gap-1">
                <button
                  onClick={deleteSelectedNode}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-white/10"
                  title="Eliminar nodo"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setSelectedNodeId(null)}
                  className="md:hidden px-2 py-1 rounded-lg bg-white/10 text-xs text-zinc-200"
                >
                  Cerrar
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Nombre</label>
              <input
                type="text"
                value={selectedNode.data.label}
                onChange={(e) => updateSelectedData({ label: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-xs text-white"
              />
            </div>

            {selectedNode.data.nodeType === 'agent' && (
              <>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Agente Asignado</label>
                  <select
                    value={selectedNode.data.agentId || 'ceo'}
                    onChange={(e) => updateSelectedData({ agentId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-xs text-white"
                  >
                    <option value="ceo">CEO / Orquestador</option>
                    <option value="research">Research & Intelligence</option>
                    <option value="software_factory">Software Factory</option>
                    <option value="bizdev">Business Development</option>
                    <option value="marketing">Marketing & Growth</option>
                    <option value="finance">Finance & Analytics</option>
                    <option value="qa">Quality Assurance</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Instrucción / Prompt</label>
                  <textarea
                    rows={5}
                    value={selectedNode.data.prompt || ''}
                    onChange={(e) => updateSelectedData({ prompt: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-xs text-white"
                  />
                </div>
              </>
            )}

            {selectedNode.data.nodeType === 'trigger' && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Programación Cron UTC (opcional, vacío = manual)
                </label>
                <input
                  type="text"
                  value={selectedNode.data.cronExpression || ''}
                  onChange={(e) => updateSelectedData({ cronExpression: e.target.value })}
                  placeholder="Ej: 0 12 * * 0 (Domingos 09:00 Chile)"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
                />
              </div>
            )}

            {selectedNode.data.nodeType === 'tool' && (
              <>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Herramienta Real</label>
                  <select
                    value={selectedNode.data.toolName || 'send_telegram'}
                    onChange={(e) =>
                      updateSelectedData({
                        toolName: e.target.value as OrchestaNodeData['toolName'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
                  >
                    <option value="send_telegram">Enviar notificación a Telegram</option>
                    <option value="create_personal_task">Crear tarea en Foco de Hoy</option>
                    <option value="generate_pdf">Generar Informe PDF</option>
                    <option value="generate_ppt">Generar Presentación PPTX</option>
                    <option value="web_fetch">Leer URL Web (Jina Markdown)</option>
                  </select>
                </div>
                {selectedNode.data.toolName === 'web_fetch' && (
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">URL a leer</label>
                    <input
                      type="url"
                      value={selectedNode.data.toolUrl || ''}
                      onChange={(e) => updateSelectedData({ toolUrl: e.target.value })}
                      placeholder="https://..."
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
                    />
                  </div>
                )}
              </>
            )}

            {selectedNode.data.nodeType === 'condition' && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Palabra clave requerida</label>
                <input
                  type="text"
                  value={selectedNode.data.conditionKeyword || 'APROBADO'}
                  onChange={(e) => updateSelectedData({ conditionKeyword: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#09090b] border border-white/[0.08] text-xs text-white"
                />
              </div>
            )}

            {formattedOutput && (
              <div className="pt-3 border-t border-white/[0.08]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold text-emerald-300">
                    Última Salida ({selectedOutput?.duration_ms} ms)
                  </span>
                  <span className="text-[10px] text-zinc-400">{selectedOutput?.status}</span>
                </div>
                <pre className="p-3 rounded-lg bg-[#09090b] border border-white/[0.08] text-[11px] text-slate-300 overflow-x-auto max-h-64 whitespace-pre-wrap">
                  {formattedOutput}
                </pre>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
