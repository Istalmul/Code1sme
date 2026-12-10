import { useEffect, useRef, useState } from 'react';
import { api, type Doc, type Gap } from '../api';
import { IconPlus, IconRefresh, IconSearch, IconSpark, IconTrash, IconUpload, IconX } from '../components/Icons';
import { bytes, shortTime } from '../util';

const ACCEPT = '.pdf,.docx,.txt,.md,.csv,.html';

function FileType({ d }: { d: Doc }) {
  if (d.kind === 'answer') return <span className="ftype ans">ANS</span>;
  if (d.kind === 'url') return <span className="ftype web">WEB</span>;
  const ext = d.name.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') return <span className="ftype pdf">PDF</span>;
  if (ext === 'docx') return <span className="ftype doc">DOC</span>;
  return <span className="ftype txt">{(ext ?? 'TXT').slice(0, 3).toUpperCase()}</span>;
}

export function Knowledge() {
  const [tab, setTab] = useState<'history' | 'updates'>('history');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [over, setOver] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [adding, setAdding] = useState<null | 'url' | 'answer'>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => {
    api<{ documents: Doc[] }>(`/knowledge/documents${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then((r) => setDocs(r.documents)).catch((e) => setError(e.message));
    api<{ gaps: Gap[] }>('/knowledge/gaps').then((r) => setGaps(r.gaps)).catch(() => {});
  };
  useEffect(load, [q]);
  // Refresh while anything is still being indexed.
  useEffect(() => {
    if (!docs?.some((d) => d.status === 'processing')) return;
    const t = setTimeout(load, 2500);
    return () => clearTimeout(t);
  }, [docs]);

  async function upload(files: FileList | File[]) {
    setError('');
    for (const f of Array.from(files)) {
      if (f.size > 10 * 1024 * 1024) { setError(`${f.name} is larger than 10 MB`); continue; }
      const form = new FormData();
      form.append('file', f);
      setUploading((n) => n + 1);
      try {
        await api('/knowledge/upload', { form });
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    load();
  }

  async function remove(d: Doc) {
    if (!confirm(`Remove "${d.name}" from your knowledge base?`)) return;
    await api(`/knowledge/documents/${d.id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    load();
  }

  return (
    <div>
      <div className="page-head">
        <div><h1>Knowledge Base</h1><p className="sub">Upload and manage documents</p></div>
        <AddMenu onUpload={() => fileRef.current?.click()} onUrl={() => setAdding('url')} onAnswer={() => setAdding('answer')} />
      </div>
      <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ''; }} />
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert ok">{notice}</div>}

      <div className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files); }}>
        <div className="up"><IconUpload /></div>
        <b>Drop files here or click to upload</b>
        <p className="small muted" style={{ margin: '4px 0 14px' }}>Supports PDF, DOCX, TXT, and Markdown files up to 10MB</p>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button className="btn" onClick={() => fileRef.current?.click()} disabled={uploading > 0}>{uploading ? <span className="spinner" /> : 'Browse Files'}</button>
          <button className="linkbtn" style={{ color: 'var(--ink-2)' }} onClick={() => setAdding('url')}>Import from URL</button>
        </div>
      </div>

      {adding === 'url' && <UrlForm onClose={() => setAdding(null)} onDone={() => { setAdding(null); load(); }} />}
      {adding === 'answer' && <AnswerForm onClose={() => setAdding(null)} onDone={() => { setAdding(null); setNotice('Answer saved. Your AI can use it in a few seconds.'); load(); }} />}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>Upload History</button>
          <button role="tab" aria-selected={tab === 'updates'} className={tab === 'updates' ? 'active' : ''} onClick={() => setTab('updates')}>
            Knowledge Updates{gaps.length > 0 && <span className="pill amber" style={{ marginLeft: 6, padding: '1px 7px' }}>{gaps.length}</span>}
          </button>
        </div>
        {tab === 'history' ? (
          <>
            <div className="search"><IconSearch /><input className="input" placeholder="Search documents, content, or tags…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search documents" /></div>
            {!docs ? <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div> : docs.length === 0 ? (
              <div className="empty">Nothing here yet. Upload your menu, price list or FAQs so the AI can answer customers.</div>
            ) : (
              <ul className="list">
                {docs.map((d) => (
                  <li key={d.id} className="doc">
                    <FileType d={d} />
                    <div className="meta">
                      <div className="name" title={d.name}>{d.name}</div>
                      <div className="info">{d.kind === 'url' ? 'Web page' : d.kind === 'answer' ? 'Answer' : 'Document'} · {shortTime(d.createdAt)}{d.sizeBytes ? ` · ${bytes(d.sizeBytes)}` : ''}</div>
                      {d.status === 'failed' && <div className="field-error">{d.error ?? 'Could not read this file'}</div>}
                    </div>
                    {d.status === 'processing' ? (
                      <div className="progress" aria-label={`Indexing ${d.progress}%`}><div className="track"><div className="fill" style={{ width: `${d.progress}%` }} /></div><small>Indexing… {d.progress}%</small></div>
                    ) : d.status === 'indexed' ? <span className="pill green">Indexed</span> : (
                      <button className="iconbtn" title="Try again" aria-label="Try again" onClick={() => api(`/knowledge/documents/${d.id}/reindex`, { method: 'POST', body: {} }).then(load)}><IconRefresh /></button>
                    )}
                    <button className="iconbtn" aria-label={`Remove ${d.name}`} onClick={() => remove(d)}><IconTrash width={18} /></button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <Gaps gaps={gaps} onDone={(msg) => { setNotice(msg); load(); }} />
        )}
      </div>

      <TryAi />
    </div>
  );
}

function AddMenu({ onUpload, onUrl, onAnswer }: { onUpload: () => void; onUrl: () => void; onAnswer: () => void }) {
  const [open, setOpen] = useState(false);
  const pick = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn sm" onClick={() => setOpen(!open)} aria-expanded={open}><IconPlus width={16} /> Add Content</button>
      {open && (
        <div className="card" style={{ position: 'absolute', right: 0, top: 44, zIndex: 10, padding: 6, width: 200 }} role="menu">
          {[['Upload a file', onUpload], ['Import from URL', onUrl], ['Write an answer', onAnswer]].map(([label, fn]) => (
            <button key={label as string} role="menuitem" className="btn ghost block" style={{ border: 0, justifyContent: 'flex-start', padding: '10px 12px' }} onClick={pick(fn as () => void)}>{label as string}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function UrlForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="card" style={{ marginTop: 14 }} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError('');
      try { await api('/knowledge/url', { body: { url } }); onDone(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <div className="row"><b className="spacer">Import a web page</b><button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><IconX /></button></div>
      <p className="small muted">Your website's menu, FAQ or delivery page. We read the text once; re-import it after you change the page.</p>
      {error && <div className="alert error">{error}</div>}
      <div className="row"><input className="input" type="url" required placeholder="https://yourbusiness.com/menu" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn" disabled={busy}>{busy ? <span className="spinner" /> : 'Import'}</button></div>
    </form>
  );
}

function AnswerForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ question: '', answer: '' });
  const [error, setError] = useState('');
  return (
    <form className="card" style={{ marginTop: 14 }} onSubmit={async (e) => {
      e.preventDefault(); setError('');
      try { await api('/knowledge/answers', { body: f }); onDone(); } catch (err) { setError((err as Error).message); }
    }}>
      <div className="row"><b className="spacer">Write an answer</b><button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><IconX /></button></div>
      {error && <div className="alert error">{error}</div>}
      <label className="field"><span>Customer question</span><input className="input" required placeholder="What time do you open on Sundays?" value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} /></label>
      <label className="field"><span>Answer</span><textarea className="input" rows={3} required placeholder="We open at 12 noon on Sundays and close at 9pm." value={f.answer} onChange={(e) => setF({ ...f, answer: e.target.value })} /></label>
      <button className="btn">Save answer</button>
    </form>
  );
}

function Gaps({ gaps, onDone }: { gaps: Gap[]; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  if (!gaps.length) return <div className="empty">No open questions. When the AI can't answer something, the question shows up here so you can teach it.</div>;
  return (
    <ul className="list">
      {gaps.map((g) => (
        <li key={g.id} style={{ padding: '12px 2px' }}>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="spacer"><b style={{ fontSize: 14 }}>"{g.question}"</b><div className="small muted">Asked {shortTime(g.createdAt)} · the AI handed this to a person</div></div>
            {open !== g.id && <button className="btn sm" onClick={() => { setOpen(g.id); setAnswer(''); }}>Answer</button>}
            <button className="iconbtn" aria-label="Dismiss" onClick={() => api(`/knowledge/gaps/${g.id}/dismiss`, { method: 'POST', body: {} }).then(() => onDone('Question dismissed.'))}><IconX /></button>
          </div>
          {open === g.id && (
            <form style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); await api(`/knowledge/gaps/${g.id}/answer`, { body: { answer } }); setOpen(null); onDone('Answer saved. Next time, the AI will answer this itself.'); }}>
              <textarea className="input" rows={3} required autoFocus placeholder="Write the answer your AI should give" value={answer} onChange={(e) => setAnswer(e.target.value)} />
              <div className="row" style={{ marginTop: 8 }}><button className="btn sm">Save to knowledge</button><button type="button" className="btn ghost sm" onClick={() => setOpen(null)}>Cancel</button></div>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

function TryAi() {
  const [question, setQuestion] = useState('');
  const [reply, setReply] = useState<{ text: string; handoff: boolean; sources: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="card" style={{ marginTop: 16 }} onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError(''); setReply(null);
      try { setReply(await api('/knowledge/test', { body: { question } })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <div className="section-title"><IconSpark width={16} /> Try your AI</div>
      <p className="small muted" style={{ marginTop: 0 }}>Ask what a customer would. Nothing is sent to WhatsApp.</p>
      <div className="row"><input className="input" required placeholder="Do you deliver to Lekki?" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button className="btn" disabled={busy}>{busy ? <span className="spinner" /> : 'Ask'}</button></div>
      {error && <div className="alert error" style={{ marginTop: 10 }}>{error}</div>}
      {reply && (
        <div style={{ marginTop: 12 }}>
          <div className="bubble-row out" style={{ maxWidth: '100%' }}><div className="bubble">{reply.text}</div></div>
          <p className="small muted">{reply.handoff ? 'The AI would hand this to a person.' : reply.sources.length ? `Based on: ${reply.sources.join(', ')}` : ''}</p>
        </div>
      )}
    </form>
  );
}
