// The prescription side of an order: see the patient's prescription (or that none was
// attached) and record the pharmacist's decision. Accepting the order waits for this.
import { useEffect, useState } from 'react';
import { Badge, Button, Field, Icon, fmtDateTime, useToast } from '@medfinder/web-shared';
import { api, type Order } from '../api';

const REASONS: [string, string][] = [
  ['needed', 'A prescription is needed'],
  ['unreadable', "Can't be read"],
  ['expired', 'Expired'],
  ['mismatch', "Doesn't match the medicines"],
  ['other', 'Other reason'],
];

/** Loads a private file with the login token and shows it from a local address. */
function useFileUrl(fileId: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!fileId) return;
    let made: string | null = null; let live = true;
    setUrl(null); setFailed(false);
    api.getBlob(`/files/${fileId}`).then((b) => { made = URL.createObjectURL(b); if (live) setUrl(made); }).catch(() => live && setFailed(true));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [fileId]);
  return { url, failed };
}

export function PrescriptionPanel({ order, onDecided }: { order: Order; onDecided: (o: Order) => void }) {
  const toast = useToast();
  const rx = order.rx;
  const { url, failed } = useFileUrl(rx.fileId);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('needed');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  if (rx.status === 'none') return null;
  const isPdf = rx.mime === 'application/pdf';
  const open = rx.status === 'pending' && ['pending', 'accepted'].includes(order.status);

  const decide = async (decision: 'checked' | 'approved_without' | 'rejected') => {
    if (decision === 'rejected' && reason === 'other' && !note.trim()) { toast('Write a short reason for the patient', 'err'); return; }
    setBusy(decision);
    try {
      const r = await api.post<{ order: Order }>(`/pharmacy/orders/${order.id}/prescription`, { decision, reason: decision === 'rejected' ? reason : undefined, note: note.trim() || undefined });
      onDecided(r.order);
      toast(decision === 'rejected' ? `Order ${r.order.code} declined` : 'Prescription decision saved. You can accept the order now.');
    } catch (e: any) { toast(e.message, 'err'); } finally { setBusy(''); }
  };

  return (
    <div className="card" style={{ padding: 16, borderColor: open ? 'var(--amber-text)' : undefined }}>
      <div className="row-between">
        <h3><Icon name="file" size={18} /> Prescription</h3>
        {rx.status === 'pending' ? <Badge tone="amber">Decision needed</Badge>
          : rx.status === 'rejected' ? <Badge tone="red">Declined</Badge>
          : <Badge tone="green">{rx.status === 'checked' ? 'Checked' : 'Approved without'}</Badge>}
      </div>
      <p className="muted small mt-s">
        This order includes {order.items.filter((i) => i.requiresPrescription).map((i) => `${i.name} ${i.strength}`).join(', ') || 'a prescription medicine'}.
      </p>

      <div className="mt-s">
        {rx.fileId ? (
          isPdf ? (
            <Button variant="secondary" icon="file" disabled={!url} onClick={() => url && window.open(url, '_blank')}>{failed ? "Couldn't load the PDF" : 'Open prescription (PDF)'}</Button>
          ) : failed ? <p className="small" style={{ color: 'var(--red)' }}>Couldn't load the prescription photo.</p>
            : url ? <a href={url} target="_blank" rel="noreferrer" title="Open full size"><img src={url} alt="Patient's prescription" style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 12, background: 'var(--tint2)' }} /></a>
            : <p className="muted small">Loading the prescription…</p>
        ) : rx.deleted ? <p className="muted">Prescription deleted by the patient.</p>
          : <div className="banner amber" style={{ marginBottom: 0 }}><span>No prescription attached. You can approve after checking with the patient (for example at pickup or by phone), or decline.</span></div>}
      </div>

      {open && !declining && (
        <div className="row wrap mt">
          {rx.fileId
            ? <Button icon="check" loading={busy === 'checked'} disabled={!!busy} onClick={() => decide('checked')}>Prescription checked</Button>
            : <Button icon="check" loading={busy === 'approved_without'} disabled={!!busy} onClick={() => decide('approved_without')}>Approve without prescription</Button>}
          <Button variant="danger" icon="x" disabled={!!busy} onClick={() => setDeclining(true)}>Decline prescription</Button>
        </div>
      )}
      {open && declining && (
        <div className="mt">
          <Field label="Why are you declining?">
            <select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          {reason === 'other' && <Field label="Reason for the patient"><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Please bring the original prescription" /></Field>}
          <p className="muted small">The order is cancelled and the patient is told why.</p>
          <div className="row wrap mt-s">
            <Button variant="danger" icon="x" loading={busy === 'rejected'} disabled={!!busy} onClick={() => decide('rejected')}>Decline order</Button>
            <Button variant="secondary" disabled={!!busy} onClick={() => setDeclining(false)}>Back</Button>
          </div>
        </div>
      )}
      {rx.status !== 'pending' && (
        <p className="muted small mt-s">{rx.status === 'rejected' ? `Declined: ${rx.reasonText}` : 'Decision recorded'}{rx.checkedAt ? ` · ${fmtDateTime(rx.checkedAt)}` : ''}</p>
      )}
    </div>
  );
}
