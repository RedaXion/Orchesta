import { useEffect, useState, type FormEvent } from 'react';
import { Mail, Plus, CheckSquare, Sparkles, Loader2, ShieldCheck, Plug, Copy, Check, X } from 'lucide-react';
import { apiFetch, getApiBaseUrl } from '../lib/api';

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
  const [showConnect, setShowConnect] = useState(false);
  const [copied, setCopied] = useState<'gmail' | 'outlook' | null>(null);
  const [provider, setProvider] = useState<'GMAIL' | 'OUTLOOK'>('GMAIL');
  const [sender, setSender] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [draftingId, setDraftingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const apiBase = getApiBaseUrl();

  const gmailAppsScript = `function syncGmailToOrquesta() {
  const API_BASE = "${apiBase}/api/inbox";
  const ADMIN_KEY = "PEGA_AQUI_TU_ADMIN_API_KEY";
  const headers = { Authorization: "Bearer " + ADMIN_KEY };

  // 1. Subir correos nuevos de Gmail -> Orquesta
  const threads = GmailApp.search("in:inbox -category:promotions -category:social newer_than:2d", 0, 10);
  const emails = [];
  for (const t of threads) {
    const m = t.getMessages().pop();
    emails.push({
      provider: "GMAIL",
      account_email: Session.getActiveUser().getEmail(),
      external_id: "gmail_" + m.getId(),
      sender: m.getFrom(),
      subject: m.getSubject() || "(Sin asunto)",
      snippet: m.getPlainBody().slice(0, 300),
      body_text: m.getPlainBody().slice(0, 4000),
      received_at: m.getDate().toISOString()
    });
  }
  if (emails.length > 0) {
    UrlFetchApp.fetch(API_BASE + "/sync-batch", {
      method: "post", contentType: "application/json", headers,
      payload: JSON.stringify({ emails })
    });
  }

  // 2. Ejecutar acciones de Harmon en tu Gmail real (papelera, archivar, leido, borradores)
  const pendingRes = UrlFetchApp.fetch(API_BASE + "/pending-actions?provider=GMAIL", { headers });
  const pending = JSON.parse(pendingRes.getContentText()).actions || [];
  for (const act of pending) {
    try {
      const msgId = (act.external_id || "").replace(/^gmail_/, "");
      if (act.action_type === "CREATE_DRAFT") {
        const p = JSON.parse(act.payload_json || "{}");
        GmailApp.createDraft(p.to, p.subject, p.body);
      } else if (msgId) {
        const msg = GmailApp.getMessageById(msgId);
        if (msg) {
          if (act.action_type === "TRASH") msg.moveToTrash();
          else if (act.action_type === "ARCHIVE") msg.getThread().moveToArchive();
          else if (act.action_type === "MARK_READ") msg.markRead();
        }
      }
      UrlFetchApp.fetch(API_BASE + "/actions/" + act.id + "/complete", {
        method: "post", contentType: "application/json", headers,
        payload: JSON.stringify({ status: "DONE" })
      });
    } catch (err) {
      UrlFetchApp.fetch(API_BASE + "/actions/" + act.id + "/complete", {
        method: "post", contentType: "application/json", headers,
        payload: JSON.stringify({ status: "FAILED", error_message: String(err) })
      });
    }
  }
}`;

  const outlookPowerAutomateJson = `{
  "provider": "OUTLOOK",
  "account_email": "christopher@estudiantes.uv.cl",
  "external_id": "outlook_@{triggerOutputs()?['body/id']}",
  "sender": "@{triggerOutputs()?['body/from']}",
  "subject": "@{triggerOutputs()?['body/subject']}",
  "snippet": "@{triggerOutputs()?['body/bodyPreview']}",
  "body_text": "@{triggerOutputs()?['body/bodyPreview']}",
  "received_at": "@{triggerOutputs()?['body/receivedDateTime']}"
}`;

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

  function copyCode(which: 'gmail' | 'outlook', text: string) {
    navigator.clipboard.writeText(text);
    setCopied(which);
    setTimeout(() => setCopied(null), 2000);
  }

  const gmailCount = emails.filter((e) => e.provider === 'GMAIL').length;
  const outlookCount = emails.filter((e) => e.provider === 'OUTLOOK').length;

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-cyan-400" />
            Bandeja Unificada (Gmail + Outlook UV)
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Resúmenes automáticos con IA, detección de urgencia y borradores seguros (nunca envía sin tu permiso).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowConnect(true)}
            className="px-3.5 py-2 rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center gap-1.5"
          >
            <Plug className="w-3.5 h-3.5" />
            Conectar 24/7
          </button>
          <button
            onClick={() => setShowIngest((v) => !v)}
            className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Ingreso Manual
          </button>
        </div>
      </div>

      {/* Sync Status Banner */}
      <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5 text-zinc-200">
            <span className={`w-2 h-2 rounded-full ${gmailCount > 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            Gmail (`chris.rodval@gmail.com`): {gmailCount} correos
          </span>
          <span className="flex items-center gap-1.5 text-zinc-200">
            <span className={`w-2 h-2 rounded-full ${outlookCount > 0 ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            Outlook (`@estudiantes.uv.cl`): {outlookCount} correos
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
        <form onSubmit={handleIngest} className="glass-card rounded-2xl p-5 space-y-3">
          <div className="text-sm font-semibold text-white">Ingresar correo para clasificación y resumen IA</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'GMAIL' | 'OUTLOOK')}
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            >
              <option value="GMAIL">Gmail</option>
              <option value="OUTLOOK">Outlook (@estudiantes.uv.cl)</option>
            </select>
            <input
              type="text"
              value={sender}
              onChange={(e) => setSender(e.target.value)}
              placeholder="Remitente"
              required
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            />
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Asunto"
              required
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            />
          </div>
          <textarea
            rows={3}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder="Contenido del correo..."
            required
            className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-white text-zinc-950 text-xs font-semibold"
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
                ? 'bg-white text-zinc-950'
                : 'bg-white/[0.04] text-zinc-400 hover:text-white border border-white/[0.08]'
            }`}
          >
            {tab === 'ALL' ? 'Todos' : tab}
          </button>
        ))}
      </div>

      {/* Email List */}
      <div className="space-y-3">
        {emails.length === 0 ? (
          <div className="text-center py-12 glass-card rounded-2xl text-xs text-zinc-400">
            No hay correos en esta vista todavía. Haz clic en "Conectar 24/7" para activar la sincronización automática.
          </div>
        ) : (
          emails.map((em) => (
            <article key={em.id} className="glass-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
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
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {em.urgency}
                    </span>
                    <span className="text-xs text-zinc-400">{em.sender}</span>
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

              <p className="text-xs text-zinc-200 bg-white/[0.03] border border-white/[0.06] rounded-xl p-3">
                <span className="text-cyan-400 font-medium">Resumen IA: </span>
                {em.ai_summary}
              </p>

              {em.action_extracted && (
                <div className="text-xs text-amber-300">⚡ Acción detectada: {em.action_extracted}</div>
              )}

              {em.draft_reply && (
                <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-500/30 text-xs text-zinc-200 whitespace-pre-wrap">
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

      {/* 24/7 Cloud Sync Setup Modal */}
      {showConnect && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] glass-card rounded-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="text-sm font-semibold text-white">
                Sincronización Automática 24/7 ($0 — funciona con tu Mac apagado)
              </div>
              <button onClick={() => setShowConnect(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs text-zinc-300">
              {/* Gmail */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">1. Gmail Personal (Google Apps Script — 2 min)</h3>
                  <button
                    onClick={() => copyCode('gmail', gmailAppsScript)}
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center gap-1"
                  >
                    {copied === 'gmail' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied === 'gmail' ? 'Copiado' : 'Copiar script'}
                  </button>
                </div>
                <p className="text-zinc-400">
                  Abre <strong>script.google.com</strong> → Nuevo proyecto → pega este código → reemplaza <code>PEGA_AQUI_TU_ADMIN_API_KEY</code> → agrega un <strong>Activador (Trigger)</strong> cada 15 minutos.
                </p>
                <pre className="p-3 rounded-xl bg-zinc-950 border border-white/10 overflow-x-auto text-[11px] text-zinc-200">
                  {gmailAppsScript}
                </pre>
              </div>

              {/* Outlook UV */}
              <div className="space-y-2 pt-3 border-t border-white/10">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">2. Outlook @estudiantes.uv.cl (20 segundos, $0)</h3>
                </div>
                <p className="text-zinc-300">
                  <strong>Método más fácil (100% gratis, sin Power Automate Premium):</strong>
                </p>
                <ol className="list-decimal pl-5 space-y-1 text-zinc-400">
                  <li>Abre tu Outlook web universitario (<strong>outlook.office.com</strong>).</li>
                  <li>Haz clic en el engranaje <strong>Configuración</strong> (arriba derecha) → <strong>Correo</strong> → <strong>Reenvío e IMAP</strong> (o <strong>Reglas</strong>).</li>
                  <li>Activa <strong>Habilitar reenvío</strong> hacia <code>chris.rodval@gmail.com</code> y marca <strong>"Conservar una copia de los mensajes reenviados"</strong>.</li>
                  <li>¡Listo! Tu Google Apps Script los recibirá automáticamente y <strong>Orquesta los etiquetará como OUTLOOK (UV)</strong> al detectar el dominio <code>uv.cl</code>.</li>
                </ol>
                <details className="pt-2">
                  <summary className="cursor-pointer text-zinc-400 hover:text-white">
                    Alternativa avanzada: Power Automate JSON
                  </summary>
                  <div className="mt-2 space-y-2">
                    <button
                      onClick={() => copyCode('outlook', outlookPowerAutomateJson)}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center gap-1"
                    >
                      {copied === 'outlook' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied === 'outlook' ? 'Copiado' : 'Copiar JSON'}
                    </button>
                    <pre className="p-3 rounded-xl bg-zinc-950 border border-white/10 overflow-x-auto text-[11px] text-zinc-200">
                      {outlookPowerAutomateJson}
                    </pre>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
