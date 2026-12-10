import { useEffect, useState } from 'react';
import { api } from '../api';
import { connectWithMeta } from '../components/ConnectWhatsApp';
import { Brand } from '../components/Logo';

/** Opened on a second device from "Continue on another device". Needs no login: the link is the credential. */
export function ConnectLink({ token, appName }: { token: string; appName: string }) {
  const [info, setInfo] = useState<{ workspaceName: string; appId: string; configId: string; graphVersion: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => { api(`/connect/${token}`).then(setInfo).catch((e) => setError(e.message)); }, [token]);

  async function start() {
    if (!info) return;
    setBusy(true);
    setError('');
    try {
      const r = await connectWithMeta({ ready: true, ...info }, `/connect/${token}/complete`);
      setDone(r.displayPhone ?? 'your number');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-inner">
        <Brand name={appName} />
        <div className="auth-card">
          <h1 style={{ fontSize: 22 }}>Connect WhatsApp</h1>
          {info && <p className="sub">for {info.workspaceName}</p>}
          {error && <div className="alert error">{error}</div>}
          {done ? (
            <div className="alert ok">Connected {done}. You can close this page and go back to your other device.</div>
          ) : info ? (
            <>
              <label className="checkcard">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span><b>My WhatsApp Business app is version 2.24.17 or newer</b><small>Open WhatsApp Business, then Settings &gt; Help &gt; App info.</small></span>
              </label>
              <button className="btn block" disabled={!confirmed || busy} onClick={start}>{busy ? <span className="spinner" /> : 'Continue to Meta'}</button>
              <p className="small muted" style={{ marginTop: 14 }}>This link works once and expires at {new Date((info as any).expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</p>
            </>
          ) : !error && <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>}
        </div>
      </div>
    </div>
  );
}
