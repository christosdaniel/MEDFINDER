// Insurance cards: check each card from its photo, then approve it or say why it isn't accepted.
// Photos are private files: every view is logged on the server.
import { useEffect, useState } from 'react';
import { Badge, Button, Empty, Spinner, fmtDate, timeAgo, useLoad, useToast } from '@medfinder/web-shared';
import { api } from '../api';

type Card = {
  id: number; patient: { id: number; name: string; phone: string };
  insurer: string; memberNumber: string; expiresOn: string; status: 'pending' | 'verified' | 'rejected' | 'expired';
  reason: string | null; frontFileId: string; backFileId: string | null; createdAt: string;
};

const REASONS = ['Photo is unclear', 'Card has expired', "Details don't match the card", "Name doesn't match your account"];
const STATUS_TEXT: Record<Card['status'], string> = { pending: 'Being checked', verified: 'Verified', rejected: 'Not accepted', expired: 'Expired' };
const STATUS_TONE: Record<Card['status'], string> = { pending: 'amber', verified: 'green', rejected: 'red', expired: 'grey' };

function PrivatePhoto({ fileId, alt }: { fileId: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | null = null; let live = true;
    setUrl(null); setFailed(false);
    api.getBlob(`/files/${fileId}`).then((b) => { made = URL.createObjectURL(b); if (live) setUrl(made); }).catch(() => live && setFailed(true));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [fileId]);
  if (failed) return <div className="muted small">Could not open the photo.</div>;
  if (!url) return <Spinner label="Opening photo…" />;
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={alt} style={{ width: '100%', maxHeight: 280, objectFit: 'contain', borderRadius: 12, background: 'var(--grey, #eef1ef)' }} /></a>;
}

export default function Insurance() {
  const toast = useToast();
  const [status, setStatus] = useState<'pending' | 'all'>('pending');
  const { data, loading, reload } = useLoad(() => api.get(`/admin/insurance?status=${status}`), [status]);
  const [openId, setOpenId] = useState<number | null>(null);
  const cards: Card[] = data?.cards ?? [];
  const open = cards.find((c) => c.id === openId) ?? null;
  const [reason, setReason] = useState('');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(''); setOther(''); }, [openId]);

  const decide = async (decision: 'approve' | 'reject') => {
    if (!open) return;
    const why = reason === 'other' ? other.trim() : reason;
    setBusy(true);
    try {
      await api.post(`/admin/insurance/${open.id}/decision`, decision === 'approve' ? { decision } : { decision, reason: why });
      toast(decision === 'approve' ? `${open.patient.name}'s card is verified` : `${open.patient.name} has been told why`);
      setOpenId(null); reload();
    } catch (e: any) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="tabs" style={{ marginBottom: 16 }}>
        <button className={status === 'pending' ? 'active' : ''} onClick={() => setStatus('pending')}>Waiting to be checked</button>
        <button className={status === 'all' ? 'active' : ''} onClick={() => setStatus('all')}>All cards</button>
      </div>
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card flush">
          {loading && !data ? <Spinner /> : !cards.length ? (
            <Empty icon="shield" title={status === 'pending' ? 'No cards waiting' : 'No cards yet'} text={status === 'pending' ? 'New cards appear here, oldest first.' : undefined} />
          ) : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Patient</th><th>Insurer</th><th>Added</th><th>Status</th></tr></thead>
              <tbody>{cards.map((c) => (
                <tr key={c.id} onClick={() => setOpenId(c.id)} style={{ cursor: 'pointer', background: c.id === openId ? 'var(--tint)' : undefined }}>
                  <td><strong>{c.patient.name}</strong><div className="muted small">{c.patient.phone}</div></td>
                  <td>{c.insurer}<div className="muted small">{c.memberNumber}</div></td>
                  <td className="muted small">{timeAgo(c.createdAt)}</td>
                  <td><Badge tone={STATUS_TONE[c.status]}>{STATUS_TEXT[c.status]}</Badge></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
        <div className="card" style={{ padding: 18 }}>
          {!open ? <p className="muted">Choose a card to check it.</p> : (
            <div className="stack">
              <div className="row-between"><h3>{open.patient.name}</h3><Badge tone={STATUS_TONE[open.status]}>{STATUS_TEXT[open.status]}</Badge></div>
              <dl className="kv">
                <dt>Phone</dt><dd>{open.patient.phone}</dd>
                <dt>Insurer</dt><dd>{open.insurer}</dd>
                <dt>Member number</dt><dd>{open.memberNumber}</dd>
                <dt>Expires</dt><dd>{fmtDate(open.expiresOn)}</dd>
                {open.reason && (<><dt>Reason given</dt><dd>{open.reason}</dd></>)}
              </dl>
              <p className="muted small">Check the name on the card matches the patient, the member number matches, and the card hasn't expired. Opening a photo is logged.</p>
              <PrivatePhoto fileId={open.frontFileId} alt="Front of the card" />
              {open.backFileId && <PrivatePhoto fileId={open.backFileId} alt="Back of the card" />}
              {open.status !== 'verified' && open.status !== 'expired' && <Button onClick={() => decide('approve')} loading={busy}>Approve</Button>}
              {open.status !== 'rejected' && (
                <div className="stack" style={{ gap: 8 }}>
                  <label className="field"><span className="field-label">{open.status === 'verified' ? 'Take back the approval' : 'Not accepted'}</span>
                    <select value={reason} onChange={(e) => setReason(e.target.value)}>
                      <option value="">Choose a reason…</option>
                      {REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                      <option value="other">Other reason</option>
                    </select>
                  </label>
                  {reason === 'other' && <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={200} placeholder="Tell the patient what to fix" />}
                  <Button variant="secondary" onClick={() => decide('reject')} loading={busy} disabled={!reason || (reason === 'other' && !other.trim())}>Not accepted</Button>
                  <p className="muted small">The patient sees this reason and can send a new card.</p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
