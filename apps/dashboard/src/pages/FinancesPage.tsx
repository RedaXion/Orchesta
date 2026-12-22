import { useEffect, useState, type FormEvent } from 'react';
import { Wallet, Plus, CheckCircle2, TrendingUp, AlertCircle, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface FinanceEntry {
  id: string;
  entry_type: 'INCOME' | 'EXPENSE' | 'DEBT';
  title: string;
  counterparty: string;
  amount_clp: number;
  recurrence: 'ONCE' | 'WEEKLY' | 'MONTHLY';
  status: 'ACTIVE' | 'PAID' | 'CANCELLED';
  notes: string;
}

interface FinanceSummary {
  total_active_debt_clp: number;
  total_paid_debt_clp: number;
  estimated_monthly_income_clp: number;
  total_expenses_clp: number;
}

function formatClp(amount: number): string {
  return `$${amount.toLocaleString('es-CL')} CLP`;
}

export function FinancesPage() {
  const [entries, setEntries] = useState<FinanceEntry[]>([]);
  const [summary, setSummary] = useState<FinanceSummary>({
    total_active_debt_clp: 0,
    total_paid_debt_clp: 0,
    estimated_monthly_income_clp: 0,
    total_expenses_clp: 0,
  });
  const [showAdd, setShowAdd] = useState(false);
  const [entryType, setEntryType] = useState<'EXPENSE' | 'INCOME' | 'DEBT'>('EXPENSE');
  const [title, setTitle] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [amount, setAmount] = useState('');
  const [recurrence, setRecurrence] = useState<'ONCE' | 'WEEKLY' | 'MONTHLY'>('ONCE');

  async function load() {
    const res = await apiFetch<{ entries: FinanceEntry[]; summary: FinanceSummary }>('/api/finances');
    setEntries(res.entries);
    setSummary(res.summary);
  }

  useEffect(() => {
    load().catch(console.error);
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const num = parseInt(amount.replace(/\D/g, ''), 10);
    if (!title.trim() || !num) return;
    await apiFetch('/api/finances', {
      method: 'POST',
      body: JSON.stringify({
        entry_type: entryType,
        title: title.trim(),
        counterparty: counterparty.trim(),
        amount_clp: num,
        recurrence,
      }),
    });
    setTitle('');
    setCounterparty('');
    setAmount('');
    setShowAdd(false);
    load().catch(console.error);
  }

  async function markPaid(id: string) {
    await apiFetch(`/api/finances/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'PAID' }),
    });
    load().catch(console.error);
  }

  async function removeEntry(id: string) {
    await apiFetch(`/api/finances/${id}`, { method: 'DELETE' });
    load().catch(console.error);
  }

  const debts = entries.filter((e) => e.entry_type === 'DEBT');
  const incomes = entries.filter((e) => e.entry_type === 'INCOME');
  const expenses = entries.filter((e) => e.entry_type === 'EXPENSE');

  return (
    <div className="p-5 md:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-emerald-400" />
            Finanzas Personales (CLP)
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Ingresos, egresos y control de deudas de Christopher. También puedes dictar gastos en el chat.
          </p>
        </div>
        <button
          onClick={() => setShowAdd((v) => !v)}
          className="px-3.5 py-2 rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Nuevo Registro
        </button>
      </div>

      {/* Stripe-style KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="glass-card rounded-2xl p-5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
            Deudas Pendientes
          </div>
          <div className="text-2xl font-semibold tracking-tight text-white mt-2">
            {formatClp(summary.total_active_debt_clp)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            Pagado hasta hoy: {formatClp(summary.total_paid_debt_clp)}
          </div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            Ingreso Mensual Est.
          </div>
          <div className="text-2xl font-semibold tracking-tight text-emerald-300 mt-2">
            {formatClp(summary.estimated_monthly_income_clp)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">Basado en clases semanales activas</div>
        </div>

        <div className="glass-card rounded-2xl p-5">
          <div className="text-[11px] uppercase tracking-wider text-zinc-400">Egresos Registrados</div>
          <div className="text-2xl font-semibold tracking-tight text-zinc-100 mt-2">
            {formatClp(summary.total_expenses_clp)}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">Gastos puntuales y recurrentes</div>
        </div>
      </div>

      {showAdd && (
        <form onSubmit={handleCreate} className="glass-card rounded-2xl p-5 space-y-4">
          <div className="text-sm font-medium text-white">Registrar movimiento en CLP</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <select
              value={entryType}
              onChange={(e) => setEntryType(e.target.value as 'EXPENSE' | 'INCOME' | 'DEBT')}
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            >
              <option value="EXPENSE">Egreso / Gasto</option>
              <option value="INCOME">Ingreso</option>
              <option value="DEBT">Deuda</option>
            </select>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Concepto"
              required
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            />
            <input
              type="text"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="Persona / Entidad"
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            />
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Monto CLP (ej: 15000)"
              required
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            />
            <select
              value={recurrence}
              onChange={(e) => setRecurrence(e.target.value as 'ONCE' | 'WEEKLY' | 'MONTHLY')}
              className="px-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white"
            >
              <option value="ONCE">Único</option>
              <option value="WEEKLY">Semanal</option>
              <option value="MONTHLY">Mensual</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="text-xs text-zinc-400 px-3 py-1.5">
              Cancelar
            </button>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-white text-zinc-950 text-xs font-semibold">
              Guardar
            </button>
          </div>
        </form>
      )}

      {/* Deudas */}
      <section className="glass-card rounded-2xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Deudas</h2>
        <div className="space-y-2">
          {debts.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-950/70 border border-white/[0.06]"
            >
              <div>
                <div className={`text-sm font-medium ${d.status === 'PAID' ? 'line-through text-zinc-500' : 'text-white'}`}>
                  {d.title} {d.counterparty ? `· ${d.counterparty}` : ''}
                </div>
                <div className="text-xs text-rose-300 mt-0.5">{formatClp(d.amount_clp)}</div>
              </div>
              <div className="flex items-center gap-2">
                {d.status === 'ACTIVE' ? (
                  <button
                    onClick={() => markPaid(d.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-medium flex items-center gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Pagada
                  </button>
                ) : (
                  <span className="text-[11px] text-emerald-400">Pagada</span>
                )}
                <button onClick={() => removeEntry(d.id)} className="p-1.5 text-zinc-500 hover:text-rose-400">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Ingresos y Egresos */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="glass-card rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Ingresos</h2>
          {incomes.map((inc) => (
            <div
              key={inc.id}
              className="flex items-center justify-between p-3 rounded-xl bg-zinc-950/70 border border-white/[0.06]"
            >
              <div>
                <div className="text-sm text-white">{inc.title}</div>
                <div className="text-xs text-zinc-400">
                  {inc.counterparty} · {inc.recurrence === 'WEEKLY' ? 'Semanal' : inc.recurrence === 'MONTHLY' ? 'Mensual' : 'Único'}
                </div>
              </div>
              <div className="text-sm font-semibold text-emerald-400">{formatClp(inc.amount_clp)}</div>
            </div>
          ))}
        </section>

        <section className="glass-card rounded-2xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">Egresos</h2>
          {expenses.length === 0 ? (
            <p className="text-xs text-zinc-500">Sin egresos registrados aún.</p>
          ) : (
            expenses.map((exp) => (
              <div
                key={exp.id}
                className="flex items-center justify-between p-3 rounded-xl bg-zinc-950/70 border border-white/[0.06]"
              >
                <div>
                  <div className="text-sm text-white">{exp.title}</div>
                  <div className="text-xs text-zinc-400">{exp.counterparty}</div>
                </div>
                <div className="text-sm font-semibold text-zinc-200">{formatClp(exp.amount_clp)}</div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
