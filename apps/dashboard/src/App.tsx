import { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { getAuthToken } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { Layout } from './components/Layout';
import { OverviewPage } from './pages/OverviewPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectFlowPage } from './pages/ProjectFlowPage';
import { TasksPage } from './pages/TasksPage';
import { InboxPage } from './pages/InboxPage';
import { FinancesPage } from './pages/FinancesPage';
import { LibraryPage } from './pages/LibraryPage';
import { AgentsPage } from './pages/AgentsPage';

export function App() {
  const [authed, setAuthed] = useState(() => Boolean(getAuthToken()));

  if (!authed) {
    return <AuthGate onAuthenticated={() => setAuthed(true)} />;
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout onLogout={() => setAuthed(false)} />}>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectFlowPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/finances" element={<FinancesPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/agents" element={<AgentsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
