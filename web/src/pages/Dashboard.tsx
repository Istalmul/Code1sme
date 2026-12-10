import { useEffect, useState } from 'react';
import { api, type Conversation } from '../api';
import { IconCheck, IconPlus } from '../components/Icons';
import { Link } from '../router';
import { displayName, greeting, initials, shortTime } from '../util';

interface Data {
  workspaceName: string;
  stats: { totalConversations: number; resolved: number; resolutionRate: number; escalated: number; escalationRate: number; avgResponseSeconds: number | null; channelsConnected: number };
  topChannels: Array<{ type: string; count: number; available: boolean }>;
  recent: Conversation[];
  setup: { whatsappConnected: boolean; knowledgeAdded: boolean; aiEnabled: boolean };
}

const CHANNEL = { whatsapp: ['WhatsApp', '#12b76a'], messenger: ['Messenger', '#2e90fa'], instagram: ['Instagram', '#e31b54'], webchat: ['Web Chat', '#1d4ed8'] } as Record<string, [string, string]>;

export function Dashboard() {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<Data>('/dashboard').then(setD).catch((e) => setError(e.message));
  }, []);
  if (error) return <div className="alert error">{error}</div>;
  if (!d) return <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>;

  const s = d.stats;
  const max = Math.max(1, ...d.topChannels.map((c) => c.count));
  const setupDone = d.setup.whatsappConnected && d.setup.knowledgeAdded && d.setup.aiEnabled;

  return (
    <div className="stack">
      <div className="greet">
        <h1>{greeting()},<br />{d.workspaceName} ☀️</h1>
        <p className="sub">Here's what's happening with your support in the last 30 days</p>
      </div>
      <Link to="/settings" className="btn block"><IconPlus /> Manage Integrations</Link>

      {!setupDone && (
        <div className="card setup">
          <div className="section-title">Finish setting up</div>
          <ul>
            <li><span className={`check ${d.setup.whatsappConnected ? 'done' : ''}`}>{d.setup.whatsappConnected && <IconCheck width={14} />}</span>
              <span className="spacer">Connect your WhatsApp number</span>{!d.setup.whatsappConnected && <Link to="/settings">Connect</Link>}</li>
            <li><span className={`check ${d.setup.knowledgeAdded ? 'done' : ''}`}>{d.setup.knowledgeAdded && <IconCheck width={14} />}</span>
              <span className="spacer">Upload your menu or FAQs</span>{!d.setup.knowledgeAdded && <Link to="/knowledge">Upload</Link>}</li>
            <li><span className={`check ${d.setup.aiEnabled ? 'done' : ''}`}>{d.setup.aiEnabled && <IconCheck width={14} />}</span>
              <span className="spacer">Turn on AI replies</span>{!d.setup.aiEnabled && <Link to="/settings">Turn on</Link>}</li>
          </ul>
        </div>
      )}

      <div className="grid2 grid4">
        <div className="card stat"><div className="label">Total Conversations</div><div className="value">{s.totalConversations}</div><div className="hint">{s.resolved} resolved</div></div>
        <div className="card stat"><div className="label">Resolution Rate</div><div className="value">{s.resolutionRate}%</div><div className="hint">Of all conversations</div></div>
        <div className="card stat"><div className="label">Escalation Rate</div><div className="value">{s.escalationRate}%</div><div className="hint warn">{s.escalated} escalated</div></div>
        <div className="card stat"><div className="label">Avg Response Time</div><div className="value">{s.avgResponseSeconds === null ? '–' : `${s.avgResponseSeconds}s`}</div>
          <div className="hint" style={{ color: 'var(--ink-2)' }}>{s.channelsConnected} channel{s.channelsConnected === 1 ? '' : 's'} connected</div></div>
      </div>

      <div className="card bars">
        <div className="section-title">Top Channels</div>
        {d.topChannels.map((c) => {
          const [label, color] = CHANNEL[c.type] ?? [c.type, '#667085'];
          return (
            <div className="barrow" key={c.type}>
              <span className="row" style={{ gap: 8 }}><span style={{ width: 7, height: 7, borderRadius: 9, background: color }} />{label}
                {!c.available && <span className="pill gray" style={{ padding: '1px 6px', fontSize: 10.5 }}>Soon</span>}</span>
              <div className="track"><div className="fill" style={{ width: `${(c.count / max) * 100}%`, background: color }} /></div>
              <span className="n">{c.count}</span>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="row"><div className="section-title spacer">Recent conversations</div><Link to="/conversations" className="small">See all</Link></div>
        {d.recent.length ? (
          <ul className="list">
            {d.recent.map((c) => (
              <li key={c.id}>
                <Link to={`/conversations/${c.id}`} className="convo">
                  <span className="avatar">{initials(c.contactName, '#')}</span>
                  <span className="meta"><span className="name">{displayName(c)}</span><span className="preview" style={{ display: 'block' }}>{c.lastMessage}</span></span>
                  <span className="time">{shortTime(c.lastMessageAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="empty">No conversations yet. Once WhatsApp is connected, customer chats show up here.</div>
        )}
      </div>
    </div>
  );
}
