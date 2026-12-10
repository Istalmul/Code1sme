import { useEffect, useState } from 'react';
import { api, type Gap } from '../api';
import { Link } from '../router';

interface Data {
  days: number;
  stats: { totalConversations: number; resolutionRate: number; escalationRate: number; avgResponseSeconds: number | null; aiReplies: number; messagesIn: number; messagesOut: number; aiHandledRate: number };
  series: Array<{ day: string; total: number; escalated: number }>;
  openQuestions: Gap[];
}

export function Analytics() {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Data>(`/analytics?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  if (error) return <div className="alert error">{error}</div>;
  if (!d) return <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>;
  const max = Math.max(1, ...d.series.map((s) => s.total));
  const s = d.stats;
  const fmt = (iso: string) => new Date(iso + 'T00:00:00').toLocaleDateString([], { day: 'numeric', month: 'short' });

  return (
    <div className="stack">
      <div className="page-head">
        <div><h1>Analytics</h1><p className="sub">How your AI is doing</p></div>
        <div className="filters" style={{ margin: 0 }}>
          {[7, 30, 90].map((n) => <button key={n} className={`chip ${days === n ? 'active' : ''}`} onClick={() => setDays(n)}>{n}d</button>)}
        </div>
      </div>
      <div className="grid2 grid4">
        <div className="card stat"><div className="label">Conversations</div><div className="value">{s.totalConversations}</div><div className="hint">{s.messagesIn} customer messages</div></div>
        <div className="card stat"><div className="label">Handled by AI</div><div className="value">{s.aiHandledRate}%</div><div className="hint">{s.aiReplies} AI replies</div></div>
        <div className="card stat"><div className="label">Resolution Rate</div><div className="value">{s.resolutionRate}%</div><div className="hint">Of all conversations</div></div>
        <div className="card stat"><div className="label">Avg Response Time</div><div className="value">{s.avgResponseSeconds === null ? '–' : `${s.avgResponseSeconds}s`}</div><div className="hint">From message to AI reply</div></div>
      </div>
      <div className="card">
        <div className="row"><div className="section-title spacer">Conversations per day</div>
          <div className="legend"><span><i style={{ background: 'var(--blue)' }} />AI handled</span><span><i style={{ background: 'var(--amber)' }} />Escalated</span></div></div>
        <div className="chart" role="img" aria-label={`Conversations per day over the last ${d.days} days`}>
          {d.series.map((p) => (
            <div className="col" key={p.day} title={`${fmt(p.day)}: ${p.total} conversations, ${p.escalated} escalated`}>
              <div className="seg esc" style={{ height: `${(p.escalated / max) * 100}%` }} />
              <div className="seg" style={{ height: `${((p.total - p.escalated) / max) * 100}%`, borderRadius: p.escalated ? 0 : undefined }} />
            </div>
          ))}
        </div>
        <div className="axis"><span>{fmt(d.series[0]!.day)}</span><span>{fmt(d.series.at(-1)!.day)}</span></div>
      </div>
      <div className="card">
        <div className="row"><div className="section-title spacer">Questions the AI couldn't answer</div><Link to="/knowledge" className="small">Teach your AI</Link></div>
        {d.openQuestions.length ? (
          <ul className="list">{d.openQuestions.map((g) => <li key={g.id} style={{ padding: '10px 0', fontSize: 14 }}>"{g.question}"</li>)}</ul>
        ) : <div className="empty">None right now.</div>}
      </div>
    </div>
  );
}
