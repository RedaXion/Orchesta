import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { apiFetch, getApiBaseUrl, setApiBaseUrl, setAuthToken } from '../lib/api';

interface AuthGateProps {
  onAuthenticated: () => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [apiUrl, setApiUrl] = useState(getApiBaseUrl());
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      setApiBaseUrl(apiUrl);
      setAuthToken(apiKey);
      await apiFetch('/api/system/overview');
      onAuthenticated();
    } catch (err) {
      setError(
        (err as Error).message === 'UNAUTHORIZED'
          ? 'Clave ADMIN_API_KEY incorrecta.'
          : `No se pudo conectar: ${(err as Error).message}`
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-[#09090b] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111113] border border-white/[0.08] rounded-2xl p-7 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <img src="/logo.jpg" alt="Orquesta" className="w-10 h-10 rounded-xl object-cover ring-1 ring-white/15" />
          <div>
            <h1 className="text-lg font-semibold text-white">Orquesta</h1>
            <p className="text-xs text-zinc-400">Acceso privado al exocerebro de Christopher</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              URL del Control Plane (Cloudflare Worker)
            </label>
            <input
              type="url"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090b] border border-white/[0.08] text-[16px] md:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              ADMIN_API_KEY
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Pega tu clave de apps/worker/.dev.vars"
                required
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-[#09090b] border border-white/[0.08] text-[16px] md:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-sm font-medium text-white transition-colors"
          >
            {loading ? 'Verificando acceso...' : 'Entrar al Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}
