import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  Workflow,
  CheckSquare,
  Mail,
  Bot,
  LogOut,
  Sparkles,
} from 'lucide-react';
import { clearAuthToken } from '../lib/api';

interface LayoutProps {
  onLogout: () => void;
}

const navItems = [
  { to: '/', label: 'Inicio & Agente', icon: LayoutDashboard, end: true },
  { to: '/projects', label: 'Proyectos (n8n)', icon: Workflow },
  { to: '/tasks', label: 'Mis Tareas', icon: CheckSquare },
  { to: '/inbox', label: 'Correos', icon: Mail },
  { to: '/agents', label: 'Agentes & Control', icon: Bot },
];

export function Layout({ onLogout }: LayoutProps) {
  return (
    <div className="flex h-screen bg-slate-950 text-slate-100 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-800/80 bg-slate-900/70 flex flex-col justify-between">
        <div>
          <div className="px-5 py-5 border-b border-slate-800/80 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Sparkles className="w-4 h-4 text-slate-950" />
            </div>
            <div>
              <div className="font-semibold text-sm tracking-tight text-white">Orchesta</div>
              <div className="text-[11px] text-emerald-400 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Cloud Free ($0/mes)
              </div>
            </div>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="p-3 border-t border-slate-800/80">
          <button
            onClick={() => {
              clearAuthToken();
              onLogout();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-slate-400 hover:text-rose-300 hover:bg-slate-800/60 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Desconectar sesión</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-slate-950">
        <Outlet />
      </main>
    </div>
  );
}
