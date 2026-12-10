import { useEffect, useState } from 'react';
import { api } from '../api';
import { ConnectWhatsAppModal, type SignupConfig } from '../components/ConnectWhatsApp';
import { IconChat, IconCpu, IconLock, IconShield, WhatsAppLogo } from '../components/Icons';
import { navigate } from '../router';

interface Integrations {
  ai: { model: string; mode: string; active: boolean };
  embeddedSignup: SignupConfig;
  channels: Array<{ id: string; type: string; status: string; displayPhone: string | null; verifiedName: string | null; connectedVia: string }>;
}
interface SettingsData {
  workspace: { name: string; aiEnabled: boolean; aiInstructions: string };
  user: { email: string; name: string };
  audit: Array<{ id: number; action: string; detail: string; created_at: string; user_email: string | null }>;
}

const SOON = [
  ['Telegram', '#229ED9'],
  ['Web Chat Widget', '#1d4ed8'],
  ['Email', '#475467'],
  ['Messenger', '#2e90fa'],
  ['Instagram DM', '#e31b54'],
] as const;

export function Settings({ onSaved }: { onSaved: () => void }) {
  const [integ, setInteg] = useState<Integrations | null>(null);
  const [data, setData] = useState<SettingsData | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showAudit, setShowAudit] = useState(false);

  const load = () => {
    api<Integrations>('/integrations').then(setInteg).catch((e) => setError(e.message));
    api<SettingsData>('/settings').then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (!integ || !data) return error ? <div className="alert error">{error}</div> : <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>;
  const wa = integ.channels.find((c) => c.type === 'whatsapp' && c.status === 'connected');

  async function disconnect(id: string) {
    if (!confirm('Disconnect this WhatsApp number? The AI will stop replying on it.')) return;
    await api(`/integrations/channels/${id}`, { method: 'DELETE' });
    load();
  }

  return (
    <div className="stack">
      <div><div className="eyebrow">Settings</div><h1 style={{ fontSize: 24 }}>Integrations</h1><p className="sub">Connect your channels and third-party services</p></div>
      {notice && <div className="alert ok">{notice}</div>}
      {error && <div className="alert error">{error}</div>}

      <div className="notice"><IconShield width={18} style={{ color: 'var(--blue)', flex: 'none' }} />
        <span>Credentials are encrypted at rest and in transit, never shown in plain text after saving, and every change here is recorded in the{' '}
          <button className="linkbtn" onClick={() => setShowAudit(!showAudit)}>audit log</button>.</span></div>
      {showAudit && (
        <div className="card">
          <div className="section-title">Audit log</div>
          <ul className="list">{data.audit.map((a) => (
            <li key={a.id} style={{ padding: '8px 0', fontSize: 13 }}><b>{a.action}</b> {a.detail && <span className="muted">· {a.detail}</span>}
              <div className="muted">{new Date(a.created_at).toLocaleString()}{a.user_email ? ` · ${a.user_email}` : ''}</div></li>
          ))}</ul>
        </div>
      )}

      <div className="card integ" style={{ padding: '14px 16px' }}>
        <span className="logo"><IconCpu /></span>
        <div className="meta"><b>AI Model & API Key</b><span>{integ.ai.model}{integ.ai.mode === 'mock' ? ' (local test mode)' : ' on Cloudflare Workers AI'}</span></div>
        <span className={`pill ${integ.ai.active ? 'green' : 'gray'}`}><span className="dot" />{integ.ai.active ? 'Active' : 'Off'}</span>
      </div>

      <div className="card">
        <div className="section-title"><IconLock width={15} /> Communication Channels</div>
        <div className="integ">
          <span className="logo" style={{ background: '#ecfdf3' }}><WhatsAppLogo /></span>
          <div className="meta"><b>WhatsApp Business</b><span>{wa ? `${wa.verifiedName ?? 'Connected'} · ${wa.displayPhone ?? ''}` : 'Not connected'}</span></div>
          {wa ? <button className="btn danger sm" onClick={() => disconnect(wa.id)}>Disconnect</button> : <button className="btn sm" onClick={() => setConnecting(true)}>Connect</button>}
        </div>
        {SOON.map(([name, color]) => (
          <div className="integ" key={name}>
            <span className="logo"><IconChat style={{ color }} /></span>
            <div className="meta"><b>{name}</b><span>Not connected</span></div>
            <span className="pill gray">Coming soon</span>
          </div>
        ))}
      </div>

      <WorkspaceForm initial={data.workspace} onSaved={() => { setNotice('Saved.'); onSaved(); load(); }} />

      <div className="card row">
        <div className="spacer"><b>{data.user.email}</b><div className="small muted">Signed in</div></div>
        <button className="btn ghost sm" onClick={async () => { await api('/auth/logout', { method: 'POST', body: {} }); onSaved(); navigate('/login', true); }}>Log out</button>
      </div>

      {connecting && (
        <ConnectWhatsAppModal cfg={integ.embeddedSignup} onClose={() => setConnecting(false)}
          onConnected={(phone) => { setConnecting(false); setNotice(`WhatsApp connected${phone ? `: ${phone}` : ''}. Your AI will answer new messages.`); load(); onSaved(); }} />
      )}
    </div>
  );
}

function WorkspaceForm({ initial, onSaved }: { initial: SettingsData['workspace']; onSaved: () => void }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="card" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError('');
      try { await api('/settings', { method: 'PUT', body: f }); onSaved(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    }}>
      <div className="section-title">Your AI assistant</div>
      {error && <div className="alert error">{error}</div>}
      <div className="row" style={{ margin: '10px 0 16px' }}>
        <div className="spacer"><b style={{ fontSize: 14 }}>AI replies</b><div className="small muted">When off, messages wait in Conversations for a person.</div></div>
        <label className="switch"><input type="checkbox" checked={f.aiEnabled} onChange={(e) => setF({ ...f, aiEnabled: e.target.checked })} aria-label="AI replies" /><span /></label>
      </div>
      <label className="field"><span>Business name</span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
      <label className="field"><span>Instructions for your AI <span className="muted">(optional)</span></span>
        <textarea className="input" rows={4} value={f.aiInstructions} onChange={(e) => setF({ ...f, aiInstructions: e.target.value })}
          placeholder={'e.g. Be friendly and use Nigerian English. Delivery is free above ₦10,000. Always offer to place the order.'} /></label>
      <button className="btn" disabled={busy}>{busy ? <span className="spinner" /> : 'Save'}</button>
    </form>
  );
}
