import { useEffect, useState, type FormEvent } from 'react';
import { Mail, Plus, CheckSquare, Sparkles, Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface EmailItem {
  id: string;
  provider: 'GMAIL' | 'OUTLOOK';
  sender: string;
  subject: string;
  ai_summary: string;
  urgency: 'CRITICAL' | 'ACTION_REQUIRED' | 'FYI';
  action_extracted: string;
  draft_reply: string;
  is_read: number;
  received_at: string;
}

export function InboxPage() {
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [filter, setFilter] = useState<'ALL' | 'GMAIL' | 'OUTLOOK'>('ALL');
  const [showIngest, setShowIngest] = useState(false);
  const [provider, setProvider] = useState<'GMAIL' | 'OUTLOOK'>('GMAIL');
  const [sender, setSender] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  async function load() {
    const q = filter === 'ALL' ? '' : `?provider=${filter}`;
    const res = await apiFetch<{ emails: EmailItem[] }>(`/api/inbox${q}`);
    setEmails(res.emails);
  }

  useEffect(() => {
    load().catch(console.error);
  }, [filter]);

  async function handleIngest(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/inbox/ingest', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          external_id: `manual_${Date.now()}`,
          sender,
          subject,
          body_text: bodyText,
        }),
      });
      setShowIngest(false);
      setSender('');
      setSubject('');
      setBodyText('');
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function convertToTask(id: string) {
    const res = await apiFetch<{ title: string }>(`/api/inbox/${id}/to-task`, { method: 'POST' });
    setNotice(`Tarea creada en Mis Tareas: "${res.title}"`);
  }

  async function draftReply(id: string) {
    setDraftingId(id);
    try {
      await apiFetch(`/api/inbox/${id}/draft-reply`, { method: 'POST' });
      await load();
    } finally {
      setDraftingId(null);
    }
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-cyan-400" />
            Bandeja Unificada (Gmail + Outlook)
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Resúmenes automáticos con IA, detección de urgencia y borradores seguros (nunca envía sin tu permiso).
          </p>
        </div>
        <button
          onClick={() => setShowIngest((v) => !v)}
          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5 self-start"
        >
          <Plus className="w-4 h-4" />
          Probar Ingreso / Resumen IA
        </button>
      </div>

      {/* Sync Status Banner */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            Gmail Personal (OAuth en Entrega 2)
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            Outlook @estudiantes.uv.cl (Sync en Entrega 2)
          </span>
        </div>
        <span className="text-emerald-400 flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          Solo lectura + Borradores
        </span>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
          ✓ {notice}
        </div>
      )}

      {showIngest && (
        <form
          onSubmit={handleIngest}
          className="bg-slate-900 border border-cyan-500/30 rounded-2xl p-5 space-y-3"
        >
          <div className="text-sm font-semibold text-white">Ingresar correo para probar clasificación y resumen IA</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'GMAIL' | 'OUTLOOK')}
              className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
            >
              <option value="GMAIL">Gmail</option>
              <option value="OUTLOOK">Outlook (@estudiantes.uv.cl)</option>
            </select>
            <input
              type="text"
              value={sender}
              onChange={(e) => setSender(e.target.value)}
              placeholder="Remitente (ej: profesor@uv.cl)"
              required
              className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
            />
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Asunto del correo"
              required
              className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
            />
          </div>
          <textarea
            rows={3}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder="Contenido del correo..."
            required
            className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs text-white"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-semibold text-white"
            >
              {submitting ? 'Clasificando con IA...' : 'Clasificar y Guardar'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Tabs */}
      <div className="flex gap-2">
        {(['ALL', 'GMAIL', 'OUTLOOK'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              filter === tab
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
            }`}
          >
            {tab === 'ALL' ? 'Todos' : tab}
          </button>
        ))}
      </div>

      {/* Email List */}
      <div className="space-y-3">
        {emails.length === 0 ? (
          <div className="text-center py-12 bg-slate-900/50 border border-slate-800 rounded-2xl text-xs text-slate-400">
            No hay correos en esta vista todavía. Puedes usar "Probar Ingreso / Resumen IA" arriba o conectar Gmail/Outlook en la Entrega 2.
          </div>
        ) : (
          emails.map((em) => (
            <article
              key={em.id}
              className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                        em.provider === 'GMAIL'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {em.provider}
                    </span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                        em.urgency === 'CRITICAL'
                          ? 'bg-rose-500/20 text-rose-300'
                          : em.urgency === 'ACTION_REQUIRED'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {em.urgency}
                    </span>
                    <span className="text-xs text-slate-400">{em.sender}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-white">{em.subject}</h3>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => convertToTask(em.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs flex items-center gap-1"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    A Tarea
                  </button>
                  <button
                    onClick={() => draftReply(em.id)}
                    disabled={draftingId === em.id}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 text-xs flex items-center gap-1"
                  >
                    {draftingId === em.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Borrador IA
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-300 bg-slate-950/70 border border-slate-800/80 rounded-xl p-3">
                <span className="text-cyan-400 font-medium">Resumen IA: </span>
                {em.ai_summary}
              </p>

              {em.action_extracted && (
                <div className="text-xs text-amber-300">
                  ⚡ Acción detectada: {em.action_extracted}
                </div>
              )}

              {em.draft_reply && (
                <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-500/30 text-xs text-slate-200 whitespace-pre-wrap">
                  <div className="text-[11px] font-semibold text-indigo-300 mb-1">
                    Borrador sugerido (no enviado):
                  </div>
                  {em.draft_reply}
                </div>
              )}
            </article>
          ))
        )}
      </div>
    </div>
  );
}
