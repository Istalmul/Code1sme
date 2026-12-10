import { useState } from 'react';
import { api, ApiError } from '../api';
import { Brand } from '../components/Logo';
import { IconEye } from '../components/Icons';
import { Link, navigate } from '../router';

function Password({ label, value, onChange, error, autoComplete }: { label: string; value: string; onChange: (v: string) => void; error?: string; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <label className="field">
      <span>{label}</span>
      <div className="pw">
        <input className={`input ${error ? 'invalid' : ''}`} type={show ? 'text' : 'password'} value={value} autoComplete={autoComplete}
          onChange={(e) => onChange(e.target.value)} required />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}><IconEye /></button>
      </div>
      {error && <div className="field-error">{error}</div>}
    </label>
  );
}

export function Signup({ appName, onDone }: { appName: string; onDone: () => void }) {
  const [f, setF] = useState({ company: '', email: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.password !== f.confirm) return setErrors({ confirm: "Passwords don't match" });
    setBusy(true);
    setErrors({});
    try {
      await api('/auth/signup', { body: { company: f.company, email: f.email, password: f.password } });
      onDone();
      navigate('/', true);
    } catch (err) {
      setErrors(err instanceof ApiError && err.fields ? err.fields : { form: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-inner">
        <Brand name={appName} />
        <form className="auth-card" onSubmit={submit} noValidate>
          <h1>Get Started</h1>
          <p className="sub">Sign up to set up your workspace</p>
          {errors.form && <div className="alert error">{errors.form}</div>}
          <label className="field"><span>Company Name</span>
            <input className={`input ${errors.company ? 'invalid' : ''}`} placeholder="Company name here" value={f.company} onChange={(e) => set('company')(e.target.value)} autoComplete="organization" required />
            {errors.company && <div className="field-error">{errors.company}</div>}
          </label>
          <label className="field"><span>Email</span>
            <input className={`input ${errors.email ? 'invalid' : ''}`} type="email" placeholder="you@company.com" value={f.email} onChange={(e) => set('email')(e.target.value)} autoComplete="email" required />
            {errors.email && <div className="field-error">{errors.email}</div>}
          </label>
          <Password label="Password" value={f.password} onChange={set('password')} error={errors.password} autoComplete="new-password" />
          <Password label="Confirm Password" value={f.confirm} onChange={set('confirm')} error={errors.confirm} autoComplete="new-password" />
          <button className="btn block" disabled={busy}>{busy ? <span className="spinner" /> : 'Continue'}</button>
          <p className="auth-foot">Already have an account? <Link to="/login">Log in</Link></p>
        </form>
      </div>
    </div>
  );
}

export function Login({ appName, onDone }: { appName: string; onDone: () => void }) {
  const [f, setF] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', { body: f });
      onDone();
      navigate('/', true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-inner">
        <Brand name={appName} />
        <form className="auth-card" onSubmit={submit}>
          <h1>Welcome back</h1>
          <p className="sub">Log in to your workspace</p>
          {error && <div className="alert error">{error}</div>}
          <label className="field"><span>Email</span>
            <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" required />
          </label>
          <Password label="Password" value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="current-password" />
          <button className="btn block" disabled={busy}>{busy ? <span className="spinner" /> : 'Log in'}</button>
          <p className="auth-foot">New here? <Link to="/signup">Create a workspace</Link></p>
        </form>
      </div>
    </div>
  );
}
