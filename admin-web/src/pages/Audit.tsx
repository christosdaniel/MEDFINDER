import { useState } from 'react';
import { Field, Spinner, fmtDateTime, useLoad } from '@medfinder/web-shared';
import { api } from '../api';

// Plain-language names for what happened.
const ACTIONS: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.login_failed': 'Wrong password', 'auth.locked': 'Account locked',
  'auth.2fa_enabled': 'Turned on two-step login', 'auth.2fa_disabled': 'Turned off two-step login', 'auth.session_revoked': 'Signed out a device',
  'auth.code_sent': 'Code emailed', 'account.registered': 'Created account', 'account.email_verified': 'Confirmed email',
  'account.password_changed': 'Changed password', 'account.deleted': 'Deleted account', 'account.data_exported': 'Downloaded their data',
  'file.uploaded': 'Uploaded a private file', 'file.viewed': 'Opened a private file', 'admin.reset_2fa': 'Reset two-step login',
  'admin.create': 'Added an admin', 'admin.remove': 'Removed an admin',
  'insurance.added': 'Added an insurance card', 'insurance.removed': 'Removed an insurance card', 'insurance.approved': 'Approved an insurance card', 'insurance.rejected': 'Did not accept an insurance card',
};
const label = (a: string) => ACTIONS[a] || a;

export default function Audit() {
  const [f, setF] = useState({ actorType: '', action: '', from: '', to: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, loading } = useLoad(() => api.get(`/admin/audit${qs ? `?${qs}` : ''}`), [qs]);
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="stack">
      <div className="card">
        <div className="grid-4">
          <Field label="Who"><select value={f.actorType} onChange={set('actorType')}><option value="">Everyone</option><option value="admin">Admins</option><option value="pharmacy">Pharmacies</option><option value="patient">Patients</option></select></Field>
          <Field label="What"><select value={f.action} onChange={set('action')}><option value="">Everything</option>{Object.entries(ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="From"><input type="date" value={f.from} onChange={set('from')} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={set('to')} /></Field>
        </div>
      </div>
      <div className="card flush">
        {loading && !data ? <Spinner /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>About</th><th>IP address</th></tr></thead>
            <tbody>
              {data?.entries.map((e: any) => (
                <tr key={e.id}>
                  <td className="muted small">{fmtDateTime(e.createdAt)}</td>
                  <td>{e.actorName || '—'} {e.actorType && <span className="muted small">({e.actorType})</span>}</td>
                  <td>{label(e.action)}</td>
                  <td className="mono muted small">{e.target || '—'}</td>
                  <td className="mono muted small">{e.ip || '—'}</td>
                </tr>
              ))}
              {!data?.entries.length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 24 }}>Nothing matches these filters.</td></tr>}
            </tbody>
          </table></div>
        )}
      </div>
      <p className="muted small">Kept for 12 months. Codes, passwords and file contents are never recorded.</p>
    </div>
  );
}
