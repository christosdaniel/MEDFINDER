import { useEffect, useState } from 'react';
import { Button, Field, PASSWORD_HINT, SecurityPanel, Spinner, fmtDate, useLoad, useToast, PasswordInput } from '@medfinder/web-shared';
import { useAuth } from '../auth';
import { api } from '../api';

export default function Settings() {
  const { refresh } = useAuth();
  return (<><SystemSettings /><Admins /><h2 style={{ marginTop: 8 }}>Your account security</h2><SecurityPanel api={api} base="/admin/security" onChanged={refresh} /></>);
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
  const { data, reload } = useLoad(() => api.get('/admin/admins'));
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const add = () => api.post('/admin/admins', f).then(() => { toast('Admin added'); setF({ name: '', email: '', password: '' }); reload(); }).catch((e) => toast(e.message, 'err'));
  return (
    <div className="card stack">
      <h3>Admin accounts</h3>
      <div className="list">{data?.admins.map((a: any) => <div className="list-item" key={a.id}><span className="avatar">{a.name[0]}</span><div className="grow"><strong>{a.name}</strong><p className="muted small">{a.email}</p></div>{a.twoFactor ? <span className="badge badge-green">Two-step on</span> : <span className="badge badge-amber">Two-step off</span>}<span className="muted small">since {fmtDate(a.createdAt)}</span></div>)}</div>
      <div className="grid-3">
        <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Temporary password" hint={PASSWORD_HINT}><PasswordInput value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      </div>
      <div><Button variant="secondary" onClick={add} disabled={!f.name || !f.email || f.password.length < 8}>Add admin</Button></div>
    </div>
  );
}
