import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  Workflow,
  CheckSquare,
  Mail,
  Wallet,
  BookOpen,
  Bot,
  LogOut,
} from 'lucide-react';
import { clearAuthToken } from '../lib/api';

interface LayoutProps {
  onLogout: () => void;
}

const navItems = [
  { to: '/', label: 'Inicio', icon: LayoutDashboard, end: true },
  { to: '/projects', label: 'Proyectos', icon: Workflow },
  { to: '/tasks', label: 'Tareas', icon: CheckSquare },
  { to: '/inbox', label: 'Correos', icon: Mail },
  { to: '/finances', label: 'Finanzas', icon: Wallet },
  { to: '/library', label: 'Documentos', icon: BookOpen },
  { to: '/agents', label: 'Agentes', icon: Bot },
];

export function Layout({ onLogout }: LayoutProps) {
  return (
    <div className="flex h-screen bg-[#09090b] text-zinc-100 overflow-hidden ambient-spotlight">
      {/* Desktop Linear-style Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 border-r border-white/[0.08] bg-[#0c0c0e]/90 backdrop-blur-xl flex-col justify-between">
        <div>
          <div className="px-5 py-5 border-b border-white/[0.06] flex items-center gap-3">
            <img src="/logo.jpg" alt="Orquesta" className="w-8 h-8 rounded-lg object-cover ring-1 ring-white/15" />
            <div>
              <div className="font-semibold text-[15px] tracking-tight text-white">Orquesta</div>
              <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                Christopher · Cloud \$0
              </div>
            </div>
          </div>

          <nav className="p-3 space-y-0.5">
            {navItems.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium transition-all ${
                    isActive
                      ? 'bg-white/[0.09] text-white shadow-sm ring-1 ring-white/[0.08]'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="p-3 border-t border-white/[0.06]">
          <button
            onClick={() => {
              clearAuthToken();
              onLogout();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-zinc-500 hover:text-rose-300 hover:bg-white/[0.04] transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Top Bar */}
        <header className="md:hidden px-4 py-3 border-b border-white/[0.08] bg-[#09090b]/85 backdrop-blur-xl flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <img src="/logo.jpg" alt="Orquesta" className="w-7 h-7 rounded-lg object-cover ring-1 ring-white/15" />
            <span className="font-semibold text-sm tracking-tight text-white">Orquesta</span>
          </div>
          <button
            onClick={() => {
              clearAuthToken();
              onLogout();
            }}
            className="text-xs text-zinc-400 hover:text-white"
          >
            Salir
          </button>
        </header>

        <main className="flex-1 overflow-y-auto pb-20 md:pb-0">
          <Outlet />
        </main>

        {/* Mobile Native-like Bottom Tab Bar */}
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-white/[0.09] bg-[#09090b]/90 backdrop-blur-2xl px-1 py-1.5 flex items-center justify-around">
          {navItems.slice(0, 5).map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-lg text-[10px] font-medium transition-colors ${
                  isActive ? 'text-white' : 'text-zinc-500'
                }`
              }
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
