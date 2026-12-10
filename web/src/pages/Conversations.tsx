import { useEffect, useRef, useState } from 'react';
import { api, type Conversation, type Message } from '../api';
import { IconBack, IconSearch, IconSend, IconSpark, WhatsAppLogo } from '../components/Icons';
import { Link, navigate } from '../router';
import { clock, dayLabel, displayName, initials, shortTime } from '../util';

const FILTERS = [
  ['', 'All'],
  ['escalated', 'Needs a person'],
  ['open', 'AI handling'],
  ['resolved', 'Resolved'],
] as const;

function usePoll(fn: () => void, ms: number, deps: unknown[]) {
  useEffect(() => {
    fn();
    const t = setInterval(() => document.visibilityState === 'visible' && fn(), ms);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export function Conversations({ onChange }: { onChange: () => void }) {
  const params = new URLSearchParams(location.search);
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [q, setQ] = useState('');
  const [list, setList] = useState<Conversation[] | null>(null);
  const [error, setError] = useState('');

  usePoll(() => {
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (q.trim()) p.set('q', q.trim());
    api<{ conversations: Conversation[] }>(`/conversations?${p}`).then((r) => { setList(r.conversations); onChange(); }).catch((e) => setError(e.message));
  }, 6000, [status, q]);

  return (
    <div>
      <div className="page-head"><div><h1>Conversations</h1><p className="sub">Your AI answers customers here. Step in any time.</p></div></div>
      <div className="search"><IconSearch /><input className="input" placeholder="Search by name, number or message…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search conversations" /></div>
      <div className="filters" role="tablist">
        {FILTERS.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={status === v} className={`chip ${status === v ? 'active' : ''}`}
            onClick={() => { setStatus(v); history.replaceState(null, '', v ? `?status=${v}` : location.pathname); }}>{label}</button>
        ))}
      </div>
      {error && <div className="alert error">{error}</div>}
      <div className="card" style={{ padding: '4px 14px' }}>
        {!list ? <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div> : list.length === 0 ? (
          <div className="empty">{status === 'escalated' ? 'Nothing needs you right now. 🎉' : 'No conversations yet.'}</div>
        ) : (
          <ul className="list">
            {list.map((c) => (
              <li key={c.id}>
                <Link to={`/conversations/${c.id}`} className="convo">
                  <span className="avatar">{initials(c.contactName, '#')}</span>
                  <span className="meta">
                    <span className="name">{displayName(c)}
                      {c.status === 'escalated' && <span className="pill amber">Needs a person</span>}
                      {c.status === 'resolved' && <span className="pill gray">Resolved</span>}
                    </span>
                    <span className="preview" style={{ display: 'block' }}>{c.lastMessage}</span>
                  </span>
                  <span className="time">{shortTime(c.lastMessageAt)}{c.unread > 0 && <><br /><span className="unread">{c.unread}</span></>}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ConversationView({ id, onChange }: { id: string; onChange: () => void }) {
  const [data, setData] = useState<{ conversation: Conversation; messages: Message[]; windowOpen: boolean } | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = () => api(`/conversations/${id}`).then(setData).catch((e) => setError(e.message));
  usePoll(load, 4000, [id]);

  useEffect(() => {
    if (data && data.messages.length !== lastCount.current) {
      lastCount.current = data.messages.length;
      bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
    }
  }, [data]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/conversations/${id}/messages`, { body: { text } });
      setText('');
      await load();
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function patch(body: object) {
    setError('');
    try {
      await api(`/conversations/${id}`, { method: 'PATCH', body });
      await load();
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!data) return error ? <div className="alert error">{error}</div> : <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>;
  const c = data.conversation;
  let lastDay = '';

  return (
    <div className="chat">
      <div className="chat-head">
        <button className="back" onClick={() => (history.length > 1 ? history.back() : navigate('/conversations'))} aria-label="Back"><IconBack /></button>
        <span className="avatar">{initials(c.contactName, '#')}</span>
        <div className="who"><b>{displayName(c)}</b><span className="via"><WhatsAppLogo width={12} height={12} /> via WhatsApp{c.contactWaId ? ` · +${c.contactWaId}` : ''}</span></div>
        {c.status === 'resolved' ? <span className="pill gray">Resolved</span> : c.aiPaused ? <span className="pill amber"><span className="dot" />You</span> : <span className="pill blue"><span className="dot" />Live</span>}
      </div>

      <div className="chat-body" ref={bodyRef}>
        {data.messages.map((m) => {
          const day = dayLabel(m.createdAt);
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {showDay && <div className="day">{day}</div>}
              {m.direction === 'in' ? (
                <div className="bubble-row in">
                  <span className="avatar sm">{initials(c.contactName, '#')}</span>
                  <div><div className="bubble">{m.body}</div><div className="bmeta"><WhatsAppLogo width={11} height={11} /> WhatsApp · {clock(m.createdAt)}</div></div>
                </div>
              ) : (
                <div className={`bubble-row out ${m.sender} ${m.status === 'failed' ? 'failed' : ''}`}>
                  <div className="bubble">{m.body}</div>
                  <div className={`bmeta ${m.sender === 'ai' ? 'ai' : ''}`}>
                    {m.status === 'failed' ? 'Not delivered' : m.sender === 'ai'
                      ? <><IconSpark width={12} height={12} /> AI · replied in {m.responseMs ? `${Math.max(1, Math.round(m.responseMs / 1000))}s` : '–'}</>
                      : <>You · {clock(m.createdAt)}</>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <div className="alert error chat-banner">{error}</div>}
      {c.status === 'escalated' && (
        <div className="alert info chat-banner row">
          <span className="spacer">The AI handed this conversation to you. Reply below, then hand it back or mark it resolved.</span>
        </div>
      )}
      <div className="row" style={{ padding: '0 16px 8px', gap: 8, flexWrap: 'wrap' }}>
        {c.aiPaused
          ? <button className="btn ghost sm" onClick={() => patch({ aiPaused: false })}><IconSpark width={14} /> Hand back to AI</button>
          : <button className="btn ghost sm" onClick={() => patch({ aiPaused: true })}>Take over</button>}
        {c.status !== 'resolved'
          ? <button className="btn ghost sm" onClick={() => patch({ status: 'resolved' })}>Mark resolved</button>
          : <button className="btn ghost sm" onClick={() => patch({ status: 'open' })}>Reopen</button>}
      </div>
      <form className="composer" onSubmit={send}>
        <textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} disabled={!data.windowOpen}
          placeholder={!data.windowOpen ? 'More than 24 h since their last message: WhatsApp needs a template' : c.aiPaused ? 'Type a reply…' : 'AI is handling this conversation… type to take over'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} aria-label="Reply" />
        <button className="btn send" disabled={busy || !text.trim() || !data.windowOpen} aria-label="Send"><IconSend width={18} /></button>
      </form>
    </div>
  );
}
