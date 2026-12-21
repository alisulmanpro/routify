import { useEffect, useState, type ComponentType } from 'react';
import './App.css';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './components/Toast';
import { get } from './lib/api';
import type { IssueSummary } from './lib/types';
import Login from './pages/Login';
import Overview from './pages/Overview';
import Riders from './pages/Riders';
import Deliveries from './pages/Deliveries';
import Reports from './pages/Reports';
import Subscriptions from './pages/Subscriptions';
import Plans from './pages/Plans';
import Payments from './pages/Payments';
import Settings from './pages/Settings';
import AuditLogs from './pages/AuditLogs';
import Issues from './pages/Issues';
import Landing from './pages/Landing';

const navItems: [string, string][] = [
  ['▦', 'Overview'], ['♙', 'Riders'], ['▤', 'Deliveries'],
  ['▥', 'Reports'], ['◒', 'Subscriptions'], ['◇', 'Plans'], ['↔', 'Payments'], ['⚑', 'Issues'], ['☰', 'Audit log'],
];

const PAGES: Record<string, ComponentType> = {
  Overview, Riders, Deliveries, Reports, Subscriptions, Plans, Payments, Issues, Settings, 'Audit log': AuditLogs,
};

function Shell() {
  const { user, logout } = useAuth();
  const [activeNav, setActiveNav] = useState('Overview');
  const [issueCount, setIssueCount] = useState(0);
  const Page = PAGES[activeNav] || Overview;
  const initials = user?.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase() || 'A';

  // A small badge for reports an admin has not seen yet. Polling keeps it current without a websocket.
  useEffect(() => {
    let alive = true;
    const load = () => {
      get<IssueSummary>('/admin/issues/summary')
        .then((r) => { if (alive) setIssueCount(r.data.newSinceLastSeen); })
        .catch(() => { /* the badge is optional */ });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    const clear = () => setIssueCount(0);
    window.addEventListener('routify:issues-seen', clear);
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('routify:issues-seen', clear); };
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">R</span><span>Rout<span className="brand-accent">ify</span></span></div>
        <nav className="nav-list">
          {navItems.map(([icon, label]) => (
            <button key={label} className={activeNav === label ? 'nav-item active' : 'nav-item'} onClick={() => setActiveNav(label)}>
              <span className="nav-item-icon">{icon}</span><span>{label}</span>
              {label === 'Issues' && issueCount > 0 ? <span className="nav-badge">{issueCount > 99 ? '99+' : issueCount}</span> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className={activeNav === 'Settings' ? 'nav-item active' : 'nav-item'} onClick={() => setActiveNav('Settings')}><span className="nav-item-icon">⚙</span><span>Settings</span></button>
          <div className="user-chip">
            <span className="user-avatar">{initials}</span>
            <span><strong>{user?.fullName}</strong><small>Platform admin</small></span>
            <button className="more" onClick={logout} title="Sign out">⏻</button>
          </div>
        </div>
      </aside>
      <main className="main-content">
        <Page />
      </main>
    </div>
  );
}

function Gate() {
  const { user, loading } = useAuth();
  const [signIn, setSignIn] = useState(false);
  if (loading) return <div className="loading-state full-screen">Loading…</div>;
  return user ? <Shell /> : signIn ? <Login /> : <Landing onSignIn={() => setSignIn(true)} />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </ToastProvider>
  );
}
