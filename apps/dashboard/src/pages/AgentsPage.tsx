import { useEffect, useState } from 'react';
import { Bot, ShieldAlert, OctagonAlert, Check, X, Send } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface Agent {
  id: string;
  name: string;
  department: string;
  description: string;
  status: string;
  active_tasks: number;
  completed_tasks: number;
}

interface Approval {
  id: string;
  title: string;
  description: string;
  risk_level: string;
  requesting_agent_id: string;
  created_at: string;
}

interface Overview {
  status: string;
  global_pause: boolean;
  budget_mode: string;
  today_usage: { total_usd: number; total_tokens: number };
}

export function AgentsPage() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [briefingMsg, setBriefingMsg] = useState('');

  async function sendTestBriefing() {
    setBriefingMsg('Enviando...');
    try {
      await apiFetch('/api/system/test-briefing', { method: 'POST' });
      setBriefingMsg('✓ Briefing enviado a tu Telegram (@Harmon_O_bot)');
    } catch (err) {
      setBriefingMsg(`Error: ${(err as Error).message}`);
    }
  }

  async function load() {
    const [aRes, apRes, ovRes] = await Promise.all([
      apiFetch<{ agents: Agent[] }>('/api/agents'),
      apiFetch<{ approvals: Approval[] }>('/api/approvals?status=PENDING'),
      apiFetch<Overview>('/api/system/overview'),
    ]);
    setAgents(aRes.agents);
    setApprovals(apRes.approvals);
    setOverview(ovRes);
  }

  useEffect(() => {
    load().catch(console.error);
  }, []);

  async function toggleAgent(agent: Agent) {
    const next = agent.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    await apiFetch(`/api/agents/${agent.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next }),
    });
    load().catch(console.error);
  }

  async function decideApproval(id: string, decision: 'APPROVED' | 'REJECTED') {
    await apiFetch(`/api/approvals/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, decided_by: 'OWNER_DASHBOARD' }),
    });
    load().catch(console.error);
  }

  async function toggleKillSwitch() {
    if (!overview) return;
    await apiFetch('/api/system/emergency-stop', {
      method: 'POST',
      body: JSON.stringify({ paused: !overview.global_pause }),
    });
    load().catch(console.error);
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-white flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-indigo-400" />
            Agentes, Aprobaciones y Control
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Gasto hoy: ${overview?.today_usage.total_usd.toFixed(4) ?? '0.0000'} USD ·{' '}
            {overview?.today_usage.total_tokens ?? 0} tokens · Modo {overview?.budget_mode}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={sendTestBriefing}
            className="px-3.5 py-2 rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center gap-1.5"
          >
            <Send className="w-3.5 h-3.5" />
            Probar Briefing Telegram
          </button>
          <button
            onClick={toggleKillSwitch}
            className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
              overview?.global_pause
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400'
                : 'bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border-rose-500/40'
            }`}
          >
            <OctagonAlert className="w-4 h-4" />
            {overview?.global_pause ? 'Reanudar Compañía' : 'Kill Switch (Pausa Global)'}
          </button>
        </div>
      </div>

      {briefingMsg && (
        <div className="px-4 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          {briefingMsg}
        </div>
      )}

      {/* Pending Approvals */}
      <section className="glass-card border border-white/[0.08] rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-400" />
          Aprobaciones Humanas Pendientes ({approvals.length})
        </h2>
        {approvals.length === 0 ? (
          <p className="text-xs text-zinc-400">No hay acciones sensibles esperando tu aprobación.</p>
        ) : (
          <div className="space-y-2.5">
            {approvals.map((ap) => (
              <div
                key={ap.id}
                className="p-4 rounded-xl bg-[#09090b] border border-rose-500/30 flex items-center justify-between gap-4"
              >
                <div>
                  <div className="text-sm font-semibold text-white">{ap.title}</div>
                  <p className="text-xs text-zinc-400 mt-0.5">{ap.description}</p>
                  <div className="text-[11px] text-rose-300 mt-1">
                    Riesgo: {ap.risk_level} · Solicitado por: {ap.requesting_agent_id}
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    onClick={() => decideApproval(ap.id, 'APPROVED')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" /> Aprobar
                  </button>
                  <button
                    onClick={() => decideApproval(ap.id, 'REJECTED')}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-600 text-xs font-semibold text-slate-200 flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" /> Rechazar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Agents Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {agents.map((a) => (
          <div
            key={a.id}
            className="glass-card border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  {a.department}
                </span>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                    a.status === 'ACTIVE'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {a.status}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-white">{a.name}</h3>
              <p className="text-xs text-zinc-400 mt-1">{a.description}</p>
            </div>
            <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between text-xs">
              <span className="text-zinc-400">
                Activas: <strong className="text-white">{a.active_tasks}</strong> · Completadas:{' '}
                <strong className="text-white">{a.completed_tasks}</strong>
              </span>
              <button
                onClick={() => toggleAgent(a)}
                className="text-indigo-400 hover:text-indigo-300 font-medium"
              >
                {a.status === 'ACTIVE' ? 'Pausar' : 'Activar'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
