import type { ReactNode } from 'react';
import { Link, usePath } from '../router';
import { Brand } from './Logo';
import { IconBell, IconBook, IconChart, IconChat, IconCog, IconGrid } from './Icons';

const NAV = [
  { to: '/', label: 'Dashboard', Icon: IconGrid },
  { to: '/conversations', label: 'Conversations', Icon: IconChat },
  { to: '/knowledge', label: 'Knowledge', Icon: IconBook },
  { to: '/analytics', label: 'Analytics', Icon: IconChart },
  { to: '/settings', label: 'Settings', Icon: IconCog },
];

export function Layout({ children, escalated, appName }: { children: ReactNode; escalated: number; appName: string }) {
  const path = usePath();
  const active = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/"><Brand name={appName} /></Link>
        <Link to="/conversations?status=escalated" className="bell" aria-label={`${escalated} conversations need a person`}>
          <IconBell />
          {escalated > 0 && <span className="badge-dot">{escalated > 9 ? '9+' : escalated}</span>}
        </Link>
      </header>
      <nav className="bottomnav" aria-label="Main">
        <Link to="/" className="desktop-only"><Brand name={appName} /></Link>
        {NAV.map(({ to, label, Icon }) => (
          <Link key={to} to={to} className={`navitem ${active(to) ? 'active' : ''}`} aria-current={active(to) ? 'page' : undefined}>
            <span className="ico"><Icon /></span>
            {label}
            {to === '/conversations' && escalated > 0 && <span className="pip" aria-hidden="true" />}
          </Link>
        ))}
      </nav>
      <main className="content">{children}</main>
    </div>
  );
}
