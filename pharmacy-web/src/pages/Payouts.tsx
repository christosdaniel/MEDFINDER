// Where patients' payments in the app go: this pharmacy's MoMo wallet or bank account.
import { useEffect, useState } from 'react';
import { Badge, Button, Empty, Field, Icon, PasswordInput, Spinner, fmtDateTime, money, useLoad, useToast } from '@medfinder/web-shared';
import { api } from '../api';
import { useAuth } from '../auth';

type Account = { type: 'mobile_money' | 'bank'; bankCode: string; bankName: string | null; last4: string; accountName: string | null; linked: boolean };
type Received = { orderCode: string; amount: number; fee: number; commission: number; net: number; channel: string | null; refundStatus: string | null; paidAt: string };
const REFUND: Record<string, string> = { pending: 'Refund started', refunded: 'Refunded', failed: 'Refund in progress' };

export default function Payouts() {
  const toast = useToast();
  const { pharmacy } = useAuth();
  const acc = useLoad(() => api.get<{ account: Account | null }>('/pharmacy/payouts/account'));
  const pays = useLoad(() => api.get<{ payments: Received[] }>('/pharmacy/payouts/payments'));
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState<'mobile_money' | 'bank'>('mobile_money');
  const [banks, setBanks] = useState<{ code: string; name: string }[]>([]);
  const [bankCode, setBankCode] = useState('');
  const [number, setNumber] = useState('');
  const [name, setName] = useState<string | null | undefined>(undefined);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const account = acc.data?.account;

  useEffect(() => {
    if (!editing) return;
    setBanks([]); setBankCode('');
    api.get<{ banks: { code: string; name: string }[] }>(`/pharmacy/payouts/banks?type=${type}`)
      .then((r) => { setBanks(r.banks); setBankCode(r.banks[0]?.code || ''); }).catch((e) => toast(e.message, 'err'));
  }, [editing, type, toast]);
  useEffect(() => { setName(undefined); }, [number, bankCode]);

  const check = async () => {
    setBusy('check');
    try { setName((await api.post<{ accountName: string | null }>('/pharmacy/payouts/resolve', { bankCode, accountNumber: number })).accountName); }
    catch (e: any) { toast(e.message, 'err'); } finally { setBusy(''); }
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('save');
    try {
      const r = await api.put<{ account: Account }>('/pharmacy/payouts/account', { type, bankCode, bankName: banks.find((b) => b.code === bankCode)?.name, accountNumber: number, password, code: code || undefined });
      acc.setData({ account: r.account });
      setEditing(false); setNumber(''); setPassword(''); setCode('');
      toast('Payout account saved. We emailed you about the change.');
    } catch (err: any) { toast(err.message, 'err'); } finally { setBusy(''); }
  };

  if (acc.loading && !acc.data) return <Spinner />;
  return (
    <>
      <div className="grid-2">
        <div className="card">
          <div className="row-between"><h3>Payout account</h3>{account?.linked ? <Badge tone="green">Linked</Badge> : <Badge tone="amber">Not set up</Badge>}</div>
          {account ? (
            <dl className="kv mt">
              <dt>Type</dt><dd>{account.type === 'bank' ? 'Bank account' : 'Mobile Money'}</dd>
              <dt>{account.type === 'bank' ? 'Bank' : 'Network'}</dt><dd>{account.bankName || account.bankCode}</dd>
              <dt>Number</dt><dd>•••• {account.last4}</dd>
              {account.accountName && (<><dt>Name</dt><dd>{account.accountName}</dd></>)}
            </dl>
          ) : <p className="muted mt-s">No payout account yet. Until you add one, patients can only pay you in cash.</p>}
          {!editing && <Button className="mt" icon={account ? 'edit' : 'plus'} variant={account ? 'secondary' : 'primary'} onClick={() => setEditing(true)}>{account ? 'Change payout account' : 'Add payout account'}</Button>}
        </div>
        <div className="card">
          <h3>How payments in the app work</h3>
          <ul className="small mt" style={{ lineHeight: 1.9, paddingLeft: 18 }}>
            <li>Patients pay with Mobile Money or card on Paystack's secure page.</li>
            <li>You get each order only once it's paid, marked <strong>Paid in app</strong>.</li>
            <li>Paystack sends your share here the next working day. Its 1.95% fee and any MedFinder commission come out of your share.</li>
            <li>If you decline or cancel a paid order, the patient is refunded automatically.</li>
          </ul>
          <div className="info-box mt"><Icon name="shield" /><span>Changing this account needs your password{pharmacy?.twoFactor ? ' and a two-step code' : ''}. We email you every time it changes.</span></div>
        </div>
      </div>

      {editing && (
        <form className="card" onSubmit={save}>
          <h3>{account ? 'Change payout account' : 'Add payout account'}</h3>
          <div className="tabs mt">
            <button type="button" className={type === 'mobile_money' ? 'active' : ''} onClick={() => setType('mobile_money')}>Mobile Money</button>
            <button type="button" className={type === 'bank' ? 'active' : ''} onClick={() => setType('bank')}>Bank account</button>
          </div>
          <div className="grid-2 mt">
            <Field label={type === 'bank' ? 'Bank' : 'Network'}>
              <select value={bankCode} onChange={(e) => setBankCode(e.target.value)} required>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select>
            </Field>
            <Field label={type === 'bank' ? 'Account number' : 'MoMo number'} hint={name ? `Name on the account: ${name}` : name === null ? "We couldn't check the name. Make sure the number is right." : undefined}>
              <div className="row" style={{ gap: 8 }}>
                <input value={number} onChange={(e) => setNumber(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="numeric" placeholder={type === 'bank' ? 'e.g. 1441000123456' : 'e.g. 0241234567'} required style={{ flex: 1 }} />
                <Button type="button" variant="secondary" loading={busy === 'check'} disabled={number.replace(/\s/g, '').length < 6 || !bankCode} onClick={check}>Check name</Button>
              </div>
            </Field>
            <Field label="Your password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
            {pharmacy?.twoFactor && <Field label="Two-step code"><input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="6-digit code or a backup code" required /></Field>}
          </div>
          <div className="row mt" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
            <Button type="submit" loading={busy === 'save'} icon="check">Save payout account</Button>
          </div>
        </form>
      )}

      <div className="card flush">
        <div className="card-head"><h3>Payments received in the app</h3></div>
        {pays.loading && !pays.data ? <Spinner /> : !pays.data?.payments.length ? (
          <Empty icon="card" title="No payments yet" text="Orders patients pay for in the app will appear here." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Order</th><th>Paid</th><th className="num">Amount</th><th className="num">Paystack fee</th><th className="num">Commission</th><th className="num">Your share</th><th /></tr></thead>
              <tbody>
                {pays.data.payments.map((p) => (
                  <tr key={p.orderCode + p.paidAt}>
                    <td><strong>{p.orderCode}</strong><div className="muted small">{p.channel === 'card' ? 'Card' : 'Mobile Money'}</div></td>
                    <td>{fmtDateTime(p.paidAt)}</td>
                    <td className="num">{money(p.amount)}</td>
                    <td className="num">{money(p.fee)}</td>
                    <td className="num">{money(p.commission)}</td>
                    <td className="num"><strong>{money(p.net)}</strong></td>
                    <td>{p.refundStatus && <Badge tone={p.refundStatus === 'refunded' ? 'grey' : 'amber'}>{REFUND[p.refundStatus]}</Badge>}</td>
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
