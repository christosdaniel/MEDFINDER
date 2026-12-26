import { useState } from 'react';
import { Badge, Button, Empty, Icon, Spinner, Thumb, fmtDate, imageUrl, timeAgo, useLoad, useToast } from '@medfinder/web-shared';
import { api } from '../api';

export default function Patients() {
  const [q, setQ] = useState('');
  const toast = useToast();
  const { data, loading, reload } = useLoad(() => api.get(`/admin/patients?q=${encodeURIComponent(q)}`), [q]);
  const setStatus = async (p: any, status: string) => {
    if (status === 'suspended' && !confirm(`Suspend ${p.firstName} ${p.lastName}? They will be signed out and cannot order.`)) return;
    try { await api.post(`/admin/patients/${p.id}/status`, { status }); toast(`Patient ${status}`); reload(); } catch (e: any) { toast(e.message, 'err'); }
  };
  return (
    <>
      <div className="search"><Icon name="search" size={18} /><input className="input" placeholder="Search name or phone…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data.patients.length ? <Empty icon="users" title="No patients found" /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Name</th><th>Phone</th><th>Verified</th><th>Insurance</th><th className="num">Orders</th><th>Joined</th><th>Last login</th><th>Status</th><th /></tr></thead>
            <tbody>{data.patients.map((p: any) => (
              <tr key={p.id}>
                <td><span className="row" style={{ gap: 10 }}><Thumb src={imageUrl(p.avatarImageId)} label={p.firstName} size={34} round /><span><strong>{p.firstName} {p.lastName}</strong><div className="muted small">{p.email || ''}</div></span></span></td>
                <td>{p.phone}</td>
                <td>{p.emailVerified ? <Badge tone="green">Email</Badge> : p.phoneVerified ? <Badge tone="green">Phone</Badge> : <Badge tone="grey">No</Badge>}</td>
                <td>{p.insurance ? <Badge tone={({ verified: 'green', pending: 'amber', rejected: 'red', expired: 'grey' } as Record<string, string>)[p.insurance]}>{({ verified: 'Insurance verified', pending: 'Being checked', rejected: 'Not accepted', expired: 'Expired' } as Record<string, string>)[p.insurance]}</Badge> : <span className="muted small">None</span>}</td>
                <td className="num">{p.ordersCount}</td>
                <td className="muted small">{fmtDate(p.createdAt)}</td>
                <td className="muted small">{timeAgo(p.lastLoginAt)}</td>
                <td><Badge>{p.status}</Badge></td>
                <td>{p.status === 'active'
                  ? <Button variant="ghost" small onClick={() => setStatus(p, 'suspended')}>Suspend</Button>
                  : <Button variant="ghost" small onClick={() => setStatus(p, 'active')}>Reactivate</Button>}
                  {p.twoFactor && <Button variant="ghost" small onClick={() => { if (confirm(`Reset two-step login for ${p.firstName} ${p.lastName}? Only do this after confirming who they are.`)) api.post(`/admin/users/patient/${p.id}/reset-2fa`).then(() => alert('Two-step login reset')).catch((e) => alert(e.message)); }}>Reset two-step</Button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
