import { useEffect, useState } from 'react';
import { Button, Field, Modal, PushSwitch, PASSWORD_HINT, SecurityPanel, Spinner, fmtDate, useLoad, useToast, PasswordInput } from '@medfinder/web-shared';
import { useAuth } from '../auth';
import { api } from '../api';

export default function Settings() {
  const { refresh } = useAuth();
  return (<><SystemSettings /><Admins /><div className="card stack"><h3>Notifications</h3><PushSwitch api={api} base="/admin" hint="Pharmacies waiting for approval, even when this tab is closed." /></div><h2 style={{ marginTop: 8 }}>Your account security</h2><SecurityPanel api={api} base="/admin/security" onChanged={refresh} /></>);
}

function SystemSettings() {
  const toast = useToast();
  const { data } = useLoad(() => api.get('/admin/settings'));
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => { if (data) setF(data.settings); }, [data]);
  if (!data) return <Spinner />;
  const save = () => api.patch('/admin/settings', f).then(() => toast('Settings saved')).catch((e) => toast(e.message, 'err'));
  return (
    <div className="card stack">
      <h3>System settings</h3>
      <div className="grid-4">
        <Field label="Subscription price (GH₵ / month)"><input type="number" value={f.subscription_price_ghs || ''} onChange={(e) => setF({ ...f, subscription_price_ghs: e.target.value })} /></Field>
        <Field label="Free trial for new pharmacies (days)"><input type="number" value={f.trial_days || ''} onChange={(e) => setF({ ...f, trial_days: e.target.value })} /></Field>
        <Field label="Support phone"><input value={f.support_phone || ''} onChange={(e) => setF({ ...f, support_phone: e.target.value })} /></Field>
        <Field label="Minimum app version" hint="Older patient apps are asked to update"><input value={f.min_app_version || ''} onChange={(e) => setF({ ...f, min_app_version: e.target.value })} /></Field>
        <Field label="MedFinder commission (%)" hint="Taken from each payment in the app, 0 to 30. Tell pharmacies before you change it."><input type="number" min="0" max="30" step="0.5" value={f.commission_percent ?? '0'} onChange={(e) => setF({ ...f, commission_percent: e.target.value })} /></Field>
      </div>
      <div><Button onClick={save}>Save settings</Button></div>
    </div>
  );
}

function Admins() {
  const toast = useToast();
  const { admin: me } = useAuth();
  const [removing, setRemoving] = useState<{ id: number; name: string; email: string } | null>(null);
  const { data, reload } = useLoad(() => api.get('/admin/admins'));
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const add = () => api.post('/admin/admins', f).then(() => { toast('Admin added'); setF({ name: '', email: '', password: '' }); reload(); }).catch((e) => toast(e.message, 'err'));
  return (
    <div className="card stack">
      <h3>Admin accounts</h3>
      <div className="list">{data?.admins.map((a: any) => <div className="list-item" key={a.id}><span className="avatar">{a.name[0]}</span><div className="grow"><strong>{a.name}</strong><p className="muted small">{a.email}</p></div>{a.twoFactor ? <span className="badge badge-green">Two-step on</span> : <span className="badge badge-amber">Two-step off</span>}<span className="muted small">since {fmtDate(a.createdAt)}</span>{a.id === me?.id ? <span className="muted small">You</span> : <Button variant="ghost" small onClick={() => setRemoving(a)}>Remove</Button>}</div>)}</div>
      <div className="grid-3">
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Temporary password" hint={PASSWORD_HINT}><PasswordInput value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      </div>
      <div><Button variant="secondary" onClick={add} disabled={!f.name || !f.email || f.password.length < 8}>Add admin</Button></div>
      {removing && <RemoveAdmin admin={removing} onClose={() => setRemoving(null)} onRemoved={() => { toast(`${removing.name} removed`); setRemoving(null); reload(); }} />}
    </div>
  );
}

/** Confirm removing an admin with your own password. They are signed out at once and can no longer sign in. */
function RemoveAdmin({ admin, onClose, onRemoved }: { admin: { id: number; name: string; email: string }; onClose: () => void; onRemoved: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    setBusy(true); setError('');
    try { await api.del(`/admin/admins/${admin.id}`, { password }); onRemoved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Remove ${admin.name}?`} onClose={onClose}>
      <div className="stack">
        <p>{admin.email} will be signed out on every device straight away and won't be able to sign in to the admin console again. The security log keeps a record of what they did.</p>
        {error && <div className="error-box">{error}</div>}
        <Field label="Your password" hint="To confirm it's you"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoFocus /></Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={remove} loading={busy} disabled={!password}>Remove admin</Button>
        </div>
      </div>
    </Modal>
  );
}
