import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from './api';
import { Layout } from './components/Layout';
import { Analytics } from './pages/Analytics';
import { Login, Signup } from './pages/Auth';
import { ConnectLink } from './pages/ConnectLink';
import { ConversationView, Conversations } from './pages/Conversations';
import { Dashboard } from './pages/Dashboard';
import { Knowledge } from './pages/Knowledge';
import { Settings } from './pages/Settings';
import { navigate, usePath } from './router';

export function App() {
  const path = usePath();
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [appName, setAppName] = useState('Orderline');

  const refresh = useCallback(() => {
    api<Me>('/auth/me').then(setMe).catch(() => setMe(null));
  }, []);

  useEffect(() => {
    refresh();
    api<{ appName: string }>('/config').then((c) => { setAppName(c.appName); document.title = `${c.appName}: AI customer support on WhatsApp`; }).catch(() => {});
    const out = () => setMe(null);
    window.addEventListener('orderline:signed-out', out);
    return () => window.removeEventListener('orderline:signed-out', out);
  }, [refresh]);

  const connect = path.match(/^\/connect\/([A-Za-z0-9_-]+)$/);
  if (connect) return <ConnectLink token={connect[1]!} appName={appName} />;

  if (me === undefined) return <div className="auth"><span className="spinner" /></div>;
  if (!me) {
    if (path === '/signup') return <Signup appName={appName} onDone={refresh} />;
    if (path !== '/login') navigate('/login', true);
    return <Login appName={appName} onDone={refresh} />;
  }
  if (path === '/login' || path === '/signup') {
    navigate('/', true);
    return null;
  }

  const conv = path.match(/^\/conversations\/([\w-]+)$/);
  let page;
  if (conv) page = <ConversationView key={conv[1]} id={conv[1]!} onChange={refresh} />;
  else if (path.startsWith('/conversations')) page = <Conversations onChange={refresh} />;
  else if (path.startsWith('/knowledge')) page = <Knowledge />;
  else if (path.startsWith('/analytics')) page = <Analytics />;
  else if (path.startsWith('/settings')) page = <Settings onSaved={refresh} />;
  else page = <Dashboard />;

  return <Layout escalated={me.escalated} appName={appName}>{page}</Layout>;
}
