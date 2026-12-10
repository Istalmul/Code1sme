import { useState } from 'react';
import { api } from '../api';
import { runEmbeddedSignup, type SignupResult } from '../fb';
import { IconLink, IconX } from './Icons';

export interface SignupConfig {
  ready: boolean;
  appId: string;
  configId: string;
  graphVersion: string;
}

/** Runs Meta's popup and sends the result to `completePath` (the logged-in endpoint or a connect link). */
export async function connectWithMeta(cfg: SignupConfig, completePath: string) {
  const result: SignupResult = await runEmbeddedSignup(cfg.appId, cfg.configId, cfg.graphVersion);
  // The auth code expires 30 seconds after Meta issues it, so send it straight away.
  return api<{ displayPhone?: string; verifiedName?: string }>(completePath, { body: result });
}

export function ConnectWhatsAppModal({ cfg, onClose, onConnected }: { cfg: SignupConfig; onClose: () => void; onConnected: (phone?: string) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [mode, setMode] = useState<'meta' | 'manual'>(cfg.ready ? 'meta' : 'manual');

  async function start() {
    setBusy(true);
    setError('');
    try {
      const r = await connectWithMeta(cfg, '/integrations/whatsapp/embedded-signup');
      onConnected(r.displayPhone);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function makeLink() {
    setError('');
    try {
      setLink(await api('/integrations/whatsapp/connect-link', { method: 'POST', body: {} }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="backdrop" role="dialog" aria-modal="true" aria-labelledby="cw-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <h2 id="cw-title">Connect WhatsApp</h2>
          <button className="iconbtn" onClick={onClose} aria-label="Close"><IconX /></button>
        </div>
        {error && <div className="alert error">{error}</div>}

        {mode === 'meta' ? (
          <>
            <p className="small" style={{ fontWeight: 600, margin: '4px 0 0' }}>You'll need a second screen to scan a code. Takes 2 minutes.</p>
            <label className="checkcard">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>
                <b>My WhatsApp Business app is version 2.24.17 or newer</b>
                <small>To check, open WhatsApp Business, then go to Settings &gt; Help &gt; App info. Using a new number instead? You can tick this too.</small>
              </span>
            </label>
            <p className="small muted"><b>Tip:</b> log into Facebook in this browser first, so Meta's screen opens straight away.</p>
            <button className="btn block" disabled={!confirmed || busy} onClick={start}>
              {busy ? <span className="spinner" /> : 'Continue to Meta'}
            </button>

            <div className="divider" />
            <b className="small">Only have this phone here?</b>
            <p className="small muted" style={{ marginTop: 6 }}>
              Open a link on another device. It only connects WhatsApp, works once, and expires in 15 minutes. Anyone with the link can use it,
              so share it only with someone you trust.
            </p>
            {link ? (
              <div className="copybox">
                <input className="input" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Connect link" />
                <button className="btn ghost sm" onClick={() => navigator.clipboard?.writeText(link.url)}>Copy</button>
              </div>
            ) : (
              <button className="btn ghost block" onClick={makeLink}><IconLink /> Continue on another device</button>
            )}
            <p className="small" style={{ textAlign: 'center', marginTop: 16 }}>
              <button className="linkbtn" onClick={() => setMode('manual')}>Enter API credentials instead</button>
            </p>
          </>
        ) : (
          <ManualConnect ready={cfg.ready} onBack={() => setMode('meta')} onConnected={onConnected} />
        )}
      </div>
    </div>
  );
}

function ManualConnect({ ready, onBack, onConnected }: { ready: boolean; onBack: () => void; onConnected: (phone?: string) => void }) {
  const [f, setF] = useState({ accessToken: '', phoneNumberId: '', wabaId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ displayPhone?: string }>('/integrations/whatsapp/manual', { body: f });
      onConnected(r.displayPhone);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      {!ready && <div className="alert info">One-tap Meta signup isn't set up on this server yet, so paste your Cloud API details from Meta's developer dashboard (WhatsApp &gt; API Setup).</div>}
      {error && <div className="alert error">{error}</div>}
      <label className="field"><span>Access token</span>
        <input className="input" type="password" autoComplete="off" required value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} />
      </label>
      <label className="field"><span>Phone number ID</span>
        <input className="input" inputMode="numeric" required value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} />
      </label>
      <label className="field"><span>WhatsApp Business Account ID <span className="muted">(optional)</span></span>
        <input className="input" inputMode="numeric" value={f.wabaId} onChange={(e) => setF({ ...f, wabaId: e.target.value })} />
      </label>
      <p className="small muted">Your token is encrypted before it's saved and is never shown again.</p>
      <button className="btn block" disabled={busy}>{busy ? <span className="spinner" /> : 'Connect'}</button>
      {ready && <p className="small" style={{ textAlign: 'center', marginTop: 14 }}><button type="button" className="linkbtn" onClick={onBack}>Back to Meta signup</button></p>}
    </form>
  );
}
