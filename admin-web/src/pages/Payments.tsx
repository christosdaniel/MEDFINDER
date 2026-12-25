// Every payment made in the app, and refunds that need someone to follow up.
import { useState } from 'react';
import { Badge, Empty, Spinner, fmtDateTime, money, useLoad } from '@medfinder/web-shared';
import { api } from '../api';

type Row = { id: number; orderCode: string; pharmacy: string; amount: number; reference: string; status: string; refundStatus: string | null; channel: string | null; commissionPercent: number; paidAt: string | null; createdAt: string };
const REFUND: Record<string, [string, string]> = { pending: ['Refund started', 'amber'], refunded: ['Refunded', 'grey'], failed: ['Refund failed: follow up', 'red'] };
const STATUS: Record<string, [string, string]> = { success: ['Paid', 'green'], failed: ['Failed', 'grey'], mismatch: ['Amount mismatch', 'red'] };

export default function Payments() {
  const [tab, setTab] = useState('');
  const { data, loading } = useLoad(() => api.get<{ payments: Row[] }>(`/admin/payments${tab ? `?status=${tab}` : ''}`), [tab]);
  return (
    <>
      <div className="tabs">
        <button className={tab === '' ? 'active' : ''} onClick={() => setTab('')}>All payments</button>
        <button className={tab === 'refund_failed' ? 'active' : ''} onClick={() => setTab('refund_failed')}>Refunds to follow up</button>
      </div>
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.payments.length ? (
          <Empty icon="card" title={tab ? 'No refunds need attention' : 'No payments yet'} text={tab ? undefined : 'Payments patients make in the app appear here once "Payments in the app" is on (App control).'} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Order</th><th>Pharmacy</th><th className="num">Amount</th><th>Paid</th><th>Reference</th><th>Status</th></tr></thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.orderCode}</strong><div className="muted small">{p.channel === 'card' ? 'Card' : p.channel ? 'Mobile Money' : ''}</div></td>
                    <td>{p.pharmacy}</td>
                    <td className="num">{money(p.amount)}{p.commissionPercent > 0 && <div className="muted small">{p.commissionPercent}% commission</div>}</td>
                    <td>{p.paidAt ? fmtDateTime(p.paidAt) : '—'}</td>
                    <td className="small">{p.reference}</td>
                    <td><span className="row wrap" style={{ gap: 6 }}>{STATUS[p.status] && <Badge tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Badge>}{p.refundStatus && <Badge tone={REFUND[p.refundStatus][1]}>{REFUND[p.refundStatus][0]}</Badge>}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
