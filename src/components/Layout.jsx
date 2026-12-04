import { Fragment, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LayoutDashboard, PawPrint, Droplets, ClipboardList, BarChart3, Settings, LogOut, Menu, X, ArrowLeftRight, Baby, HeartPulse, UsersRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import OutboxStatus from './OutboxStatus';
import { initials } from '../utils/format';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/cows', label: 'Herd', icon: PawPrint },
  { to: '/movements', label: 'Movements', icon: ArrowLeftRight },
  { to: '/calves', label: 'Calf register', icon: Baby },
  { to: '/health', label: 'Health & Vet', icon: HeartPulse },
  { to: '/record-milk', label: 'Record Milk', icon: Droplets },
  { to: '/milk-records', label: 'Milk Records', icon: ClipboardList },
  { to: '/reports', label: 'Reports & Analytics', icon: BarChart3 },
  { section: 'FARM', to: '/settings', label: 'Settings', icon: Settings },
  { section: 'FARM', to: '/workers', label: 'Workers', icon: UsersRound, managersOnly: true },
];

export default function Layout() {
  const { farm, profile, role, signOut } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const visibleNav = NAV.filter(({ to, managersOnly }) =>
    (!managersOnly || ['owner', 'manager'].includes(role))
    && (role !== 'vet' || ['/health', '/cows', '/calves'].includes(to)));

  useEffect(() => { setOpen(false); }, [location.pathname]);

  const logout = async () => {
    try {
      const result = await signOut();
      if (result.error) throw new Error(result.error.message);
      navigate('/login', { replace: true });
    } catch (error) {
      toast.error(`Could not complete logout: ${error.message}`);
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="icon-btn" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={24} /></button>
        <b>DairyFarm Manager</b>
      </header>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark"><img className="brand-logo" src="/logo-mark.svg" alt="" /></div>
          <div>
            <div className="brand-name">DairyFarm</div>
            <div className="brand-sub">Manager</div>
          </div>
          <span className="spacer" />
          {open && <button className="icon-btn" style={{ color: '#fff' }} onClick={() => setOpen(false)} aria-label="Close menu"><X size={20} /></button>}
        </div>
        <nav style={{ display: 'grid', gap: 4 }}>
          {visibleNav.map(({ to, label, icon: Icon, end, section }, index) => (
            <Fragment key={to}>
              {section && visibleNav[index - 1]?.section !== section && <div className="nav-section-title">{section}</div>}
              <NavLink to={to} end={end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                <Icon size={20} /> {label}
              </NavLink>
            </Fragment>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="farm-chip">
            <div className="avatar">{initials(profile?.full_name || farm?.farm_name)}</div>
            <div className="who">
              <b>{farm?.farm_name}</b>
              <span>{profile?.full_name}</span>
            </div>
          </div>
          <button className="nav-link" onClick={logout}><LogOut size={20} /> Logout</button>
        </div>
      </aside>
      <main className="main">
        <OutboxStatus />
        <div className="content"><Outlet /></div>
      </main>
    </div>
  );
}
