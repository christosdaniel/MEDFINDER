// Account security pieces shared by the pharmacy portal and the admin console:
// the two-step login prompt at sign-in, and the Security panel (2FA, devices, password).
import { useState, type FormEvent } from 'react';
import { Button, Field, PasswordInput, Spinner, useLoad, useToast } from './components';
import { fmtDateTime } from './api';

type Api = {
  get: <T = any>(p: string) => Promise<T>;
  post: <T = any>(p: string, b?: unknown) => Promise<T>;
  del: <T = any>(p: string) => Promise<T>;
};
type Device = { id: string; device: string; createdAt: string; lastSeenAt: string; current: boolean };
type SecurityInfo = { twoFactor: boolean; passwordWeak: boolean; sessions: Device[] };

export const PASSWORD_HINT = 'At least 8 characters, with letters and numbers';

/** Second step of sign-in when two-step login is on. */
export function TwoFactorPrompt({ onSubmit, onCancel }: { onSubmit: (code: string) => Promise<void>; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(code.trim()); } catch (err: any) { setError(err.message); setCode(''); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      {error && <div className="error-box">{error}</div>}
      <p className="muted">{backup ? 'Enter one of the backup codes you saved. Each code works once.' : 'Open your authenticator app and enter the 6-digit code for MedFinder.'}</p>
      <Field label={backup ? 'Backup code' : '6-digit code'}>
        <input value={code} onChange={(e) => setCode(backup ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus
          inputMode={backup ? 'text' : 'numeric'} autoComplete="one-time-code" placeholder={backup ? '8 letters and numbers' : '123456'} />
      </Field>
      <Button type="submit" loading={busy} className="btn-block" disabled={backup ? code.trim().length < 8 : code.length !== 6}>Continue</Button>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="link-btn" onClick={() => { setBackup(!backup); setCode(''); setError(''); }}>{backup ? 'Use my authenticator app' : 'Lost your phone? Use a backup code'}</button>
        <button type="button" className="link-btn" onClick={onCancel}>Back</button>
      </div>
    </form>
  );
}

/** Security card: two-step login, signed-in devices, password change. `base` is e.g. "/pharmacy/security". */
export function SecurityPanel({ api, base, onChanged }: { api: Api; base: string; onChanged?: () => void }) {
  const { data, reload } = useLoad(() => api.get<SecurityInfo>(base), [base]);
  if (!data) return <div className="card"><Spinner /></div>;
  const changed = () => { reload(); onChanged?.(); };
  return (
    <>
      {data.passwordWeak && <div className="warn-box">Your password is easy to guess. Please choose a stronger one below.</div>}
      <TwoFactorCard api={api} base={base} on={data.twoFactor} onChange={changed} />
      <SessionsList api={api} base={base} sessions={data.sessions} onChange={reload} />
      <ChangePassword api={api} base={base} onDone={changed} />
    </>
  );
}

function TwoFactorCard({ api, base, on, onChange }: { api: Api; base: string; on: boolean; onChange: () => void }) {
  const toast = useToast();
  const [setup, setSetup] = useState<{ secret: string; qrPng: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e: any) { toast(e.message, 'err'); } finally { setBusy(false); } };

  return (
    <div className="card stack">
      <div>
        <h3>Two-step login {on && <span className="badge badge-green" style={{ marginLeft: 6 }}>On</span>}</h3>
        <p className="muted mt-s">{on ? 'Signing in needs your password and a code from your authenticator app.' : 'Protect your account with a code from an authenticator app (Google Authenticator, Microsoft Authenticator) when you sign in.'}</p>
      </div>
      {codes && (
        <div className="info-box stack" style={{ alignItems: 'stretch' }}>
          <strong>Save your backup codes</strong>
          <span className="small">If you lose your phone, each code lets you sign in once. They won't be shown again.</span>
          <pre className="mono" style={{ margin: 0, columns: 2 }}>{codes.join('\n')}</pre>
          <div className="row">
            <Button small variant="secondary" icon="copy" onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Codes copied'))}>Copy codes</Button>
            <Button small variant="ghost" onClick={() => setCodes(null)}>I've saved them</Button>
          </div>
        </div>
      )}
      {!on && !setup && !codes && <div><Button icon="shield" loading={busy} onClick={() => run(async () => setSetup(await api.post(`${base}/2fa/setup`)))}>Turn on two-step login</Button></div>}
      {setup && (
        <div className="stack">
          <div className="row" style={{ alignItems: 'flex-start', gap: 20, flexWrap: 'wrap' }}>
            <img src={setup.qrPng} alt="QR code for your authenticator app" width={180} height={180} style={{ background: '#fff', borderRadius: 8 }} />
            <div className="stack grow" style={{ minWidth: 220 }}>
              <p>1. Scan the code with your authenticator app, or type this key:</p>
              <code className="mono" style={{ wordBreak: 'break-all' }}>{setup.secret}</code>
              <Field label="2. Enter the 6-digit code it shows"><input value={code} inputMode="numeric" autoComplete="one-time-code" onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
              <div className="row">
                <Button loading={busy} disabled={code.length !== 6} onClick={() => run(async () => { const r = await api.post(`${base}/2fa/confirm`, { code }); setCodes(r.backupCodes); setSetup(null); setCode(''); onChange(); })}>Turn on</Button>
                <Button variant="ghost" onClick={() => { setSetup(null); setCode(''); }}>Cancel</Button>
              </div>
            </div>
          </div>
        </div>
      )}
      {on && !disabling && !codes && <div><Button variant="danger" onClick={() => setDisabling(true)}>Turn off two-step login</Button></div>}
      {disabling && (
        <div className="grid-2">
          <Field label="Password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Code from your app or a backup code"><input value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <div className="row">
            <Button variant="danger" loading={busy} disabled={!password || code.length < 6} onClick={() => run(async () => { await api.post(`${base}/2fa/disable`, { password, code }); setDisabling(false); setPassword(''); setCode(''); onChange(); })}>Turn off</Button>
            <Button variant="ghost" onClick={() => { setDisabling(false); setPassword(''); setCode(''); }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SessionsList({ api, base, sessions, onChange }: { api: Api; base: string; sessions: Device[]; onChange: () => void }) {
  const toast = useToast();
  const signOutOne = (id: string) => api.del(`${base}/sessions/${id}`).then(onChange).catch((e) => toast(e.message, 'err'));
  const signOutOthers = () => {
    if (!confirm('Sign out every other browser and phone signed in to this account?')) return;
    api.post(`${base}/sessions/revoke-all`).then(() => { toast('Other devices signed out'); onChange(); }).catch((e) => toast(e.message, 'err'));
  };
  return (
    <div className="card stack">
      <h3>Where you're signed in</h3>
      <div className="list">
        {sessions.map((s) => (
          <div className="list-item" key={s.id}>
            <div className="grow"><strong>{s.device}{s.current ? ' (this browser)' : ''}</strong><p className="muted small">Last active {fmtDateTime(s.lastSeenAt)}</p></div>
            {!s.current && <Button small variant="ghost" onClick={() => signOutOne(s.id)}>Sign out</Button>}
          </div>
        ))}
      </div>
      {sessions.length > 1 && <div><Button small variant="secondary" onClick={signOutOthers}>Sign out all other devices</Button></div>}
    </div>
  );
}

function ChangePassword({ api, base, onDone }: { api: Api; base: string; onDone: () => void }) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api.post(`${base}/password`, { current, password }); toast('Password changed. Other devices were signed out.'); setCurrent(''); setPassword(''); onDone(); }
    catch (e: any) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <div className="card stack">
      <h3>Change password</h3>
      <div className="grid-2">
        <Field label="Current password"><PasswordInput autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password" hint={PASSWORD_HINT}><PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </div>
      <div><Button variant="secondary" loading={busy} disabled={!current || password.length < 8} onClick={save}>Update password</Button></div>
    </div>
  );
}

/** Email code step (pharmacy sign-up and password reset). */
export function CodeStep({ sentTo, devOtp, onSubmit, onResend, children }: {
  sentTo: string; devOtp?: string; onSubmit: (code: string) => Promise<void>; onResend: () => Promise<string | undefined>; children?: React.ReactNode;
}) {
  const [code, setCode] = useState('');
  const [hint, setHint] = useState(devOtp);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await onSubmit(code); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit}>
      {error && <div className="error-box">{error}</div>}
      <p className="muted">We sent a 6-digit code to <strong>{sentTo}</strong>. It expires in 10 minutes. Check your spam folder if you can't find it.</p>
      {hint && <div className="warn-box">Test server: your code is <strong>{hint}</strong></div>}
      <Field label="6-digit code"><input value={code} inputMode="numeric" autoComplete="one-time-code" autoFocus onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
      {children}
      <Button type="submit" loading={busy} className="btn-block" disabled={code.length !== 6}>Continue</Button>
      <button type="button" className="link-btn" onClick={() => onResend().then((d) => { setHint(d); setError(''); }).catch((e) => setError(e.message))}>Send a new code</button>
    </form>
  );
}
